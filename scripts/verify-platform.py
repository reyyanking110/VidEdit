"""Real live HTTP/Celery workflow, including 20-source combined rendering.

Requires the API + CPU worker, PostgreSQL and Redis already running. Does not
stage missing models or claim a production S3 / physical Android verification.
"""

import argparse
import hashlib
import json
import mimetypes
import secrets
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx

parser = argparse.ArgumentParser()
parser.add_argument("--origin", default="http://127.0.0.1:8000")
parser.add_argument("--clips", type=int, default=20)
parser.add_argument(
    "--include-long",
    action="store_true",
    help="Replace the final source with the encoded 120-second fixture (not filmed long-video certification).",
)
parser.add_argument(
    "--output", type=Path, default=Path("artifacts/platform/live-batch.json")
)
args = parser.parse_args()
if not 1 <= args.clips <= 50:
    parser.error("--clips must be between 1 and 50")

client = httpx.Client(
    base_url=args.origin,
    headers={"Origin": "http://localhost:3000"},
    timeout=45,
    follow_redirects=True,
)


def request(method, path, **kwargs):
    response = client.request(method, "/api/v1" + path, **kwargs)
    response.raise_for_status()
    return response.json() if response.content else None


def wait(job_id, limit=900):
    deadline = time.monotonic() + limit
    observations = []
    last = None
    while time.monotonic() < deadline:
        job = request("GET", f"/jobs/{job_id}")
        observation = (job["state"], job["phase"], round(job["progress"], 4))
        if observation != last:
            observations.append(observation)
            print(job["kind"], *observation, flush=True)
            last = observation
        if job["state"] == "succeeded":
            return {
                "id": job_id,
                "state": "succeeded",
                "observations": observations,
                "selected_operations": job["selected_operations"],
            }
        if job["state"] in ("failed", "cancelled"):
            raise RuntimeError(
                f"Actual processing stopped: {job['error'] or job['phase']}"
            )
        time.sleep(0.35)
    raise TimeoutError(
        "The real queued workflow did not finish within its test budget."
    )


started = time.monotonic()
session = request(
    "POST",
    "/auth/register",
    json={
        "email": f"batch-{secrets.token_hex(8)}@example.test",
        "password": secrets.token_urlsafe(32),
    },
)
client.headers["X-CSRF-Token"] = session["csrf_token"]
project = request(
    "POST", "/projects", json={"name": f"{args.clips}-clip real pipeline verification"}
)
paths = [
    Path(".cache/platform-fixtures/dark.mp4"),
    Path(".cache/platform-fixtures/stable.mp4"),
    Path("tests/fixtures/rotated.mp4"),
    Path("tests/fixtures/colors.webm"),
]


def upload(index):
    path = (
        Path(".cache/platform-fixtures/long.mp4")
        if args.include_long and index == args.clips - 1
        else paths[index % len(paths)]
    )
    with path.open("rb") as source:
        digest = hashlib.file_digest(source, "sha256").hexdigest()
    upload = request(
        "POST",
        f"/projects/{project['id']}/uploads",
        json={
            "name": f"{index + 1:02}-{path.name}",
            "size": path.stat().st_size,
            "mime": mimetypes.guess_type(path.name)[0] or "application/octet-stream",
            "fingerprint": digest,
        },
    )
    with path.open("rb") as source:
        for number in range(1, upload["part_count"] + 1):
            signed = request("GET", f"/uploads/{upload['id']}/parts/{number}/sign")
            response = client.put(
                signed["url"], content=source.read(upload["part_bytes"])
            )
            response.raise_for_status()
    completion = request("POST", f"/uploads/{upload['id']}/complete")
    return {
        "asset_id": upload["asset_id"],
        "job_id": completion["job_id"],
        "bytes": path.stat().st_size,
    }


with ThreadPoolExecutor(max_workers=2) as executor:
    uploads = list(executor.map(upload, range(args.clips)))
for uploaded in uploads:
    wait(uploaded["job_id"])
analysis = request("POST", f"/projects/{project['id']}/analysis")
analysis_job = wait(analysis["id"])
detail = request("GET", f"/projects/{project['id']}")
assert len(detail["assets"]) == args.clips
assert len(detail["analyses"]) == args.clips
if args.clips >= 2 or args.include_long:
    assert any(
        report["subjects"]["observations"] for report in detail["analyses"].values()
    ), (
        "Positive real-model inference must be present in the photo-derived face fixture."
    )
profile = detail["profile"]
assert not any(profile["operations"].values())
profile["mode"] = "combined"
profile["operations"]["lighting_correction"] = True
plan = request("POST", f"/projects/{project['id']}/plan", json=profile)
assert plan["selected_operations"] == ["lighting_correction"]
render = request("POST", f"/projects/{project['id']}/jobs", json=profile)
render_job = wait(render["id"])
assert any(0 < row[2] < 1 for row in render_job["observations"]), (
    "Real intermediate progress must be observed."
)
detail = request("GET", f"/projects/{project['id']}")
assert len(detail["outputs"]) == 1
output = detail["outputs"][0]
assert output["verification"]["status"] == "passed"
assert (
    abs(output["verification"]["actual"]["duration"] - plan["duration_seconds"]) < 0.2
)
link = request("GET", f"/outputs/{output['id']}/link")["url"]
download_path = args.output.with_suffix(".mp4")
download_path.parent.mkdir(parents=True, exist_ok=True)
digest = hashlib.sha256()
written = 0
with client.stream("GET", link) as response:
    response.raise_for_status()
    with download_path.open("wb") as target:
        for block in response.iter_bytes(1024 * 1024):
            target.write(block)
            digest.update(block)
            written += len(block)
assert written == output["size"]
result = {
    "clips": args.clips,
    "includes_120s_encoded_fixture": args.include_long,
    "service_health": request("GET", "/health"),
    "concurrent_uploads": 2,
    "asset_ids": [row["asset_id"] for row in uploads],
    "analysis_job": analysis_job,
    "render_job": render_job,
    "analysis_states": {
        id: value["status"] for id, value in detail["analyses"].items()
    },
    "positive_face_observations": sum(
        len(value["subjects"]["observations"]) for value in detail["analyses"].values()
    ),
    "planned_duration": plan["duration_seconds"],
    "output": output,
    "download_bytes": written,
    "download_sha256": digest.hexdigest(),
    "wall_seconds": time.monotonic() - started,
    "limitations": [
        "Semantic Qwen and speech Whisper weights absent; analyses correctly partial.",
        "Face fixture is encoded public-domain NASA photograph, not live camera footage.",
        "This is a development/CI verification, not a production deployment or storage durability certification.",
        "Physical Android hardware and full long-video/GPU stress testing not performed.",
    ],
}
args.output.write_text(json.dumps(result, indent=2))
request("DELETE", f"/projects/{project['id']}")
assert client.get(link).status_code in (403, 404, 410)
result["deletion_revoked_download"] = True
args.output.write_text(json.dumps(result, indent=2))
print(
    f"PASS: {args.clips} clips → actual analysis → selected render → {written} byte private download → deletion; {result['wall_seconds']:.1f}s",
    flush=True,
)
