import asyncio
import math
import os
import tempfile
from datetime import timedelta
from pathlib import Path
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from itsdangerous import BadSignature, SignatureExpired
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .auth import Identity, aware, identity
from .config import settings
from .contracts import UploadInput
from .database import get_db, now
from .jobs import enqueue
from .models import MediaAsset, ProcessingJob, UploadSession
from .resources import asset_owned, project_owned
from .storage import S3Storage, grants, storage

router = APIRouter(prefix="/api/v1", tags=["resumable uploads"])


def owned_upload(db, id, user_id, lock=False):
    statement = select(UploadSession).where(UploadSession.id == id)
    if lock:
        statement = statement.with_for_update()
    upload = db.scalar(statement)
    if not upload:
        raise HTTPException(404, "Upload session not found.")
    asset, project = asset_owned(db, upload.asset_id, user_id)
    return upload, asset, project


def open_upload(upload):
    if upload.state != "open" or aware(upload.expires_at) <= now():
        raise HTTPException(409, "This upload is closed or expired. Start a new upload session.")


def upload_dto(upload, asset, include_parts=True):
    return {
        "id": str(upload.id),
        "asset_id": str(asset.id),
        "state": upload.state,
        "part_bytes": upload.part_bytes,
        "part_count": math.ceil(asset.size / upload.part_bytes),
        "fingerprint": upload.fingerprint,
        "expires_at": upload.expires_at.isoformat(),
        "parts": storage().parts(asset.source_key, upload.provider_upload_id)
        if upload.state == "open" and include_parts
        else [],
    }


@router.post("/projects/{project_id}/uploads", status_code=201)
def initialize_upload(
    project_id: UUID,
    payload: UploadInput,
    who: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    project = project_owned(db, project_id, who.user.id)
    # Serialize quota reservations across simultaneous file uploads.
    db.refresh(project, with_for_update=True)
    cfg = settings()
    suffix = Path(payload.name).suffix.lower()
    allowed = (
        {".mp4", ".mov", ".webm", ".mkv", ".m4v", ".avi"}
        if payload.kind == "video"
        else {".wav", ".mp3", ".m4a", ".aac", ".ogg", ".flac"}
    )
    if suffix not in allowed:
        raise HTTPException(
            422,
            "Choose a supported video/audio container. File contents will also be validated by the worker.",
        )
    if payload.size > cfg.max_file_bytes:
        raise HTTPException(
            413, f"Each source must be smaller than {cfg.max_file_bytes // 1024**3} GiB."
        )
    count, total = db.execute(
        select(func.count(MediaAsset.id), func.coalesce(func.sum(MediaAsset.size), 0)).where(
            MediaAsset.project_id == project_id
        )
    ).one()
    if count >= cfg.max_assets or total + payload.size > cfg.max_project_bytes:
        raise HTTPException(
            413, "This project has reached its configured clip-count or storage quota."
        )
    asset = MediaAsset(
        project_id=project.id,
        name=payload.name,
        size=payload.size,
        mime=payload.mime,
        kind=payload.kind,
        position=count,
        source_key="pending",
        expires_at=project.expires_at,
    )
    db.add(asset)
    db.flush()
    asset.source_key = f"users/{who.user.id}/projects/{project.id}/media/{asset.id}/source{suffix}"
    provider_id = storage().begin(asset.source_key, payload.mime)
    upload = UploadSession(
        asset_id=asset.id,
        provider_upload_id=provider_id,
        part_bytes=cfg.upload_part_bytes,
        fingerprint=payload.fingerprint,
        expires_at=min(aware(project.expires_at), now() + timedelta(hours=24)),
    )
    db.add(upload)
    db.flush()
    return upload_dto(upload, asset, False)


@router.get("/uploads/{upload_id}")
def upload_status(
    upload_id: UUID, who: Identity = Depends(identity), db: Session = Depends(get_db)
):
    upload, asset, _ = owned_upload(db, upload_id, who.user.id)
    return upload_dto(upload, asset)


@router.get("/uploads/{upload_id}/parts/{number}/sign")
def sign_part(
    upload_id: UUID, number: int, who: Identity = Depends(identity), db: Session = Depends(get_db)
):
    upload, asset, _ = owned_upload(db, upload_id, who.user.id)
    open_upload(upload)
    count = math.ceil(asset.size / upload.part_bytes)
    if number < 1 or number > count:
        raise HTTPException(422, "The requested part number is outside this upload.")
    backend = storage()
    if isinstance(backend, S3Storage) and not settings().s3_proxy_uploads:
        url = backend.part_url(
            asset.source_key,
            upload.provider_upload_id,
            number,
            min(upload.part_bytes, asset.size - (number - 1) * upload.part_bytes),
        )
    else:
        token = grants("upload-part-v1").dumps(
            {"upload": str(upload.id), "part": number, "user": str(who.user.id)}
        )
        url = f"/api/v1/uploads/{upload.id}/parts/{number}/content?grant={token}"
    return {
        "url": url,
        "expires_in": 900,
        "headers": {},
        "expected_bytes": min(upload.part_bytes, asset.size - (number - 1) * upload.part_bytes),
    }


@router.put("/uploads/{upload_id}/parts/{number}/content")
async def upload_part(
    upload_id: UUID,
    number: int,
    request: Request,
    grant: str = Query(max_length=2000),
    who: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    upload, asset, _ = owned_upload(db, upload_id, who.user.id, lock=True)
    open_upload(upload)
    try:
        payload = grants("upload-part-v1").loads(grant, max_age=900)
        if payload != {"upload": str(upload.id), "part": number, "user": str(who.user.id)}:
            raise BadSignature("Wrong part grant")
    except (BadSignature, SignatureExpired) as error:
        raise HTTPException(
            403, "This part-upload grant is invalid or expired. Request a new one."
        ) from error
    expected = min(upload.part_bytes, asset.size - (number - 1) * upload.part_bytes)
    if number < 1 or expected <= 0:
        raise HTTPException(422, "Invalid part number.")
    if request.headers.get("content-length"):
        try:
            supplied_length = int(request.headers["content-length"])
        except ValueError as error:
            raise HTTPException(422, "The chunk Content-Length is invalid.") from error
        if supplied_length != expected:
            raise HTTPException(422, "This chunk length does not match the reserved upload part.")
    directory = settings().data_dir / "incoming"
    directory.mkdir(parents=True, exist_ok=True)
    descriptor, name = tempfile.mkstemp(prefix="part-", dir=directory)
    path = Path(name)
    written = 0
    try:
        with os.fdopen(descriptor, "wb") as target:
            async with asyncio.timeout(180):
                async for chunk in request.stream():
                    written += len(chunk)
                    if written > expected:
                        raise HTTPException(413, "The uploaded part exceeded its reserved size.")
                    target.write(chunk)
        if written != expected:
            raise HTTPException(422, "This part was interrupted or incomplete. It can be retried.")
        etag = storage().put_part(asset.source_key, upload.provider_upload_id, number, path)
        return {"number": number, "etag": etag, "size": written}
    except TimeoutError as error:
        raise HTTPException(
            408, "This part timed out before it was stored. Resume to retry only this part."
        ) from error
    finally:
        path.unlink(missing_ok=True)


@router.post("/uploads/{upload_id}/complete")
def complete_upload(
    upload_id: UUID, who: Identity = Depends(identity), db: Session = Depends(get_db)
):
    upload, asset, _ = owned_upload(db, upload_id, who.user.id, True)
    if upload.state == "completed":
        job = db.scalar(
            select(ProcessingJob).where(
                ProcessingJob.project_id == asset.project_id,
                ProcessingJob.kind == "ingest",
                ProcessingJob.plan["asset_id"].as_string() == str(asset.id),
            )
        )
        return {
            "asset_id": str(asset.id),
            "job_id": str(job.id) if job else None,
            "state": asset.state,
        }
    open_upload(upload)
    backend = storage()
    # Recover the provider-completed / database-not-yet-committed crash window.
    if not backend.exists(asset.source_key):
        parts = backend.parts(asset.source_key, upload.provider_upload_id)
        count = math.ceil(asset.size / upload.part_bytes)
        if len(parts) != count or [p["number"] for p in parts] != list(range(1, count + 1)):
            raise HTTPException(
                409, "Some upload parts are missing. Resume the upload before completing it."
            )
        for part in parts:
            expected = min(upload.part_bytes, asset.size - (part["number"] - 1) * upload.part_bytes)
            if part["size"] != expected:
                raise HTTPException(
                    422, "A stored part has the wrong size. Upload that part again."
                )
        backend.complete(asset.source_key, upload.provider_upload_id, parts)
    if backend.size(asset.source_key) != asset.size:
        raise HTTPException(422, "The completed file size does not match the upload reservation.")
    upload.state = "completed"
    asset.state = "uploaded"
    job = ProcessingJob(
        project_id=asset.project_id, kind="ingest", plan={"asset_id": str(asset.id)}
    )
    db.add(job)
    db.flush()
    job_id = job.id
    db.commit()
    enqueue(job_id)
    return {"asset_id": str(asset.id), "job_id": str(job_id), "state": "uploaded"}


@router.delete("/uploads/{upload_id}", status_code=204)
def abort_upload(upload_id: UUID, who: Identity = Depends(identity), db: Session = Depends(get_db)):
    upload, asset, _ = owned_upload(db, upload_id, who.user.id, True)
    if upload.state == "open":
        storage().abort(asset.source_key, upload.provider_upload_id)
        upload.state = "aborted"
        asset.state = "aborted"
