from datetime import timedelta
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse, RedirectResponse
from itsdangerous import BadSignature, SignatureExpired
from sqlalchemy.orm import Session

from .auth import Identity, aware, identity
from .config import settings
from .database import get_db, now
from .resources import asset_owned, output_owned
from .storage import S3Storage, grants, storage

router = APIRouter(prefix="/api/v1", tags=["private media and downloads"])


@router.get("/media/{asset_id}/link")
def source_link(
    asset_id: UUID,
    variant: Literal["original", "preview", "thumbnail"] = "preview",
    who: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    asset_owned(db, asset_id, who.user.id)
    token = grants("download-v1").dumps(
        {"type": "media", "id": str(asset_id), "user": str(who.user.id), "variant": variant}
    )
    return {"url": f"/api/v1/files/{token}", "expires_in": settings().download_ttl_seconds}


@router.get("/outputs/{output_id}/link")
def result_link(
    output_id: UUID,
    variant: Literal["download", "preview", "comparison"] = "download",
    who: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    output_owned(db, output_id, who.user.id)
    token = grants("download-v1").dumps(
        {"type": "output", "id": str(output_id), "user": str(who.user.id), "variant": variant}
    )
    return {"url": f"/api/v1/files/{token}", "expires_in": settings().download_ttl_seconds}


@router.get("/files/{token}")
def private_file(token: str, db: Session = Depends(get_db)):
    if len(token) > 2000:
        raise HTTPException(403, "Invalid media grant.")
    try:
        payload, issued_at = grants("download-v1").loads(
            token, max_age=settings().download_ttl_seconds, return_timestamp=True
        )
        id, user_id = UUID(payload["id"]), UUID(payload["user"])
        variant = payload["variant"]
    except (BadSignature, SignatureExpired, ValueError, KeyError) as error:
        raise HTTPException(
            403,
            "This private media link is invalid or expired. Request a new link from the project.",
        ) from error
    if payload["type"] == "media":
        asset, project = asset_owned(db, id, user_id)
        deadline = min(aware(asset.expires_at), aware(project.expires_at))
        if asset.state != "ready":
            raise HTTPException(409, "This source has not passed validation.")
        mapping = {
            "original": (asset.source_key, asset.name, "application/octet-stream", True),
            "preview": (asset.proxy_key, asset.name + ".preview.mp4", "video/mp4", False),
            "thumbnail": (asset.thumbnail_key, asset.name + ".jpg", "image/jpeg", False),
        }
    elif payload["type"] == "output":
        output, project = output_owned(db, id, user_id)
        deadline = min(aware(output.expires_at), aware(project.expires_at))
        mapping = {
            "download": (
                output.object_key,
                output.name,
                "application/x-subrip"
                if output.verification.get("kind") == "subtitles"
                else "video/mp4",
                True,
            ),
            "preview": (output.proxy_key, output.name, "video/mp4", False),
            "comparison": (output.reference_key, "Original reference.mp4", "video/mp4", False),
        }
    else:
        raise HTTPException(403, "Invalid media grant type.")
    if variant not in mapping:
        raise HTTPException(403, "Invalid media grant variant.")
    key, name, mime, attachment = mapping[variant]
    if not key:
        raise HTTPException(404, "This media variant does not exist.")
    backend = storage()
    if isinstance(backend, S3Storage):
        # Redirecting at the end of the application grant must not mint another
        # full-lived provider URL. Both retention and the original grant bound it.
        grant_deadline = issued_at + timedelta(seconds=settings().download_ttl_seconds)
        ttl = min(
            settings().download_ttl_seconds,
            int((min(deadline, grant_deadline) - now()).total_seconds()),
        )
        if ttl < 1:
            raise HTTPException(410, "The media retention deadline has been reached.")
        return RedirectResponse(
            backend.download_url(key, name, mime, attachment, ttl=ttl),
            status_code=307,
            headers={"Cache-Control": "private, no-store"},
        )
    path = backend.path(key)
    if not path.is_file():
        raise HTTPException(410, "The media has been deleted or expired.")
    return FileResponse(
        path,
        media_type=mime,
        filename=name,
        content_disposition_type="attachment" if attachment else "inline",
        headers={"Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer"},
    )
