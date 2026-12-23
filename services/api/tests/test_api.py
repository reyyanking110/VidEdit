import hashlib
from datetime import timedelta
from uuid import UUID

import pytest
from fastapi.testclient import TestClient

from studio.config import settings
from studio.database import now, session_scope
from studio.execution import cleanup_retention
from studio.jobs import execute, maintenance
from studio.main import app
from studio.models import MediaAsset, ProcessingJob, Project
from studio.storage import storage

from .conftest import ROOT, account, analyze, project, upload


def test_authentication_csrf_and_account_isolation(client):
    assert client.get("/api/v1/projects").status_code == 401
    id = project(client)
    saved = client.headers.pop("X-CSRF-Token")
    assert client.post("/api/v1/projects", json={"name": "Blocked"}).status_code == 403
    client.headers["X-CSRF-Token"] = saved
    assert (
        client.post(
            "/api/v1/projects",
            headers={"Origin": "https://untrusted.example"},
            json={"name": "Blocked"},
        ).status_code
        == 403
    )
    with TestClient(app, headers={"Origin": "http://testserver"}) as other:
        account(other)
        assert other.get(f"/api/v1/projects/{id}").status_code == 404
        assert (
            other.post(
                f"/api/v1/projects/{id}/uploads",
                json={
                    "name": "clip.mp4",
                    "size": 100,
                    "mime": "video/mp4",
                    "fingerprint": "a" * 20,
                },
            ).status_code
            == 404
        )
        assert other.put(f"/api/v1/projects/{id}/settings", json={}).status_code == 404
        assert other.get("/api/v1/projects").json() == []
    assert client.post("/api/v1/auth/logout").status_code == 204
    assert client.get("/api/v1/projects").status_code == 401


def test_real_multipart_interruption_resume_and_idempotent_completion(
    client, footage, tmp_path, outbox
):
    id = project(client)
    source = tmp_path / "resumable.mp4"
    # A valid MP4 with trailing padding spans two real reserved chunks.
    source.write_bytes((footage / "stable.mp4").read_bytes())
    with source.open("ab") as target:
        target.truncate(settings().upload_part_bytes + 1234)
    init = client.post(
        f"/api/v1/projects/{id}/uploads",
        json={
            "name": source.name,
            "size": source.stat().st_size,
            "mime": "video/mp4",
            "fingerprint": "f" * 24,
        },
    ).json()
    first = client.get(f"/api/v1/uploads/{init['id']}/parts/1/sign").json()
    with source.open("rb") as stream:
        data = stream.read(init["part_bytes"])
        assert client.put(first["url"], content=data).status_code == 200
        assert client.post(f"/api/v1/uploads/{init['id']}/complete").status_code == 409
        restored = client.get(f"/api/v1/uploads/{init['id']}").json()
        assert [(part["number"], part["size"]) for part in restored["parts"]] == [
            (1, init["part_bytes"])
        ]
        second = client.get(f"/api/v1/uploads/{init['id']}/parts/2/sign").json()
        assert client.put(second["url"], content=b"wrong-size").status_code == 422
        assert client.put(second["url"], content=stream.read()).status_code == 200
    complete = client.post(f"/api/v1/uploads/{init['id']}/complete")
    assert complete.status_code == 200, complete.text
    assert (
        client.post(f"/api/v1/uploads/{init['id']}/complete").json()["job_id"]
        == complete.json()["job_id"]
    )
    assert outbox.count(UUID(complete.json()["job_id"])) == 1
    execute.run(complete.json()["job_id"])
    assert client.get(f"/api/v1/jobs/{complete.json()['job_id']}").json()["state"] == "succeeded"
    with session_scope() as db:
        asset = db.get(MediaAsset, UUID(init["asset_id"]))
        downloaded = tmp_path / "restored.mp4"
        storage().download(asset.source_key, downloaded)
        assert (
            hashlib.sha256(downloaded.read_bytes()).digest()
            == hashlib.sha256(source.read_bytes()).digest()
        )
    link = client.get(f"/api/v1/media/{init['asset_id']}/link?variant=preview").json()["url"]
    response = client.get(link, headers={"Range": "bytes=0-1023"})
    assert response.status_code == 206 and len(response.content) == 1024
    assert "no-store" in response.headers["cache-control"]
    assert client.get("/api/v1/files/invalid-grant").status_code == 403


def test_invalid_video_is_discarded_and_cannot_be_previewed(client):
    id = project(client)
    session, completed = upload(client, id, ROOT / "tests/fixtures/invalid.mp4", execute_job=False)
    execute.run(completed["job_id"])
    state = client.get(f"/api/v1/jobs/{completed['job_id']}").json()
    assert state["state"] == "failed" and state["error"]
    detail = client.get(f"/api/v1/projects/{id}").json()
    assert detail["assets"][0]["state"] == "invalid"
    with session_scope() as db:
        asset = db.get(MediaAsset, UUID(session["asset_id"]))
        assert not storage().exists(asset.source_key)
    grant = client.get(f"/api/v1/media/{session['asset_id']}/link?variant=original").json()["url"]
    assert client.get(grant).status_code == 409
    assert client.post(f"/api/v1/jobs/{completed['job_id']}/retry").status_code == 422
    # Redelivered failed tasks are not silently run again.
    execute.run(completed["job_id"])
    assert client.get(f"/api/v1/jobs/{completed['job_id']}").json()["attempts"] == 1


def test_complete_real_pipeline_publishes_only_verified_actual_output(client, footage):
    id = project(client)
    session, _ = upload(client, id, footage / "dark.mp4")
    detail = analyze(client, id)
    assert detail["analyses"][session["asset_id"]]["status"] == "partial"
    assert detail["analyses"][session["asset_id"]]["understanding"]["status"] == "unavailable"
    assert detail["profile"]["operations"]["lighting_correction"] is False
    profile = detail["profile"]
    profile["operations"]["lighting_correction"] = True
    planned = client.post(f"/api/v1/projects/{id}/plan", json=profile)
    assert planned.status_code == 200, planned.text
    assert planned.json()["selected_operations"] == ["lighting_correction"]
    job = client.post(f"/api/v1/projects/{id}/jobs", json=profile)
    assert job.status_code == 202, job.text
    assert client.get(f"/api/v1/projects/{id}").json()["outputs"] == []
    execute.run(job.json()["id"])
    result = client.get(f"/api/v1/projects/{id}").json()
    assert len(result["outputs"]) == 1
    output = result["outputs"][0]
    assert output["verification"]["status"] == "passed"
    assert "full FFmpeg video/audio decode" in output["verification"]["checks"]
    assert (
        output["verification"]["comparison"]["after"]["luma"]
        > output["verification"]["comparison"]["before"]["luma"] + 5
    )
    link = client.get(f"/api/v1/outputs/{output['id']}/link").json()["url"]
    downloaded = client.get(link)
    assert downloaded.status_code == 200 and len(downloaded.content) > 1000
    assert downloaded.headers["content-type"] == "video/mp4"
    assert "attachment" in downloaded.headers["content-disposition"]
    with TestClient(app, headers={"Origin": "http://testserver"}) as other:
        account(other)
        assert other.get(f"/api/v1/jobs/{job.json()['id']}").status_code == 404
        assert other.get(f"/api/v1/outputs/{output['id']}/link").status_code == 404
        assert (
            other.get(
                f"/api/v1/analysis/{result['analyses'][session['asset_id']]['id']}"
            ).status_code
            == 404
        )
    assert client.delete(f"/api/v1/projects/{id}").status_code == 202
    assert client.get(link).status_code == 404
    assert client.get(f"/api/v1/projects/{id}").status_code == 404


@pytest.mark.parametrize(
    "operation",
    [
        "neural_restoration",
        "neural_upscaling",
        "neural_audio",
        "motion_smoothing",
        "horizon_correction",
        "captions",
        "subtitles",
    ],
)
def test_unavailable_operations_are_rejected_not_noops(client, operation):
    id = project(client)
    response = client.put(f"/api/v1/projects/{id}/settings", json={"operations": {operation: True}})
    assert response.status_code == 422, response.text
    assert client.get(f"/api/v1/projects/{id}").json()["profile"]["operations"][operation] is False


def test_silent_video_does_not_receive_a_fake_audio_enhancement(client):
    id = project(client)
    upload(client, id, ROOT / "tests/fixtures/portrait.mp4")
    analyze(client, id)
    response = client.post(
        f"/api/v1/projects/{id}/plan", json={"operations": {"audio_enhancement": True}}
    )
    assert response.status_code == 422 and "no audio" in response.text


def test_cancelled_queued_job_does_not_run_or_publish(client, footage):
    id = project(client)
    session, complete = upload(client, id, footage / "stable.mp4", execute_job=False)
    response = client.post(f"/api/v1/jobs/{complete['job_id']}/cancel")
    assert response.json()["state"] == "cancelled"
    execute.run(complete["job_id"])
    assert client.get(f"/api/v1/jobs/{complete['job_id']}").json()["attempts"] == 0
    assert client.get(f"/api/v1/projects/{id}").json()["outputs"] == []


def test_failed_render_retries_verified_checkpoint_without_reprocessing(
    client, footage, monkeypatch
):
    import studio.execution as execution

    id = project(client)
    upload(client, id, footage / "stable.mp4")
    detail = analyze(client, id)
    response = client.post(f"/api/v1/projects/{id}/jobs", json=detail["profile"])
    job_id = response.json()["id"]
    real_publish = execution.publish

    def unavailable(*args, **kwargs):
        raise OSError("Deliberately injected storage outage after the per-clip checkpoint.")

    monkeypatch.setattr(execution, "publish", unavailable)
    monkeypatch.setattr(settings(), "max_job_retries", 0)
    execute.run(job_id)
    assert client.get(f"/api/v1/jobs/{job_id}").json()["state"] == "failed"
    monkeypatch.setattr(execution, "publish", real_publish)

    def must_not_render(*args, **kwargs):
        raise AssertionError(
            "Completed verified per-clip checkpoint must be reused, not rendered again."
        )

    monkeypatch.setattr(execution, "render_asset", must_not_render)
    assert client.post(f"/api/v1/jobs/{job_id}/retry").status_code == 202
    execute.run(job_id)
    state = client.get(f"/api/v1/jobs/{job_id}").json()
    assert state["state"] == "succeeded", state
    assert state["attempts"] == 2
    assert len(client.get(f"/api/v1/projects/{id}").json()["outputs"]) == 1


def test_lease_prevents_duplicate_execution_and_retention_revokes_access(client, footage):
    from studio.auth import redis_client

    id = project(client)
    _, complete = upload(client, id, footage / "stable.mp4", execute_job=False)
    lock = redis_client().lock(f"studio:lease:{complete['job_id']}", timeout=30)
    assert lock.acquire(blocking=False)
    try:
        execute.run(complete["job_id"])
        assert client.get(f"/api/v1/jobs/{complete['job_id']}").json()["attempts"] == 0
    finally:
        lock.release()
    execute.run(complete["job_id"])
    with session_scope() as db:
        saved = db.get(Project, UUID(id))
        saved.expires_at = now() - timedelta(seconds=1)
    assert client.get(f"/api/v1/projects/{id}").status_code == 410
    cleanup_retention()
    with session_scope() as db:
        assert db.get(Project, UUID(id)) is None


def test_maintenance_recovers_stale_workers_and_commit_before_publish(client, outbox):
    id = project(client)
    with session_scope() as db:
        stale = ProcessingJob(
            project_id=UUID(id),
            kind="analysis",
            state="running",
            plan={"asset_ids": []},
            attempts=1,
            heartbeat_at=now() - timedelta(hours=1),
        )
        undispatched = ProcessingJob(
            project_id=UUID(id),
            kind="analysis",
            state="queued",
            plan={"asset_ids": []},
            created_at=now() - timedelta(minutes=2),
        )
        db.add_all([stale, undispatched])
        db.flush()
        ids = [stale.id, undispatched.id]
    maintenance.run()
    assert all(id in outbox for id in ids)
    with session_scope() as db:
        assert all(db.get(ProcessingJob, id).state == "queued" for id in ids)


def test_s3_redirect_never_extends_the_original_private_grant(client, footage, monkeypatch):
    from studio import files
    from studio.storage import S3Storage

    id = project(client)
    session, _ = upload(client, id, footage / "stable.mp4")
    issued_at = now()
    grant = client.get(f"/api/v1/media/{session['asset_id']}/link").json()["url"]
    # Only redirect construction is isolated here; actual HTTP S3 behavior has
    # its own opt-in provider tests. No fake media or inference is substituted.
    backend = object.__new__(S3Storage)
    captured = []

    def download_url(key, name, mime, attachment, ttl):
        captured.append(ttl)
        return "https://storage.example.test/contract-only"

    backend.download_url = download_url
    monkeypatch.setattr(files, "storage", lambda: backend)
    monkeypatch.setattr(files, "now", lambda: issued_at + timedelta(seconds=600))
    response = client.get(grant, follow_redirects=False)
    assert response.status_code == 307
    assert 295 <= captured[-1] <= 300
    assert "no-store" in response.headers["cache-control"]
