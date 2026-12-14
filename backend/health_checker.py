import argparse
import ipaddress
import logging
import threading
import time
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urljoin, urlparse

import requests

from config import Config
from database import init_db, list_websites, record_health_check, utc_now_iso
from report_generator import generate_latest_report

logger = logging.getLogger(__name__)
_check_all_lock = threading.Lock()

BLOCKED_HOSTNAMES = {
    "localhost",
    "localhost.localdomain",
    "ip6-localhost",
    "ip6-loopback",
    "metadata.google.internal",
    "metadata",
}


def _is_disallowed_ip(hostname: str) -> bool:
    """Return True if hostname is an IP literal in a private, loopback, or link-local range."""
    cleaned = hostname.strip("[]")
    try:
        ip_obj = ipaddress.ip_address(cleaned)
    except ValueError:
        return False
    return (
        ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_reserved
        or ip_obj.is_unspecified
    )


def validate_url(raw_url: str, allow_private: Optional[bool] = None) -> Tuple[bool, str]:
    """Validate and normalize an HTTP/HTTPS URL, preventing local file or internal host access."""
    if not isinstance(raw_url, str):
        return False, "Website URL must be a string."

    trimmed = raw_url.strip()
    if not trimmed:
        return False, "Website URL is required."

    if any(ch in trimmed for ch in ("\r", "\n", "\t", "\x00")):
        return False, "Website URL contains invalid control characters."

    if len(trimmed) > 2048:
        return False, "Website URL exceeds maximum length of 2048 characters."

    parsed = urlparse(trimmed)
    scheme = parsed.scheme.lower()
    if scheme not in ("http", "https"):
        return False, "Only http:// and https:// URLs are permitted."

    if not parsed.netloc or not parsed.hostname:
        return False, "Website URL must include a valid hostname."

    if parsed.username or parsed.password:
        return False, "Embedded credentials in URLs are not permitted."

    hostname = parsed.hostname.lower().rstrip(".")
    private_allowed = (
        Config.ALLOW_PRIVATE_NETWORKS if allow_private is None else allow_private
    )
    if not private_allowed:
        if (
            hostname in BLOCKED_HOSTNAMES
            or hostname.endswith(".localhost")
            or hostname.endswith(".local")
            or hostname.endswith(".internal")
            or _is_disallowed_ip(hostname)
        ):
            return False, "Localhost, private network, and metadata addresses are not permitted."

    normalized = parsed._replace(scheme=scheme).geturl()
    if parsed.path == "/" and not trimmed.endswith("/") and not parsed.query and not parsed.fragment:
        normalized = normalized.rstrip("/")
    return True, normalized


def _validate_redirect_hook(response: requests.Response, *_args, **_kwargs) -> None:
    """Reject HTTP redirects targeting disallowed schemes or private/local hosts."""
    if response.is_redirect and "location" in response.headers:
        next_url = urljoin(response.url, response.headers["location"])
        valid, reason = validate_url(next_url)
        if not valid:
            raise requests.exceptions.InvalidURL(f"Unsafe redirect blocked: {reason}")


def _classify_connection_error(exc: Exception) -> str:
    msg = str(exc)
    lower = msg.lower()
    if (
        "nameresolutionerror" in lower
        or "failed to resolve" in lower
        or "getaddrinfo failed" in lower
        or "name or service not known" in lower
        or "nodename nor servname" in lower
    ):
        return f"DNS resolution failure: {msg}"
    if "connection refused" in lower or "winerror 10061" in lower:
        return f"Connection refused: {msg}"
    return f"Connection error: {msg}"


def perform_http_check(
    url: str, timeout: Optional[int] = None
) -> Dict[str, Any]:
    """Perform an HTTP GET request and return status, code, latency (ms), and error details."""
    effective_timeout = timeout or Config.DEFAULT_TIMEOUT_SECONDS
    valid, cleaned_or_err = validate_url(url)
    if not valid:
        return {
            "status": "DOWN",
            "status_code": None,
            "response_time": 1,
            "error_message": cleaned_or_err,
            "checked_at": utc_now_iso(),
        }

    headers = {
        "User-Agent": "Automated-Website-Health-Checker/1.0",
        "Accept": "text/html,application/json,*/*;q=0.8",
    }

    start = time.perf_counter()
    status = "DOWN"
    status_code: Optional[int] = None
    error_message: Optional[str] = None

    try:
        response = requests.get(
            cleaned_or_err,
            timeout=effective_timeout,
            allow_redirects=True,
            headers=headers,
            hooks={"response": _validate_redirect_hook},
        )
        status_code = int(response.status_code)
        if 200 <= status_code <= 399:
            status = "UP"
        else:
            status = "DOWN"
            reason = getattr(response, "reason", "") or "HTTP Error"
            error_message = f"HTTP {status_code} {reason}".strip()
    except requests.exceptions.Timeout:
        status = "DOWN"
        error_message = f"Request timed out after {effective_timeout}s"
    except requests.exceptions.ConnectionError as exc:
        status = "DOWN"
        error_message = _classify_connection_error(exc)
    except requests.exceptions.InvalidURL as exc:
        status = "DOWN"
        error_message = str(exc)
    except requests.exceptions.RequestException as exc:
        status = "DOWN"
        error_message = f"Request error: {exc}"
    except Exception as exc:
        logger.exception("Unexpected error checking %s", cleaned_or_err)
        status = "DOWN"
        error_message = f"Unexpected probe error: {exc}"

    elapsed_ms = max(1, int(round((time.perf_counter() - start) * 1000)))
    return {
        "status": status,
        "status_code": status_code,
        "response_time": elapsed_ms,
        "error_message": error_message,
        "checked_at": utc_now_iso(),
    }


def check_website_by_id(
    website: Dict[str, Any],
    timeout: Optional[int] = None,
    db_path: Optional[str] = None,
    reports_dir: Optional[str] = None,
) -> Dict[str, Any]:
    """Check a single website dictionary and persist the result in SQLite."""
    probe = perform_http_check(website["url"], timeout=timeout)
    record = record_health_check(
        website_id=website["id"],
        status=probe["status"],
        status_code=probe["status_code"],
        response_time=probe["response_time"],
        error_message=probe["error_message"],
        checked_at=probe["checked_at"],
        db_path=db_path,
    )
    generate_latest_report(reports_dir=reports_dir, db_path=db_path)
    return record


def check_all_enabled_websites(
    timeout: Optional[int] = None,
    db_path: Optional[str] = None,
    reports_dir: Optional[str] = None,
) -> Dict[str, Any]:
    """Check all enabled websites sequentially with failure isolation and overlap protection."""
    if not _check_all_lock.acquire(blocking=False):
        return {
            "checked": 0,
            "skipped": True,
            "message": "A health check cycle is already running.",
            "results": [],
        }

    try:
        websites = list_websites(enabled_only=True, db_path=db_path)
        results: List[Dict[str, Any]] = []

        for site in websites:
            try:
                probe = perform_http_check(site["url"], timeout=timeout)
                record = record_health_check(
                    website_id=site["id"],
                    status=probe["status"],
                    status_code=probe["status_code"],
                    response_time=probe["response_time"],
                    error_message=probe["error_message"],
                    checked_at=probe["checked_at"],
                    db_path=db_path,
                )
                results.append(record)
            except Exception as exc:
                logger.exception("Isolated failure checking website id=%s", site["id"])
                fallback = record_health_check(
                    website_id=site["id"],
                    status="DOWN",
                    status_code=None,
                    response_time=1,
                    error_message=f"Check failure: {exc}",
                    db_path=db_path,
                )
                results.append(fallback)

        report_path = generate_latest_report(reports_dir=reports_dir, db_path=db_path)
        return {
            "checked": len(results),
            "skipped": False,
            "results": results,
            "report_path": str(report_path),
        }
    finally:
        _check_all_lock.release()


def is_checking_now() -> bool:
    return _check_all_lock.locked()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Website Health Checker CLI")
    parser.add_argument(
        "--run-once",
        action="store_true",
        help="Initialize database, check all enabled websites once, and write CSV report.",
    )
    args = parser.parse_args()
    if args.run_once:
        init_db()
        summary = check_all_enabled_websites()
        print(
            f"Checked {summary['checked']} websites. Report: {summary.get('report_path')}"
        )
