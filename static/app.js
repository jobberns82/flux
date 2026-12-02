"use strict";
/* Flux: interface. Geen bibliotheken. */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const NS = "http://www.w3.org/2000/svg";
const nf = (d = 0) => new Intl.NumberFormat("nl-NL", { minimumFractionDigits: d, maximumFractionDigits: d });
const eur = (v, d = 2) => (v < 0 ? "−" : "") + "€ " + nf(d).format(Math.abs(v));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

const ICONS = {
  sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.4M12 19.1v2.4M2.5 12h2.4M19.1 12h2.4M5.3 5.3 7 7M17 17l1.7 1.7M5.3 18.7 7 17M17 7l1.7-1.7"/></svg>',
  cloud: '<svg viewBox="0 0 24 24"><path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 10.5 3.75 3.75 0 0 1 17.5 18z"/></svg>',
  bolt: '<svg viewBox="0 0 24 24"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>',
  euro: '<svg viewBox="0 0 24 24"><path d="M17.5 6.5A7 7 0 1 0 17.5 17.5M4 10h10M4 14h10"/></svg>',
  flame: '<svg viewBox="0 0 24 24"><path d="M12 3c.7 3.4 5 5.6 5 10.2a5 5 0 0 1-10 0c0-2.3 1.1-3.6 2.4-4.8.2 2 1 2.9 2 3.1C10.6 8.6 10.6 5.6 12 3z"/></svg>',
  moon: '<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/></svg>',
  auto: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 3v18M12 3a9 9 0 0 1 0 18" fill="currentColor" stroke="none"/></svg>',
};
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) k === "html" ? (n.innerHTML = v) : n.setAttribute(k, v);
  n.append(...kids.flat().filter((x) => x != null));
  return n;
};
const svg = (tag, attrs = {}, ...kids) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...kids.flat().filter((x) => x != null));
  return n;
};
const api = async (path, opts) => {
  const r = await fetch(path, opts);
  if (!r.ok) throw new Error(path + " " + r.status);
  return r.json();
};

/* getal laten oplopen */
function countTo(node, value, fmt, ms = 900) {
  if (!node) return;
  const from = node._v ?? 0;
  node._v = value;
  if (reduced || from === value) { node.innerHTML = fmt(value); return; }
  const t0 = performance.now();
  cancelAnimationFrame(node._raf);
  const step = (t) => {
    const k = clamp((t - t0) / ms, 0, 1), e = 1 - Math.pow(1 - k, 3);
    node.innerHTML = fmt(from + (value - from) * e);
    if (k < 1) node._raf = requestAnimationFrame(step);
  };
  node._raf = requestAnimationFrame(step);
}
const kw = (w) => (Math.abs(w) >= 1000 ? `${nf(2).format(w / 1000)}<small>kW</small>` : `${nf(0).format(w)}<small>W</small>`);
const kwh = (v) => `${nf(v >= 100 ? 0 : 1).format(v)}<small>kWh</small>`;

/* ---------- navigatie ---------- */
const views = ["now", "day", "history", "saldo"];
function show(view) {
  if (!views.includes(view)) view = "now";
  $$(".view").forEach((v) => v.classList.toggle("on", v.id === "v-" + view));
  $$("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.view === view));
  $$(".reveal", $("#v-" + view)).forEach((n, i) => { n.style.setProperty("--n", i); n.style.animation = "none"; n.offsetWidth; n.style.animation = ""; });
  if (view === "day") loadDay();
  if (view === "history") loadHistory();
  if (view === "saldo") loadSaldo();
  history.replaceState(null, "", "#" + view);
  scrollTo({ top: 0 });
}
$("#tabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) show(b.dataset.view); });

/* ---------- thema ---------- */
function setThemeIcon() {
  const t = document.documentElement.dataset.theme;
  $("#themeBtn").innerHTML = t === "dark" ? ICONS.moon : t === "light" ? ICONS.sun : ICONS.auto;
  $("#themeBtn svg").setAttribute("style", "fill:none;stroke:currentColor;stroke-width:1.8");
  $("#themeBtn").title = "Thema: " + { auto: "automatisch", light: "licht", dark: "donker" }[t];
}
$("#themeBtn").addEventListener("click", () => {
  const order = ["auto", "light", "dark"], cur = document.documentElement.dataset.theme;
  const next = order[(order.indexOf(cur) + 1) % 3];
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem("flux-theme", next); } catch (e) {}
  setThemeIcon();
});

/* ---------- Nu: de scene ---------- */
const COLORS = { solar: "#fbbf24", export: "#34d399", import: "#fb923c", home: "#60a5fa" };
const scene = $("#scene");
let sceneBuilt = false, flowState = {};

function buildScene() {
  scene.replaceChildren();
  const defs = svg("defs", {}, );
  defs.innerHTML = `
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" id="sk1" stop-color="#9ad4ff"/><stop offset="1" id="sk2" stop-color="#e9f6ff"/></linearGradient>
    <linearGradient id="panelg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5b8fd6"/><stop offset="1" stop-color="#1e3a6e"/></linearGradient>
    <linearGradient id="wallg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f7fc"/><stop offset="1" stop-color="#cfd9ea"/></linearGradient>
    <linearGradient id="roofg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6b7a99"/><stop offset="1" stop-color="#46536f"/></linearGradient>
    <radialGradient id="sunglow"><stop offset="0" stop-color="#fde68a" stop-opacity=".95"/><stop offset="1" stop-color="#fde68a" stop-opacity="0"/></radialGradient>
    <filter id="soft"><feGaussianBlur stdDeviation="3"/></filter>
    <clipPath id="sceneclip"><rect width="960" height="400" rx="18"/></clipPath>`;
  scene.append(defs);
  const g = svg("g", { "clip-path": "url(#sceneclip)" });
  g.append(svg("rect", { width: 960, height: 400, fill: "url(#sky)" }));
  g.append(svg("g", { id: "stars" }));
  g.append(svg("g", { id: "sunmoon" }));
  g.append(svg("g", { id: "clouds" }));
  g.append(svg("path", { d: "M0 250 C120 215 240 235 380 222 S650 200 780 226 S900 235 960 222 V400 H0z", fill: "var(--hill)" }));
  g.append(svg("path", { d: "M0 290 C160 262 300 288 470 270 S760 258 960 280 V400 H0z", fill: "var(--hill2)" }));
  g.append(svg("rect", { x: 0, y: 330, width: 960, height: 70, fill: "var(--ground)" }));
  // paneel op voet (links)
  g.append(svg("g", { id: "panelObj", transform: "translate(110 118)" },
    svg("path", { d: "M62 108 V150 M98 108 V150 M44 150 H116", stroke: "#8a99b8", "stroke-width": 7, "stroke-linecap": "round" }),
    svg("path", { d: "M26 8 H150 L128 112 H0 Z", fill: "url(#panelg)", stroke: "#bcd0ee", "stroke-width": 2.4, "stroke-linejoin": "round" }),
    svg("path", { d: "M57 8 35 112M88 8 64 112M119 8 96 112M6 36H143M10 64H137M14 90H131", stroke: "#bcd0ee", "stroke-width": 1.4, opacity: ".7" }),
    svg("path", { d: "M26 8 H88 L70 112 H0 Z", fill: "#fff", opacity: ".12" }),
    svg("path", { id: "panelGlow", d: "M26 8 H150 L128 112 H0 Z", fill: "#fbbf24", opacity: 0, filter: "url(#soft)" }),
    svg("path", { id: "panelTint", d: "M26 8 H150 L128 112 H0 Z", fill: "#fbbf24", opacity: 0 })));
  // huis (midden)
  g.append(svg("g", { id: "houseObj", transform: "translate(380 78)" },
    svg("rect", { x: 20, y: 70, width: 160, height: 100, rx: 5, fill: "url(#wallg)" }),
    svg("path", { d: "M-2 78 100 6 202 78 z", fill: "url(#roofg)", stroke: "#38445e", "stroke-width": 3, "stroke-linejoin": "round" }),
    svg("path", { d: "M116.9 25.3 178.1 68.5 171.8 77.5 110.6 34.3z", fill: "url(#panelg)", stroke: "#bcd0ee", "stroke-width": 1.2, "stroke-linejoin": "round" }),
    svg("path", { d: "M132 36.3 124.7 45.3M147 47 139.8 56M162 57.7 155 66.7M113.8 29.8 175 73", stroke: "#bcd0ee", "stroke-width": .8, opacity: ".7" }),
    svg("rect", { id: "win1", x: 38, y: 100, width: 36, height: 34, rx: 4, fill: "#cfd9ea" }),
    svg("rect", { id: "win2", x: 126, y: 100, width: 36, height: 34, rx: 4, fill: "#cfd9ea" }),
    svg("path", { d: "M56 100v34M38 117h36M144 100v34M126 117h36", stroke: "#8a99b8", "stroke-width": 2 }),
    svg("rect", { x: 88, y: 118, width: 26, height: 52, rx: 4, fill: "#7a89a6" }),
    svg("rect", { id: "chimney", x: 142, y: 20, width: 14, height: 26, fill: "#6b7a99" })));
  // mast (rechts)
  g.append(svg("g", { id: "pylonObj", transform: "translate(700 60)", stroke: "#8ea2c2", "stroke-width": 3.2, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" },
    svg("path", { d: "M130 0 98 170M130 0l32 170M114 70h32M106 112h48M98 170h64M130 0v14M96 36h68M110 54h40M112 70l34 42M146 70l-34 42" }),
    svg("path", { d: "M12 52Q58 74 96 36M164 36Q202 74 248 52", "stroke-width": 1.8, opacity: ".8" })));
  scene.append(g);
  scene.append(svg("g", { id: "flows" }));
  scene.append(svg("g", { id: "chips" }));
  sceneBuilt = true;
}

function chip(x, label, valueHtml, color) {
  const g = svg("g", { transform: `translate(${x - 90} 336)` });
  g.append(svg("rect", { width: 180, height: 52, rx: 16, fill: "var(--card-solid)", stroke: color, "stroke-opacity": ".55", "stroke-width": 1.4 }));
  g.append(svg("circle", { cx: 20, cy: 26, r: 6, fill: color }));
  g.append(svg("text", { x: 36, y: 22, "font-size": 11.5, fill: "var(--soft)" }, label));
  const v = svg("text", { x: 36, y: 41, "font-size": 18, "font-weight": 700, fill: "var(--text)", style: "font-variant-numeric:tabular-nums" });
  v.textContent = valueHtml;
  g.append(v);
  return g;
}

function flowLine(id, from, to, color, power) {
  // een gebogen lijn met bewegende stipjes; richting = van `from` naar `to`
  const d = `M${from[0]} ${from[1]} C ${from[0] + (to[0] - from[0]) * 0.5} ${from[1] - 46}, ${from[0] + (to[0] - from[0]) * 0.5} ${to[1] - 46}, ${to[0]} ${to[1]}`;
  const g = svg("g", { id });
  g.append(svg("path", { d, fill: "none", stroke: color, "stroke-opacity": power > 20 ? ".28" : ".1", "stroke-width": 3, "stroke-linecap": "round", "stroke-dasharray": power > 20 ? "2 9" : "1 12" }));
  if (power > 20 && !reduced) {
    const n = clamp(Math.round(power / 450) + 2, 2, 8), dur = clamp(4.4 - power / 1500, 1.5, 4.4);
    for (let i = 0; i < n; i++) {
      const dot = svg("circle", { r: i % 2 ? 4 : 5.5, fill: color, opacity: 0 });
      const am = svg("animateMotion", { dur: dur + "s", repeatCount: "indefinite", begin: (-dur * i / n) + "s", path: d, keyTimes: "0;1", calcMode: "linear" });
      const an = svg("animate", { attributeName: "opacity", values: "0;1;1;0", keyTimes: "0;.1;.85;1", dur: dur + "s", repeatCount: "indefinite", begin: (-dur * i / n) + "s" });
      dot.append(am, an);
      g.append(dot);
      g.append(svg("circle", { r: 11, fill: color, opacity: 0, filter: "url(#soft)" }, am.cloneNode(), svg("animate", { attributeName: "opacity", values: "0;.35;.35;0", keyTimes: "0;.1;.85;1", dur: dur + "s", repeatCount: "indefinite", begin: (-dur * i / n) + "s" })));
    }
  }
  return g;
}

function paintSky(hour, solarW) {
  const night = hour < 6.3 || hour > 20.3;
  const dusk = (hour >= 6.3 && hour < 8) || (hour > 18 && hour <= 20.3);
  const cs = getComputedStyle(document.documentElement);
  const dark = document.documentElement.dataset.theme === "dark" || (document.documentElement.dataset.theme === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  let a, b;
  if (night) [a, b] = ["#050a1c", "#16224a"];
  else if (dusk) [a, b] = dark ? ["#1a2350", "#7a4a6a"] : ["#7fb2e8", "#ffd9b0"];
  else [a, b] = dark ? ["#0c1a3d", "#1f3a73"] : ["#7ec3ff", "#e8f6ff"];
  $("#sk1").setAttribute("stop-color", a); $("#sk2").setAttribute("stop-color", b);
  const sm = $("#sunmoon"); sm.replaceChildren();
  if (night) {
    sm.append(svg("circle", { cx: 330, cy: 62, r: 70, fill: "#c7d2fe", opacity: ".12" }), svg("path", { d: "M338 36a28 28 0 1 0 0 52 23 23 0 1 1 0-52z", fill: "#eef2ff" }));
    const st = $("#stars"); if (!st.childNodes.length) for (let i = 0; i < 38; i++) { const c = svg("circle", { cx: (i * 173) % 940 + 10, cy: (i * 61) % 170 + 10, r: (i % 3) * .5 + .8, fill: "#e0e7ff" }); c.append(svg("animate", { attributeName: "opacity", values: ".25;1;.25", dur: 2 + (i % 5) * .6 + "s", repeatCount: "indefinite", begin: (i % 7) * .4 + "s" })); st.append(c); }
  } else {
    $("#stars").replaceChildren();
    const k = clamp((hour - 6.3) / 14, 0, 1), x = 90 + k * 780, y = 250 - Math.sin(k * Math.PI) * 190;
    sm.append(svg("circle", { cx: x, cy: y, r: 90, fill: "url(#sunglow)", opacity: clamp(solarW / 1500, .35, 1) }), svg("circle", { cx: x, cy: y, r: 26, fill: "#fbbf24" }));
    const r = svg("g", { transform: `translate(${x} ${y})`, stroke: "#fbbf24", "stroke-width": 3, "stroke-linecap": "round" });
    for (let i = 0; i < 12; i++) r.append(svg("path", { d: "M0 -36V-46", transform: `rotate(${i * 30})` }));
    if (!reduced) r.append(svg("animateTransform", { attributeName: "transform", type: "rotate", from: "0", to: "360", dur: "40s", repeatCount: "indefinite", additive: "sum" }));
    sm.append(r);
  }
  const cl = $("#clouds"); cl.replaceChildren();
  if (!night) {
    const cover = clamp(1 - solarW / 2500, 0.15, 1), dim = dark ? "#9db1d8" : "#ffffff";
    [[170, 70, 1], [560, 52, .8], [820, 110, .9]].forEach(([x, y, s], i) => {
      const c = svg("g", { transform: `translate(${x} ${y}) scale(${s})`, opacity: (0.35 + cover * .5).toFixed(2), fill: dim });
      c.append(svg("ellipse", { cx: 0, cy: 0, rx: 46, ry: 16 }), svg("ellipse", { cx: -20, cy: -10, rx: 24, ry: 17 }), svg("ellipse", { cx: 18, cy: -14, rx: 28, ry: 20 }));
      if (!reduced) c.append(svg("animateTransform", { attributeName: "transform", type: "translate", values: `${x} ${y};${x + 40} ${y};${x} ${y}`, dur: 30 + i * 9 + "s", repeatCount: "indefinite" }));
      cl.append(c);
    });
  }
}

function updateScene(L) {
  if (!sceneBuilt) buildScene();
  const solar = L.solar_w || 0, grid = L.grid_w || 0, home = L.home_w || 0;
  const hour = new Date((L.now || Date.now() / 1000) * 1000).getHours() + new Date((L.now || 0) * 1000).getMinutes() / 60;
  const key = [Math.round(solar / 200), Math.round(grid / 200), Math.round(hour * 2), document.documentElement.dataset.theme].join("|");
  if (flowState.key !== key) {
    flowState.key = key;
    paintSky(hour, solar);
    const night = hour < 6.3 || hour > 20.3;
    ["win1", "win2"].forEach((id, i) => { $("#" + id).setAttribute("fill", (night || home > 900) ? (i ? "#fcd34d" : "#fde68a") : "#cfd9ea"); });
    $("#panelGlow").setAttribute("opacity", clamp(solar / 4000, 0, .45)); $("#panelTint").setAttribute("opacity", clamp(solar / 6000, 0, .35));
    const f = $("#flows"); f.replaceChildren();
    f.append(flowLine("f1", [250, 258], [380, 258], COLORS.solar, solar));
    if (grid < 0) f.append(flowLine("f2", [560, 258], [720, 258], COLORS.export, -grid));
    else f.append(flowLine("f2", [720, 258], [560, 258], COLORS.import, grid));
  }
  const narrow = innerWidth < 720;
  scene.setAttribute("viewBox", narrow ? "0 0 960 320" : "0 0 960 400");
  const fmtW = (w) => (Math.abs(w) >= 1000 ? nf(2).format(Math.abs(w) / 1000) + " kW" : nf(0).format(Math.abs(w)) + " W");
  const row = $("#chipRow");
  row.hidden = !narrow;
  if (narrow) row.replaceChildren(...[["Panelen", solar, COLORS.solar], ["Huis", home, COLORS.home], [grid < 0 ? "Terug" : "Van net", grid, grid < 0 ? COLORS.export : COLORS.import]].map(([l, w, c]) => el("div", { class: "mchip", style: `--c:${c}` }, el("i"), el("span", {}, l), el("b", {}, fmtW(w)))));
  const chips = $("#chips"); chips.style.display = narrow ? "none" : "";
  chips.replaceChildren(
    chip(170, "Panelen", `${nf(solar >= 1000 ? 2 : 0).format(solar >= 1000 ? solar / 1000 : solar)} ${solar >= 1000 ? "kW" : "W"}`, COLORS.solar),
    chip(480, "Verbruik huis", `${nf(home >= 1000 ? 2 : 0).format(home >= 1000 ? home / 1000 : home)} ${home >= 1000 ? "kW" : "W"}`, COLORS.home),
    chip(800, grid < 0 ? "Terug naar het net" : "Van het net", `${nf(Math.abs(grid) >= 1000 ? 2 : 0).format(Math.abs(grid) >= 1000 ? Math.abs(grid) / 1000 : Math.abs(grid))} ${Math.abs(grid) >= 1000 ? "kW" : "W"}`, grid < 0 ? COLORS.export : COLORS.import));
}

function heroText(L) {
  const solar = L.solar_w || 0, grid = L.grid_w || 0, home = L.home_w || 0;
  let title, sub, big, color;
  if (grid < -50) { title = "Je levert stroom terug"; sub = `Je panelen maken meer dan je huis gebruikt. ${eur(-grid / 1000 * L.price_sell, 2)} per uur aan teruglevering.`; big = -grid; color = "var(--export)"; }
  else if (solar > 80 && grid <= 50) { title = "Je draait op eigen zon"; sub = "Alles wat je gebruikt komt nu van je eigen dak."; big = home; color = "var(--solar)"; }
  else if (solar > 80) { title = "Zon en net samen"; sub = `Je panelen dekken ${Math.round(100 * solar / Math.max(1, home))}% van wat je nu gebruikt.`; big = grid; color = "var(--import)"; }
  else { title = "Je gebruikt stroom van het net"; sub = "Geen zon op dit moment. Gebruik zware apparaten liever overdag als de zon schijnt."; big = grid; color = "var(--import)"; }
  const h = new Date((L.now || Date.now() / 1000) * 1000).getHours();
  $("#heroEyebrow").textContent = (h < 6 ? "Goedenacht" : h < 12 ? "Goedemorgen" : h < 18 ? "Goedemiddag" : "Goedenavond");
  $("#heroTitle").textContent = title; $("#heroSub").textContent = sub;
  $("#heroBig").parentElement.style.setProperty("--hc", color);
  $("#heroBig").style.setProperty("--hc", color);
  const bigNode = $("#heroBig"), unit = $("#heroUnit");
  const useKw = Math.abs(big) >= 1000;
  unit.textContent = useKw ? "kW" : "W";
  countTo(bigNode, useKw ? Math.abs(big) / 1000 : Math.abs(big), (v) => nf(useKw ? 2 : 0).format(v), 700);
}

/* ---------- Nu: live, vandaag, panelen, tips ---------- */
let LIVE = null;
async function pollLive() {
  try {
    const L = await api("/api/live");
    if (!L.source) return;
    LIVE = L;
    const pill = $("#livePill");
    pill.className = "pill live" + (L.source === "demo" ? " demo" : "");
    $("#liveText").textContent = L.source === "demo" ? "Demo" : (L.error ? "Wacht op apparaat" : "Live");
    if (L.error) pill.classList.add("bad");
    heroText(L); updateScene(L);
  } catch (e) {
    $("#livePill").className = "pill live bad"; $("#liveText").textContent = "Geen verbinding";
  }
}
async function pollToday() {
  try {
    const T = await api("/api/today");
    countTo($("#stSolar"), T.solar, (v) => kwh(v));
    $("#stSolarN").textContent = `Verbruik: ${nf(1).format(T.home)} kWh`;
    countTo($("#stSelf"), T.selfuse * 100, (v) => `${nf(0).format(v)}<small>%</small>`);
    countTo($("#stAut"), T.autarky * 100, (v) => `${nf(0).format(v)}<small>%</small>`);
    $("#ringSelf").style.strokeDasharray = `${T.selfuse * 100} 100`;
    $("#ringAut").style.strokeDasharray = `${T.autarky * 100} 100`;
    countTo($("#stCost"), T.cost, (v) => eur(v));
    $("#stCostN").textContent = `Afgenomen ${nf(1).format(T.import)} kWh · terug ${nf(1).format(T.export)} kWh`;
    const cfg = CFG || {};
    countTo($("#stGas"), T.gas, (v) => `${nf(1).format(v)}<small>m³</small>`);
    $("#stGasN").textContent = cfg.gas_price ? `Ongeveer ${eur(T.gas * cfg.gas_price)}` : "";
  } catch (e) {}
}
async function loadPanels() {
  try {
    const P = await api("/api/panels"), roof = $("#roof");
    const cols = Math.ceil(P.length / 2);
    roof.style.setProperty("--cols", P.length > 6 ? cols : P.length);
    const sorted = P.map((p) => p.watt).sort((a, b) => a - b), med = sorted[Math.floor(sorted.length / 2)] || 0;
    roof.replaceChildren(...P.map((p, i) => {
      const k = clamp(p.watt / (p.max || 300), 0, 1), low = med > 40 && p.watt < med * 0.7;
      const n = el("div", { class: "pn" + (p.watt > 10 ? " on" : "") + (low ? " low" : ""), style: `--i:${k.toFixed(2)};--k:${i}`, title: "Serienummer " + p.serial }, el("i", { class: "gw" }), el("small", {}, "Paneel " + (i + 1)), el("b", {}, p.watt + " W"));
      return n;
    }));
    const total = P.reduce((s, p) => s + p.watt, 0);
    $("#panelSum").textContent = `${P.length} panelen · samen ${nf(0).format(total)} W`;
    const lows = $$(".pn.low").length;
    $("#roofNote").textContent = lows ? `${lows} paneel presteert duidelijk minder dan de rest. Schaduw of vuil? Een ruitenwisser of schoonmaakbeurt kan helpen.` : (total > 40 ? "Alle panelen leveren ongeveer evenveel. Mooi." : "Geen opbrengst op dit moment.");
  } catch (e) {}
}
const TIPICON = { sun: "sun", cloud: "cloud", bolt: "bolt", euro: "euro" };
async function loadTips() {
  try {
    const tips = await api("/api/insights");
    $("#tips").replaceChildren(...tips.map((t, i) => el("div", { class: "card tipcard reveal", style: `--n:${i + 4};--c:${t.icon === "sun" ? "var(--solar)" : t.icon === "bolt" ? "var(--export)" : t.icon === "euro" ? "var(--home)" : "var(--grid)"}` },
      el("i", { class: "ico", html: ICONS[TIPICON[t.icon]] || ICONS.bolt }), el("div", {}, el("b", {}, t.title), el("p", {}, t.text)))));
  } catch (e) {}
}

/* ---------- grafieken ---------- */
const tooltip = $("#tooltip");
function showTip(html, x, y) {
  tooltip.innerHTML = html; tooltip.hidden = false;
  const w = tooltip.offsetWidth, h = tooltip.offsetHeight;
  tooltip.style.left = clamp(x + 16, 8, innerWidth - w - 8) + "px";
  tooltip.style.top = clamp(y - h - 12, 8, innerHeight - h - 8) + "px";
}
const hideTip = () => (tooltip.hidden = true);

function smooth(pts) {
  if (pts.length < 2) return "";
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1], mx = (x0 + x1) / 2;
    d += ` C${mx} ${y0} ${mx} ${y1} ${x1} ${y1}`;
  }
  return d;
}

function dayChart(host, points) {
  host.replaceChildren();
  const W = Math.max(320, host.clientWidth), H = W < 520 ? 250 : 320, m = { l: 44, r: 12, t: 12, b: 28 };
  const maxW = Math.max(1000, ...points.map((p) => Math.max(p.solar_w, p.home_w, Math.abs(p.grid_w)))) * 1.1;
  const top = Math.ceil(maxW / 1000) * 1000, minV = Math.min(0, ...points.map((p) => p.grid_w)) * 1.1;
  const lo = minV < -150 ? Math.floor(minV / 1000) * 1000 : 0;
  const x = (t) => m.l + (t / 86400) * (W - m.l - m.r);
  const y = (v) => m.t + (1 - (v - lo) / (top - lo)) * (H - m.t - m.b);
  const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H });
  const defs = svg("defs"); defs.innerHTML = `
    <linearGradient id="gS" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fbbf24" stop-opacity=".75"/><stop offset="1" stop-color="#fbbf24" stop-opacity=".02"/></linearGradient>
    <linearGradient id="gG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8b5cf6" stop-opacity=".4"/><stop offset="1" stop-color="#8b5cf6" stop-opacity=".02"/></linearGradient>`;
  s.append(defs);
  const step = top - lo > 5000 ? 2000 : 1000;
  for (let v = lo; v <= top; v += step) {
    s.append(svg("line", { class: "gl", x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), "stroke-opacity": v === 0 ? 1 : .6 }));
    const t = svg("text", { x: m.l - 8, y: y(v) + 4, "text-anchor": "end" }); t.textContent = v / 1000 + " kW"; s.append(t);
  }
  for (let h = 0; h <= 24; h += 3) { const t = svg("text", { x: x(h * 3600), y: H - 8, "text-anchor": "middle" }); t.textContent = String(h).padStart(2, "0") + ":00"; s.append(t); }
  const base = new Date(points[0].t * 1000); base.setHours(0, 0, 0, 0); const b0 = base.getTime() / 1000;
  const px = (p) => x(p.t - b0);
  const solar = points.map((p) => [px(p), y(p.solar_w)]), home = points.map((p) => [px(p), y(p.home_w)]), grid = points.map((p) => [px(p), y(p.grid_w)]);
  const wrap = svg("g", { class: "reveal-clip" });
  wrap.append(svg("path", { d: smooth(grid) + ` L${grid.at(-1)[0]} ${y(0)} L${grid[0][0]} ${y(0)}z`, fill: "url(#gG)" }));
  wrap.append(svg("path", { d: smooth(solar) + ` L${solar.at(-1)[0]} ${y(0)} L${solar[0][0]} ${y(0)}z`, fill: "url(#gS)" }));
  wrap.append(svg("path", { d: smooth(solar), fill: "none", stroke: "#fbbf24", "stroke-width": 2.6, "stroke-linecap": "round" }));
  wrap.append(svg("path", { d: smooth(home), fill: "none", stroke: "#60a5fa", "stroke-width": 2.4, "stroke-linecap": "round" }));
  wrap.append(svg("path", { d: smooth(grid), fill: "none", stroke: "#a78bfa", "stroke-width": 1.6, "stroke-dasharray": "4 4", "stroke-linecap": "round" }));
  s.append(wrap);
  const cur = svg("line", { y1: m.t, y2: H - m.b, stroke: "var(--soft)", "stroke-width": 1, opacity: 0 });
  const dots = ["#fbbf24", "#60a5fa", "#a78bfa"].map((c) => svg("circle", { r: 5, fill: c, stroke: "#fff", "stroke-width": 2, opacity: 0 }));
  s.append(cur, ...dots);
  const over = svg("rect", { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: "transparent" });
  const move = (e) => {
    const r = s.getBoundingClientRect(), cx = ((e.touches ? e.touches[0].clientX : e.clientX) - r.left) * (W / r.width);
    let best = 0, bd = 1e9; points.forEach((p, i) => { const d = Math.abs(px(p) - cx); if (d < bd) { bd = d; best = i; } });
    const p = points[best]; cur.setAttribute("x1", px(p)); cur.setAttribute("x2", px(p)); cur.setAttribute("opacity", .5);
    [p.solar_w, p.home_w, p.grid_w].forEach((v, i) => { dots[i].setAttribute("cx", px(p)); dots[i].setAttribute("cy", y(v)); dots[i].setAttribute("opacity", 1); });
    const d = new Date(p.t * 1000), hh = String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
    showTip(`<b>${hh}</b><div><span>Opgewekt</span><span>${nf(0).format(p.solar_w)} W</span></div><div><span>Verbruik</span><span>${nf(0).format(p.home_w)} W</span></div><div><span>${p.grid_w < 0 ? "Teruggeleverd" : "Afgenomen"}</span><span>${nf(0).format(Math.abs(p.grid_w))} W</span></div>`, e.touches ? e.touches[0].clientX : e.clientX, e.touches ? e.touches[0].clientY : e.clientY);
  };
  over.addEventListener("mousemove", move); over.addEventListener("touchmove", move, { passive: true }); over.addEventListener("touchstart", move, { passive: true });
  over.addEventListener("mouseleave", () => { hideTip(); cur.setAttribute("opacity", 0); dots.forEach((d) => d.setAttribute("opacity", 0)); });
  s.append(over); host.append(s);
}

function barChart(host, rows) {
  host.replaceChildren();
  const W = Math.max(320, host.clientWidth), H = W < 520 ? 250 : 320, m = { l: 40, r: 8, t: 12, b: 30 };
  const maxV = Math.max(5, ...rows.map((r) => Math.max(r.solar, r.import, r.export))) * 1.1, top = Math.ceil(maxV / 5) * 5;
  const slot = (W - m.l - m.r) / rows.length, bw = Math.max(2, Math.min(16, slot * 0.27));
  const y = (v) => m.t + (1 - v / top) * (H - m.t - m.b);
  const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H });
  const defs = svg("defs"); defs.innerHTML = `
    <linearGradient id="bS" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fcd34d"/><stop offset="1" stop-color="#f59e0b"/></linearGradient>
    <linearGradient id="bI" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fdba74"/><stop offset="1" stop-color="#f97316"/></linearGradient>
    <linearGradient id="bE" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6ee7b7"/><stop offset="1" stop-color="#10b981"/></linearGradient>`;
  s.append(defs);
  for (let v = 0; v <= top; v += top / 4) { s.append(svg("line", { class: "gl", x1: m.l, x2: W - m.r, y1: y(v), y2: y(v) })); const t = svg("text", { x: m.l - 6, y: y(v) + 4, "text-anchor": "end" }); t.textContent = nf(0).format(v); s.append(t); }
  const every = Math.ceil(rows.length / (W < 520 ? 6 : 10));
  rows.forEach((r, i) => {
    const cx = m.l + slot * i + slot / 2;
    const a = svg("rect", { class: "bar", style: `--n:${i}`, x: cx - bw * 1.5 - 1, y: y(r.solar), width: bw, height: Math.max(1, y(0) - y(r.solar)), rx: Math.min(4, bw / 2), fill: "url(#bS)" });
    const b = svg("rect", { class: "bar", style: `--n:${i}`, x: cx - bw * .5, y: y(r.import), width: bw, height: Math.max(1, y(0) - y(r.import)), rx: Math.min(4, bw / 2), fill: "url(#bI)" });
    const c3 = svg("rect", { class: "bar", style: `--n:${i}`, x: cx + bw * .5 + 1, y: y(r.export), width: bw, height: Math.max(1, y(0) - y(r.export)), rx: Math.min(4, bw / 2), fill: "url(#bE)" });
    s.append(a, b, c3);
    if (i % every === 0) { const d = new Date(r.date), t = svg("text", { x: cx, y: H - 10, "text-anchor": "middle" }); t.textContent = d.toLocaleDateString("nl-NL", rows.length > 100 ? { month: "short" } : { day: "numeric", month: "short" }); s.append(t); }
    const hit = svg("rect", { x: cx - slot / 2, y: m.t, width: slot, height: H - m.t - m.b, fill: "transparent" });
    hit.addEventListener("mousemove", (e) => showTip(`<b>${new Date(r.date).toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "long" })}</b><div><span>Opgewekt</span><span>${nf(1).format(r.solar)} kWh</span></div><div><span>Afgenomen</span><span>${nf(1).format(r.import)} kWh</span></div><div><span>Teruggeleverd</span><span>${nf(1).format(r.export)} kWh</span></div><div><span>Kosten</span><span>${eur(r.cost)}</span></div>`, e.clientX, e.clientY));
    hit.addEventListener("mouseleave", hideTip);
    s.append(hit);
  });
  host.append(s);
}

/* ---------- Dag ---------- */
let dayOffset = 0;
async function loadDay() {
  const d = new Date(); d.setDate(d.getDate() + dayOffset);
  const iso = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  $("#dTitle").textContent = dayOffset === 0 ? "Vandaag" : dayOffset === -1 ? "Gisteren" : d.toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" });
  $("#dSub").textContent = d.toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  $("#dNext").disabled = dayOffset >= 0; $("#dNext").style.opacity = dayOffset >= 0 ? .35 : 1;
  try {
    const D = await api("/api/day?date=" + iso);
    if (!D.points.length) { $("#dayChart").innerHTML = '<p class="muted" style="padding:40px 0;text-align:center">Nog geen gegevens voor deze dag.</p>'; }
    else dayChart($("#dayChart"), D.points);
    const t = D.totals, c = CFG || {};
    $("#dayStats").replaceChildren(
      statCard("sun", "Opgewekt", `${nf(1).format(t.solar)} kWh`, "var(--solar)", `${nf(0).format(t.selfuse * 100)}% zelf gebruikt`),
      statCard("bolt", "Verbruik", `${nf(1).format(t.home)} kWh`, "var(--home)", `${nf(0).format(t.autarky * 100)}% uit eigen zon`),
      statCard("euro", "Kosten", eur(t.cost), "var(--import)", `Afname ${nf(1).format(t.import)} · terug ${nf(1).format(t.export)} kWh`),
      statCard("flame", "Gas", `${nf(1).format(t.gas)} m³`, "var(--gas)", c.gas_price ? `Ongeveer ${eur(t.gas * c.gas_price)}` : ""));
  } catch (e) {}
}
function statCard(icon, label, value, color, note) {
  return el("div", { class: "card stat reveal", style: `--c:${color}` }, el("i", { class: "ico", html: ICONS[icon] }), el("span", { class: "lbl" }, label), el("b", { class: "val" }, value), el("span", { class: "note" }, note || ""));
}
$("#dPrev").addEventListener("click", () => { dayOffset -= 1; loadDay(); });
$("#dNext").addEventListener("click", () => { if (dayOffset < 0) { dayOffset += 1; loadDay(); } });

/* ---------- Overzicht ---------- */
let rangeDays = 30;
async function loadHistory() {
  try {
    const rows = await api("/api/history?days=" + rangeDays);
    if (rangeDays === 365) { barChart($("#histChart"), monthly(rows)); } else barChart($("#histChart"), rows);
    const sum = (k) => rows.reduce((s, r) => s + r[k], 0), best = rows.reduce((a, r) => (r.solar > a.solar ? r : a), rows[0]);
    $("#histStats").replaceChildren(
      statCard("sun", "Opgewekt", `${nf(0).format(sum("solar"))} kWh`, "var(--solar)", `Beste dag: ${nf(1).format(best.solar)} kWh`),
      statCard("bolt", "Afgenomen", `${nf(0).format(sum("import"))} kWh`, "var(--import)", `Teruggeleverd: ${nf(0).format(sum("export"))} kWh`),
      statCard("euro", "Netto kosten", eur(sum("cost"), 0), "var(--home)", `Gemiddeld ${eur(sum("cost") / rows.length)} per dag`),
      statCard("flame", "Gas", `${nf(0).format(sum("gas"))} m³`, "var(--gas)", CFG ? `Ongeveer ${eur(sum("gas") * CFG.gas_price, 0)}` : ""));
  } catch (e) {}
}
function monthly(rows) {
  const by = {};
  rows.forEach((r) => { const k = r.date.slice(0, 7); const o = by[k] || (by[k] = { date: k + "-15", solar: 0, import: 0, export: 0, cost: 0, gas: 0 }); for (const f of ["solar", "import", "export", "cost", "gas"]) o[f] += r[f]; });
  return Object.values(by);
}
$("#range").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; $$("#range button").forEach((x) => x.classList.toggle("on", x === b)); rangeDays = +b.dataset.d; loadHistory(); });

/* ---------- Salderen ---------- */
let SALDO = null;
async function loadSaldo() {
  const left = Math.ceil((new Date("2027-01-01T00:00:00") - new Date()) / 86400000);
  $("#countdown").textContent = left > 0 ? `Nog ${left} ${left === 1 ? "dag" : "dagen"} salderen` : "Salderen is gestopt";
  if (!SALDO) { try { SALDO = await api("/api/salderen"); } catch (e) { return; } }
  const c = CFG || {};
  $("#iSell").value = c.price_sell ?? .09; $("#iFee").value = c.feedin_cost_2027 ?? .12; $("#iBuy").value = c.price_buy ?? .27; $("#iShift").value = 0;
  calcSaldo();
}
function calcSaldo() {
  if (!SALDO) return;
  const sell = +$("#iSell").value, fee = +$("#iFee").value, buy = +$("#iBuy").value, shift = +$("#iShift").value / 100;
  $("#oSell").textContent = eur(sell, 3); $("#oFee").textContent = eur(fee, 3); $("#oBuy").textContent = eur(buy, 3); $("#oShift").textContent = Math.round(shift * 100) + "%";
  const imp0 = SALDO.year_import, exp0 = SALDO.year_export;
  const moved = Math.min(exp0, imp0) * shift * 0.6;
  const imp = imp0 - moved, exp = exp0 - moved;
  const now = Math.max(0, imp0 - exp0) * buy, next = imp * buy - exp * (sell - fee);
  countTo($("#cNow"), now, (v) => eur(v, 0), 800); countTo($("#cNext"), next, (v) => eur(v, 0), 800);
  const mx = Math.max(now, next, 1);
  $("#bNow").style.width = (now / mx * 100) + "%"; $("#bNext").style.width = (next / mx * 100) + "%";
  const diff = next - now;
  $("#verdict").innerHTML = diff > 0
    ? `Zonder salderen betaal je ongeveer <b>${eur(diff, 0)} per jaar meer</b>. ${shift < .3 ? "Meer overdag verbruiken drukt dit direct omlaag." : "Door slim te schuiven houd je al een stuk over."}`
    : `Zonder salderen ben je ongeveer <b>${eur(-diff, 0)} per jaar goedkoper uit</b>. Mooi, je gebruikt je zon bijna volledig zelf.`;
  $("#saldoFacts").replaceChildren(
    statCard("sun", "Jaarlijkse opbrengst (geschat)", `${nf(0).format(SALDO.year_import + SALDO.year_export)} kWh`, "var(--solar)", "Verbruik uit net plus teruglevering"),
    statCard("bolt", "Teruglevering per jaar", `${nf(0).format(exp)} kWh`, "var(--export)", `Dat is nu ${eur(exp * buy, 0)} aan verrekening, straks ${eur(exp * (sell - fee), 0)}`),
    statCard("euro", "Meerkosten per jaar", eur(Math.max(0, diff), 0), "var(--import)", "Verschil tussen salderen en 2027"));
}
["iSell", "iFee", "iBuy", "iShift"].forEach((id) => $("#" + id).addEventListener("input", calcSaldo));

/* ---------- Instellingen ---------- */
let CFG = null;
async function loadCfg() { try { CFG = await api("/api/config"); } catch (e) {} }
function openSheet() {
  const f = $("#settings");
  for (const [k, v] of Object.entries(CFG || {})) { const i = f.elements[k]; if (!i) continue; if (i.type === "checkbox") i.checked = !!v; else i.value = v; }
  $("#saveMsg").textContent = ""; $("#sheet").hidden = false;
}
$("#gearBtn").addEventListener("click", openSheet);
$("#sheetClose").addEventListener("click", () => ($("#sheet").hidden = true));
$("#sheetBg").addEventListener("click", () => ($("#sheet").hidden = true));
addEventListener("keydown", (e) => { if (e.key === "Escape") $("#sheet").hidden = true; });
$("#settings").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, body = {};
  for (const i of f.elements) { if (!i.name) continue; body[i.name] = i.type === "checkbox" ? i.checked : i.type === "number" ? +i.value : i.value; }
  try {
    CFG = await api("/api/config", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    SALDO = null; $("#saveMsg").textContent = "Opgeslagen."; pollLive(); pollToday(); loadPanels(); loadTips();
    setTimeout(() => ($("#sheet").hidden = true), 700);
  } catch (err) { $("#saveMsg").textContent = "Opslaan lukte niet."; }
});

/* ---------- start ---------- */
(async function start() {
  $$("[data-i]").forEach((n) => (n.innerHTML = ICONS[n.dataset.i]));
  setThemeIcon();
  await loadCfg();
  $$("#v-now .reveal").forEach((n, i) => n.style.setProperty("--n", i));
  show((location.hash || "#now").slice(1));
  pollLive(); pollToday(); loadPanels(); loadTips();
  setInterval(pollLive, 5000); setInterval(pollToday, 30000); setInterval(loadPanels, 20000);
  let rt; addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => { const v = $(".view.on").id; if (v === "v-day") loadDay(); if (v === "v-history") loadHistory(); }, 250); });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { flowState.key = ""; });
})();
