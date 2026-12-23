from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select

from .auth import aware
from .config import settings
from .database import now
from .models import MediaAsset, OutputAsset, ProcessingJob, ProcessingStep, Project


def project_owned(db, id: UUID, user_id: UUID):
    project = db.scalar(
        select(Project).where(
            Project.id == id, Project.user_id == user_id, Project.deleted_at.is_(None)
        )
    )
    if not project:
        raise HTTPException(404, "Project not found.")
    if aware(project.expires_at) <= now():
        raise HTTPException(
            410,
            "This project has reached its retention deadline. Its media is no longer accessible.",
        )
    return project


def asset_owned(db, id, user_id):
    asset = db.get(MediaAsset, id)
    if not asset:
        raise HTTPException(404, "Media not found.")
    project = project_owned(db, asset.project_id, user_id)
    return asset, project


def job_owned(db, id, user_id):
    job = db.get(ProcessingJob, id)
    if not job:
        raise HTTPException(404, "Job not found.")
    project = project_owned(db, job.project_id, user_id)
    return job, project


def project_dto(project):
    return {
        "id": str(project.id),
        "name": project.name,
        "created_at": project.created_at.isoformat(),
        "updated_at": project.updated_at.isoformat(),
        "expires_at": project.expires_at.isoformat(),
    }


def asset_dto(asset):
    return {
        "id": str(asset.id),
        "name": asset.name,
        "kind": asset.kind,
        "size": asset.size,
        "state": asset.state,
        "position": asset.position,
        "metadata": asset.media_info,
        "has_proxy": bool(asset.proxy_key),
        "has_thumbnail": bool(asset.thumbnail_key),
        "expires_at": asset.expires_at.isoformat(),
        "error": asset.error.replace(str(settings().data_dir), "[private storage]")
        if asset.error
        else None,
    }


def job_dto(db, job):
    steps = list(
        db.scalars(
            select(ProcessingStep)
            .where(ProcessingStep.job_id == job.id)
            .order_by(ProcessingStep.created_at)
        )
    )
    return {
        "id": str(job.id),
        "kind": job.kind,
        "state": job.state,
        "progress": job.progress,
        "phase": job.phase,
        "attempts": job.attempts,
        "cancel_requested": job.cancel_requested,
        "error": job.error,
        "created_at": job.created_at.isoformat(),
        "steps": [
            {"key": step.key, "state": step.state, "progress": step.progress} for step in steps
        ],
        "selected_operations": job.plan.get("selected_operations", []),
    }


def output_dto(output):
    return {
        "id": str(output.id),
        "asset_id": str(output.asset_id) if output.asset_id else None,
        "job_id": str(output.job_id),
        "name": output.name,
        "size": output.size,
        "verification": output.verification,
        "has_preview": bool(output.proxy_key),
        "expires_at": output.expires_at.isoformat(),
        "kind": output.verification.get("kind", "video"),
    }


def output_owned(db, id, user_id):
    output = db.get(OutputAsset, id)
    if not output:
        raise HTTPException(404, "Output not found.")
    project = project_owned(db, output.project_id, user_id)
    job = db.get(ProcessingJob, output.job_id)
    if not job or job.state != "succeeded":
        raise HTTPException(409, "The output has not passed the complete processing workflow yet.")
    if aware(output.expires_at) <= now():
        raise HTTPException(410, "This output has expired under the retention policy.")
    return output, project
