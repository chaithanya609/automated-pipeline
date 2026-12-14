import argparse
import os
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

import requests

from database import (
    BASE_DIR,
    export_csv_report,
    get_monitoring_settings,
    get_website,
    init_db,
    list_websites,
    record_health_check,
    update_monitoring_settings,
    utc_now_iso,
)

DEFAULT_TIMEOUT_SECONDS = int(os.getenv("REQUEST_TIMEOUT_SECONDS", "10"))
REPORTS_DIR = Path(os.getenv("REPORTS_DIR", str(BASE_DIR / "reports")))

_check_lock = threading.Lock()


def validate_and_normalize_url(raw_url: str) -> Tuple[bool, str]:
    """Validate and normalize an HTTP/HTTPS website URL."""
    trimmed = (raw_url or "").strip()
    if not trimmed:
        return False, "Website URL is required."

    parsed = urlparse(trimmed)
    if parsed.scheme.lower() not in ("http", "https"):
        return False, "URL must start with http:// or https://."
    if not parsed.netloc:
        return False, "URL must include a valid domain or host."

    normalized = parsed._replace(scheme=parsed.scheme.lower()).geturl()
    if parsed.path == "/" and not trimmed.endswith("/") and not parsed.query and not parsed.fragment:
        normalized = normalized.rstrip("/")
    return True, normalized


def perform_http_check(url: str, timeout: int = DEFAULT_TIMEOUT_SECONDS) -> Dict[str, Any]:
    """Send an HTTP GET request to a URL and classify health status."""
    start = time.perf_counter()
    http_status_code: Optional[int] = None
    health_status = "DOWN"
    error_message: Optional[str] = None

    headers = {
        "User-Agent": "Automated-Website-Health-Checker/1.0",
        "Accept": "text/html,application/json,*/*;q=0.8",
    }

    try:
        response = requests.get(
            url,
            timeout=timeout,
            allow_redirects=True,
            headers=headers,
        )
        http_status_code = int(response.status_code)
        if 200 <= http_status_code <= 399:
            health_status = "UP"
        else:
            health_status = "DOWN"
            reason = getattr(response, "reason", "") or "HTTP Error"
            error_message = f"HTTP {http_status_code} {reason}".strip()
    except requests.exceptions.Timeout:
        health_status = "DOWN"
        error_message = f"Request timed out after {timeout}s"
    except requests.exceptions.ConnectionError as exc:
        health_status = "DOWN"
        error_message = f"Connection error: {exc}"
    except requests.exceptions.RequestException as exc:
        health_status = "DOWN"
        error_message = f"Request failed: {exc}"
    except Exception as exc:
        health_status = "DOWN"
        error_message = f"Unexpected error: {exc}"

    elapsed_ms = max(1, int(round((time.perf_counter() - start) * 1000)))
    return {
        "url": url,
        "http_status_code": http_status_code,
        "health_status": health_status,
        "response_time_ms": elapsed_ms,
        "error_message": error_message,
        "checked_at": utc_now_iso(),
    }


def generate_latest_report(db_path: Optional[str] = None) -> str:
    """Write the latest consolidated CSV health report into the reports directory."""
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    report_file = REPORTS_DIR / "health_report_latest.csv"
    return export_csv_report(str(report_file), db_path=db_path)


def check_single_website(
    website_id: int,
    timeout: Optional[int] = None,
    db_path: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """Check one configured website by ID, persist result in SQLite, and update CSV report."""
    website = get_website(website_id, db_path=db_path)
    if not website:
        return None

    settings = get_monitoring_settings(db_path=db_path)
    effective_timeout = timeout or settings["timeout_seconds"] or DEFAULT_TIMEOUT_SECONDS
    probe = perform_http_check(website["url"], timeout=effective_timeout)

    record = record_health_check(
        website_id=website["id"],
        website_name=website["name"],
        website_url=website["url"],
        http_status_code=probe["http_status_code"],
        health_status=probe["health_status"],
        response_time_ms=probe["response_time_ms"],
        error_message=probe["error_message"],
        checked_at=probe["checked_at"],
        db_path=db_path,
    )
    generate_latest_report(db_path=db_path)
    return record


def check_all_websites(
    include_disabled: bool = False,
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    """Check all enabled websites sequentially with exception isolation and overlap protection."""
    acquired = _check_lock.acquire(blocking=False)
    if not acquired:
        return {"checked": 0, "skipped": True, "results": []}

    try:
        settings = get_monitoring_settings(db_path=db_path)
        timeout = settings["timeout_seconds"] or DEFAULT_TIMEOUT_SECONDS
        websites = list_websites(enabled_only=not include_disabled, db_path=db_path)
        results: List[Dict[str, Any]] = []

        for site in websites:
            try:
                probe = perform_http_check(site["url"], timeout=timeout)
                record = record_health_check(
                    website_id=site["id"],
                    website_name=site["name"],
                    website_url=site["url"],
                    http_status_code=probe["http_status_code"],
                    health_status=probe["health_status"],
                    response_time_ms=probe["response_time_ms"],
                    error_message=probe["error_message"],
                    checked_at=probe["checked_at"],
                    db_path=db_path,
                )
                results.append(record)
            except Exception as exc:
                # Isolate failures so one website cannot halt the batch
                record = record_health_check(
                    website_id=site["id"],
                    website_name=site["name"],
                    website_url=site["url"],
                    http_status_code=None,
                    health_status="DOWN",
                    response_time_ms=1,
                    error_message=f"Engine error: {exc}",
                    db_path=db_path,
                )
                results.append(record)

        update_monitoring_settings(last_run_at=utc_now_iso(), db_path=db_path)
        report_path = generate_latest_report(db_path=db_path)
        return {
            "checked": len(results),
            "skipped": False,
            "results": results,
            "report_path": report_path,
        }
    finally:
        _check_lock.release()


def is_check_in_progress() -> bool:
    return _check_lock.locked()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Automated Website Health Checker CLI")
    parser.add_argument(
        "--run-once",
        action="store_true",
        help="Initialize database, check all enabled websites once, and generate CSV report.",
    )
    args = parser.parse_args()
    if args.run_once:
        init_db(seed_defaults=True)
        summary = check_all_websites(include_disabled=False)
        print(
            f"Checked {summary['checked']} websites. Report generated at: {summary.get('report_path')}"
        )
