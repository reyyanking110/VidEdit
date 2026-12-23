"""Configuration/provenance contracts, not evidence of optional model inference."""

import hashlib
import json
import os
import secrets
import time

import pytest
from sqlalchemy import select

from studio.auth import password_valid
from studio.config import Settings, settings
from studio.database import session_scope
from studio.execution import cleanup_retention
from studio.manage import create_user
from studio.models import User
from studio.providers import staged_model, verify_model_inventory


def production(**overrides):
    defaults = dict(
        _env_file=None,
        environment="production",
        signing_secret=secrets.token_urlsafe(64),
        storage_backend="s3",
        s3_access_key="test-only-access",
        s3_secret_key=secrets.token_urlsafe(32),
        s3_public_endpoint="https://storage.example.test",
        allowed_origins=["https://studio.example.test"],
        database_url="postgresql+psycopg://studio:"
        + secrets.token_urlsafe(24)
        + "@db.example.test/studio",
    )
    return Settings(**(defaults | overrides))


@pytest.mark.parametrize(
    "overrides",
    [
        {"signing_secret": "development-placeholder"},
        {"signing_secret": "replace" + "x" * 80},
        {"storage_backend": "local"},
        {"allowed_origins": ["http://studio.example.test"]},
        {"database_url": "postgresql+psycopg://studio:studio@db.example.test/studio"},
        {"s3_public_endpoint": "http://storage.example.test"},
    ],
)
def test_production_rejects_insecure_configuration(overrides):
    with pytest.raises(ValueError):
        production(**overrides)


def test_production_defaults_secure_cookies_and_closed_registration(monkeypatch):
    monkeypatch.delenv("STUDIO_ALLOW_REGISTRATION", raising=False)
    cfg = production()
    assert cfg.secure_cookies is True and cfg.allow_registration is False
    assert production(allow_registration=True).allow_registration is True


def test_local_operator_can_create_an_account_without_open_signup():
    email = "operator-" + secrets.token_hex(8) + "@example.test"
    password = secrets.token_urlsafe(24)
    create_user(email, password)
    with session_scope() as db:
        user = db.scalar(select(User).where(User.email == email))
        assert user and password_valid(user.password_hash, password)
    with pytest.raises(ValueError):
        create_user(email, password)


def test_model_inventory_blocks_changed_weights_and_missing_license(tmp_path):
    # These bytes are deliberately not a model; only the provenance contract is tested.
    weight = tmp_path / "contract-test.bin"
    weight.write_bytes(b"not model weights; inventory test only")
    manifest = {
        "model_id": "Qwen/contract-test",
        "revision": "contract-only",
        "files_sha256": {"contract-test.bin": hashlib.sha256(weight.read_bytes()).hexdigest()},
    }
    provenance = tmp_path / "studio-model.json"
    provenance.write_text(json.dumps(manifest))
    assert staged_model(str(tmp_path), "Qwen/contract-test", "contract-only", "json")[0] is False
    manifest["license"] = "Apache-2.0"
    provenance.write_text(json.dumps(manifest))
    assert staged_model(str(tmp_path), "Qwen/contract-test", "contract-only", "json")[0] is True
    verify_model_inventory.cache_clear()
    verify_model_inventory(str(tmp_path))
    weight.write_bytes(b"changed after staging")
    verify_model_inventory.cache_clear()
    with pytest.raises(ValueError, match="changed after provenance review"):
        verify_model_inventory(str(tmp_path))


def test_abandoned_speech_scratch_does_not_break_retention(tmp_path, monkeypatch):
    monkeypatch.setattr(settings(), "data_dir", tmp_path)
    directory = tmp_path / "scratch" / "speech-abandoned"
    directory.mkdir(parents=True)
    (directory / "chunk.f32le").write_bytes(b"temporary PCM")
    old = time.time() - 90000
    os.utime(directory, (old, old))
    cleanup_retention()
    assert not directory.exists()
