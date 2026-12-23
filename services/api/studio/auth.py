import hashlib
import secrets
from dataclasses import dataclass
from datetime import UTC, timedelta
from functools import lru_cache
from urllib.parse import urlparse

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import Depends, HTTPException, Request, Response
from redis import Redis
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import settings
from .database import get_db, now
from .models import AuthSession, User

PASSWORDS = PasswordHasher(time_cost=2, memory_cost=19456, parallelism=1)
DUMMY_PASSWORD_HASH = PASSWORDS.hash(secrets.token_urlsafe(32))
SESSION_COOKIE = "avs_session"
CSRF_COOKIE = "avs_csrf"


@lru_cache
def redis_client():
    return Redis.from_url(
        settings().redis_url, decode_responses=True, socket_connect_timeout=3, socket_timeout=3
    )


def aware(value):
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value


def check_origin(request: Request):
    origin = request.headers.get("origin")
    cfg = settings()
    if origin in cfg.allowed_origins:
        return
    if cfg.environment != "production" and origin:
        parsed = urlparse(origin)
        if parsed.scheme == "https" and (parsed.hostname or "").endswith(".e2b.app"):
            return
    if cfg.environment == "test" and origin == "http://testserver":
        return
    raise HTTPException(403, "This request did not originate from an allowed application origin.")


def throttle(key: str, limit: int, seconds=3600):
    try:
        client = redis_client()
        with client.pipeline(transaction=True) as pipe:
            pipe.incr(f"rate:{key}")
            pipe.expire(f"rate:{key}", seconds, nx=True)
            count, _ = pipe.execute()
        if count > limit:
            raise HTTPException(429, "Too many attempts. Please wait before trying again.")
    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(
            503, "Authentication rate limiting is unavailable. Please try again shortly."
        ) from error


def password_valid(stored: str | None, supplied: str) -> bool:
    try:
        return (
            bool(PASSWORDS.verify(stored or DUMMY_PASSWORD_HASH, supplied)) and stored is not None
        )
    except VerificationError:
        return False


def start_session(db: Session, user: User, response: Response):
    token, csrf = secrets.token_urlsafe(48), secrets.token_urlsafe(32)
    expiry = now() + timedelta(hours=settings().session_hours)
    db.add(
        AuthSession(
            user_id=user.id,
            token_hash=hashlib.sha256(token.encode()).hexdigest(),
            csrf_token=csrf,
            expires_at=expiry,
        )
    )
    cookie = dict(
        secure=settings().secure_cookies, path="/api/v1", max_age=settings().session_hours * 3600
    )
    response.set_cookie(SESSION_COOKIE, token, httponly=True, samesite="lax", **cookie)
    response.set_cookie(
        CSRF_COOKIE, csrf, httponly=False, samesite="strict", **{**cookie, "path": "/"}
    )
    return {"user": {"id": str(user.id), "email": user.email}, "csrf_token": csrf}


@dataclass
class Identity:
    user: User
    session: AuthSession


def identity(request: Request, db: Session = Depends(get_db)) -> Identity:
    token = request.cookies.get(SESSION_COOKIE, "")
    if len(token) < 32 or len(token) > 256:
        raise HTTPException(401, "Sign in to access your private projects.")
    session = db.scalar(
        select(AuthSession).where(
            AuthSession.token_hash == hashlib.sha256(token.encode()).hexdigest()
        )
    )
    if not session or aware(session.expires_at) <= now():
        raise HTTPException(401, "Your session has expired. Sign in again.")
    user = db.get(User, session.user_id)
    if not user:
        raise HTTPException(401, "This session is no longer valid.")
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        check_origin(request)
        token = request.headers.get("x-csrf-token", "")
        if not token or not secrets.compare_digest(token, session.csrf_token):
            raise HTTPException(
                403, "The request security token is missing or expired. Refresh and try again."
            )
    return Identity(user=user, session=session)
