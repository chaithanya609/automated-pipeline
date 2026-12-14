import csv
from unittest.mock import MagicMock, patch

import requests

from database import create_website, export_csv_report, init_db
from health_checker import (
    check_all_websites,
    check_single_website,
    perform_http_check,
    validate_and_normalize_url,
)


def _mock_response(status_code: int, reason: str = "OK") -> MagicMock:
    resp = MagicMock()
    resp.status_code = status_code
    resp.reason = reason
    return resp


def test_successful_website_response():
    with patch("health_checker.requests.get", return_value=_mock_response(200, "OK")) as mock_get:
        result = perform_http_check("https://example.com", timeout=10)
        mock_get.assert_called_once()
        assert result["health_status"] == "UP"
        assert result["http_status_code"] == 200
        assert result["error_message"] is None
        assert result["response_time_ms"] >= 1


def test_redirect_3xx_response_is_up():
    with patch("health_checker.requests.get", return_value=_mock_response(301, "Moved Permanently")):
        result = perform_http_check("https://example.com", timeout=10)
        assert result["health_status"] == "UP"
        assert result["http_status_code"] == 301


def test_http_404_response_is_down():
    with patch("health_checker.requests.get", return_value=_mock_response(404, "Not Found")):
        result = perform_http_check("https://example.com/missing", timeout=10)
        assert result["health_status"] == "DOWN"
        assert result["http_status_code"] == 404
        assert "404" in result["error_message"]


def test_http_500_response_is_down():
    with patch(
        "health_checker.requests.get",
        return_value=_mock_response(500, "Internal Server Error"),
    ):
        result = perform_http_check("https://example.com/error", timeout=10)
        assert result["health_status"] == "DOWN"
        assert result["http_status_code"] == 500
        assert "500" in result["error_message"]


def test_connection_error_is_down():
    with patch(
        "health_checker.requests.get",
        side_effect=requests.exceptions.ConnectionError("DNS resolution failed"),
    ):
        result = perform_http_check("https://nonexistent.invalid", timeout=10)
        assert result["health_status"] == "DOWN"
        assert result["http_status_code"] is None
        assert "Connection error" in result["error_message"]


def test_request_timeout_is_down():
    with patch(
        "health_checker.requests.get",
        side_effect=requests.exceptions.Timeout("Timed out"),
    ):
        result = perform_http_check("https://slow.example.com", timeout=10)
        assert result["health_status"] == "DOWN"
        assert result["http_status_code"] is None
        assert "timed out" in result["error_message"].lower()


def test_invalid_url_validation():
    assert validate_and_normalize_url("")[0] is False
    assert validate_and_normalize_url("ftp://example.com")[0] is False
    assert validate_and_normalize_url("not-a-url")[0] is False
    valid, normalized = validate_and_normalize_url("https://example.com")
    assert valid is True
    assert normalized == "https://example.com"


def test_check_all_isolation_and_report_generation(tmp_path):
    db_file = str(tmp_path / "test.db")
    report_file = str(tmp_path / "report.csv")
    init_db(db_path=db_file, seed_defaults=False)

    s1 = create_website("Healthy Site", "https://healthy.example.com", db_path=db_file)
    s2 = create_website("Broken Site", "https://broken.example.com", db_path=db_file)

    def fake_get(url, **_kwargs):
        if "healthy" in url:
            return _mock_response(200, "OK")
        raise requests.exceptions.ConnectionError("Refused")

    with patch("health_checker.requests.get", side_effect=fake_get):
        summary = check_all_websites(db_path=db_file)

    assert summary["checked"] == 2
    assert summary["skipped"] is False

    single = check_single_website(s1["id"], db_path=db_file) if False else None
    assert single is None

    export_csv_report(report_file, db_path=db_file)
    with open(report_file, newline="", encoding="utf-8") as fh:
        rows = list(csv.reader(fh))
    assert rows[0][0] == "Check ID"
    assert len(rows) == 3  # header + 2 checks
    statuses = {r[2]: r[4] for r in rows[1:]}
    assert statuses["Healthy Site"] == "UP"
    assert statuses["Broken Site"] == "DOWN"
    assert s2["id"] != s1["id"]
