# Automated Website Health Checker Using DevOps Automation

## 1. Project Introduction

**Automated Website Health Checker** is an industry-style DevOps monitoring platform that continuously verifies the availability, HTTP status codes, and response latency of multiple target websites. It pairs a Python/Flask backend, SQLite historical database, APScheduler background engine, and Bootstrap 5 + Chart.js dashboard with Docker containerization, GitHub source control, and an automated 8-stage Jenkins CI/CD pipeline.

---

## 2. Problem Statement

Engineering and operations teams manage multiple web services, APIs, and microservices simultaneously. Manually checking each URL in a browser is slow, error-prone, and fails to detect intermittent outages or latency spikes. Teams need a unified, automated system that probes targets continuously, records historical incidents in a persistent database, exports audit reports, and integrates cleanly into CI/CD pipelines.

---

## 3. Project Objectives

- Continuously detect whether configured websites are **UP** (`HTTP 200–399`) or **DOWN** (`HTTP 400–599`, timeout, DNS failure, or connection error).
- Measure HTTP response time in milliseconds for every check.
- Persist website configurations, check history, and scheduler settings in **SQLite**.
- Provide a clean, responsive DevOps dashboard with overview KPIs, live table controls, 4 Chart.js graphs, and an activity log.
- Support background scheduled checks (default every 5 minutes) with start/stop and overlap protection.
- Export downloadable CSV health reports (full or per-website).
- Containerize the application with **Docker** and automate testing, building, execution, and report archiving in **Jenkins**.

---

## 4. Technologies Used

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend** | HTML5, CSS3, JavaScript, Bootstrap 5, Chart.js | Responsive monitoring dashboard and live charts |
| **Backend** | Python 3, Flask 3.1, Requests, APScheduler, Waitress | REST APIs, HTTP probing engine, background scheduler, WSGI server |
| **Database** | SQLite (`sqlite3`) | Persistent storage for websites, history, and settings |
| **Testing** | Pytest, `unittest.mock` | Automated unit and Flask API integration tests |
| **Containerization** | Docker, Docker Compose | Portable runtime with persistent volume mounts |
| **CI/CD & SCM** | Git, GitHub, Jenkins (`Jenkinsfile`) | Automated build, test, container verification, and report archiving |

---

## 5. Architecture Diagram

```text
+-----------------------------------------------------------------------+
|                        DEVOPS CI/CD WORKFLOW                          |
|  Developer (VS Code) ---> GitHub Repo ---> Webhook ---> Jenkins Agent |
|                                                           |           |
|  [Archived CSV Reports] <--- [Docker Build & Run] <--- [Pytest Suite] |
+-----------------------------------------------------------------------+
                                    |
                                    v
+-----------------------------------------------------------------------+
|                   DOCKER CONTAINER / LOCAL RUNTIME                    |
|                                                                       |
|  +--------------------------+        +-----------------------------+  |
|  |   Bootstrap 5 + Chart.js | <----> |   Flask + Waitress (REST)   |  |
|  |   Monitoring Dashboard   |  HTTP  |   /api/websites, /dashboard |  |
|  +--------------------------+        +--------------+--------------+  |
|                                                     |                 |
|                                      +--------------v--------------+  |
|  +--------------------------+        |    Health Checking Engine   |  |
|  |  APScheduler Background  | -----> |   requests.get() + Timer    |  |
|  |  Interval Job (5 min)    |        +--------------+--------------+  |
|  +--------------------------+                       |                 |
|                                                     v                 |
|                                      +-----------------------------+  |
|                                      |  SQLite DB & CSV Reports    |  |
|                                      |  instance/  &  reports/     |  |
|                                      +-----------------------------+  |
+-----------------------------------------------------------------------+
```

---

## 6. Complete Workflow

1. **Configuration**: Users add, edit, enable/disable, or delete websites via the dashboard UI or REST API (`POST /api/websites`). URLs are validated and deduplicated before saving to SQLite.
2. **Probing**: Either manually (`Check` / `Check All`) or automatically via `APScheduler`, `health_checker.py` sends an HTTP `GET` request with a configurable timeout (default `10s`).
3. **Classification**:
   - `HTTP 200–399` → **UP**
   - `HTTP 400–599`, `Timeout`, `ConnectionError`, or DNS failure → **DOWN**
4. **Persistence**: Every check appends a timestamped row to `health_checks` and updates the latest status on `websites`.
5. **Visualization & Export**: The dashboard polls `/api/dashboard` to update KPIs, tables, Chart.js graphs, and recent activity. Users can download CSV reports at any time via `/api/reports/download`.
6. **CI/CD Automation**: Pushing code to GitHub triggers Jenkins via webhook to install dependencies, run `pytest`, build the Docker image, verify `/api/health`, run `health_checker.py --run-once`, and archive generated CSV reports.

---

## 7. Project Directory Structure

```text
automated-website-health-checker/
├── app.py
├── health_checker.py
├── scheduler.py
├── database.py
├── requirements.txt
├── Dockerfile
├── docker-compose.yml
├── Jenkinsfile
├── pytest.ini
├── .env.example
├── .gitignore
├── README.md
├── tests/
│   ├── test_health_checker.py
│   ├── test_api.py
│   └── test_database.py
├── templates/
│   └── index.html
├── static/
│   ├── css/
│   │   └── style.css
│   ├── js/
│   │   └── dashboard.js
│   └── assets/
├── reports/
└── instance/
```

---

## 8. Installation Instructions for Windows 11

Prerequisites installed on Windows 11:
- **Python 3.14** (ensure **"Add python.exe to PATH"** is checked during setup)
- **Git for Windows**
- **Docker Desktop** (running with WSL 2 backend)
- **Jenkins** (Windows LTS installer running on `http://localhost:8080`)
- **VS Code**

Verify installations in Windows Command Prompt (**CMD**):

```cmd
python --version
git --version
docker --version
```

> **Python 3.14 Compatibility Note**: All packages in `requirements.txt` (`Flask==3.1.0`, `requests==2.32.3`, `APScheduler==3.11.0`, `waitress==3.0.2`, `python-dotenv==1.0.1`, `pytest==8.3.4`) are pure Python packages with zero native C-extension build dependencies, ensuring clean installation on Python 3.11–3.14 on Windows 11 without requiring Visual C++ Build Tools.

---

## 9. Python Virtual Environment Setup

Open **CMD** and navigate into the project folder:

```cmd
cd C:\path\to\automated-website-health-checker
```

Create and activate the virtual environment (executed inside `automated-website-health-checker\`):

```cmd
python -m venv .venv
.venv\Scripts\activate.bat
```

---

## 10. Dependency Installation

With `.venv` active inside `automated-website-health-checker\`:

```cmd
python -m pip install --upgrade pip
pip install -r requirements.txt
```

Copy `.env.example` to `.env` (optional, defaults work out of the box):

```cmd
copy .env.example .env
```

---

## 11. Local Application Execution

Executed inside `automated-website-health-checker\` with `.venv` active:

```cmd
python app.py
```

Waitress serves the production-ready Flask application at:

- Dashboard UI: `http://localhost:5000`
- Health API: `http://localhost:5000/api/health`

To run Flask in development reload mode instead:

```cmd
set FLASK_ENV=development
python app.py
```

---

## 12. Docker Build and Run Instructions

Ensure **Docker Desktop** is running, then run these commands inside `automated-website-health-checker\`:

1. **Build Docker Image**:
```cmd
docker build -t automated-website-health-checker:latest .
```

2. **Run Docker Container with Persistent Volumes** (keeps SQLite DB and CSV reports on host):
```cmd
docker run -d --name website-health-checker -p 5000:5000 -v "%cd%\instance:/app/instance" -v "%cd%\reports:/app/reports" automated-website-health-checker:latest
```

3. **View Container Logs**:
```cmd
docker logs -f website-health-checker
```

4. **Run One-Shot CLI Check Inside Container**:
```cmd
docker exec website-health-checker python health_checker.py --run-once
```

5. **Stop Container**:
```cmd
docker stop website-health-checker
```

6. **Remove Container**:
```cmd
docker rm website-health-checker
```

Or use **Docker Compose** inside `automated-website-health-checker\`:
```cmd
docker compose up -d --build
docker compose down
```

---

## 13. GitHub Upload Instructions

Executed inside `automated-website-health-checker\`:

```cmd
git init
git add .
git commit -m "Initial commit: Automated Website Health Checker"
git branch -M main
git remote add origin https://github.com/<your-username>/automated-website-health-checker.git
git push -u origin main
```

---

## 14. Jenkins Configuration

1. Open Jenkins at `http://localhost:8080` and sign in.
2. Ensure **Git**, **Pipeline**, and **JUnit** plugins are installed (`Manage Jenkins` → `Plugins`).
3. Click **New Item** → Enter name `automated-website-health-checker` → Select **Pipeline** → **OK**.
4. Under **Pipeline** section:
   - **Definition**: `Pipeline script from SCM`
   - **SCM**: `Git`
   - **Repository URL**: `https://github.com/<your-username>/automated-website-health-checker.git`
   - **Branch Specifier**: `*/main`
   - **Script Path**: `Jenkinsfile`
5. Click **Save**, then click **Build Now** to verify all 8 stages.

### Periodic Monitoring Through Jenkins
To run Jenkins as an external periodic monitor (in addition to the in-app APScheduler), enable the `triggers` block in `Jenkinsfile`:
```groovy
triggers {
    cron('H/15 * * * *')
}
```
Or enable **Build periodically** (`H/5 * * * *`) in the Jenkins job configuration under **Build Triggers**.

---

## 15. GitHub Webhook Configuration

1. In Jenkins job settings → **Build Triggers** → Check **GitHub hook trigger for GITScm polling** → **Save**.
2. Expose your local Jenkins port if testing from public GitHub (e.g., `ngrok http 8080` on Windows).
3. On GitHub → Open your repository → **Settings** → **Webhooks** → **Add webhook**:
   - **Payload URL**: `https://<your-jenkins-host>/github-webhook/`
   - **Content type**: `application/json`
   - **Events**: `Just the push event`
4. Click **Add webhook**. Any `git push` to `main` will now trigger the Jenkins pipeline automatically.

---

## 16. Testing Instructions

Executed inside `automated-website-health-checker\` with `.venv` active:

```cmd
pytest -v
```

All tests mock `requests.get` so they execute deterministically offline in under 2 seconds, validating:
- HTTP 200 and 301 (`UP`)
- HTTP 404 and 500 (`DOWN`)
- `ConnectionError` and `Timeout` handling
- Invalid URL rejection and duplicate prevention
- SQLite table creation and cascading deletes
- Flask API endpoints and CSV report generation

---

## 17. Expected Outputs

- **Pytest**: `12 passed` (all mocked unit & API tests green).
- **Dashboard (`http://localhost:5000`)**: Overview cards populated from SQLite, green `UP` and red `DOWN` indicators in the monitoring table, 4 live Chart.js charts, and recent activity feed.
- **CSV Export**: Clicking **Download CSV** downloads `website_health_report_<timestamp>.csv` containing Check ID, Website Name, URL, Status, HTTP Code, Response Time (ms), Error Message, and UTC timestamp.
- **Jenkins**: All 8 stages green in Stage View, with `reports/health_report_latest.csv` and `reports/junit-results.xml` archived under Build Artifacts.

---

## 18. Troubleshooting Guide

| Symptom | Cause | Resolution |
| :--- | :--- | :--- |
| `python` not recognized in CMD | Python not added to Windows PATH | Re-run Python installer with **Add python.exe to PATH** enabled |
| Port `5000` already in use | Another process using port 5000 | Run `set PORT=5050 && python app.py` or map `-p 5050:5000` in Docker |
| Docker `curl` check fails in Jenkins | Container still initializing | Increase `timeout /t 5` to `timeout /t 10` in `Jenkinsfile` |
| Duplicate scheduler ticks | Running Flask reloader without guard | Solved via `should_start_scheduler_in_current_process()` in `scheduler.py` |
| SQLite database locked | Concurrent writes without WAL | Solved via `PRAGMA journal_mode = WAL` and `timeout=30` in `database.py` |

---

## 19. Future Enhancements

- Email, Slack, or Microsoft Teams webhook alerts on state transitions (`UP` → `DOWN`).
- SSL/TLS certificate expiration date monitoring.
- Multi-region probe agents with comparative latency maps.
- Role-based authentication for multi-team DevOps organizations.
