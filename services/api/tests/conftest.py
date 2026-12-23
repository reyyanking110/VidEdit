import os
import secrets
from pathlib import Path
from urllib.parse import urlparse

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import text

ROOT = Path(__file__).resolve().parents[3]
os.environ["STUDIO_ENVIRONMENT"] = "test"
os.environ.setdefault(
    "STUDIO_DATABASE_URL", "postgresql+psycopg://studio:studio@127.0.0.1:54329/studio_test"
)
os.environ.setdefault("STUDIO_REDIS_URL", "redis://127.0.0.1:56379/8")
os.environ.setdefault("STUDIO_STORAGE_BACKEND", "local")
os.environ.setdefault("STUDIO_DATA_DIR", str(ROOT / ".data/tests"))
os.environ.setdefault("STUDIO_SIGNING_SECRET", secrets.token_urlsafe(64))
os.environ.setdefault("STUDIO_ALLOWED_ORIGINS", '["http://testserver", "http://localhost:3000"]')

from studio.auth import redis_client  # noqa: E402
from studio.config import settings  # noqa: E402
from studio.database import engine  # noqa: E402
from studio.jobs import execute  # noqa: E402
from studio.main import app  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def real_database():
    cfg = settings()
    if (
        not cfg.database_url.startswith("postgresql")
        or urlparse(cfg.database_url).path != "/studio_test"
        or urlparse(cfg.redis_url).path != "/8"
    ):
        raise RuntimeError(
            "Tests only reset the dedicated PostgreSQL studio_test database and Redis database 8. Refusing another target."
        )
    command.upgrade(Config(str(ROOT / "services/api/alembic.ini")), "head")
    with engine().begin() as connection:
        assert connection.execute(text("select version()")).scalar().startswith("PostgreSQL")
        connection.execute(text("TRUNCATE users CASCADE"))
    redis_client().flushdb()
    yield
    engine().dispose()


@pytest.fixture
def outbox(monkeypatch):
    sent = []

    def save(id, queue=None):
        sent.append(id)

    monkeypatch.setattr("studio.api.enqueue", save)
    monkeypatch.setattr("studio.uploads.enqueue", save)
    monkeypatch.setattr("studio.jobs.enqueue", save)
    return sent


@pytest.fixture
def client(outbox):
    with TestClient(
        app, headers={"Origin": "http://testserver"}, raise_server_exceptions=False
    ) as client:
        yield client


def account(client):
    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": f"test-{secrets.token_hex(8)}@example.test",
            "password": secrets.token_urlsafe(24),
        },
    )
    assert response.status_code == 201, response.text
    client.headers["X-CSRF-Token"] = response.json()["csrf_token"]
    return response.json()["user"]


def project(client):
    account(client)
    response = client.post("/api/v1/projects", json={"name": "Real-media test"})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def upload(client, project_id, path, kind="video", execute_job=True):
    path = Path(path)
    response = client.post(
        f"/api/v1/projects/{project_id}/uploads",
        json={
            "name": path.name,
            "size": path.stat().st_size,
            "mime": "video/mp4" if kind == "video" else "audio/wav",
            "fingerprint": secrets.token_hex(24),
            "kind": kind,
        },
    )
    assert response.status_code == 201, response.text
    session = response.json()
    with path.open("rb") as source:
        for number in range(1, session["part_count"] + 1):
            signed = client.get(f"/api/v1/uploads/{session['id']}/parts/{number}/sign").json()
            response = client.put(signed["url"], content=source.read(session["part_bytes"]))
            assert response.status_code == 200, response.text
    completed = client.post(f"/api/v1/uploads/{session['id']}/complete")
    assert completed.status_code == 200, completed.text
    if execute_job:
        execute.run(completed.json()["job_id"])
        job = client.get(f"/api/v1/jobs/{completed.json()['job_id']}").json()
        assert job["state"] == "succeeded", job
    return session, completed.json()


def analyze(client, project_id):
    response = client.post(f"/api/v1/projects/{project_id}/analysis")
    assert response.status_code == 202, response.text
    execute.run(response.json()["id"])
    state = client.get(f"/api/v1/jobs/{response.json()['id']}").json()
    assert state["state"] == "succeeded", state
    return client.get(f"/api/v1/projects/{project_id}").json()


@pytest.fixture(scope="session")
def footage():
    folder = ROOT / ".cache/platform-fixtures"
    if not (folder / "stable.mp4").exists():
        raise RuntimeError("Run .venv/bin/python scripts/make-platform-fixtures.py first.")
    return folder
