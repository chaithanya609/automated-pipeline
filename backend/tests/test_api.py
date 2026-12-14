from unittest.mock import MagicMock, patch

import pytest

from app import create_app


@pytest.fixture
def client(tmp_path):
    db_file = str(tmp_path / "api.db")
    reports_dir = str(tmp_path / "reports")
    app = create_app(db_path=db_file, reports_dir=reports_dir, testing=True)
    with app.test_client() as test_client:
        yield test_client


def _mock_response(status_code: int, reason: str = "OK") -> MagicMock:
    resp = MagicMock()
    resp.status_code = status_code
    resp.reason = reason
    return resp


def test_add_duplicate_invalid_and_delete_website(client):
    # 1. Invalid URL rejection
    bad_res = client.post(
        "/api/websites",
        json={"name": "Bad Local", "url": "file:///etc/passwd"},
    )
    assert bad_res.status_code == 400

    # 2. Add valid website
    add_res = client.post(
        "/api/websites",
        json={"name": "Example Site", "url": "https://example.com"},
    )
    assert add_res.status_code == 201
    site = add_res.get_json()["website"]
    assert site["name"] == "Example Site"

    # 3. Duplicate URL rejection
    dup_res = client.post(
        "/api/websites",
        json={"name": "Example Duplicate", "url": "https://example.com"},
    )
    assert dup_res.status_code == 409

    # 4. Get individual website
    get_res = client.get(f"/api/websites/{site['id']}")
    assert get_res.status_code == 200
    assert get_res.get_json()["website"]["id"] == site["id"]

    # 5. Update website
    upd_res = client.put(
        f"/api/websites/{site['id']}",
        json={"name": "Updated Example", "enabled": False},
    )
    assert upd_res.status_code == 200
    assert upd_res.get_json()["website"]["name"] == "Updated Example"
    assert upd_res.get_json()["website"]["enabled"] is False

    # 6. Delete website
    del_res = client.delete(f"/api/websites/{site['id']}")
    assert del_res.status_code == 200
    assert del_res.get_json()["deleted"] is True

    missing_res = client.get(f"/api/websites/{site['id']}")
    assert missing_res.status_code == 404


def test_check_dashboard_history_and_reports(client):
    r1 = client.post(
        "/api/websites",
        json={"name": "Healthy API", "url": "https://api.example.com"},
    )
    s1_id = r1.get_json()["website"]["id"]

    r2 = client.post(
        "/api/websites",
        json={"name": "Broken API", "url": "https://broken.example.com"},
    )
    s2_id = r2.get_json()["website"]["id"]

    with patch("health_checker.requests.get", return_value=_mock_response(200, "OK")):
        c1 = client.post(f"/api/check/{s1_id}")
        assert c1.status_code == 200
        assert c1.get_json()["check"]["status"] == "UP"

    with patch("health_checker.requests.get", return_value=_mock_response(500, "Server Error")):
        c2 = client.post(f"/api/check/{s2_id}")
        assert c2.status_code == 200
        assert c2.get_json()["check"]["status"] == "DOWN"

    # Dashboard statistics
    dash_res = client.get("/api/dashboard")
    assert dash_res.status_code == 200
    dash = dash_res.get_json()
    assert dash["total_websites"] == 2
    assert dash["websites_up"] == 1
    assert dash["websites_down"] == 1
    assert dash["availability_percentage"] == 50.0

    # History endpoint
    hist_res = client.get("/api/history")
    assert hist_res.status_code == 200
    assert hist_res.get_json()["count"] == 2

    # All-websites CSV report download
    all_csv = client.get("/api/reports/download")
    assert all_csv.status_code == 200
    assert "text/csv" in all_csv.content_type
    assert b"Healthy API" in all_csv.data
    assert b"Broken API" in all_csv.data

    # Individual website CSV report download
    one_csv = client.get(f"/api/reports/download/{s1_id}")
    assert one_csv.status_code == 200
    assert b"Healthy API" in one_csv.data
    assert b"Broken API" not in one_csv.data


def test_monitoring_scheduler_endpoints(client):
    bad_interval = client.put("/api/monitoring/interval", json={"interval_seconds": 2})
    assert bad_interval.status_code == 400

    upd_interval = client.put("/api/monitoring/interval", json={"interval_seconds": 120})
    assert upd_interval.status_code == 200
    assert upd_interval.get_json()["interval_seconds"] == 120

    stop_res = client.post("/api/monitoring/stop")
    assert stop_res.status_code == 200
    assert stop_res.get_json()["monitoring_enabled"] is False

    start_res = client.post("/api/monitoring/start", json={"interval_seconds": 300})
    assert start_res.status_code == 200
    assert start_res.get_json()["monitoring_enabled"] is True
    assert start_res.get_json()["interval_seconds"] == 300
