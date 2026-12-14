FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=5000 \
    FLASK_ENV=production \
    DATABASE_PATH=/app/instance/health_checker.db \
    REPORTS_DIR=/app/reports

WORKDIR /app

COPY automated-website-health-checker/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY automated-website-health-checker/ .

RUN mkdir -p /app/instance /app/reports

EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:5000/api/health')" || exit 1

CMD ["waitress-serve", "--host=0.0.0.0", "--port=5000", "--threads=4", "app:app"]
