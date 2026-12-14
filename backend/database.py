import logging
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from config import Config

logger = logging.getLogger(__name__)


class DatabaseError(Exception):
    """Raised when a SQLite persistence operation fails."""


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_connection(db_path: Optional[str] = None) -> sqlite3.Connection:
    resolved = db_path or Config.DATABASE_PATH
    try:
        Path(resolved).parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(resolved, timeout=30, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA journal_mode = WAL;")
        return conn
    except sqlite3.Error as exc:
        logger.exception("Failed to connect to SQLite database at %s", resolved)
        raise DatabaseError("Database connection failed.") from exc


def init_db(db_path: Optional[str] = None) -> None:
    """Initialize SQLite schema with websites, health_checks, and monitoring_settings tables."""
    conn = get_connection(db_path)
    try:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS websites (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                url TEXT NOT NULL UNIQUE,
                enabled INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS health_checks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                website_id INTEGER NOT NULL,
                status TEXT NOT NULL,
                status_code INTEGER,
                response_time INTEGER NOT NULL,
                error_message TEXT,
                checked_at TEXT NOT NULL,
                FOREIGN KEY (website_id) REFERENCES websites(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS monitoring_settings (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                monitoring_enabled INTEGER NOT NULL DEFAULT 1,
                interval_seconds INTEGER NOT NULL DEFAULT 300,
                updated_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_health_checks_website_checked
                ON health_checks(website_id, checked_at DESC, id DESC);
            """
        )

        existing_settings = conn.execute(
            "SELECT id FROM monitoring_settings WHERE id = 1"
        ).fetchone()
        if not existing_settings:
            conn.execute(
                """
                INSERT INTO monitoring_settings (id, monitoring_enabled, interval_seconds, updated_at)
                VALUES (1, 1, ?, ?)
                """,
                (Config.DEFAULT_INTERVAL_SECONDS, utc_now_iso()),
            )
        conn.commit()
    except sqlite3.Error as exc:
        logger.exception("Failed to initialize SQLite tables")
        raise DatabaseError("Database initialization failed.") from exc
    finally:
        conn.close()


def _serialize_website(row: sqlite3.Row, latest_check: Optional[sqlite3.Row] = None) -> Dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "url": row["url"],
        "enabled": bool(row["enabled"]),
        "created_at": row["created_at"],
        "latest_status": latest_check["status"] if latest_check else "PENDING",
        "latest_status_code": latest_check["status_code"] if latest_check else None,
        "latest_response_time": latest_check["response_time"] if latest_check else None,
        "latest_error": latest_check["error_message"] if latest_check else None,
        "last_checked_at": latest_check["checked_at"] if latest_check else None,
    }


def list_websites(enabled_only: bool = False, db_path: Optional[str] = None) -> List[Dict[str, Any]]:
    conn = get_connection(db_path)
    try:
        query = "SELECT * FROM websites"
        if enabled_only:
            query += " WHERE enabled = 1"
        query += " ORDER BY id DESC"
        websites = conn.execute(query).fetchall()

        results: List[Dict[str, Any]] = []
        for site in websites:
            latest = conn.execute(
                """
                SELECT * FROM health_checks
                WHERE website_id = ?
                ORDER BY checked_at DESC, id DESC
                LIMIT 1
                """,
                (site["id"],),
            ).fetchone()
            results.append(_serialize_website(site, latest))
        return results
    except sqlite3.Error as exc:
        logger.exception("Failed to list websites")
        raise DatabaseError("Failed to retrieve websites.") from exc
    finally:
        conn.close()


def get_website(website_id: int, db_path: Optional[str] = None) -> Optional[Dict[str, Any]]:
    conn = get_connection(db_path)
    try:
        site = conn.execute(
            "SELECT * FROM websites WHERE id = ?", (website_id,)
        ).fetchone()
        if not site:
            return None
        latest = conn.execute(
            """
            SELECT * FROM health_checks
            WHERE website_id = ?
            ORDER BY checked_at DESC, id DESC
            LIMIT 1
            """,
            (website_id,),
        ).fetchone()
        return _serialize_website(site, latest)
    except sqlite3.Error as exc:
        logger.exception("Failed to get website %s", website_id)
        raise DatabaseError("Failed to retrieve website.") from exc
    finally:
        conn.close()


def get_website_by_url(url: str, db_path: Optional[str] = None) -> Optional[Dict[str, Any]]:
    conn = get_connection(db_path)
    try:
        row = conn.execute(
            "SELECT * FROM websites WHERE LOWER(url) = LOWER(?)", (url,)
        ).fetchone()
        return _serialize_website(row) if row else None
    except sqlite3.Error as exc:
        logger.exception("Failed to look up website by URL")
        raise DatabaseError("Failed to query website.") from exc
    finally:
        conn.close()


def create_website(
    name: str,
    url: str,
    enabled: bool = True,
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    conn = get_connection(db_path)
    try:
        now = utc_now_iso()
        cur = conn.execute(
            """
            INSERT INTO websites (name, url, enabled, created_at)
            VALUES (?, ?, ?, ?)
            """,
            (name, url, 1 if enabled else 0, now),
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM websites WHERE id = ?", (cur.lastrowid,)
        ).fetchone()
        return _serialize_website(row)
    except sqlite3.IntegrityError:
        raise
    except sqlite3.Error as exc:
        logger.exception("Failed to create website")
        raise DatabaseError("Failed to create website.") from exc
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

        conn.execute(
            """
            UPDATE websites
            SET name = ?, url = ?, enabled = ?
            WHERE id = ?
            """,
            (next_name, next_url, next_enabled, website_id),
        )
        conn.commit()
        return get_website(website_id, db_path=db_path)
    except sqlite3.IntegrityError:
        raise
    except sqlite3.Error as exc:
        logger.exception("Failed to update website %s", website_id)
        raise DatabaseError("Failed to update website.") from exc
    finally:
        conn.close()


def delete_website(website_id: int, db_path: Optional[str] = None) -> bool:
    conn = get_connection(db_path)
    try:
        cur = conn.execute("DELETE FROM websites WHERE id = ?", (website_id,))
        conn.commit()
        return cur.rowcount > 0
    except sqlite3.Error as exc:
        logger.exception("Failed to delete website %s", website_id)
        raise DatabaseError("Failed to delete website.") from exc
    finally:
        conn.close()


def record_health_check(
    website_id: int,
    status: str,
    status_code: Optional[int],
    response_time: int,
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
            (website_id, status, status_code, response_time, error_message, checked_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (website_id, status, status_code, response_time, error_message, timestamp),
        )
        conn.commit()
        row = conn.execute(
            """
            SELECT hc.*, w.name AS website_name, w.url AS website_url
            FROM health_checks hc
            JOIN websites w ON w.id = hc.website_id
            WHERE hc.id = ?
            """,
            (cur.lastrowid,),
        ).fetchone()
        return dict(row)
    except sqlite3.Error as exc:
        logger.exception("Failed to record health check for website %s", website_id)
        raise DatabaseError("Failed to record health check.") from exc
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
            clauses.append("hc.website_id = ?")
            params.append(website_id)
        if status in ("UP", "DOWN"):
            clauses.append("hc.status = ?")
            params.append(status)

        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        sql = f"""
            SELECT
                hc.id,
                hc.website_id,
                w.name AS website_name,
                w.url AS website_url,
                hc.status,
                hc.status_code,
                hc.response_time,
                hc.error_message,
                hc.checked_at
            FROM health_checks hc
            JOIN websites w ON w.id = hc.website_id
            {where_sql}
            ORDER BY hc.checked_at DESC, hc.id DESC
            LIMIT ?
        """
        params.append(max(1, min(int(limit), 1000)))
        rows = conn.execute(sql, tuple(params)).fetchall()
        return [dict(r) for r in rows]
    except sqlite3.Error as exc:
        logger.exception("Failed to query monitoring history")
        raise DatabaseError("Failed to retrieve monitoring history.") from exc
    finally:
        conn.close()


def get_monitoring_settings(db_path: Optional[str] = None) -> Dict[str, Any]:
    conn = get_connection(db_path)
    try:
        row = conn.execute("SELECT * FROM monitoring_settings WHERE id = 1").fetchone()
        if not row:
            conn.close()
            init_db(db_path=db_path)
            conn = get_connection(db_path)
            row = conn.execute("SELECT * FROM monitoring_settings WHERE id = 1").fetchone()
        return {
            "id": row["id"],
            "monitoring_enabled": bool(row["monitoring_enabled"]),
            "interval_seconds": row["interval_seconds"],
            "updated_at": row["updated_at"],
        }
    except sqlite3.Error as exc:
        logger.exception("Failed to read monitoring settings")
        raise DatabaseError("Failed to load monitoring settings.") from exc
    finally:
        conn.close()


def update_monitoring_settings(
    monitoring_enabled: Optional[bool] = None,
    interval_seconds: Optional[int] = None,
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    current = get_monitoring_settings(db_path=db_path)
    next_enabled = (
        int(current["monitoring_enabled"])
        if monitoring_enabled is None
        else int(bool(monitoring_enabled))
    )
    next_interval = (
        current["interval_seconds"]
        if interval_seconds is None
        else max(10, min(86400, int(interval_seconds)))
    )
    now = utc_now_iso()

    conn = get_connection(db_path)
    try:
        conn.execute(
            """
            UPDATE monitoring_settings
            SET monitoring_enabled = ?, interval_seconds = ?, updated_at = ?
            WHERE id = 1
            """,
            (next_enabled, next_interval, now),
        )
        conn.commit()
    except sqlite3.Error as exc:
        logger.exception("Failed to update monitoring settings")
        raise DatabaseError("Failed to update monitoring settings.") from exc
    finally:
        conn.close()
    return get_monitoring_settings(db_path=db_path)


def get_dashboard_statistics(db_path: Optional[str] = None) -> Dict[str, Any]:
    """Compute real-time dashboard statistics directly from SQLite tables.

    Availability percentage formula:
      If historical health_checks exist:
        (total UP health_checks / total health_checks) * 100, rounded to 2 decimal places.
      If no health_checks exist yet:
        0.0.
    """
    conn = get_connection(db_path)
    try:
        websites = list_websites(db_path=db_path)
        total_websites = len(websites)
        websites_up = sum(1 for w in websites if w["latest_status"] == "UP")
        websites_down = sum(1 for w in websites if w["latest_status"] == "DOWN")

        latest_times = [
            w["latest_response_time"]
            for w in websites
            if isinstance(w["latest_response_time"], int)
        ]
        average_response_time = (
            round(sum(latest_times) / len(latest_times), 2) if latest_times else 0
        )

        totals_row = conn.execute(
            """
            SELECT
                COUNT(*) AS total_checks,
                SUM(CASE WHEN status = 'UP' THEN 1 ELSE 0 END) AS up_checks
            FROM health_checks
            """
        ).fetchone()
        total_checks = totals_row["total_checks"] or 0
        up_checks = totals_row["up_checks"] or 0
        availability_percentage = (
            round((up_checks / total_checks) * 100, 2) if total_checks > 0 else 0
        )

        settings = get_monitoring_settings(db_path=db_path)

        return {
            "total_websites": total_websites,
            "websites_up": websites_up,
            "websites_down": websites_down,
            "average_response_time": average_response_time,
            "availability_percentage": availability_percentage,
            "monitoring_enabled": settings["monitoring_enabled"],
        }
    except sqlite3.Error as exc:
        logger.exception("Failed to compute dashboard statistics")
        raise DatabaseError("Failed to compute dashboard statistics.") from exc
    finally:
        conn.close()
