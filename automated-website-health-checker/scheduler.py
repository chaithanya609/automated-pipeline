import atexit
import os
import threading
from typing import Any, Dict, Optional

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.interval import IntervalTrigger

from database import get_monitoring_settings, update_monitoring_settings
from health_checker import check_all_websites, is_check_in_progress

JOB_ID = "website_health_monitoring_job"

_scheduler_lock = threading.Lock()
_scheduler: Optional[BackgroundScheduler] = None


def _run_scheduled_job() -> None:
    check_all_websites(include_disabled=False)


def init_scheduler(start_if_enabled: bool = True) -> BackgroundScheduler:
    """Initialize a single BackgroundScheduler instance safely across Flask reloader processes."""
    global _scheduler
    with _scheduler_lock:
        if _scheduler is None:
            _scheduler = BackgroundScheduler(daemon=True)
            _scheduler.start()
            atexit.register(shutdown_scheduler)

        if start_if_enabled:
            settings = get_monitoring_settings()
            if settings["is_running"]:
                _schedule_or_reschedule_job(settings["interval_minutes"])
        return _scheduler


def _schedule_or_reschedule_job(interval_minutes: int) -> None:
    if _scheduler is None:
        return
    minutes = max(1, int(interval_minutes))
    trigger = IntervalTrigger(minutes=minutes)
    existing = _scheduler.get_job(JOB_ID)
    if existing:
        _scheduler.reschedule_job(JOB_ID, trigger=trigger)
    else:
        _scheduler.add_job(
            func=_run_scheduled_job,
            trigger=trigger,
            id=JOB_ID,
            name="Automated Website Health Check",
            max_instances=1,
            coalesce=True,
            misfire_grace_time=30,
            replace_existing=True,
        )


def start_monitoring(
    interval_minutes: Optional[int] = None,
    timeout_seconds: Optional[int] = None,
) -> Dict[str, Any]:
    init_scheduler(start_if_enabled=False)
    settings = update_monitoring_settings(
        is_running=True,
        interval_minutes=interval_minutes,
        timeout_seconds=timeout_seconds,
    )
    with _scheduler_lock:
        _schedule_or_reschedule_job(settings["interval_minutes"])
    return get_scheduler_status()


def stop_monitoring() -> Dict[str, Any]:
    init_scheduler(start_if_enabled=False)
    with _scheduler_lock:
        if _scheduler and _scheduler.get_job(JOB_ID):
            _scheduler.remove_job(JOB_ID)
    update_monitoring_settings(is_running=False)
    return get_scheduler_status()


def update_scheduler_settings(
    interval_minutes: Optional[int] = None,
    timeout_seconds: Optional[int] = None,
) -> Dict[str, Any]:
    settings = update_monitoring_settings(
        interval_minutes=interval_minutes,
        timeout_seconds=timeout_seconds,
    )
    with _scheduler_lock:
        if settings["is_running"] and _scheduler is not None:
            _schedule_or_reschedule_job(settings["interval_minutes"])
    return get_scheduler_status()


def get_scheduler_status() -> Dict[str, Any]:
    settings = get_monitoring_settings()
    return {
        "is_running": settings["is_running"],
        "interval_minutes": settings["interval_minutes"],
        "timeout_seconds": settings["timeout_seconds"],
        "last_run_at": settings["last_run_at"],
        "is_checking_now": is_check_in_progress(),
    }


def shutdown_scheduler() -> None:
    global _scheduler
    with _scheduler_lock:
        if _scheduler is not None and _scheduler.running:
            _scheduler.shutdown(wait=False)
            _scheduler = None


def should_start_scheduler_in_current_process(debug_mode: bool) -> bool:
    """Prevent duplicate schedulers when Flask Werkzeug reloader is active."""
    if not debug_mode:
        return True
    return os.environ.get("WERKZEUG_RUN_MAIN") == "true"
