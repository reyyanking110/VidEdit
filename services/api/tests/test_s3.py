"""Optional real S3-compatible HTTP contract tests; never run against an existing bucket."""

import os
import secrets

import httpx
import pytest

from studio.config import settings
from studio.storage import S3Storage


@pytest.fixture
def s3(monkeypatch):
    endpoint = os.environ.get("STUDIO_CONTRACT_S3_ENDPOINT")
    if not endpoint:
        pytest.skip(
            "No real S3-compatible contract-test service configured; not counted as production S3 verification."
        )
    cfg = settings()
    for field, value in {
        "s3_endpoint": endpoint,
        "s3_public_endpoint": endpoint,
        "s3_access_key": os.environ["STUDIO_CONTRACT_S3_ACCESS_KEY"],
        "s3_secret_key": os.environ["STUDIO_CONTRACT_S3_SECRET_KEY"],
        "s3_bucket": "studio-contract-" + secrets.token_hex(8),
    }.items():
        monkeypatch.setattr(cfg, field, value)
    backend = S3Storage()
    backend.client.create_bucket(Bucket=backend.bucket)
    try:
        yield backend
    finally:
        backend.delete_prefix("contract")
        # Also abort unfinished uploads in this newly created test bucket only.
        for upload in backend.client.list_multipart_uploads(Bucket=backend.bucket).get(
            "Uploads", []
        ):
            backend.abort(upload["Key"], upload["UploadId"])
        backend.client.delete_bucket(Bucket=backend.bucket)


def test_actual_private_multipart_list_resume_complete_range_delete(s3, footage, tmp_path):
    source = footage / "noisy.mp4"
    key = "contract/private.mp4"
    upload_id = s3.begin(key, "video/mp4")
    part_bytes = 8 * 1024 * 1024
    with source.open("rb") as stream:
        first = stream.read(part_bytes)
        response = httpx.put(s3.part_url(key, upload_id, 1, len(first)), content=first)
        response.raise_for_status()
        listed = s3.parts(key, upload_id)
        assert len(listed) == 1 and listed[0]["size"] == len(first)
        second = stream.read(part_bytes)
        response = httpx.put(s3.part_url(key, upload_id, 2, len(second)), content=second)
        response.raise_for_status()
    s3.complete(key, upload_id, s3.parts(key, upload_id))
    assert s3.size(key) == source.stat().st_size
    signed = s3.download_url(key, "private.mp4", "video/mp4", True, ttl=120)
    response = httpx.get(signed)
    response.raise_for_status()
    assert response.content == source.read_bytes()
    assert httpx.get(f"{settings().s3_endpoint}/{s3.bucket}/{key}").status_code in (401, 403)
    response = httpx.get(signed, headers={"Range": "bytes=0-1023"})
    assert response.status_code == 206 and len(response.content) == 1024
    destination = tmp_path / "download.mp4"
    s3.download(key, destination)
    assert destination.read_bytes() == source.read_bytes()
    s3.delete_prefix("contract")
    assert not s3.exists(key)


def test_actual_abort_discards_provider_upload(s3):
    key = "contract/aborted.mp4"
    id = s3.begin(key, "video/mp4")
    s3.abort(key, id)
    assert not s3.exists(key)
