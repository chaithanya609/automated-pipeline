# Automated Website Health Checker — Backend API & DevOps Guide

Complete Python 3.14-compatible Flask REST backend, SQLite persistence layer, APScheduler background monitoring service, CSV report generator, Pytest suite, Docker container configuration, and 8-stage Windows Jenkins CI/CD pipeline.

---

## 1. Backend Directory Structure

```text
backend/
├── app.py
├── health_checker.py
├── database.py
├── scheduler.py
├── report_generator.py
├── config.py
├── requirements.txt
├── .env.example
├── Dockerfile
├── Jenkinsfile
├── pytest.ini
├── README.md
├── tests/
│   ├── test_api.py
│   ├── test_health_checker.py
│   └── test_database.py
├── instance/
│   └── .gitkeep
└── reports/
    └── .gitkeep
```

---

## 2. Python 3.14 Dependency Notes & Single-Process Scheduler Design

### Python 3.14 Compatibility
All dependencies in `requirements.txt` (`Flask==3.1.0`, `Flask-Cors==5.0.1`, `requests==2.32.3`, `APScheduler==3.11.0`, `waitress==3.0.2`, `python-dotenv==1.0.1`, `pytest==8.3.4`) are pure-Python packages with no native C-extension build step required, ensuring smooth installation on Python 3.11–3.14 under Windows 11 and Linux Docker containers.

### Single-Process Scheduler Deployment
- **Development**: When `FLASK_ENV=development` (`debug=True`), Flask's Werkzeug reloader spawns two processes. `scheduler.should_start_scheduler(debug_mode)` checks `WERKZEUG_RUN_MAIN == "true"` so APScheduler starts only once in the active worker process.
- **Production**: Use the single-process, multi-threaded **Waitress** WSGI server (`waitress-serve --host=0.0.0.0 --port=5000 --threads=4 app:app` or `python app.py` with `FLASK_ENV=production`). Multi-worker Gunicorn deployments are avoided because multiple worker processes would spawn duplicate APScheduler instances.

---

## 3. SQLite Schema & Availability Calculation

`database.py` automatically creates three tables in `instance/health_checker.db`:
- `websites`: `id`, `name`, `url`, `enabled`, `created_at`
- `health_checks`: `id`, `website_id` (FK → `websites.id` `ON DELETE CASCADE`), `status`, `status_code`, `response_time`, `error_message`, `checked_at`
- `monitoring_settings`: `id`, `monitoring_enabled`, `interval_seconds`, `updated_at`

### Availability Percentage Calculation (`GET /api/dashboard`)
```text
availability_percentage = round((count of UP records in health_checks / total records in health_checks) * 100, 2)
```
If no checks have been recorded yet (`total_checks == 0`), `availability_percentage` returns `0`.

---

## 4. Frontend Integration Contract (REST API)

A separately developed HTML/CSS/JavaScript frontend communicates with this backend on `http://localhost:5000` using standard browser `fetch()` requests with `Content-Type: application/json` (CORS enabled via `Flask-Cors` using `CORS_ORIGINS` in `.env`).

Example frontend call:
```javascript
const response = await fetch("http://localhost:5000/api/websites", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ name: "Example", url: "https://example.com" })
});
const data = await response.json();
```

### Endpoint Reference

#### Health Probe
- **GET** `/api/health`
- **Response (`200 OK`)**:
```json
{
  "status": "ok",
  "service": "Automated Website Health Checker Backend",
  "timestamp": "2026-12-14T12:00:00+00:00"
}
```

#### Website Management
1. **GET** `/api/websites`
   - **Response (`200 OK`)**:
     ```json
     {
       "websites": [
         {
           "id": 1,
           "name": "Python Official",
           "url": "https://www.python.org",
           "enabled": true,
           "created_at": "2026-12-14T12:00:00+00:00",
           "latest_status": "UP",
           "latest_status_code": 200,
           "latest_response_time": 124,
           "latest_error": null,
           "last_checked_at": "2026-12-14T12:05:00+00:00"
         }
       ],
       "count": 1
     }
     ```
2. **POST** `/api/websites`
   - **Request JSON**:
     ```json
     { "name": "Python Official", "url": "https://www.python.org", "enabled": true, "check_now": false }
     ```
   - **Response (`201 Created`)**: `{ "website": { ... } }`
   - **Errors**: `400` (missing name, invalid/disallowed URL), `409` (duplicate URL).
3. **GET** `/api/websites/<id>`
   - **Response (`200 OK`)**: `{ "website": { ... } }`
   - **Errors**: `404` (website not found).
4. **PUT** `/api/websites/<id>`
   - **Request JSON**: `{ "name": "Updated Name", "url": "https://www.python.org", "enabled": false }`
   - **Response (`200 OK`)**: `{ "website": { ... } }`
   - **Errors**: `400` (invalid input/URL), `404` (not found), `409` (duplicate URL).
5. **DELETE** `/api/websites/<id>`
   - **Response (`200 OK`)**: `{ "deleted": true, "id": 1 }`
   - **Errors**: `404` (website not found).

#### Health Checking & History
6. **POST** `/api/check/<id>`
   - **Response (`200 OK`)**:
     ```json
     {
       "check": {
         "id": 10,
         "website_id": 1,
         "website_name": "Python Official",
         "website_url": "https://www.python.org",
         "status": "UP",
         "status_code": 200,
         "response_time": 118,
         "error_message": null,
         "checked_at": "2026-12-14T12:05:00+00:00"
       },
       "website": { ... }
     }
     ```
   - **Errors**: `404` (website not found).
7. **POST** `/api/check-all`
   - **Response (`200 OK`)**:
     ```json
     {
       "checked": 1,
       "skipped": false,
       "results": [ ... ],
       "report_path": "reports/health_report_latest.csv"
     }
     ```
8. **GET** `/api/history?website_id=1&status=UP&limit=200`
   - **Response (`200 OK`)**: `{ "history": [ ... ], "count": 1 }`
   - **Errors**: `400` (invalid `status` or `limit`).

#### Automated Monitoring Scheduler
9. **POST** `/api/monitoring/start`
   - **Request JSON (optional)**: `{ "interval_seconds": 300 }`
   - **Response (`200 OK`)**:
     ```json
     {
       "monitoring_enabled": true,
       "interval_seconds": 300,
       "updated_at": "2026-12-14T12:00:00+00:00",
       "scheduler_running": true,
       "next_run_at": "2026-12-14T12:05:00+00:00",
       "is_checking_now": false
     }
     ```
10. **POST** `/api/monitoring/stop`
    - **Response (`200 OK`)**: `{ "monitoring_enabled": false, ... }`
11. **GET** `/api/monitoring/status`
    - **Response (`200 OK`)**: `{ "monitoring_enabled": true, "interval_seconds": 300, ... }`
12. **PUT** `/api/monitoring/interval`
    - **Request JSON**: `{ "interval_seconds": 120 }`
    - **Response (`200 OK`)**: `{ "monitoring_enabled": true, "interval_seconds": 120, ... }`
    - **Errors**: `400` (`interval_seconds` missing or outside `10..86400`).

#### Dashboard & Reports
13. **GET** `/api/dashboard`
    - **Response (`200 OK`)**:
      ```json
      {
        "total_websites": 2,
        "websites_up": 1,
        "websites_down": 1,
        "average_response_time": 150.0,
        "availability_percentage": 50.0,
        "monitoring_enabled": true
      }
      ```
14. **GET** `/api/reports/download`
    - **Response (`200 OK`)**: `text/csv` downloadable file covering all websites.
15. **GET** `/api/reports/download/<id>`
    - **Response (`200 OK`)**: `text/csv` downloadable file for a single website.
    - **Errors**: `404` (website not found).

---

## 5. Windows 11 CMD Setup & Execution Instructions

Run all commands below inside the `backend\` directory:

```cmd
cd backend
```

1. **Create virtual environment**:
```cmd
python -m venv .venv
```

2. **Activate virtual environment**:
```cmd
.venv\Scripts\activate.bat
```

3. **Install dependencies**:
```cmd
python -m pip install --upgrade pip
pip install -r requirements.txt
```

4. **Create `.env` from template** (optional):
```cmd
copy .env.example .env
```

5. **Initialize SQLite database**:
```cmd
python -c "from database import init_db; init_db()"
```

6. **Run automated tests (Pytest)**:
```cmd
pytest -v
```

7. **Start backend server (Waitress on port 5000)**:
```cmd
python app.py
```

8. **Build Docker image**:
```cmd
docker build -t website-health-checker-backend:latest .
```

9. **Run Docker container with persistent volumes**:
```cmd
docker run -d --name health-checker-backend -p 5000:5000 -v "%cd%\instance:/app/instance" -v "%cd%\reports:/app/reports" website-health-checker-backend:latest
```

10. **Stop and remove Docker container**:
```cmd
docker stop health-checker-backend
docker rm health-checker-backend
```
