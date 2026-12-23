"""Bounded CI orchestration; real services, no fabricated jobs or AI results."""

import os
import secrets
import signal
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import urlparse

import httpx
import psycopg
from psycopg import sql

ROOT = Path(__file__).resolve().parents[1]
os.chdir(ROOT)
artifacts = ROOT / "artifacts/platform"
artifacts.mkdir(parents=True, exist_ok=True)
env = {
    **os.environ,
    "NEXT_TELEMETRY_DISABLED": "1",
    "STUDIO_API_ORIGIN": "http://127.0.0.1:8000",
    "STUDIO_ALLOWED_ORIGINS": '["http://localhost:3000","http://127.0.0.1:3000"]',
    "STUDIO_SIGNING_SECRET": secrets.token_urlsafe(64),
    "STUDIO_ALLOW_REGISTRATION": "true",
    "STUDIO_DATA_DIR": str(ROOT / ".data/ci"),
}
url = env.get(
    "STUDIO_DATABASE_URL", "postgresql+psycopg://studio:studio@127.0.0.1:54329/studio"
)

parsed = urlparse(url)
if (
    env.get("STUDIO_ENVIRONMENT", "development") not in ("development", "test")
    or parsed.hostname not in ("localhost", "127.0.0.1")
    or parsed.path != "/studio"
):
    raise SystemExit(
        "This CI orchestrator only creates/reset tests on loopback development studio/studio_test databases. Refusing another target."
    )

with psycopg.connect(
    url.replace("postgresql+psycopg:", "postgresql:").rsplit("/", 1)[0] + "/postgres",
    autocommit=True,
) as db:
    for name in ("studio", "studio_test"):
        if not db.execute(
            "select 1 from pg_database where datname=%s", (name,)
        ).fetchone():
            db.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))


container_image = os.environ.get("STUDIO_CI_IMAGE", "")
container_names = []


def runtime_command(command, runtime_env, name=None):
    """Optionally execute Python in the exact image built earlier in this CI job.

    Keep Node/browser orchestration on the host. Host networking here is limited
    to the disposable Linux CI runner and reaches its loopback-published private
    test services. No Docker socket is mounted into the application container.
    Only explicitly named test/runtime variables are forwarded, not host tokens.
    """
    if not container_image or command[0] != sys.executable:
        return command
    wrapped = [
        "docker",
        "run",
        "--rm",
        "--init",
        "--network",
        "host",
        "--user",
        f"{os.getuid()}:{os.getgid()}",
        "--volume",
        f"{ROOT}:{ROOT}",
        "--workdir",
        str(ROOT),
        "--env",
        "HOME=/tmp",
        "--env",
        "MPLCONFIGDIR=/tmp/studio-matplotlib",
    ]
    for key in sorted(runtime_env):
        if key.startswith("STUDIO_") or key in (
            "OMP_NUM_THREADS",
            "OPENBLAS_NUM_THREADS",
            "MKL_NUM_THREADS",
        ):
            wrapped.extend(["--env", key])
    if name:
        container_name = f"studio-ci-{name}"
        container_names.append(container_name)
        wrapped.extend(["--name", container_name])
    return [*wrapped, container_image, "python", *command[1:]]


def run(command, **kwargs):
    print(
        "RUN",
        " ".join(command),
        "[worker image]"
        if container_image and command[0] == sys.executable
        else "[host]",
        flush=True,
    )
    runtime_env = kwargs.pop("env", env)
    subprocess.run(
        runtime_command(command, runtime_env), env=runtime_env, check=True, **kwargs
    )


def wait_http(url, condition=lambda response: response.status_code == 200, timeout=90):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            response = httpx.get(url, timeout=4)
            if condition(response):
                return
        except httpx.HTTPError:
            pass
        time.sleep(0.4)
    raise RuntimeError(
        "A required CI service never became ready within its bounded startup window."
    )


s3_endpoint = env.get("STUDIO_CONTRACT_S3_ENDPOINT")
if s3_endpoint:
    import boto3
    from botocore.config import Config

    wait_http(
        s3_endpoint, lambda response: response.status_code in (200, 401, 403, 404)
    )
    bucket = env.get("STUDIO_S3_BUCKET", "studio-ci")
    storage = boto3.client(
        "s3",
        endpoint_url=s3_endpoint,
        region_name="us-east-1",
        aws_access_key_id=env["STUDIO_CONTRACT_S3_ACCESS_KEY"],
        aws_secret_access_key=env["STUDIO_CONTRACT_S3_SECRET_KEY"],
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
    )
    storage.create_bucket(Bucket=bucket)
    storage.put_bucket_cors(
        Bucket=bucket,
        CORSConfiguration={
            "CORSRules": [
                {
                    "AllowedOrigins": [
                        "http://localhost:3000",
                        "http://127.0.0.1:3000",
                    ],
                    "AllowedMethods": ["GET", "PUT", "HEAD"],
                    "AllowedHeaders": ["*"],
                    "ExposeHeaders": ["ETag"],
                    "MaxAgeSeconds": 900,
                }
            ]
        },
    )
    env.update(
        {
            "STUDIO_STORAGE_BACKEND": "s3",
            "STUDIO_S3_ENDPOINT": s3_endpoint,
            "STUDIO_S3_PUBLIC_ENDPOINT": s3_endpoint,
            "STUDIO_PUBLIC_STORAGE_ORIGIN": s3_endpoint,
            "STUDIO_S3_BUCKET": bucket,
            "STUDIO_S3_ACCESS_KEY": env["STUDIO_CONTRACT_S3_ACCESS_KEY"],
            "STUDIO_S3_SECRET_KEY": env["STUDIO_CONTRACT_S3_SECRET_KEY"],
        }
    )

test_env = {
    **env,
    "STUDIO_ENVIRONMENT": "test",
    "STUDIO_DATABASE_URL": url.rsplit("/", 1)[0] + "/studio_test",
    "STUDIO_REDIS_URL": env.get("STUDIO_REDIS_URL", "redis://127.0.0.1:56379/0").rsplit(
        "/", 1
    )[0]
    + "/8",
    "STUDIO_STORAGE_BACKEND": "local",
    "STUDIO_DATA_DIR": str(ROOT / ".data/tests"),
}
run(
    [
        sys.executable,
        "-m",
        "pytest",
        "-c",
        "services/api/pyproject.toml",
        "services/api/tests",
        "-q",
        "--junitxml=artifacts/platform/backend-results.xml",
    ],
    env=test_env,
)
run(
    [
        sys.executable,
        "-m",
        "alembic",
        "-c",
        "services/api/alembic.ini",
        "upgrade",
        "head",
    ]
)
run(["npm", "--prefix", "apps/web", "run", "build"])
processes = []
handles = []


def launch(name, command, extra=None):
    handle = (artifacts / f"{name}.log").open("w")
    handles.append(handle)
    runtime_env = {**env, **(extra or {})}
    process = subprocess.Popen(
        runtime_command(command, runtime_env, name),
        env=runtime_env,
        stdout=handle,
        stderr=subprocess.STDOUT,
        start_new_session=True,
    )
    processes.append(process)


try:
    launch(
        "api",
        [
            sys.executable,
            "-m",
            "uvicorn",
            "studio.main:app",
            "--host",
            "0.0.0.0",
            "--port",
            "8000",
            "--no-access-log",
        ],
    )
    launch(
        "worker",
        [
            sys.executable,
            "-m",
            "celery",
            "-A",
            "studio.jobs:celery",
            "worker",
            "--pool=prefork",
            "--concurrency=1",
            "--prefetch-multiplier=1",
            "--max-tasks-per-child=8",
            "--queues=cpu",
            "--hostname=cpu@%h",
            "--loglevel=INFO",
        ],
    )
    launch(
        "maintenance",
        [
            sys.executable,
            "-m",
            "celery",
            "-A",
            "studio.jobs:celery",
            "worker",
            "--pool=solo",
            "--concurrency=1",
            "--queues=maintenance",
            "--beat",
            "--schedule=.data/ci-maintenance",
            "--hostname=maintenance@%h",
            "--loglevel=INFO",
        ],
        {"STUDIO_WORKER_QUEUE": "maintenance"},
    )
    launch("web", ["npm", "--prefix", "apps/web", "run", "start"])
    wait_http("http://127.0.0.1:8000/api/v1/health/ready")
    wait_http("http://localhost:3000")
    run([sys.executable, "scripts/verify-platform.py", "--clips", "20"])
    run(["npx", "playwright", "test", "--config=playwright.platform.config.ts"])
finally:
    # docker run forwards TERM, but explicitly stop/remove owned CI containers
    # as well so a dead client cannot leave a worker consuming test jobs.
    for name in reversed(container_names):
        subprocess.run(
            ["docker", "stop", "--time", "10", name], check=False, timeout=20
        )
        subprocess.run(["docker", "rm", "--force", name], check=False, timeout=10)
    for process in reversed(processes):
        try:
            os.killpg(process.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
    for process in processes:
        try:
            process.wait(timeout=15)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait(timeout=5)
    for handle in handles:
        handle.close()
print(
    "Actual platform checks completed. Missing optional models and hardware tests remain explicitly unverified.",
    flush=True,
)
