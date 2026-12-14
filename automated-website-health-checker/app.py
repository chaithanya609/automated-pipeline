import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from dotenv import load_dotenv
from flask import Flask, jsonify, render_template, request, send_file

from database import (
    BASE_DIR,
    create_website,
    delete_website,
    export_csv_report,
    get_history,
    get_monitoring_settings,
    get_website,
    get_website_by_url,
    init_db,
    list_websites,
    update_website,
)
from health_checker import (
    REPORTS_DIR,
    check_all_websites,
    check_single_website,
    generate_latest_report,
    validate_and_normalize_url,
)
from scheduler import (
    get_scheduler_status,
    init_scheduler,
    should_start_scheduler_in_current_process,
    start_monitoring,
    stop_monitoring,
    update_scheduler_settings,
)

load_dotenv()


def _build_recent_activity(db_path: Optional[str] = None) -> List[Dict[str, Any]]:
    checks = list(reversed(get_history(limit=500, db_path=db_path)))
    prev_status: Dict[int, str] = {}
    events: List[Dict[str, Any]] = []

    for row in checks:
        wid = row["website_id"]
        prev = prev_status.get(wid)
        event_type = "CHECK"
        if row["health_status"] == "DOWN" and prev != "DOWN":
            event_type = "FAILURE"
        elif row["health_status"] == "UP" and prev == "DOWN":
            event_type = "RECOVERY"

        prev_status[wid] = row["health_status"]
        events.append({**row, "event_type": event_type})

    events.reverse()
    return events[:25]


def create_app(db_path: Optional[str] = None, testing: bool = False) -> Flask:
    app = Flask(
        __name__,
        template_folder=str(BASE_DIR / "templates"),
        static_folder=str(BASE_DIR / "static"),
    )
    app.config["TESTING"] = testing
    app.config["DB_PATH"] = db_path

    init_db(db_path=db_path, seed_defaults=not testing)

    if not testing:
        debug_mode = os.getenv("FLASK_DEBUG", "0") == "1"
        if should_start_scheduler_in_current_process(debug_mode):
            init_scheduler(start_if_enabled=True)

    def current_db() -> Optional[str]:
        return app.config.get("DB_PATH")

    @app.route("/")
    def index():
        return render_template("index.html")

    @app.route("/api/health", methods=["GET"])
    def api_health():
        return jsonify(
            {
                "status": "ok",
                "service": "Automated Website Health Checker",
                "timestamp": datetime.now(timezone.utc).isoformat(),
            }
        )

    @app.route("/api/dashboard", methods=["GET"])
    def api_dashboard():
        db = current_db()
        websites = list_websites(db_path=db)
        total = len(websites)
        enabled_count = sum(1 for w in websites if w["enabled"])
        up_count = sum(1 for w in websites if w["current_status"] == "UP")
        down_count = sum(1 for w in websites if w["current_status"] == "DOWN")
        pending_count = sum(1 for w in websites if w["current_status"] == "PENDING")

        response_times = [
            w["last_response_time_ms"]
            for w in websites
            if isinstance(w["last_response_time_ms"], int) and w["last_response_time_ms"] > 0
        ]
        avg_rt = round(sum(response_times) / len(response_times)) if response_times else 0
        checked_total = up_count + down_count
        availability_pct = round((up_count / checked_total) * 100, 1) if checked_total > 0 else 0.0

        history_series = list(reversed(get_history(limit=120, db_path=db)))
        monitoring = (
            get_monitoring_settings(db_path=db) if testing else get_scheduler_status()
        )

        return jsonify(
            {
                "summary": {
                    "total_websites": total,
                    "enabled_websites": enabled_count,
                    "websites_up": up_count,
                    "websites_down": down_count,
                    "websites_pending": pending_count,
                    "average_response_time_ms": avg_rt,
                    "overall_availability_pct": availability_pct,
                },
                "websites": websites,
                "recent_activity": _build_recent_activity(db_path=db),
                "history_series": history_series,
                "monitoring": monitoring,
            }
        )

    @app.route("/api/websites", methods=["GET"])
    def api_list_websites():
        return jsonify({"websites": list_websites(db_path=current_db())})

    @app.route("/api/websites", methods=["POST"])
    def api_create_website():
        db = current_db()
        payload = request.get_json(silent=True) or {}
        name = str(payload.get("name", "")).strip()
        raw_url = str(payload.get("url", "")).strip()
        enabled = bool(payload.get("enabled", True))
        check_now = payload.get("check_now", True) is not False

        if not name:
            return jsonify({"error": "Website name is required."}), 400
        if len(name) > 100:
            return jsonify({"error": "Website name must be 100 characters or fewer."}), 400

        valid, result = validate_and_normalize_url(raw_url)
        if not valid:
            return jsonify({"error": result}), 400

        if get_website_by_url(result, db_path=db):
            return jsonify({"error": "A website with this URL already exists."}), 409

        website = create_website(name=name, url=result, enabled=enabled, db_path=db)
        if enabled and check_now:
            check_single_website(website["id"], db_path=db)
            website = get_website(website["id"], db_path=db) or website

        return jsonify({"website": website}), 201

    @app.route("/api/websites/<int:website_id>", methods=["PUT"])
    def api_update_website(website_id: int):
        db = current_db()
        existing = get_website(website_id, db_path=db)
        if not existing:
            return jsonify({"error": "Website not found."}), 404

        payload = request.get_json(silent=True) or {}
        next_name = existing["name"]
        if "name" in payload:
            next_name = str(payload["name"]).strip()
            if not next_name:
                return jsonify({"error": "Website name cannot be empty."}), 400

        next_url = existing["url"]
        if "url" in payload:
            valid, result = validate_and_normalize_url(str(payload["url"]))
            if not valid:
                return jsonify({"error": result}), 400
            duplicate = get_website_by_url(result, db_path=db)
            if duplicate and duplicate["id"] != website_id:
                return jsonify({"error": "Another website with this URL already exists."}), 409
            next_url = result

        next_enabled = bool(payload["enabled"]) if "enabled" in payload else existing["enabled"]
        updated = update_website(
            website_id,
            name=next_name,
            url=next_url,
            enabled=next_enabled,
            db_path=db,
        )
        return jsonify({"website": updated})

    @app.route("/api/websites/<int:website_id>", methods=["DELETE"])
    def api_delete_website(website_id: int):
        db = current_db()
        deleted = delete_website(website_id, db_path=db)
        if not deleted:
            return jsonify({"error": "Website not found."}), 404
        generate_latest_report(db_path=db)
        return jsonify({"deleted": True, "id": website_id})

    @app.route("/api/check/<int:website_id>", methods=["POST"])
    def api_check_single(website_id: int):
        db = current_db()
        website = get_website(website_id, db_path=db)
        if not website:
            return jsonify({"error": "Website not found."}), 404

        record = check_single_website(website_id, db_path=db)
        updated = get_website(website_id, db_path=db)
        return jsonify({"check": record, "website": updated})

    @app.route("/api/check-all", methods=["POST"])
    def api_check_all():
        summary = check_all_websites(include_disabled=False, db_path=current_db())
        return jsonify(summary)

    @app.route("/api/history", methods=["GET"])
    def api_history():
        website_id = request.args.get("website_id", type=int)
        status = request.args.get("status", type=str)
        if status:
            status = status.upper()
        limit = request.args.get("limit", default=200, type=int)
        history = get_history(
            website_id=website_id,
            status=status,
            limit=limit,
            db_path=current_db(),
        )
        return jsonify({"history": history})

    @app.route("/api/reports/download", methods=["GET"])
    def api_download_report():
        db = current_db()
        website_id = request.args.get("website_id", type=int)
        stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
        filename = (
            f"website_{website_id}_health_report_{stamp}.csv"
            if website_id
            else f"website_health_report_{stamp}.csv"
        )
        REPORTS_DIR.mkdir(parents=True, exist_ok=True)
        report_path = Path(REPORTS_DIR) / filename
        export_csv_report(str(report_path), website_id=website_id, db_path=db)
        return send_file(
            str(report_path),
            mimetype="text/csv",
            as_attachment=True,
            download_name=filename,
        )

    @app.route("/api/monitoring/start", methods=["POST"])
    def api_start_monitoring():
        payload = request.get_json(silent=True) or {}
        interval = payload.get("interval_minutes")
        timeout = payload.get("timeout_seconds")
        status = start_monitoring(interval_minutes=interval, timeout_seconds=timeout)
        return jsonify({"monitoring": status})

    @app.route("/api/monitoring/stop", methods=["POST"])
    def api_stop_monitoring():
        status = stop_monitoring()
        return jsonify({"monitoring": status})

    @app.route("/api/monitoring/settings", methods=["PUT"])
    def api_update_settings():
        payload = request.get_json(silent=True) or {}
        interval = payload.get("interval_minutes")
        timeout = payload.get("timeout_seconds")
        status = update_scheduler_settings(interval_minutes=interval, timeout_seconds=timeout)
        return jsonify({"monitoring": status})

    return app


app = create_app()

if __name__ == "__main__":
    port = int(os.getenv("PORT", "5000"))
    host = os.getenv("HOST", "0.0.0.0")
    if os.getenv("FLASK_ENV") == "development":
        app.run(host=host, port=port, debug=True)
    else:
        from waitress import serve

        print(f"Serving Automated Website Health Checker via Waitress on http://{host}:{port}")
        serve(app, host=host, port=port)
