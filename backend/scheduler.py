import atexit
import logging
import os
import threading
from typing import Any, Dict, Optional

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.interval import IntervalTrigger

from database import get_monitoring_settings, update_monitoring_settings
from health_checker import check_all_enabled_websites, is_checking_now

logger = logging.getLogger(__name__)

JOB_ID = "automated_website_health_check"
_scheduler_lock = threading.Lock()
_scheduler: Optional[BackgroundScheduler] = None


def _scheduled_job() -> None:
    logger.info("Running scheduled health check for all enabled websites.")
    check_all_enabled_websites()


def should_start_scheduler(debug_mode: bool) -> bool:
    """Ensure APScheduler only starts once inside the active Flask worker process.

    In Flask debug mode, Werkzeug spawns a parent reloader process and a child
    worker process (where WERKZEUG_RUN_MAIN == 'true'). Starting the scheduler
    only in the child prevents duplicate background executions.
    For production, deploy with a single-process multi-threaded WSGI server such
    as Waitress (waitress-serve --threads=4 --host=0.0.0.0 --port=5000 app:app)
    so only one APScheduler instance runs across the application.
    """
    if not debug_mode:
        return True
    return os.environ.get("WERKZEUG_RUN_MAIN") == "true"


def _schedule_job(interval_seconds: int) -> None:
    if _scheduler is None:
        return
    seconds = max(10, int(interval_seconds))
    trigger = IntervalTrigger(seconds=seconds)
    if _scheduler.get_job(JOB_ID):
        _scheduler.reschedule_job(JOB_ID, trigger=trigger)
    else:
        _scheduler.add_job(
            func=_scheduled_job,
            trigger=trigger,
            id=JOB_ID,
            name="Automated Website Health Monitoring",
            max_instances=1,
            coalesce=True,
            misfire_grace_time=30,
            replace_existing=True,
        )


def init_scheduler(start_if_enabled: bool = True) -> BackgroundScheduler:
    """Initialize a singleton APScheduler BackgroundScheduler safely."""
    global _scheduler
    with _scheduler_lock:
        if _scheduler is None:
            _scheduler = BackgroundScheduler(daemon=True)
            _scheduler.start()
            atexit.register(shutdown_scheduler)
            logger.info("APScheduler BackgroundScheduler initialized.")

        if start_if_enabled:
            settings = get_monitoring_settings()
            if settings["monitoring_enabled"]:
                _schedule_job(settings["interval_seconds"])
        return _scheduler


def start_monitoring(
    interval_seconds: Optional[int] = None, db_path: Optional[str] = None
) -> Dict[str, Any]:
    init_scheduler(start_if_enabled=False)
    settings = update_monitoring_settings(
        monitoring_enabled=True,
        interval_seconds=interval_seconds,
        db_path=db_path,
    )
    with _scheduler_lock:
        _schedule_job(settings["interval_seconds"])
    return get_monitoring_status(db_path=db_path)


def stop_monitoring(db_path: Optional[str] = None) -> Dict[str, Any]:
    init_scheduler(start_if_enabled=False)
    with _scheduler_lock:
        if _scheduler and _scheduler.get_job(JOB_ID):
            _scheduler.remove_job(JOB_ID)
    update_monitoring_settings(monitoring_enabled=False, db_path=db_path)
    return get_monitoring_status(db_path=db_path)


def update_monitoring_interval(
    interval_seconds: int, db_path: Optional[str] = None
) -> Dict[str, Any]:
    settings = update_monitoring_settings(
        interval_seconds=interval_seconds, db_path=db_path
    )
    with _scheduler_lock:
        if settings["monitoring_enabled"] and _scheduler is not None:
            _schedule_job(settings["interval_seconds"])
    return get_monitoring_status(db_path=db_path)


def get_monitoring_status(db_path: Optional[str] = None) -> Dict[str, Any]:
    settings = get_monitoring_settings(db_path=db_path)
    job = _scheduler.get_job(JOB_ID) if _scheduler else None
    return {
        "monitoring_enabled": settings["monitoring_enabled"],
        "interval_seconds": settings["interval_seconds"],
        "updated_at": settings["updated_at"],
        "scheduler_running": bool(_scheduler and _scheduler.running),
        "next_run_at": job.next_run_time.isoformat() if job and job.next_run_time else None,
        "is_checking_now": is_checking_now(),
    }


def shutdown_scheduler() -> None:
    global _scheduler
    with _scheduler_lock:
        if _scheduler is not None and _scheduler.running:
            _scheduler.shutdown(wait=False)
            _scheduler = None
