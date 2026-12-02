FROM python:3.13-slim
ENV TZ=Europe/Amsterdam FLUX_DATA=/data FLUX_PORT=8096 PYTHONUNBUFFERED=1
WORKDIR /srv
COPY server.py VERSIE ./
COPY static ./static
EXPOSE 8096
HEALTHCHECK --interval=60s --timeout=5s CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8096/api/live')"
CMD ["python", "server.py"]
