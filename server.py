#!/usr/bin/env python3
"""Flux: je energie in één oogopslag. Alleen standaardbibliotheek, geen extra pakketten.

Start:  python3 server.py            (poort 8096, demomodus tot je apparaten instelt)
Data:   map ./data (config.json + flux.db), te wijzigen met FLUX_DATA
"""
import json, math, os, random, sqlite3, threading, time, urllib.request, ssl
from datetime import date, datetime, timedelta
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path

VERSION = "0.1.0"
ROOT = Path(__file__).parent
STATIC = ROOT / "static"
DATA = Path(os.environ.get("FLUX_DATA", ROOT / "data"))
PORT = int(os.environ.get("FLUX_PORT", "8096"))

DEFAULTS = {
    "demo": True,
    "p1_host": "",            # HomeWizard P1, bv. 192.168.1.20
    "envoy_host": "",         # Enphase IQ Gateway
    "envoy_token": "",
    "price_buy": 0.27,        # € per kWh afgenomen
    "price_sell": 0.07,       # € per kWh teruggeleverd (na 2027 vaak laag)
    "feedin_cost_2027": 0.05, # € per kWh terugleverkosten na salderen
    "gas_price": 1.35,        # € per m³
    "panels": 10,
    "panel_wp": 400,
    "location": "Nederland",
}


_T0 = time.time()
_FAKE = os.environ.get("FLUX_DEMO_AT")   # alleen voor tests, bv. 2026-06-21T13:00


def _now():
    if _FAKE:
        return datetime.fromisoformat(_FAKE) + timedelta(seconds=time.time() - _T0)
    return datetime.now()


# ---------- configuratie ----------
class Config:
    def __init__(self):
        DATA.mkdir(parents=True, exist_ok=True)
        self.path = DATA / "config.json"
        self.lock = threading.Lock()
        self.values = dict(DEFAULTS)
        if self.path.exists():
            try:
                self.values.update(json.loads(self.path.read_text()))
            except (OSError, ValueError):
                pass

    def update(self, new):
        with self.lock:
            for key, default in DEFAULTS.items():
                if key in new:
                    val = new[key]
                    self.values[key] = type(default)(val) if not isinstance(default, bool) else bool(val)
            self.path.write_text(json.dumps(self.values, indent=2))

    def public(self):
        out = dict(self.values)
        out["envoy_token"] = "ingesteld" if out["envoy_token"] else ""
        return out


# ---------- demodata (vaste "weersgolf" per dag, dus herhaalbaar) ----------
def _rng(day, salt=0):
    return random.Random(day.toordinal() * 97 + salt)


def day_sun_factor(day):
    """0.1 (grijs) tot 1.0 (zonnig), per dag vast."""
    r = _rng(day, 1)
    base = 0.5 + 0.45 * math.sin(day.timetuple().tm_yday / 365 * 2 * math.pi - 1.9)
    return max(0.08, min(1.0, base * 0.7 + r.random() * 0.45))


def solar_power(dt, cfg):
    kwp = cfg["panels"] * cfg["panel_wp"] / 1000
    doy = dt.timetuple().tm_yday
    season = 0.55 + 0.45 * math.sin((doy - 80) / 365 * 2 * math.pi)       # winter laag, zomer hoog
    daylen = 8.3 + 8.2 * (0.5 + 0.5 * math.sin((doy - 80) / 365 * 2 * math.pi))
    noon = 13.0
    h = dt.hour + dt.minute / 60 + dt.second / 3600
    x = (h - noon) / (daylen / 2)
    if abs(x) >= 1:
        return 0.0
    curve = math.cos(x * math.pi / 2) ** 1.6
    cloud = 1.0 - 0.35 * (0.5 + 0.5 * math.sin(h * 2.3 + dt.toordinal())) * (1 - day_sun_factor(dt.date()))
    return max(0.0, kwp * 1000 * 0.82 * season * curve * day_sun_factor(dt.date()) * cloud)


def home_power(dt):
    h = dt.hour + dt.minute / 60
    r = random.Random(int(dt.timestamp() // 300))
    base = 190 + 40 * math.sin(h)
    morning = 650 * math.exp(-((h - 7.3) ** 2) / 0.8)
    evening = 1250 * math.exp(-((h - 18.8) ** 2) / 2.6)
    cooking = 900 * math.exp(-((h - 17.9) ** 2) / 0.15)
    wash = 700 * math.exp(-((h - 11.2) ** 2) / 0.25) if dt.weekday() in (1, 5) else 0
    return max(120, base + morning + evening + cooking + wash + r.uniform(-25, 45))


def gas_rate(dt):
    """Gas in m³/uur, simpele stooklijn."""
    h = dt.hour + dt.minute / 60
    cold = 0.5 + 0.5 * math.cos((dt.timetuple().tm_yday - 15) / 365 * 2 * math.pi)
    heat = cold * (0.9 * math.exp(-((h - 7) ** 2) / 2) + 1.3 * math.exp(-((h - 19) ** 2) / 4) + 0.25)
    return heat * 0.55


def demo_sample(dt, cfg):
    solar = solar_power(dt, cfg)
    home = home_power(dt)
    grid = home - solar                      # + = afname, − = teruglevering
    return {"solar_w": round(solar), "home_w": round(home), "grid_w": round(grid)}


# ---------- echte apparaten ----------
_ctx = ssl.create_default_context()
_ctx.check_hostname = False
_ctx.verify_mode = ssl.CERT_NONE


def _get(url, headers=None, timeout=4):
    req = urllib.request.Request(url, headers=headers or {})
    with urllib.request.urlopen(req, timeout=timeout, context=_ctx) as resp:
        return json.loads(resp.read().decode())


def read_p1(host):
    d = _get(f"http://{host}/api/v1/data")
    return {
        "grid_w": float(d.get("active_power_w", 0)),
        "import_kwh": float(d.get("total_power_import_kwh", 0)),
        "export_kwh": float(d.get("total_power_export_kwh", 0)),
        "gas_total_m3": float(d["total_gas_m3"]) if d.get("total_gas_m3") is not None else None,
    }


def read_envoy(host, token):
    d = _get(f"https://{host}/production.json?details=1", {"Authorization": f"Bearer {token}"})
    prod = next((p for p in d.get("production", []) if p.get("type") == "eim"), None) or d["production"][0]
    return {"solar_w": float(prod.get("wNow", 0)), "today_wh": float(prod.get("whToday", 0))}


def read_panels(host, token):
    rows = _get(f"https://{host}/api/v1/production/inverters", {"Authorization": f"Bearer {token}"})
    return [{"serial": r["serialNumber"], "watt": r.get("lastReportWatts", 0), "max": r.get("maxReportWatts", 300)} for r in rows]


# ---------- opslag ----------
class Store:
    def __init__(self):
        self.db = sqlite3.connect(DATA / "flux.db", check_same_thread=False)
        self.lock = threading.Lock()
        self.db.execute("create table if not exists minute(ts integer primary key, solar real, home real, grid real)")
        self.db.execute("create table if not exists meter(day text primary key, imp real, exp real, gas real)")
        self.db.commit()

    def add(self, ts, solar, home, grid):
        with self.lock:
            self.db.execute("insert or replace into minute values(?,?,?,?)", (ts // 60 * 60, solar, home, grid))
            self.db.commit()

    def day(self, day):
        start = int(datetime(day.year, day.month, day.day).timestamp())
        with self.lock:
            return self.db.execute("select ts,solar,home,grid from minute where ts>=? and ts<? order by ts", (start, start + 86400)).fetchall()


# ---------- toestand ----------
class Flux:
    def __init__(self):
        self.cfg = Config()
        self.store = Store()
        self.live = {}
        self.last_error = ""
        self.panels = []
        threading.Thread(target=self.poll, daemon=True).start()

    @property
    def demo(self):
        c = self.cfg.values
        return c["demo"] or not (c["p1_host"] or c["envoy_host"])

    def poll(self):
        while True:
            try:
                self.live = self.read_now()
                self.last_error = ""
                s = self.live
                if not self.demo:
                    self.store.add(int(time.time()), s["solar_w"], s["home_w"], s["grid_w"])
            except Exception as exc:  # netwerk of apparaat
                self.last_error = str(exc)[:160]
            time.sleep(5)

    def read_now(self):
        c = self.cfg.values
        now = _now()
        if self.demo:
            s = demo_sample(now, c)
            tot = self.day_totals(now.date(), upto=now)
            s.update(gas_today_m3=round(tot["gas"], 2), source="demo")
            return s
        solar = grid = 0.0
        gas = None
        if c["p1_host"]:
            p1 = read_p1(c["p1_host"])
            grid = p1["grid_w"]
            gas = p1["gas_total_m3"]
        if c["envoy_host"] and c["envoy_token"]:
            solar = read_envoy(c["envoy_host"], c["envoy_token"])["solar_w"]
            try:
                self.panels = read_panels(c["envoy_host"], c["envoy_token"])
            except Exception:
                pass
        return {"solar_w": round(solar), "grid_w": round(grid), "home_w": round(max(0, solar + grid)),
                "gas_today_m3": None, "source": "live"}

    # --- dagsommen en reeksen ---
    def series_day(self, day, step=300):
        c = self.cfg.values
        points = []
        end = _now() if day == _now().date() else datetime(day.year, day.month, day.day) + timedelta(days=1)
        start = datetime(day.year, day.month, day.day)
        if self.demo:
            t = start
            while t < end:
                s = demo_sample(t, c)
                points.append({"t": int(t.timestamp()), **s})
                t += timedelta(seconds=step)
            return points
        rows = self.store.day(day)
        bucket = {}
        for ts, solar, home, grid in rows:
            bucket.setdefault(ts // step * step, []).append((solar, home, grid))
        for ts in sorted(bucket):
            n = len(bucket[ts])
            points.append({"t": ts, "solar_w": round(sum(r[0] for r in bucket[ts]) / n),
                           "home_w": round(sum(r[1] for r in bucket[ts]) / n),
                           "grid_w": round(sum(r[2] for r in bucket[ts]) / n)})
        return points

    def day_totals(self, day, upto=None):
        c = self.cfg.values
        if self.demo:
            end = upto or datetime(day.year, day.month, day.day) + timedelta(days=1)
            t = datetime(day.year, day.month, day.day)
            solar = home = imp = exp = gas = 0.0
            while t < end:
                s = demo_sample(t, c)
                solar += s["solar_w"] * 0.25 / 1000      # 15 minuten → kWh
                home += s["home_w"] * 0.25 / 1000
                g = s["grid_w"]
                imp += max(0, g) * 0.25 / 1000
                exp += max(0, -g) * 0.25 / 1000
                gas += gas_rate(t) * 0.25
                t += timedelta(minutes=15)
        else:
            pts = self.series_day(day, step=300)
            solar = sum(p["solar_w"] for p in pts) * (300 / 3600) / 1000
            home = sum(p["home_w"] for p in pts) * (300 / 3600) / 1000
            imp = sum(max(0, p["grid_w"]) for p in pts) * (300 / 3600) / 1000
            exp = sum(max(0, -p["grid_w"]) for p in pts) * (300 / 3600) / 1000
            gas = 0.0
        own = max(0.0, solar - exp)
        cost = imp * c["price_buy"] - exp * c["price_sell"]
        return {"solar": solar, "home": home, "import": imp, "export": exp, "own": own, "gas": gas,
                "cost": cost, "selfuse": own / solar if solar > 0.05 else 0.0,
                "autarky": min(1.0, own / home) if home > 0.05 else 0.0}

    def history(self, days):
        out = []
        today = _now().date()
        for i in range(days - 1, -1, -1):
            d = today - timedelta(days=i)
            t = self.day_totals(d)
            out.append({"date": d.isoformat(), **{k: round(v, 3) for k, v in t.items()}})
        return out

    def panel_list(self):
        c = self.cfg.values
        n, wp = c["panels"], c["panel_wp"]
        if not self.demo and self.panels:
            return self.panels
        now = _now()
        total = solar_power(now, c)
        out = []
        for i in range(n):
            rnd = random.Random(i * 31 + now.toordinal())
            shade = 0.55 + 0.45 * rnd.random() if i in (2, 7) else 0.9 + 0.1 * rnd.random()
            w = total / max(1, n) * shade * 1.04
            out.append({"serial": f"{121900000000 + i * 7919}", "watt": round(w), "max": wp * 0.95})
        return out

    def salderen(self):
        """Wat levert saldering nu op, en wat kost 2027? Gebaseerd op de laatste 365 dagen (demo: synthetisch)."""
        c = self.cfg.values
        days = self.history(60)
        imp = sum(d["import"] for d in days)
        exp = sum(d["export"] for d in days)
        scale = 365 / 60
        year_imp, year_exp = imp * scale, exp * scale
        with_saldo = max(0.0, year_imp - year_exp) * c["price_buy"]       # nu: terugleveren verrekend met afname
        without = year_imp * c["price_buy"] - year_exp * (c["price_sell"] - c["feedin_cost_2027"])
        return {"year_import": round(year_imp), "year_export": round(year_exp),
                "cost_with_saldering": round(with_saldo), "cost_without": round(without),
                "extra_cost": round(without - with_saldo),
                "battery_note": "Een thuisbatterij of slimmer verbruiken (wasmachine overdag) verkleint dit verschil."}

    def insights(self):
        c = self.cfg.values
        t = self.day_totals(_now().date())
        tips = []
        tomorrow = _now().date() + timedelta(days=1)
        sf = day_sun_factor(tomorrow) if self.demo else 0.6
        if sf > 0.65:
            tips.append({"icon": "sun", "title": "Morgen veel zon",
                         "text": "Zet de wasmachine of vaatwasser tussen 11:00 en 15:00 aan: dan gebruik je je eigen stroom."})
        elif sf < 0.3:
            tips.append({"icon": "cloud", "title": "Morgen weinig zon",
                         "text": "Je panelen leveren weinig. Bewaar zware apparaten voor een zonniger dag."})
        if t["export"] > 3:
            tips.append({"icon": "bolt", "title": f"{t['export']:.1f} kWh teruggeleverd",
                         "text": f"Dat is nu €{t['export'] * c['price_sell']:.2f} waard, maar na 2027 nog minder."})
        tips.append({"icon": "euro", "title": "Eigen verbruik",
                     "text": f"Je gebruikt {t['selfuse'] * 100:.0f}% van wat je opwekt zelf. Hoger is beter na 2027."})
        return tips[:3]


APP = None


# ---------- HTTP ----------
MIME = {".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript",
        ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json", ".webmanifest": "application/manifest+json"}


class Handler(BaseHTTPRequestHandler):
    server_version = "Flux/" + VERSION

    def log_message(self, *a):
        pass

    def send(self, code, body, ctype="application/json", extra=None):
        raw = body if isinstance(body, bytes) else body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'")
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(raw)

    def json(self, obj, code=200):
        self.send(code, json.dumps(obj))

    def do_GET(self):
        path, _, query = self.path.partition("?")
        q = dict(p.split("=", 1) for p in query.split("&") if "=" in p)
        app = APP
        if path == "/api/live":
            live = dict(app.live) if app.live else {}
            c = app.cfg.values
            live.update(price_buy=c["price_buy"], price_sell=c["price_sell"], error=app.last_error, version=VERSION,
                        now=int(_now().timestamp()))
            return self.json(live)
        if path == "/api/today":
            t = app.day_totals(_now().date(), upto=_now() if app.demo else None)
            return self.json({k: round(v, 3) for k, v in t.items()})
        if path == "/api/day":
            try:
                d = date.fromisoformat(q.get("date", _now().date().isoformat()))
            except ValueError:
                return self.json({"error": "datum"}, 400)
            return self.json({"date": d.isoformat(), "points": app.series_day(d), "totals": {k: round(v, 3) for k, v in app.day_totals(d).items()}})
        if path == "/api/history":
            days = max(7, min(365, int(q.get("days", "30"))))
            return self.json(app.history(days))
        if path == "/api/panels":
            return self.json(app.panel_list())
        if path == "/api/salderen":
            return self.json(app.salderen())
        if path == "/api/insights":
            return self.json(app.insights())
        if path == "/api/config":
            return self.json(app.cfg.public())
        # statische bestanden
        rel = "index.html" if path in ("/", "") else path.lstrip("/")
        f = (STATIC / rel).resolve()
        if STATIC.resolve() not in f.parents and f != STATIC.resolve() or not f.is_file():
            return self.send(404, "niet gevonden", "text/plain")
        self.send(200, f.read_bytes(), MIME.get(f.suffix, "application/octet-stream"))

    def do_POST(self):
        if self.path != "/api/config":
            return self.send(404, "niet gevonden", "text/plain")
        length = int(self.headers.get("Content-Length", 0))
        try:
            new = json.loads(self.rfile.read(min(length, 20000)))
            if new.get("envoy_token") == "ingesteld":
                new.pop("envoy_token")
            APP.cfg.update(new)
        except (ValueError, TypeError) as exc:
            return self.json({"error": str(exc)}, 400)
        APP.live = {}
        self.json(APP.cfg.public())


def main():
    global APP
    APP = Flux()
    srv = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"Flux {VERSION} op poort {PORT} ({'demo' if APP.demo else 'live'})")
    srv.serve_forever()


if __name__ == "__main__":
    main()
