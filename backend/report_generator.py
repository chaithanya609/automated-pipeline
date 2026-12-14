import csv
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from config import Config
from database import get_history


def _resolve_report_path(filename: str, reports_dir: Optional[str] = None) -> Path:
    base_dir = Path(reports_dir or Config.REPORTS_DIR).resolve()
    base_dir.mkdir(parents=True, exist_ok=True)
    safe_name = os.path.basename(filename)
    resolved = (base_dir / safe_name).resolve()
    if not str(resolved).startswith(str(base_dir) + os.sep):
        raise ValueError("Resolved report path escapes reports directory.")
    return resolved


def generate_csv_report(
    website_id: Optional[int] = None,
    filename: Optional[str] = None,
    reports_dir: Optional[str] = None,
    db_path: Optional[str] = None,
) -> Path:
    """Generate a CSV monitoring report in the reports directory and return its path."""
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    if not filename:
        filename = (
            f"website_{website_id}_health_report_{timestamp}.csv"
            if website_id is not None
            else f"website_health_report_{timestamp}.csv"
        )

    target_path = _resolve_report_path(filename, reports_dir=reports_dir)
    records = get_history(website_id=website_id, limit=1000, db_path=db_path)

    with open(target_path, mode="w", newline="", encoding="utf-8") as csv_file:
        writer = csv.writer(csv_file)
        writer.writerow(
            [
                "Website Name",
                "Website URL",
                "Health Status",
                "HTTP Status Code",
                "Response Time (ms)",
                "Error Message",
                "Check Timestamp",
            ]
        )
        for row in records:
            writer.writerow(
                [
                    row["website_name"],
                    row["website_url"],
                    row["status"],
                    row["status_code"] if row["status_code"] is not None else "N/A",
                    row["response_time"],
                    row["error_message"] or "",
                    row["checked_at"],
                ]
            )

    return target_path


def generate_latest_report(
    reports_dir: Optional[str] = None,
    db_path: Optional[str] = None,
) -> Path:
    """Write/refresh the deterministic latest CSV report for CI/Jenkins archiving."""
    return generate_csv_report(
        website_id=None,
        filename="health_report_latest.csv",
        reports_dir=reports_dir,
        db_path=db_path,
    )
