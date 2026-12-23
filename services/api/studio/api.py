import hashlib
from datetime import timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .auth import (
    CSRF_COOKIE,
    PASSWORDS,
    SESSION_COOKIE,
    Identity,
    check_origin,
    identity,
    password_valid,
    start_session,
    throttle,
)
from .config import settings
from .contracts import Credentials, Profile, ProjectInput
from .database import get_db, now
from .jobs import enqueue, worker_status
from .models import (
    EnhancementProfile,
    MediaAsset,
    OutputAsset,
    ProcessingJob,
    ProcessingLog,
    Project,
    User,
    VideoAnalysis,
)
from .planning import build_plan, operation_catalog
from .resources import (
    asset_dto,
    asset_owned,
    job_dto,
    job_owned,
    output_dto,
    output_owned,
    project_dto,
    project_owned,
)
from .storage import storage

router = APIRouter(prefix="/api/v1")


@router.post("/auth/register", status_code=201, tags=["authentication"])
def register(
    payload: Credentials, request: Request, response: Response, db: Session = Depends(get_db)
):
    check_origin(request)
    if not settings().allow_registration:
        raise HTTPException(403, "New registrations are disabled on this installation.")
    throttle("register:" + str(request.client.host), 20)
    if db.scalar(select(User).where(User.email == payload.email)):
        raise HTTPException(409, "This email already has an account. Sign in instead.")
    user = User(email=payload.email, password_hash=PASSWORDS.hash(payload.password))
    db.add(user)
    try:
        db.flush()
    except IntegrityError as error:
        raise HTTPException(409, "This email already has an account.") from error
    return start_session(db, user, response)


@router.post("/auth/login", tags=["authentication"])
def login(
    payload: Credentials, request: Request, response: Response, db: Session = Depends(get_db)
):
    check_origin(request)
    throttle(
        "login:" + hashlib.sha256((payload.email + str(request.client.host)).encode()).hexdigest(),
        15,
        900,
    )
    user = db.scalar(select(User).where(User.email == payload.email))
    if not password_valid(user.password_hash if user else None, payload.password):
        raise HTTPException(401, "Email or password is incorrect.")
    return start_session(db, user, response)


@router.get("/auth/me", tags=["authentication"])
def me(who: Identity = Depends(identity)):
    return {
        "user": {"id": str(who.user.id), "email": who.user.email},
        "csrf_token": who.session.csrf_token,
    }


@router.post("/auth/logout", status_code=204, tags=["authentication"])
def logout(response: Response, who: Identity = Depends(identity), db: Session = Depends(get_db)):
    db.delete(who.session)
    response.delete_cookie(SESSION_COOKIE, path="/api/v1")
    response.delete_cookie(CSRF_COOKIE, path="/")


@router.get("/capabilities", tags=["system"])
def capabilities(who: Identity = Depends(identity)):
    workers = worker_status()
    return {
        "worker_online": workers["online"],
        "providers": workers["providers"],
        "operations": operation_catalog(workers["providers"]),
        "limits": {
            "max_clips": settings().max_assets,
            "max_file_bytes": settings().max_file_bytes,
            "part_bytes": settings().upload_part_bytes,
            "retention_days": settings().retention_days,
        },
        "runtime": settings().environment,
        "storage": settings().storage_backend,
        "privacy": "Files are uploaded to this installation for private server-side processing. They are not kept solely in your browser. No paid AI API is used.",
    }


@router.get("/projects", tags=["projects"])
def projects(who: Identity = Depends(identity), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(Project)
        .where(
            Project.user_id == who.user.id, Project.deleted_at.is_(None), Project.expires_at > now()
        )
        .order_by(Project.updated_at.desc())
        .limit(100)
    )
    return [project_dto(p) for p in rows]


@router.post("/projects", status_code=201, tags=["projects"])
def create_project(
    payload: ProjectInput, who: Identity = Depends(identity), db: Session = Depends(get_db)
):
    count = db.scalar(
        select(func.count(Project.id)).where(
            Project.user_id == who.user.id, Project.deleted_at.is_(None)
        )
    )
    if count >= 100:
        raise HTTPException(429, "Delete an old project before creating more than 100 projects.")
    project = Project(
        user_id=who.user.id,
        name=payload.name,
        expires_at=now() + timedelta(days=settings().retention_days),
    )
    db.add(project)
    db.flush()
    db.add(EnhancementProfile(project_id=project.id, settings=Profile().model_dump(mode="json")))
    return project_dto(project)


@router.get("/projects/{project_id}", tags=["projects"])
def get_project(project_id: UUID, who: Identity = Depends(identity), db: Session = Depends(get_db)):
    project = project_owned(db, project_id, who.user.id)
    assets = list(
        db.scalars(
            select(MediaAsset)
            .where(MediaAsset.project_id == project_id)
            .order_by(MediaAsset.position, MediaAsset.created_at)
        )
    )
    jobs = list(
        db.scalars(
            select(ProcessingJob)
            .where(ProcessingJob.project_id == project_id)
            .order_by(ProcessingJob.created_at.desc())
            .limit(100)
        )
    )
    analyses = list(
        db.scalars(
            select(VideoAnalysis)
            .join(MediaAsset, VideoAnalysis.asset_id == MediaAsset.id)
            .where(MediaAsset.project_id == project_id)
            .order_by(VideoAnalysis.created_at.desc())
        )
    )
    latest = {}
    for analysis in analyses:
        if str(analysis.asset_id) not in latest:
            result = analysis.result
            latest[str(analysis.asset_id)] = {
                "id": str(analysis.id),
                "status": result["status"],
                "coverage": result["coverage"],
                "diagnoses": result["diagnoses"],
                "recommendations": result["recommendations"],
                "scene_changes": result["scene_changes"],
                "understanding": result["understanding"],
                "subjects": {
                    "status": result["subjects"]["status"],
                    "observations": result["subjects"]["observations"][:30],
                    "limitations": result["subjects"]["limitations"],
                },
                "speech": {
                    key: value for key, value in result["speech"].items() if key != "segments"
                },
                "providers": result["providers"],
            }
    outputs = list(
        db.scalars(
            select(OutputAsset)
            .join(ProcessingJob, OutputAsset.job_id == ProcessingJob.id)
            .where(
                OutputAsset.project_id == project_id,
                ProcessingJob.state == "succeeded",
                OutputAsset.expires_at > now(),
            )
            .order_by(OutputAsset.created_at.desc())
        )
    )
    profile = db.scalar(
        select(EnhancementProfile).where(EnhancementProfile.project_id == project_id)
    )
    return {
        **project_dto(project),
        "assets": [asset_dto(a) for a in assets],
        "analyses": latest,
        "jobs": [job_dto(db, j) for j in jobs],
        "outputs": [output_dto(o) for o in outputs],
        "profile": profile.settings if profile else Profile().model_dump(mode="json"),
    }


@router.patch("/projects/{project_id}", tags=["projects"])
def rename_project(
    project_id: UUID,
    payload: ProjectInput,
    who: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    project = project_owned(db, project_id, who.user.id)
    project.name = payload.name
    project.updated_at = now()
    return project_dto(project)


@router.delete("/projects/{project_id}", status_code=202, tags=["projects"])
def remove_project(
    project_id: UUID, who: Identity = Depends(identity), db: Session = Depends(get_db)
):
    project = project_owned(db, project_id, who.user.id)
    project.deleted_at = now()
    jobs = list(
        db.scalars(
            select(ProcessingJob).where(
                ProcessingJob.project_id == project_id,
                ProcessingJob.state.in_(("queued", "running")),
            )
        )
    )
    for job in jobs:
        job.cancel_requested = True
        if job.state == "queued":
            job.state = "cancelled"
            job.phase = "Cancelled"
            job.completed_at = now()
    db.commit()
    from .execution import delete_project

    delete_project(project_id)
    return {
        "state": "deleting",
        "message": "Access is revoked immediately. Stored objects are removed; active workers are cancelled before final database cleanup.",
    }


@router.delete("/media/{asset_id}", status_code=204, tags=["media"])
def remove_media(asset_id: UUID, who: Identity = Depends(identity), db: Session = Depends(get_db)):
    asset, project = asset_owned(db, asset_id, who.user.id)
    active = db.scalar(
        select(ProcessingJob.id)
        .where(
            ProcessingJob.project_id == project.id, ProcessingJob.state.in_(("queued", "running"))
        )
        .limit(1)
    )
    if active:
        raise HTTPException(409, "Cancel or finish active project jobs before deleting a source.")
    from .models import UploadSession

    upload = db.scalar(select(UploadSession).where(UploadSession.asset_id == asset.id))
    if upload and upload.state == "open":
        storage().abort(asset.source_key, upload.provider_upload_id)
    from .execution import asset_prefix

    storage().delete_prefix(asset_prefix(project, asset))
    db.delete(asset)


@router.post("/projects/{project_id}/analysis", status_code=202, tags=["analysis"])
def start_analysis(
    project_id: UUID, who: Identity = Depends(identity), db: Session = Depends(get_db)
):
    project = project_owned(db, project_id, who.user.id)
    db.refresh(project, with_for_update=True)
    assets = list(
        db.scalars(
            select(MediaAsset)
            .where(MediaAsset.project_id == project_id, MediaAsset.kind == "video")
            .order_by(MediaAsset.position)
        )
    )
    if not assets or any(asset.state != "ready" for asset in assets):
        raise HTTPException(
            409, "Upload and validate every video first; remove or retry invalid sources."
        )
    active = db.scalar(
        select(ProcessingJob).where(
            ProcessingJob.project_id == project_id,
            ProcessingJob.kind.in_(("analysis", "render")),
            ProcessingJob.state.in_(("queued", "running")),
        )
    )
    if active:
        raise HTTPException(409, "This project already has an active analysis or enhancement job.")
    job = ProcessingJob(
        project_id=project_id,
        kind="analysis",
        plan={"asset_ids": [str(asset.id) for asset in assets]},
    )
    db.add(job)
    db.flush()
    result = job_dto(db, job)
    db.commit()
    enqueue(job.id)
    return result


@router.get("/analysis/{analysis_id}", tags=["analysis"])
def analysis_result(
    analysis_id: UUID, who: Identity = Depends(identity), db: Session = Depends(get_db)
):
    result = db.get(VideoAnalysis, analysis_id)
    if not result:
        raise HTTPException(404, "Analysis not found.")
    asset_owned(db, result.asset_id, who.user.id)
    return {"id": str(result.id), "asset_id": str(result.asset_id), "result": result.result}


@router.put("/projects/{project_id}/settings", tags=["enhancements"])
def save_settings(
    project_id: UUID,
    payload: Profile,
    who: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    project_owned(db, project_id, who.user.id)
    catalog = {item["id"]: item for item in operation_catalog(worker_status()["providers"])}
    for operation, enabled in payload.operations.model_dump().items():
        if enabled and not catalog[operation]["available"]:
            raise HTTPException(
                422,
                f"{catalog[operation]['label']} is unavailable. No placeholder operation was saved.",
            )
    profile = db.scalar(
        select(EnhancementProfile).where(EnhancementProfile.project_id == project_id)
    )
    if not profile:
        profile = EnhancementProfile(project_id=project_id, settings={})
        db.add(profile)
    profile.settings = payload.model_dump(mode="json")
    profile.version = (profile.version or 0) + 1
    return {"version": profile.version, "settings": profile.settings}


@router.post("/projects/{project_id}/plan", tags=["enhancements"])
def execution_plan(
    project_id: UUID,
    payload: Profile,
    who: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    project_owned(db, project_id, who.user.id)
    try:
        return build_plan(db, project_id, payload, worker_status()["providers"])
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@router.post("/projects/{project_id}/jobs", status_code=202, tags=["jobs"])
def start_processing(
    project_id: UUID,
    payload: Profile,
    who: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    project = project_owned(db, project_id, who.user.id)
    db.refresh(project, with_for_update=True)
    active = db.scalar(
        select(ProcessingJob.id)
        .where(
            ProcessingJob.project_id == project_id, ProcessingJob.state.in_(("queued", "running"))
        )
        .limit(1)
    )
    if active:
        raise HTTPException(
            409, "Wait for the active project task, or cancel it before starting another."
        )
    try:
        plan = build_plan(db, project_id, payload, worker_status()["providers"])
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    job = ProcessingJob(project_id=project_id, kind="render", plan=plan)
    db.add(job)
    db.flush()
    result = job_dto(db, job)
    db.commit()
    enqueue(job.id)
    return result


@router.get("/jobs/{job_id}", tags=["jobs"])
def get_job(job_id: UUID, who: Identity = Depends(identity), db: Session = Depends(get_db)):
    job, _ = job_owned(db, job_id, who.user.id)
    logs = db.scalars(
        select(ProcessingLog)
        .where(ProcessingLog.job_id == job_id)
        .order_by(ProcessingLog.created_at.desc())
        .limit(30)
    )
    return {
        **job_dto(db, job),
        "logs": [
            {"level": row.level, "message": row.message, "time": row.created_at.isoformat()}
            for row in logs
        ],
    }


@router.post("/jobs/{job_id}/cancel", tags=["jobs"])
def cancel_job(job_id: UUID, who: Identity = Depends(identity), db: Session = Depends(get_db)):
    job, _ = job_owned(db, job_id, who.user.id)
    if job.state in ("queued", "running"):
        job.cancel_requested = True
        job.phase = "Cancellation requested"
        if job.state == "queued":
            job.state = "cancelled"
            job.phase = "Cancelled"
            job.completed_at = now()
    return job_dto(db, job)


@router.delete("/outputs/{output_id}", status_code=204, tags=["outputs"])
def remove_output(
    output_id: UUID, who: Identity = Depends(identity), db: Session = Depends(get_db)
):
    output, _ = output_owned(db, output_id, who.user.id)
    for key in (output.object_key, output.proxy_key, output.reference_key):
        if key:
            storage().delete(key)
    db.delete(output)


@router.post("/jobs/{job_id}/retry", status_code=202, tags=["jobs"])
def retry_job(job_id: UUID, who: Identity = Depends(identity), db: Session = Depends(get_db)):
    job, project = job_owned(db, job_id, who.user.id)
    db.refresh(project, with_for_update=True)
    if job.state != "failed":
        raise HTTPException(
            409,
            "Only a failed job may be retried. Cancelled jobs require a new explicit execution plan.",
        )
    if job.attempts >= 8:
        raise HTTPException(
            409,
            "The manual retry limit was reached. Correct the source/configuration and create a new job.",
        )
    active = db.scalar(
        select(ProcessingJob.id)
        .where(
            ProcessingJob.project_id == project.id, ProcessingJob.state.in_(("queued", "running"))
        )
        .limit(1)
    )
    if active:
        raise HTTPException(409, "Wait for or cancel the current project job first.")
    if job.kind == "ingest":
        asset = db.get(MediaAsset, UUID(job.plan["asset_id"]))
        if not asset or asset.state == "invalid" or not storage().exists(asset.source_key):
            raise HTTPException(
                422,
                "Invalid source files are discarded. Remove this source and upload a valid file instead of retrying it.",
            )
    job.state = "queued"
    job.error = None
    job.phase = "Waiting to resume verified checkpoints"
    job.completed_at = None
    job.cancel_requested = False
    db.flush()
    result = job_dto(db, job)
    db.commit()
    enqueue(job.id)
    return result
