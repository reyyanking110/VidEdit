# Deploy and operate the autonomous platform

Status: 2026-12-23. Source recipes are not deployment evidence. Consult [verification](PLATFORM_VERIFICATION.md) for what actually ran. Do not replace a functioning production site with a UI falsely claiming that a backend/model is connected.

## 1. Required infrastructure

Vercel can host `apps/web`; it cannot host durable Celery/FFmpeg/GPU workers or the private data volume.

Provision or explicitly configure:

1. A Docker-capable Linux API/CPU-worker host, private network, persistent scratch capacity and TLS ingress. Budget from actual workload; the 3.8 GiB sandbox test is not a maximum-project sizing guarantee. Start with concurrency one per worker and measure CPU/RSS/disk under your own media.
2. PostgreSQL and Redis on a private network. Use dedicated users/passwords, persistent volumes/backups and provider TLS for remote services. Redis is an AOF queue with `noeviction`; alert on memory/queue growth. The selected server is the explicitly pinned BSD Redis 7.2 source, not Redis 8.
3. A **private** S3-compatible bucket and bucket-scoped credentials. Direct browser PUT/GET endpoints must use HTTPS in production. Do not expose SeaweedFS filer/master/volume/admin ports.
4. A durable maintenance consumer with Celery beat. Retention/recovery runs every minute on the separate `maintenance` queue; a beat process without its consumer does not enforce deletion. API readiness checks the maintenance heartbeat as well as DB/queue/storage/processing workers.
5. For semantic inference: reviewed local weights, a compatible PyTorch/CUDA environment and an appropriately sized GPU. Qwen 7B unquantized CPU is rejected on hosts below 24 GiB; this is a safety floor, not a performance/capacity certification. Actual target-host inference/peak VRAM still needs testing.
6. Controlled frontend/API/storage domains and TLS. Never use the ephemeral sandbox preview as a durable production backend.

No hosting account, GPU, private production S3 credentials or production API origin has been supplied in this session. Connected database/frontend apps alone do not provision these workers.

## 2. Configure the CPU installation

```sh
cp .env.example .env
python -c 'import secrets; print(secrets.token_urlsafe(48))'
# Run separately for PostgreSQL, Redis, signing and local-storage credentials.
```

Use independent URL-safe secrets; do not paste credentials into issue/chat logs. `POSTGRES_PASSWORD`, `REDIS_PASSWORD` and `STUDIO_SIGNING_SECRET` are required Compose variables. A URL-safe database password avoids ambiguous DSN escaping. `STUDIO_ENVIRONMENT=production` enables guards, secure cookies and closed signup unless explicitly overridden.

| Variable                                                    | Meaning                                                                                                                                                |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `STUDIO_DATABASE_URL`                                       | SQLAlchemy `postgresql+psycopg://…`; Compose constructs its internal DSN from `POSTGRES_PASSWORD`. Use a deployment override for an external database. |
| `STUDIO_REDIS_URL`                                          | Private Redis DSN; Compose constructs it from `REDIS_PASSWORD`. Use `rediss://` where the provider requires TLS.                                       |
| `STUDIO_ALLOWED_ORIGINS`                                    | Explicit JSON list of HTTPS frontend origins in production. No wildcard credentialed CORS.                                                             |
| `STUDIO_SIGNING_SECRET`                                     | Independent random secret, at least 48 characters. Rotate deliberately; existing media/upload grants become invalid. Sessions remain database-backed.  |
| `STUDIO_ALLOW_REGISTRATION`                                 | `false` for closed production signup. Use the prompted `studio.manage create-user` command for initial accounts.                                       |
| `STUDIO_STORAGE_BACKEND`                                    | `s3` in production; `local` is a private-disk development adapter only.                                                                                |
| `STUDIO_S3_ENDPOINT`                                        | API/worker-reachable internal S3 endpoint; empty only for the standard AWS endpoint.                                                                   |
| `STUDIO_S3_PUBLIC_ENDPOINT`                                 | Browser-reachable HTTPS S3 endpoint used for signatures. It must preserve the signed host/path/query through the TLS proxy.                            |
| `STUDIO_S3_BUCKET`, `_REGION`, `_ACCESS_KEY`, `_SECRET_KEY` | Dedicated bucket and restricted application identity. Do not use a public policy.                                                                      |
| `STUDIO_PUBLIC_STORAGE_ORIGIN`                              | Browser CSP origin corresponding to the public S3 endpoint, without bucket/path/credentials. Set on the Next.js service as well.                       |
| `STUDIO_RETENTION_DAYS`                                     | 1–90; default 7 days from project creation, not an inactivity timer. Uploads expire after at most 24 hours.                                            |
| `STUDIO_DATA_DIR`                                           | Writable private scratch/development-storage directory shared by the relevant native services; `/data` in containers. Never serve it statically.       |
| `STUDIO_API_ORIGIN`                                         | Next.js **build-time, server-only** API origin. Browser code always uses relative `/api/v1` URLs.                                                      |

Do not put database credentials, storage keys or signing secrets in `NEXT_PUBLIC_*`. Production configuration rejects local storage, placeholder signing/database passwords, insecure frontend origins and non-HTTPS explicit public-storage endpoints.

```sh
docker compose config --quiet
docker compose up --build -d
# Schema migration runs once before API/workers start.
docker compose exec api python -m studio.manage create-user you@your-domain.example
docker compose ps
```

API liveness: `/api/v1/health`. Readiness: `/api/v1/health/ready` returns 503 until all required services and worker/maintenance heartbeats are available. It reports optional model availability separately; configured weights are not evidence of a successful inference.

For a headless installation, prefer the tested Debian worker image over a distribution-specific desktop audio stack. MediaPipe imports an unused `sounddevice` microphone dependency; some Ubuntu hosts raise a PortAudio/PulseAudio initialization error before face inference can load. The platform does not record host microphones: audio analysis/ASR read uploaded media. CI runs Python tests/API/workers in the built image with real native libraries rather than bypassing model inference. Native initialization failures are disclosed as unavailable face detection.

CPU workers are non-root, have bounded concurrency/prefetch, periodically replace child processes and run FFmpeg without a shell. Volumes must be writable by UID 10001. Do not solve volume-permission failures with a privileged worker. Never publish database/queue ports to the Internet. Do not scale beat to multiple replicas without a singleton scheduler/leader policy.

## 3. Optional dedicated local S3 service

`deploy/compose.storage.yml` provides Apache-2.0 SeaweedFS 4.59 for a dedicated installation, not a durability or managed-storage guarantee. It creates an explicit authenticated identity and a private bucket with frontend-only CORS. Its local bootstrap identity is administrative **only within that dedicated service**; an external provider should use bucket-scoped IAM.

Configure keys, the bucket, `STUDIO_S3_PUBLIC_ENDPOINT` and `STUDIO_PUBLIC_STORAGE_ORIGIN`. For native browser development use `http://localhost:8333` and `http://localhost:8333` respectively; for production use your own HTTPS storage origin. When combining the optional GPU overlay, also set `STUDIO_S3_ENDPOINT=http://storage:8333` explicitly for the GPU container.

```sh
docker compose -f compose.yml -f deploy/compose.storage.yml config --quiet
docker compose -f compose.yml -f deploy/compose.storage.yml up --build -d
```

Only S3 port 8333 is published on loopback for a TLS reverse proxy. See `deploy/Caddyfile.example`; replace its example domains with domains you own and configure DNS/HTTPS yourself. The master/filer/volume network is trusted internal storage traffic and must stay private.

For a separately hosted Vercel UI, add `deploy/compose.ingress.yml` to expose the API on loopback for host ingress. Configure the API's allowed frontend origin and proxy timeouts/size limits. Production multipart uploads go directly to S3 (8 MiB default), **not** through Vercel Functions' body-size limit.

Set a provider lifecycle rule to abort incomplete multipart uploads after a day as defense-in-depth for a crash between provider reservation and database commit. Configure backups, encryption at rest and object-version retention with your provider. Application deletion does not erase provider backups or historical object versions; disclose and enforce those policies separately.

Run `services/api/tests/test_s3.py` against an explicit contract endpoint before use. It creates/deletes fresh randomly named test buckets only:

```sh
export STUDIO_CONTRACT_S3_ENDPOINT=https://your-dedicated-test-storage.example
export STUDIO_CONTRACT_S3_ACCESS_KEY=...
export STUDIO_CONTRACT_S3_SECRET_KEY=...
# Use an isolated test provider/account that allows creating disposable buckets.
pytest -c services/api/pyproject.toml services/api/tests/test_s3.py -q
```

Provider tests need credentials scoped to disposable contract buckets. The actual application identity need not create/delete buckets. Skipped tests are not S3 verification.

## 4. Stage optional models — on the model host

Do not run unreviewed remote model code. Core inference uses no paid API. Review the **exact weight/model-card license**, not only the Python library license:

- `Qwen/Qwen2.5-VL-7B-Instruct`, revision `cc594898137f460bfe9f0759e9844b3ce807cfb5`, Apache-2.0.
- `Systran/faster-whisper-tiny`, revision `d90ca5fe260221311c53c58e660288d3deb8d356`, MIT, multilingual CTranslate2 format.

On an authorized model host with model-registry access, obtain complete Git/LFS checkouts at those exact revisions. Retain the model card/license. Complete LFS downloads first; pointers are not weights. Staging never downloads files or accepts remote code:

```sh
python scripts/stage-platform-model.py qwen /your/models/Qwen2.5-VL-7B-Instruct --reviewed-license Apache-2.0
python scripts/stage-platform-model.py whisper /your/models/faster-whisper-tiny --reviewed-license MIT
```

The tool requires the exact clean tracked checkout, rejects unresolved pointers/external symlinks and records a `studio-model.json` inventory with file SHA-256 checksums. Workers verify that inventory at first load. Mount the directory read-only. The inventory records local provenance, not an independent publisher signature or model-quality certification.

Build the optional runtime only on a host where the declared dependencies/CUDA libraries have been reviewed:

```sh
docker compose build api
docker build -t ai-video-studio-models:0.2.0 -f services/api/Dockerfile.models services/api
# Set STUDIO_MODEL_DIRECTORY to the host models directory and
# STUDIO_WHISPER_MODEL_PATH=/models/faster-whisper-tiny in .env.
docker compose -f compose.yml -f deploy/compose.models.yml --profile models up -d
```

The GPU queue uses **solo, concurrency one** to avoid pre-fork CUDA initialization. CPU rendering/ingest and maintenance use their own queues. Do not share one GPU across unconstrained workers. Verify drivers, CUDA compatibility, GPU memory, actual semantic output and resource peaks on the configured host before enabling public processing.

Qwen observes at most eight sampled frames: it is not exhaustive action/important-moment detection. Whisper decodes bounded two-minute PCM chunks with word timestamps; boundaries can split words, and tiny-model accuracy is not certified for every supported language. The language control selects input recognition, not translation. Missing/failed inference is explicitly unavailable, not replaced with a template. Neural restoration, Real-ESRGAN, DeepFilterNet, horizon correction, interpolation and transitions remain unavailable even after staging these two models.

## 5. Vercel frontend rollout

Only the authorized `videdit-studio` project may be changed. Its historical production deployment is not the new platform.

Set project root `apps/web`, framework Next.js, Node 22.x (package engines), install `npm ci`, build `npm run build`, and use the Next.js `.next` output, not the old `dist` override. The committed `apps/web/vercel.json` explicitly overrides the historical output setting. The authorized project has been updated to the Next.js framework and `apps/web` root; new frontend-only previews build successfully, with no cloud API configured; its old production deployment has not been promoted/replaced.

1. Deploy/verify the durable API, storage, CPU worker and maintenance first.
2. Set frontend environment `STUDIO_API_ORIGIN=https://your-api-origin` and `STUDIO_PUBLIC_STORAGE_ORIGIN=https://your-storage-origin`. Set the same frontend origin in API CORS and storage CORS. Rebuild after changing the API origin.
3. Create a **preview** from the active working branch. Preview domains must be explicitly approved in production API/storage origin lists, or use an approved stable preview domain. Do not disable origin checks globally.
4. Run the actual authenticated upload → analysis → explicit choices → processing → playback/download workflow over HTTPS. Verify CSP, S3 PUT preflight/Range playback, no private caching, cancellation and deletion.
5. Promote only after the relevant acceptance gates pass. An unconfigured frontend deliberately returns 503 for API routes, disables login/upload and explains the missing backend; it is not a successful cloud-platform deployment.

Verified frontend-only preview: <https://videdit-studio-4d9ri2stq-reyyanabbas658-gmailcoms-projects.vercel.app> (`bf2d6ae`, Vercel READY). It may require your Vercel project access, has **no durable cloud API connected**, and was **not promoted** to replace the historical production editor.

No ephemeral sandbox URL, unrelated deployment, public test identity or downloaded model weights should be committed into deployment settings.

## 6. Operations and failure recovery

- Monitor DB, queue depth/memory/AOF health, storage latency/capacity, CPU/GPU RSS/VRAM, available scratch disk, task errors and **both** processing/maintenance heartbeats. `ru_maxrss` task logs cover Python only, not FFmpeg children; do not misreport them as total system memory.
- Keep full media/grants out of access logs. API disables Uvicorn access logging; configure ingress/storage log redaction too. Restrict retention of diagnostics. Never log raw passwords, cookies or signed URLs.
- Completed per-source renders are checkpoints. Transient IO/provider errors retry; invalid media and unsupported operations fail with actionable errors. Cancelled jobs require a fresh explicit plan, not silent restart. Maintenance requeues stale jobs subject to the attempt limit.
- Deleting a project immediately blocks new application grants, requests cancellation and removes stored objects once workers stop. Previously issued S3 URLs remain usable until object deletion or expiry; an ongoing download cannot be recalled. S3 redirects are bounded by both the original application grant and retention deadline, not a fresh extra 15 minutes.
- Project expiry is enforced in authorization even if maintenance is temporarily offline. Scheduled cleanup removes project objects/uploads/DB rows and old scratch. Restore tests and provider backup/version purges are operator responsibilities.
- Back up/migrate the database before upgrades. Model inventories and deployed image/package revisions belong in your release record. Roll back frontend and API compatibly; do not silently change a saved plan's selected operations.

## Production acceptance still required

The dedicated S3/worker-image CI pipeline now passes; it does not certify your production provider or full Compose rollout. Still required: actual Qwen/Whisper inference on filmed/speech footage; representative noisy/overexposed/shaky/variable-rate/HDR/long media; worker/broker/storage interruption under live load; scratch/VRAM capacity tests; physical Android including a 4 GB device; complete HTTPS cloud workflow and privacy/retention review. Source adapters and browser emulation do not close these gates.
