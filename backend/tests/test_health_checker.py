import csv
from unittest.mock import MagicMock, patch

import requests

from database import create_website, init_db
from health_checker import (
    check_all_enabled_websites,
    perform_http_check,
    validate_url,
)
from report_generator import generate_csv_report


def _mock_response(status_code: int, reason: str = "OK") -> MagicMock:
    resp = MagicMock()
    resp.status_code = status_code
    resp.reason = reason
    return resp


def test_successful_http_response():
    with patch("health_checker.requests.get", return_value=_mock_response(200, "OK")):
        result = perform_http_check("https://example.com", timeout=10)
    assert result["status"] == "UP"
    assert result["status_code"] == 200
    assert result["error_message"] is None
    assert result["response_time"] >= 1


def test_redirect_301_is_up():
    with patch(
        "health_checker.requests.get",
        return_value=_mock_response(301, "Moved Permanently"),
    ):
        result = perform_http_check("https://example.com", timeout=10)
    assert result["status"] == "UP"
    assert result["status_code"] == 301


def test_http_404_response():
    with patch("health_checker.requests.get", return_value=_mock_response(404, "Not Found")):
        result = perform_http_check("https://example.com/missing", timeout=10)
    assert result["status"] == "DOWN"
    assert result["status_code"] == 404
    assert "404" in result["error_message"]


def test_http_500_response():
    with patch(
        "health_checker.requests.get",
        return_value=_mock_response(500, "Internal Server Error"),
    ):
        result = perform_http_check("https://example.com/error", timeout=10)
    assert result["status"] == "DOWN"
    assert result["status_code"] == 500
    assert "500" in result["error_message"]


def test_connection_failure_and_dns_error():
    with patch(
        "health_checker.requests.get",
        side_effect=requests.exceptions.ConnectionError(
            "NameResolutionError: Failed to resolve 'missing.invalid'"
        ),
    ):
        dns_res = perform_http_check("https://missing.invalid", timeout=10)
    assert dns_res["status"] == "DOWN"
    assert dns_res["status_code"] is None
    assert "DNS resolution failure" in dns_res["error_message"]

    with patch(
        "health_checker.requests.get",
        side_effect=requests.exceptions.ConnectionError("Connection refused"),
    ):
        conn_res = perform_http_check("https://example.com", timeout=10)
    assert conn_res["status"] == "DOWN"
    assert "Connection refused" in conn_res["error_message"]


def test_request_timeout():
    with patch(
        "health_checker.requests.get",
        side_effect=requests.exceptions.Timeout("Read timed out"),
    ):
        result = perform_http_check("https://slow.example.com", timeout=10)
    assert result["status"] == "DOWN"
    assert result["status_code"] is None
    assert "timed out" in result["error_message"].lower()


def test_invalid_url_and_local_file_rejection():
    assert validate_url("")[0] is False
    assert validate_url("file:///etc/passwd")[0] is False
    assert validate_url("ftp://example.com")[0] is False
    assert validate_url("http://localhost:5000")[0] is False
    assert validate_url("http://127.0.0.1/admin")[0] is False
    assert validate_url("http://169.254.169.254/latest/meta-data")[0] is False
    assert validate_url("not-a-url")[0] is False

    valid, clean = validate_url("https://example.com")
    assert valid is True
    assert clean == "https://example.com"


def test_check_all_isolation_and_csv_report_generation(tmp_path):
    db_file = str(tmp_path / "hc.db")
    reports_dir = str(tmp_path / "reports")
    init_db(db_path=db_file)

    create_website("Healthy Site", "https://healthy.example.com", db_path=db_file)
    create_website("Failing Site", "https://failing.example.com", db_path=db_file)

    def fake_get(url, **_kwargs):
        if "healthy" in url:
            return _mock_response(200, "OK")
        raise requests.exceptions.ConnectionError("Connection refused")

    with patch("health_checker.requests.get", side_effect=fake_get):
        summary = check_all_enabled_websites(db_path=db_file, reports_dir=reports_dir)

    assert summary["checked"] == 2
    assert summary["skipped"] is False

    csv_path = generate_csv_report(reports_dir=reports_dir, db_path=db_file)
    with open(csv_path, newline="", encoding="utf-8") as f:
        rows = list(csv.reader(f))

    assert rows[0] == [
        "Website Name",
        "Website URL",
        "Health Status",
        "HTTP Status Code",
        "Response Time (ms)",
        "Error Message",
        "Check Timestamp",
    ]
    assert len(rows) == 3
    by_name = {r[0]: r[2] for r in rows[1:]}
    assert by_name["Healthy Site"] == "UP"
    assert by_name["Failing Site"] == "DOWN"
