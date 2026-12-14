import csv
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_DB_PATH = str(BASE_DIR / "instance" / "health_checker.db")


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_db_path(db_path: Optional[str] = None) -> str:
    return db_path or os.getenv("DATABASE_PATH", DEFAULT_DB_PATH)


def get_connection(db_path: Optional[str] = None) -> sqlite3.Connection:
    resolved = get_db_path(db_path)
    Path(resolved).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(resolved, timeout=30, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    return conn


def init_db(db_path: Optional[str] = None, seed_defaults: bool = False) -> None:
    conn = get_connection(db_path)
    try:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS websites (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                url TEXT NOT NULL UNIQUE,
                enabled INTEGER NOT NULL DEFAULT 1,
                current_status TEXT NOT NULL DEFAULT 'PENDING',
                last_status_code INTEGER,
                last_response_time_ms INTEGER,
                last_error TEXT,
                last_checked_at TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS health_checks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                website_id INTEGER NOT NULL,
                website_name TEXT NOT NULL,
                website_url TEXT NOT NULL,
                http_status_code INTEGER,
                health_status TEXT NOT NULL,
                response_time_ms INTEGER NOT NULL,
                error_message TEXT,
                checked_at TEXT NOT NULL,
                FOREIGN KEY (website_id) REFERENCES websites(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS monitoring_settings (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                is_running INTEGER NOT NULL DEFAULT 1,
                interval_minutes INTEGER NOT NULL DEFAULT 5,
                timeout_seconds INTEGER NOT NULL DEFAULT 10,
                last_run_at TEXT,
                updated_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_health_checks_website_checked
                ON health_checks(website_id, checked_at DESC);
            """
        )

        settings_row = conn.execute(
            "SELECT id FROM monitoring_settings WHERE id = 1"
        ).fetchone()
        if not settings_row:
            interval = max(1, int(os.getenv("DEFAULT_INTERVAL_MINUTES", "5")))
            timeout = max(1, int(os.getenv("REQUEST_TIMEOUT_SECONDS", "10")))
            conn.execute(
                """
                INSERT INTO monitoring_settings
                (id, is_running, interval_minutes, timeout_seconds, last_run_at, updated_at)
                VALUES (1, 1, ?, ?, NULL, ?)
                """,
                (interval, timeout, utc_now_iso()),
            )

        if seed_defaults:
            count = conn.execute("SELECT COUNT(*) AS c FROM websites").fetchone()["c"]
            if count == 0:
                now = utc_now_iso()
                defaults = [
                    ("Python Official", "https://www.python.org"),
                    ("GitHub", "https://github.com"),
                    ("HTTPBin 200 OK", "https://httpbin.org/status/200"),
                    ("HTTPBin 503 Demo", "https://httpbin.org/status/503"),
                ]
                for name, url in defaults:
                    conn.execute(
                        """
                        INSERT OR IGNORE INTO websites
                        (name, url, enabled, current_status, created_at, updated_at)
                        VALUES (?, ?, 1, 'PENDING', ?, ?)
                        """,
                        (name, url, now, now),
                    )
        conn.commit()
    finally:
        conn.close()


def _row_to_website(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "url": row["url"],
        "enabled": bool(row["enabled"]),
        "current_status": row["current_status"],
        "last_status_code": row["last_status_code"],
        "last_response_time_ms": row["last_response_time_ms"],
        "last_error": row["last_error"],
        "last_checked_at": row["last_checked_at"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def list_websites(enabled_only: bool = False, db_path: Optional[str] = None) -> List[Dict[str, Any]]:
    conn = get_connection(db_path)
    try:
        sql = "SELECT * FROM websites"
        if enabled_only:
            sql += " WHERE enabled = 1"
        sql += " ORDER BY id DESC"
        rows = conn.execute(sql).fetchall()
        return [_row_to_website(r) for r in rows]
    finally:
        conn.close()


def get_website(website_id: int, db_path: Optional[str] = None) -> Optional[Dict[str, Any]]:
    conn = get_connection(db_path)
    try:
        row = conn.execute("SELECT * FROM websites WHERE id = ?", (website_id,)).fetchone()
        return _row_to_website(row) if row else None
    finally:
        conn.close()


def get_website_by_url(url: str, db_path: Optional[str] = None) -> Optional[Dict[str, Any]]:
    conn = get_connection(db_path)
    try:
        row = conn.execute(
            "SELECT * FROM websites WHERE LOWER(url) = LOWER(?)", (url,)
        ).fetchone()
        return _row_to_website(row) if row else None
    finally:
        conn.close()


def create_website(
    name: str, url: str, enabled: bool = True, db_path: Optional[str] = None
) -> Dict[str, Any]:
    conn = get_connection(db_path)
    try:
        now = utc_now_iso()
        cur = conn.execute(
            """
            INSERT INTO websites (name, url, enabled, current_status, created_at, updated_at)
            VALUES (?, ?, ?, 'PENDING', ?, ?)
            """,
            (name, url, 1 if enabled else 0, now, now),
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM websites WHERE id = ?", (cur.lastrowid,)
        ).fetchone()
        return _row_to_website(row)
    finally:
        conn.close()


def update_website(
    website_id: int,
    name: Optional[str] = None,
    url: Optional[str] = None,
    enabled: Optional[bool] = None,
    db_path: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    conn = get_connection(db_path)
    try:
        existing = conn.execute(
            "SELECT * FROM websites WHERE id = ?", (website_id,)
        ).fetchone()
        if not existing:
            return None

        next_name = name if name is not None else existing["name"]
        next_url = url if url is not None else existing["url"]
        next_enabled = (1 if enabled else 0) if enabled is not None else existing["enabled"]
        now = utc_now_iso()

        conn.execute(
            """
            UPDATE websites
            SET name = ?, url = ?, enabled = ?, updated_at = ?
            WHERE id = ?
            """,
            (next_name, next_url, next_enabled, now, website_id),
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM websites WHERE id = ?", (website_id,)
        ).fetchone()
        return _row_to_website(row)
    finally:
        conn.close()


def delete_website(website_id: int, db_path: Optional[str] = None) -> bool:
    conn = get_connection(db_path)
    try:
        cur = conn.execute("DELETE FROM websites WHERE id = ?", (website_id,))
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()


def record_health_check(
    website_id: int,
    website_name: str,
    website_url: str,
    http_status_code: Optional[int],
    health_status: str,
    response_time_ms: int,
    error_message: Optional[str],
    checked_at: Optional[str] = None,
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    timestamp = checked_at or utc_now_iso()
    conn = get_connection(db_path)
    try:
        cur = conn.execute(
            """
            INSERT INTO health_checks
            (website_id, website_name, website_url, http_status_code, health_status,
             response_time_ms, error_message, checked_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                website_id,
                website_name,
                website_url,
                http_status_code,
                health_status,
                response_time_ms,
                error_message,
                timestamp,
            ),
        )
        conn.execute(
            """
            UPDATE websites
            SET current_status = ?,
                last_status_code = ?,
                last_response_time_ms = ?,
                last_error = ?,
                last_checked_at = ?,
                updated_at = ?
            WHERE id = ?
            """,
            (
                health_status,
                http_status_code,
                response_time_ms,
                error_message,
                timestamp,
                timestamp,
                website_id,
            ),
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM health_checks WHERE id = ?", (cur.lastrowid,)
        ).fetchone()
        return dict(row)
    finally:
        conn.close()


def get_history(
    website_id: Optional[int] = None,
    status: Optional[str] = None,
    limit: int = 200,
    db_path: Optional[str] = None,
) -> List[Dict[str, Any]]:
    conn = get_connection(db_path)
    try:
        clauses: List[str] = []
        params: List[Any] = []
        if website_id is not None:
            clauses.append("website_id = ?")
            params.append(website_id)
        if status in ("UP", "DOWN"):
            clauses.append("health_status = ?")
            params.append(status)

        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        sql = f"SELECT * FROM health_checks {where_sql} ORDER BY checked_at DESC, id DESC LIMIT ?"
        params.append(max(1, min(limit, 1000)))
        rows = conn.execute(sql, tuple(params)).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def get_monitoring_settings(db_path: Optional[str] = None) -> Dict[str, Any]:
    conn = get_connection(db_path)
    try:
        row = conn.execute("SELECT * FROM monitoring_settings WHERE id = 1").fetchone()
        if not row:
            init_db(db_path=db_path)
            row = conn.execute("SELECT * FROM monitoring_settings WHERE id = 1").fetchone()
        return {
            "is_running": bool(row["is_running"]),
            "interval_minutes": row["interval_minutes"],
            "timeout_seconds": row["timeout_seconds"],
            "last_run_at": row["last_run_at"],
            "updated_at": row["updated_at"],
        }
    finally:
        conn.close()


def update_monitoring_settings(
    is_running: Optional[bool] = None,
    interval_minutes: Optional[int] = None,
    timeout_seconds: Optional[int] = None,
    last_run_at: Optional[str] = None,
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    current = get_monitoring_settings(db_path)
    next_running = int(current["is_running"] if is_running is None else is_running)
    next_interval = (
        current["interval_minutes"]
        if interval_minutes is None
        else max(1, min(1440, int(interval_minutes)))
    )
    next_timeout = (
        current["timeout_seconds"]
        if timeout_seconds is None
        else max(1, min(60, int(timeout_seconds)))
    )
    next_last_run = current["last_run_at"] if last_run_at is None else last_run_at
    now = utc_now_iso()

    conn = get_connection(db_path)
    try:
        conn.execute(
            """
            UPDATE monitoring_settings
            SET is_running = ?, interval_minutes = ?, timeout_seconds = ?,
                last_run_at = ?, updated_at = ?
            WHERE id = 1
            """,
            (next_running, next_interval, next_timeout, next_last_run, now),
        )
        conn.commit()
    finally:
        conn.close()
    return get_monitoring_settings(db_path)


def export_csv_report(
    output_path: str,
    website_id: Optional[int] = None,
    db_path: Optional[str] = None,
) -> str:
    rows = get_history(website_id=website_id, limit=1000, db_path=db_path)
    Path(output_path).parent.mkdir(parents=True, exist_ok=True)
    with open(output_path, mode="w", newline="", encoding="utf-8") as csv_file:
        writer = csv.writer(csv_file)
        writer.writerow(
            [
                "Check ID",
                "Website ID",
                "Website Name",
                "Website URL",
                "Health Status",
                "HTTP Status Code",
                "Response Time (ms)",
                "Error Message",
                "Checked At (UTC)",
            ]
        )
        for r in rows:
            writer.writerow(
                [
                    r["id"],
                    r["website_id"],
                    r["website_name"],
                    r["website_url"],
                    r["health_status"],
                    r["http_status_code"] if r["http_status_code"] is not None else "N/A",
                    r["response_time_ms"],
                    r["error_message"] or "",
                    r["checked_at"],
                ]
            )
    return output_path
