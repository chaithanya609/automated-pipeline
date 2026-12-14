import sqlite3

import pytest

from database import (
    create_website,
    delete_website,
    get_connection,
    get_history,
    get_website,
    init_db,
    list_websites,
    record_health_check,
    update_website,
)


def test_database_tables_initialized(tmp_path):
    db_file = str(tmp_path / "init.db")
    init_db(db_path=db_file, seed_defaults=False)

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


def test_website_addition_and_duplicate_rejection(tmp_path):
    db_file = str(tmp_path / "crud.db")
    init_db(db_path=db_file, seed_defaults=False)

    created = create_website("Docs", "https://docs.python.org", db_path=db_file)
    assert created["name"] == "Docs"
    assert created["url"] == "https://docs.python.org"
    assert created["enabled"] is True

    with pytest.raises(sqlite3.IntegrityError):
        create_website("Docs Duplicate", "https://docs.python.org", db_path=db_file)

    all_sites = list_websites(db_path=db_file)
    assert len(all_sites) == 1


def test_website_update_and_delete_cascade(tmp_path):
    db_file = str(tmp_path / "cascade.db")
    init_db(db_path=db_file, seed_defaults=False)

    site = create_website("Temp", "https://temp.example.com", db_path=db_file)
    record_health_check(
        website_id=site["id"],
        website_name=site["name"],
        website_url=site["url"],
        http_status_code=200,
        health_status="UP",
        response_time_ms=42,
        error_message=None,
        db_path=db_file,
    )

    updated = update_website(site["id"], name="Temp Updated", enabled=False, db_path=db_file)
    assert updated is not None
    assert updated["name"] == "Temp Updated"
    assert updated["enabled"] is False

    assert len(get_history(website_id=site["id"], db_path=db_file)) == 1
    assert delete_website(site["id"], db_path=db_file) is True
    assert get_website(site["id"], db_path=db_file) is None
    assert len(get_history(website_id=site["id"], db_path=db_file)) == 0
