import sqlite3

import pytest

from database import (
    create_website,
    delete_website,
    get_connection,
    get_dashboard_statistics,
    get_history,
    get_monitoring_settings,
    get_website,
    init_db,
    list_websites,
    record_health_check,
    update_monitoring_settings,
    update_website,
)


def test_database_tables_created(tmp_path):
    db_file = str(tmp_path / "schema.db")
    init_db(db_path=db_file)

    conn = get_connection(db_file)
    try:
        tables = {
            row["name"]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            ).fetchall()
        }
        assert {"websites", "health_checks", "monitoring_settings"}.issubset(tables)
    finally:
        conn.close()


def test_database_website_crud_and_duplicate_constraint(tmp_path):
    db_file = str(tmp_path / "crud.db")
    init_db(db_path=db_file)

    site = create_website("Python Org", "https://www.python.org", db_path=db_file)
    assert site["name"] == "Python Org"
    assert site["url"] == "https://www.python.org"
    assert site["enabled"] is True

    with pytest.raises(sqlite3.IntegrityError):
        create_website("Duplicate", "https://www.python.org", db_path=db_file)

    updated = update_website(site["id"], name="Python Official", enabled=False, db_path=db_file)
    assert updated is not None
    assert updated["name"] == "Python Official"
    assert updated["enabled"] is False

    record_health_check(
        website_id=site["id"],
        status="UP",
        status_code=200,
        response_time=45,
        error_message=None,
        db_path=db_file,
    )
    assert len(get_history(website_id=site["id"], db_path=db_file)) == 1

    assert delete_website(site["id"], db_path=db_file) is True
    assert get_website(site["id"], db_path=db_file) is None
    assert len(get_history(website_id=site["id"], db_path=db_file)) == 0
    assert list_websites(db_path=db_file) == []


def test_database_settings_and_dashboard_statistics(tmp_path):
    db_file = str(tmp_path / "stats.db")
    init_db(db_path=db_file)

    settings = get_monitoring_settings(db_path=db_file)
    assert settings["interval_seconds"] == 300

    updated_settings = update_monitoring_settings(
        monitoring_enabled=False, interval_seconds=120, db_path=db_file
    )
    assert updated_settings["monitoring_enabled"] is False
    assert updated_settings["interval_seconds"] == 120

    s1 = create_website("Site A", "https://a.example.com", db_path=db_file)
    s2 = create_website("Site B", "https://b.example.com", db_path=db_file)

    record_health_check(s1["id"], "UP", 200, 100, None, db_path=db_file)
    record_health_check(s2["id"], "DOWN", 500, 200, "HTTP 500", db_path=db_file)

    stats = get_dashboard_statistics(db_path=db_file)
    assert stats["total_websites"] == 2
    assert stats["websites_up"] == 1
    assert stats["websites_down"] == 1
    assert stats["average_response_time"] == 150.0
    assert stats["availability_percentage"] == 50.0
    assert stats["monitoring_enabled"] is False
