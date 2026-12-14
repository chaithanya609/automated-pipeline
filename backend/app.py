import logging
import os
import sqlite3
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from flask import Flask, jsonify, request, send_file
from flask_cors import CORS
from werkzeug.exceptions import HTTPException

from config import Config
from database import (
    DatabaseError,
    create_website,
    delete_website,
    get_dashboard_statistics,
    get_history,
    get_website,
    get_website_by_url,
    init_db,
    list_websites,
    update_website,
)
from health_checker import (
    check_all_enabled_websites,
    check_website_by_id,
    validate_url,
)
from report_generator import generate_csv_report, generate_latest_report
from scheduler import (
    get_monitoring_status,
    init_scheduler,
    should_start_scheduler,
    start_monitoring,
    stop_monitoring,
    update_monitoring_interval,
)


def _configure_logging() -> None:
    logging.basicConfig(
        level=getattr(logging, Config.LOG_LEVEL, logging.INFO),
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )


def _sanitize_name(raw_name: Any) -> Optional[str]:
    if not isinstance(raw_name, str):
        return None
    cleaned = " ".join(raw_name.strip().split())
    return cleaned if cleaned else None


def create_app(
    db_path: Optional[str] = None,
    reports_dir: Optional[str] = None,
    testing: bool = False,
) -> Flask:
    _configure_logging()
    logger = logging.getLogger(__name__)

    app = Flask(__name__)
    app.config["TESTING"] = testing
    app.config["DB_PATH"] = db_path
    app.config["REPORTS_DIR"] = reports_dir

    CORS(
        app,
        resources={r"/api/*": {"origins": Config.CORS_ORIGINS}},
        supports_credentials=False,
    )

    init_db(db_path=db_path)

    if not testing:
        debug_mode = os.getenv("FLASK_DEBUG", "0") == "1"
        if should_start_scheduler(debug_mode):
            init_scheduler(start_if_enabled=True)

    def current_db() -> Optional[str]:
        return app.config.get("DB_PATH")

    def current_reports_dir() -> Optional[str]:
        return app.config.get("REPORTS_DIR")

    def _error_response(message: str, status_code: int):
        return jsonify({"error": message, "status": status_code}), status_code

    @app.errorhandler(DatabaseError)
    def handle_database_error(exc: DatabaseError):
        logger.error("Database error: %s", exc)
        return _error_response("A database error occurred while processing the request.", 500)

    @app.errorhandler(HTTPException)
    def handle_http_exception(exc: HTTPException):
        return _error_response(exc.description or "HTTP error", exc.code or 500)

    @app.errorhandler(Exception)
    def handle_unexpected_error(exc: Exception):
        logger.exception("Unhandled server exception: %s", exc)
        return _error_response("Internal server error.", 500)

    @app.route("/api/health", methods=["GET"])
    def health_probe():
        return jsonify(
            {
                "status": "ok",
                "service": "Automated Website Health Checker Backend",
                "timestamp": datetime.now(timezone.utc).isoformat(),
            }
        )

    @app.route("/api/websites", methods=["GET"])
    def api_get_websites():
        websites = list_websites(db_path=current_db())
        return jsonify({"websites": websites, "count": len(websites)})

    @app.route("/api/websites/<int:website_id>", methods=["GET"])
    def api_get_website(website_id: int):
        website = get_website(website_id, db_path=current_db())
        if not website:
            return _error_response("Website not found.", 404)
        return jsonify({"website": website})

    @app.route("/api/websites", methods=["POST"])
    def api_create_website():
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return _error_response("Invalid JSON request body.", 400)

        name = _sanitize_name(payload.get("name"))
        if not name:
            return _error_response("Website name is required.", 400)
        if len(name) > 100:
            return _error_response("Website name must be 100 characters or fewer.", 400)

        raw_url = payload.get("url")
        valid, url_or_err = validate_url(raw_url)
        if not valid:
            return _error_response(url_or_err, 400)

        db = current_db()
        if get_website_by_url(url_or_err, db_path=db):
            return _error_response("A website with this URL already exists.", 409)

        enabled = bool(payload.get("enabled", True))
        try:
            website = create_website(
                name=name, url=url_or_err, enabled=enabled, db_path=db
            )
        except sqlite3.IntegrityError:
            return _error_response("A website with this URL already exists.", 409)

        if payload.get("check_now", False):
            check_website_by_id(
                website, db_path=db, reports_dir=current_reports_dir()
            )
            website = get_website(website["id"], db_path=db) or website

        return jsonify({"website": website}), 201

    @app.route("/api/websites/<int:website_id>", methods=["PUT"])
    def api_update_website(website_id: int):
        db = current_db()
        existing = get_website(website_id, db_path=db)
        if not existing:
            return _error_response("Website not found.", 404)

        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return _error_response("Invalid JSON request body.", 400)

        next_name = existing["name"]
        if "name" in payload:
            sanitized = _sanitize_name(payload.get("name"))
            if not sanitized:
                return _error_response("Website name cannot be empty.", 400)
            if len(sanitized) > 100:
                return _error_response("Website name must be 100 characters or fewer.", 400)
            next_name = sanitized

        next_url = existing["url"]
        if "url" in payload:
            valid, url_or_err = validate_url(payload.get("url"))
            if not valid:
                return _error_response(url_or_err, 400)
            duplicate = get_website_by_url(url_or_err, db_path=db)
            if duplicate and duplicate["id"] != website_id:
                return _error_response("Another website with this URL already exists.", 409)
            next_url = url_or_err

        next_enabled = (
            bool(payload["enabled"])
            if "enabled" in payload
            else existing["enabled"]
        )

        try:
            updated = update_website(
                website_id,
                name=next_name,
                url=next_url,
                enabled=next_enabled,
                db_path=db,
            )
        except sqlite3.IntegrityError:
            return _error_response("Another website with this URL already exists.", 409)

        return jsonify({"website": updated})

    @app.route("/api/websites/<int:website_id>", methods=["DELETE"])
    def api_delete_website(website_id: int):
        db = current_db()
        deleted = delete_website(website_id, db_path=db)
        if not deleted:
            return _error_response("Website not found.", 404)
        generate_latest_report(reports_dir=current_reports_dir(), db_path=db)
        return jsonify({"deleted": True, "id": website_id})

    @app.route("/api/check/<int:website_id>", methods=["POST"])
    def api_check_single(website_id: int):
        db = current_db()
        website = get_website(website_id, db_path=db)
        if not website:
            return _error_response("Website not found.", 404)

        record = check_website_by_id(
            website, db_path=db, reports_dir=current_reports_dir()
        )
        updated_website = get_website(website_id, db_path=db)
        return jsonify({"check": record, "website": updated_website})

    @app.route("/api/check-all", methods=["POST"])
    def api_check_all():
        result = check_all_enabled_websites(
            db_path=current_db(), reports_dir=current_reports_dir()
        )
        return jsonify(result)

    @app.route("/api/history", methods=["GET"])
    def api_get_history():
        website_id = request.args.get("website_id", type=int)
        status = request.args.get("status", type=str)
        if status:
            status = status.upper()
            if status not in ("UP", "DOWN"):
                return _error_response("Status filter must be UP or DOWN.", 400)
        limit = request.args.get("limit", default=200, type=int)
        if limit < 1 or limit > 1000:
            return _error_response("Limit must be between 1 and 1000.", 400)

        history = get_history(
            website_id=website_id,
            status=status,
            limit=limit,
            db_path=current_db(),
        )
        return jsonify({"history": history, "count": len(history)})

    @app.route("/api/monitoring/start", methods=["POST"])
    def api_monitoring_start():
        payload = request.get_json(silent=True) or {}
        interval = payload.get("interval_seconds")
        if interval is not None:
            if not isinstance(interval, int) or interval < 10 or interval > 86400:
                return _error_response("interval_seconds must be an integer between 10 and 86400.", 400)
        status = start_monitoring(interval_seconds=interval, db_path=current_db())
        return jsonify(status)

    @app.route("/api/monitoring/stop", methods=["POST"])
    def api_monitoring_stop():
        status = stop_monitoring(db_path=current_db())
        return jsonify(status)

    @app.route("/api/monitoring/status", methods=["GET"])
    def api_monitoring_status():
        status = get_monitoring_status(db_path=current_db())
        return jsonify(status)

    @app.route("/api/monitoring/interval", methods=["PUT"])
    def api_monitoring_interval():
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict) or "interval_seconds" not in payload:
            return _error_response("interval_seconds is required.", 400)

        interval = payload.get("interval_seconds")
        if not isinstance(interval, int) or isinstance(interval, bool) or interval < 10 or interval > 86400:
            return _error_response("interval_seconds must be an integer between 10 and 86400.", 400)

        status = update_monitoring_interval(interval_seconds=interval, db_path=current_db())
        return jsonify(status)

    @app.route("/api/dashboard", methods=["GET"])
    def api_dashboard():
        stats: Dict[str, Any] = get_dashboard_statistics(db_path=current_db())
        return jsonify(stats)

    @app.route("/api/reports/download", methods=["GET"])
    def api_download_all_reports():
        report_path = generate_csv_report(
            website_id=None,
            reports_dir=current_reports_dir(),
            db_path=current_db(),
        )
        return send_file(
            str(report_path),
            mimetype="text/csv",
            as_attachment=True,
            download_name=report_path.name,
        )

    @app.route("/api/reports/download/<int:website_id>", methods=["GET"])
    def api_download_website_report(website_id: int):
        db = current_db()
        website = get_website(website_id, db_path=db)
        if not website:
            return _error_response("Website not found.", 404)

        report_path = generate_csv_report(
            website_id=website_id,
            reports_dir=current_reports_dir(),
            db_path=db,
        )
        return send_file(
            str(report_path),
            mimetype="text/csv",
            as_attachment=True,
            download_name=report_path.name,
        )

    return app


app = create_app()

if __name__ == "__main__":
    if Config.FLASK_ENV == "development":
        app.run(host=Config.HOST, port=Config.PORT, debug=True)
    else:
        from waitress import serve

        logging.getLogger(__name__).info(
            "Starting Waitress WSGI server on %s:%s", Config.HOST, Config.PORT
        )
        serve(app, host=Config.HOST, port=Config.PORT, threads=4)
