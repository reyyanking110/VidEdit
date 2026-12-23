import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from sqlalchemy import text
from starlette.middleware.cors import CORSMiddleware

from .api import router as api_router
from .auth import redis_client
from .config import settings
from .database import engine
from .files import router as files_router
from .jobs import worker_status
from .storage import storage
from .uploads import router as uploads_router

logger = logging.getLogger("studio")


@asynccontextmanager
async def lifespan(app: FastAPI):
    cfg = settings()
    (cfg.data_dir / "scratch").mkdir(parents=True, exist_ok=True)
    yield
    engine().dispose()


app = FastAPI(
    title="AI Video Studio API",
    version="0.2.0",
    description="Private asynchronous video analysis and explicitly selected post-production. Missing models are reported, never simulated.",
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings().allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Content-Type", "X-CSRF-Token"],
)


@app.middleware("http")
async def security_headers(request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    return response


@app.exception_handler(Exception)
async def unexpected_error(request, error):
    logger.exception(
        "Unhandled API error on route %s", getattr(request.scope.get("route"), "path", "unknown")
    )
    return JSONResponse(
        status_code=503,
        content={
            "detail": "A service required for this request is unavailable. Your project is retained; retry shortly or check the service health."
        },
    )


@app.get("/api/v1/health")
def health():
    return {
        "service": "AI Video Studio",
        "status": "alive",
        "version": "0.2.0",
        "runtime": settings().environment,
        "architecture": "server-side processing",
        "storage_backend": settings().storage_backend,
        "retention_days": settings().retention_days,
        "allow_registration": settings().allow_registration,
    }


@app.get("/api/v1/health/ready")
def readiness():
    checks = {}

    def database_ready():
        with engine().connect() as connection:
            return connection.execute(text("select 1")).scalar()

    for name, check in {
        "database": database_ready,
        "queue": lambda: redis_client().ping(),
        "storage": lambda: storage().health(),
    }.items():
        try:
            checks[name] = bool(check())
        except Exception:
            checks[name] = False
    workers = worker_status()
    checks["worker"] = workers["online"]
    checks["maintenance"] = workers["maintenance_online"]
    ready = all(checks.values())
    return JSONResponse(
        status_code=200 if ready else 503,
        content={
            "ready": ready,
            "checks": checks,
            "providers": workers["providers"],
            "note": "Configured model availability is not a claim of successful semantic inference or final acceptance testing.",
        },
    )


app.include_router(api_router)
app.include_router(uploads_router)
app.include_router(files_router)
