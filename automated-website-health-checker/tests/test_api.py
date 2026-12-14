from unittest.mock import MagicMock, patch

import pytest

from app import create_app


@pytest.fixture
def client(tmp_path):
    db_file = str(tmp_path / "api_test.db")
    app = create_app(db_path=db_file, testing=True)
    with app.test_client() as test_client:
        yield test_client


def _mock_ok():
    resp = MagicMock()
    resp.status_code = 200
    resp.reason = "OK"
    return resp


def test_website_addition_and_deletion_via_api(client):
    with patch("health_checker.requests.get", return_value=_mock_ok()):
        res = client.post(
            "/api/websites",
            json={"name": "Example Site", "url": "https://example.com"},
        )
    assert res.status_code == 201
    website = res.get_json()["website"]
    assert website["name"] == "Example Site"
    assert website["current_status"] == "UP"

    # Duplicate URL rejected with 409
    dup_res = client.post(
        "/api/websites",
        json={"name": "Duplicate", "url": "https://example.com"},
    )
    assert dup_res.status_code == 409

    # Invalid URL rejected with 400
    bad_res = client.post(
        "/api/websites",
        json={"name": "Invalid", "url": "not-a-valid-url"},
    )
    assert bad_res.status_code == 400

    # List websites
    list_res = client.get("/api/websites")
    assert list_res.status_code == 200
    assert len(list_res.get_json()["websites"]) == 1

    # Update website
    upd_res = client.put(
        f"/api/websites/{website['id']}",
        json={"name": "Updated Site", "enabled": False},
    )
    assert upd_res.status_code == 200
    assert upd_res.get_json()["website"]["name"] == "Updated Site"
    assert upd_res.get_json()["website"]["enabled"] is False

    # Delete website
    del_res = client.delete(f"/api/websites/{website['id']}")
    assert del_res.status_code == 200
    assert del_res.get_json()["deleted"] is True


def test_dashboard_history_and_report_download(client):
    with patch("health_checker.requests.get", return_value=_mock_ok()):
        add_res = client.post(
            "/api/websites",
            json={"name": "API Target", "url": "https://api.example.com"},
        )
        site_id = add_res.get_json()["website"]["id"]

        check_res = client.post(f"/api/check/{site_id}")
        assert check_res.status_code == 200
        assert check_res.get_json()["check"]["health_status"] == "UP"

        all_res = client.post("/api/check-all")
        assert all_res.status_code == 200
        assert all_res.get_json()["checked"] == 1

    dash_res = client.get("/api/dashboard")
    assert dash_res.status_code == 200
    dash = dash_res.get_json()
    assert dash["summary"]["total_websites"] == 1
    assert dash["summary"]["websites_up"] == 1

    hist_res = client.get("/api/history")
    assert hist_res.status_code == 200
    assert len(hist_res.get_json()["history"]) >= 2

    csv_res = client.get("/api/reports/download")
    assert csv_res.status_code == 200
    assert "text/csv" in csv_res.content_type
    assert b"API Target" in csv_res.data
