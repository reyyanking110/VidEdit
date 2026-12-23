import json
import resource
import secrets
import threading
import time
from datetime import timedelta
from uuid import UUID

from celery import Celery
from celery.signals import worker_ready, worker_shutdown
from sqlalchemy import select

from .auth import redis_client
from .config import settings
from .database import now, session_scope
from .media import Cancelled, InvalidMedia
from .models import ProcessingJob, ProcessingLog, ProcessingStep, Project
from .providers import provider_status

cfg = settings()
celery = Celery("video_studio", broker=cfg.redis_url)
celery.conf.update(
    task_default_queue="cpu",
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    task_ignore_result=True,
    task_acks_late=True,
    task_reject_on_worker_lost=True,
    worker_prefetch_multiplier=1,
    task_time_limit=cfg.task_time_limit,
    task_soft_time_limit=cfg.task_time_limit - 30,
    broker_transport_options={"visibility_timeout": cfg.task_time_limit + 600},
    broker_connection_retry_on_startup=True,
    task_routes={"studio.maintenance": {"queue": "maintenance"}},
    beat_schedule={"retention-and-recovery": {"task": "studio.maintenance", "schedule": 60.0}},
)


def worker_status():
    try:
        client = redis_client()
        workers = [
            json.loads(value)
            for key in client.scan_iter("studio:worker:*")
            if (value := client.get(key))
        ]
    except Exception:
        workers = []
    processors = [item for item in workers if item.get("queue", "cpu") in ("cpu", "gpu")]
    providers = provider_status()
    for name in providers:
        live = [
            item["providers"][name]
            for item in processors
            if item.get("providers", {}).get(name, {}).get("available")
        ]
        if live:
            providers[name] = live[0]
    return {
        "online": bool(processors),
        "maintenance_online": any(item.get("queue") == "maintenance" for item in workers),
        "workers": processors,
        "providers": providers,
    }


@worker_ready.connect
def heartbeat(sender=None, **kwargs):
    def loop():
        key = f"studio:worker:{sender.hostname}"
        while True:
            try:
                redis_client().set(
                    key,
                    json.dumps(
                        {
                            "name": sender.hostname,
                            "heartbeat": now().isoformat(),
                            "max_rss_mib": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
                            / 1024,
                            "providers": provider_status(),
                            "queue": cfg.worker_queue,
                            "concurrency_policy": "one task per worker; separate GPU queue",
                        }
                    ),
                    ex=45,
                )
            except Exception:
                pass
            time.sleep(15)

    threading.Thread(target=loop, daemon=True).start()


@worker_shutdown.connect
def remove_heartbeat(sender=None, **kwargs):
    try:
        redis_client().delete(f"studio:worker:{sender.hostname}")
    except Exception:
        pass


def enqueue(job_id: UUID, queue=None):
    if queue is None:
        queue = "cpu"
        with session_scope() as db:
            job = db.get(ProcessingJob, job_id)
            if job and job.kind == "analysis":
                workers = worker_status()["workers"]
                if any(
                    worker.get("queue") == "gpu" and worker["providers"]["semantic"]["available"]
                    for worker in workers
                ):
                    queue = "gpu"
    try:
        execute.apply_async(args=[str(job_id)], queue=queue)
    except Exception:
        with session_scope() as db:
            if job := db.get(ProcessingJob, job_id):
                job.phase = "Queue unavailable; saved for recovery"


class JobContext:
    def __init__(self, job_id: UUID, token: str):
        self.id, self.token = job_id, token
        self.step_index, self.total_steps = 0, 1
        self.last_write, self.last_check = 0.0, 0.0
        self.cancel_cache = False
        self.lease_lost = False

    def cancelled(self):
        if self.lease_lost:
            return True
        if time.monotonic() - self.last_check < 0.3:
            return self.cancel_cache
        self.last_check = time.monotonic()
        with session_scope() as db:
            job = db.get(ProcessingJob, self.id)
            project = db.get(Project, job.project_id) if job else None
            self.cancel_cache = (
                not job
                or not project
                or bool(project.deleted_at)
                or project.expires_at <= now()
                or job.cancel_requested
                or job.worker_token != self.token
            )
        return self.cancel_cache

    def check(self):
        if self.cancelled():
            raise Cancelled("Processing cancelled. Original media is unchanged.")

    def progress(self, key: str, value: float, force=False):
        self.check()
        if not force and time.monotonic() - self.last_write < 0.5:
            return
        self.last_write = time.monotonic()
        value = max(0, min(1, float(value)))
        with session_scope() as db:
            job = db.get(ProcessingJob, self.id)
            if not job or job.worker_token != self.token:
                raise Cancelled("The processing lease was replaced.")
            job.phase = key
            job.progress = max(
                job.progress, min(0.999, (self.step_index + value) / self.total_steps)
            )
            job.heartbeat_at = now()
            step = db.scalar(
                select(ProcessingStep).where(
                    ProcessingStep.job_id == self.id, ProcessingStep.key == key
                )
            )
            if step:
                step.progress = max(step.progress, value)

    def step(self, key: str, work, valid=None):
        self.check()
        with session_scope() as db:
            step = db.scalar(
                select(ProcessingStep).where(
                    ProcessingStep.job_id == self.id, ProcessingStep.key == key
                )
            )
            if not step:
                step = ProcessingStep(job_id=self.id, key=key, state="running", started_at=now())
                db.add(step)
                db.flush()
            if step.state == "completed" and (valid is None or valid(step.checkpoint)):
                result = step.checkpoint
                self.step_index += 1
                return result
            step.state = "running"
            step.started_at = now()
            step.progress = 0
        self.progress(key, 0, True)
        result = work(lambda value: self.progress(key, value)) or {}
        self.check()
        with session_scope() as db:
            step = db.scalar(
                select(ProcessingStep).where(
                    ProcessingStep.job_id == self.id, ProcessingStep.key == key
                )
            )
            step.state = "completed"
            step.progress = 1
            step.completed_at = now()
            step.checkpoint = result
        self.step_index += 1
        return result


@celery.task(bind=True, name="studio.execute", max_retries=3)
def execute(self, job_id: str):
    import shutil

    from .execution import run_job
    from .storage import storage

    id = UUID(job_id)
    lock = redis_client().lock(
        f"studio:lease:{id}", timeout=cfg.job_lease_seconds, blocking_timeout=0
    )
    if not lock.acquire(blocking=False):
        return
    token = secrets.token_urlsafe(24)
    stop = threading.Event()
    context = JobContext(id, token)
    # redis-py's lock token is thread-local by default; renewal stays in this thread
    # through a separate lock object using the acquired, documented token.
    lease_token = lock.local.token

    def renew():
        while not stop.wait(max(1, cfg.job_lease_seconds / 4)):
            try:
                renewal = redis_client().lock(
                    f"studio:lease:{id}", timeout=cfg.job_lease_seconds, thread_local=False
                )
                renewal.local.token = lease_token
                renewal.extend(cfg.job_lease_seconds, replace_ttl=True)
                with session_scope() as db:
                    job = db.get(ProcessingJob, id)
                    if job and job.worker_token == token:
                        job.heartbeat_at = now()
            except Exception:
                context.lease_lost = True
                return

    try:
        with session_scope() as db:
            job = db.scalar(select(ProcessingJob).where(ProcessingJob.id == id).with_for_update())
            if not job or job.state in ("succeeded", "cancelled", "failed"):
                return
            if job.cancel_requested:
                job.state = "cancelled"
                job.completed_at = now()
                return
            job.worker_token = token
            job.state = "running"
            job.started_at = job.started_at or now()
            job.heartbeat_at = now()
            job.attempts += 1
        thread = threading.Thread(target=renew, daemon=True)
        thread.start()
        run_job(context)
        context.check()
        with session_scope() as db:
            job = db.scalar(select(ProcessingJob).where(ProcessingJob.id == id).with_for_update())
            project = db.get(Project, job.project_id) if job else None
            if (
                not job
                or job.worker_token != token
                or job.cancel_requested
                or not project
                or project.deleted_at
                or project.expires_at <= now()
            ):
                raise Cancelled("Cancellation won the final publication race.")
            if job.worker_token == token:
                job.state = "succeeded"
                job.progress = 1
                job.phase = "Completed"
                job.completed_at = now()
                job.error = None
                db.add(
                    ProcessingLog(
                        job_id=id,
                        message=f"Completed actual processing. Python task peak RSS: {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024:.1f} MiB (excludes FFmpeg child memory).",
                    )
                )
    except Cancelled:
        with session_scope() as db:
            job = db.get(ProcessingJob, id)
            if job and job.worker_token == token:
                job.state = "cancelled"
                job.phase = "Cancelled"
                job.completed_at = now()
                storage().delete_prefix(
                    f"users/{db.get(Project, job.project_id).user_id}/projects/{job.project_id}/jobs/{id}"
                )
    except Exception as error:
        from botocore.exceptions import BotoCoreError, ClientError

        transient = isinstance(error, (OSError, BotoCoreError)) and not isinstance(
            error, InvalidMedia
        )
        if isinstance(error, ClientError):
            transient = error.response.get("ResponseMetadata", {}).get("HTTPStatusCode", 0) >= 500
        message = str(error).replace(str(cfg.data_dir), "[private storage]")[-2000:]
        with session_scope() as db:
            job = db.get(ProcessingJob, id)
            if job and job.worker_token == token:
                job.error = message
                job.phase = (
                    "Retrying transient failure"
                    if transient and self.request.retries < cfg.max_job_retries
                    else "Processing failed"
                )
                job.state = (
                    "queued"
                    if transient and self.request.retries < cfg.max_job_retries
                    else "failed"
                )
                if job.state == "failed":
                    job.completed_at = now()
                db.add(
                    ProcessingLog(
                        job_id=id, level="warning" if transient else "error", message=message
                    )
                )
        if transient and self.request.retries < cfg.max_job_retries:
            raise self.retry(
                exc=error, countdown=min(60, 2 ** (self.request.retries + 1))
            ) from error
    finally:
        stop.set()
        shutil.rmtree(cfg.data_dir / "scratch" / str(id), ignore_errors=True)
        try:
            lock.release()
        except Exception:
            pass


@celery.task(name="studio.maintenance")
def maintenance():
    from .execution import cleanup_retention

    cleanup_retention()
    with session_scope() as db:
        stale = list(
            db.scalars(
                select(ProcessingJob).where(
                    ProcessingJob.state == "running",
                    ProcessingJob.heartbeat_at
                    < now() - timedelta(seconds=cfg.job_lease_seconds + 15),
                )
            )
        )
        undispatched = list(
            db.scalars(
                select(ProcessingJob).where(
                    ProcessingJob.state == "queued",
                    ProcessingJob.created_at < now() - timedelta(seconds=45),
                )
            )
        )
        ids = []
        for job in stale + undispatched:
            if job.attempts < cfg.max_job_retries and not job.cancel_requested:
                job.state = "queued"
                job.phase = "Recovering from an interrupted worker"
                ids.append(job.id)
            elif job.cancel_requested:
                job.state = "cancelled"
                job.phase = "Cancelled"
                job.completed_at = now()
            else:
                job.state = "failed"
                job.phase = "Worker recovery limit reached"
                job.completed_at = now()
    for id in ids:
        enqueue(id)
