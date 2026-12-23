# AI Video Studio

**Autonomous video understanding and explicitly selected post-production. Not a timeline editor.**

Upload raw clips → validate and analyze → review evidence → choose improvements → confirm an execution plan → process on a background worker → compare and download the actual result.

## Delivery status — 2026-12-23

A working **CPU MVP** runs in the development preview with real FastAPI, PostgreSQL, Redis/Celery, FFmpeg, OpenCV and neural MediaPipe face detection. The production Next.js frontend builds successfully. A live **20-source, two-concurrent-upload** workflow including a two-minute source produced and verified a 202-second H.264/AAC MP4; desktop and Android-touch browser-emulation workflows passed.

**The full specification is not yet complete.** Qwen semantic understanding and Whisper speech recognition have adapters but their reviewed weights are not available in this environment; results explicitly report those sections as unavailable. Neural restoration/Real-ESRGAN/DeepFilterNet, horizon correction, interpolation and transitions are disabled, not simulated. Clean API/Redis image and private SeaweedFS integration CI passes, but production-provider/Compose verification, physical Android certification and durable cloud backend/GPU deployment remain separate acceptance gates.

The existing `https://videdit-studio.vercel.app` deployment is the **historical manual editor**, not evidence of this new platform. It must not be described as the autonomous service until its backend is deployed and tested. See the [current verification record](docs/PLATFORM_VERIFICATION.md) for exact executed checks and limitations.

## Implemented

- Account sessions, Argon2 password hashing, CSRF/origin checks and owner-authorized projects, uploads, analyses, jobs and downloads.
- Resumable multipart uploads, bounded browser/file IO, two concurrent uploads, validation of actual media, private thumbnails/proxies and expiring downloads.
- **Video Intelligence Director:** real decoded metadata, sampled exposure/clipping/detail/noise candidates, scene changes, global-motion candidates, audio levels/silence and pinned MediaPipe BlazeFace face anchors. Findings include timestamp ranges, evidence, uncalibrated confidence estimates, recommendations and side effects. These measurements are not relabelled as semantic AI.
- Independent, initially **off** controls for detail enhancement, video denoise, lighting/white balance/color grading, two-pass stabilization, audio cleanup/leveling, face-informed framing, explicit cuts/silence removal, user-supplied music and explicitly enabled Lanczos upscaling. No automatic acceptance of recommendations.
- Individually enhanced outputs or a combined sequence, persisted immutable plans, actual work progress, cancellation, checkpoint retries, worker leases, recovery and scheduled deletion.
- Mobile-first Next.js/React/TypeScript/Tailwind interface with synchronized before/after playback and actual MP4 download. PWA offline fallback never caches private APIs/media.
- Local-files-only, provenance-checked optional Qwen/Whisper adapters. Captions/SRT require successful real speech inference; there is no fabricated transcript or paid core AI API.

Codec, frame-rate and size normalization are disclosed export steps: H.264/AAC, 30 fps, up to the selected short edge. Unselected enhancements remain off. “Verified output” means actual stream/decode/duration/dimension checks, **not** a universal perceptual-quality guarantee.

## Repository

| Path                                     | Purpose                                                                                  |
| ---------------------------------------- | ---------------------------------------------------------------------------------------- |
| `apps/web/`                              | Primary Next.js application/PWA                                                          |
| `services/api/`                          | FastAPI, SQLAlchemy/PostgreSQL, Alembic, Celery, private storage, analysis and rendering |
| `compose.yml`, `deploy/`                 | CPU deployment, optional private storage/model overlays and TLS examples                 |
| `services/api/tests/`, `tests/platform/` | Real-media backend and browser workflow tests                                            |
| `scripts/*platform*`                     | Reproducible fixtures, live verification, CI orchestration and model staging             |
| `src/`, `tests/e2e/`                     | Historical browser editor, retained as reference only                                    |

## Run with containers

Requirements: Docker Engine with current Compose, at least a separately budgeted CPU/RAM/scratch disk allocation, and private S3-compatible storage. **Container recipes are provided; check the verification record before treating them as tested.**

```sh
cp .env.example .env
# Fill independent strong secrets, allowed origins and private storage settings.
# Never commit .env or real model/media assets.
docker compose config --quiet
docker compose up --build -d
# Frontend: http://localhost:3000
```

For dedicated local S3-compatible storage, add `-f deploy/compose.storage.yml` and configure the matching browser-facing endpoint/CSP/CORS as described in the [deployment guide](docs/PLATFORM_DEPLOYMENT.md). Production requires HTTPS, non-placeholder credentials and S3; insecure production configuration is rejected.

Registration is disabled by default in production. Create an account without opening public signup:

```sh
docker compose exec api python -m studio.manage create-user you@your-domain.example
# Password is prompted, never placed in a command line or log.
```

## Native development

Use **Node 22.x** and **Python 3.11 or 3.12**. Install FFmpeg with libx264/libass/vid.stab and native OpenCV libraries (`libgl1`, `libegl1`, `libgles2`, `libglib2.0-0`, `libportaudio2` on Debian). Do not overlay conflicting headless/non-headless `cv2` wheels.

```sh
npm ci
npm --prefix apps/web ci
python -m venv .venv
. .venv/bin/activate
pip install -r services/api/requirements.lock
pip install --no-deps -e services/api
# Start private PostgreSQL and Redis; set STUDIO_DATABASE_URL and STUDIO_REDIS_URL.
alembic -c services/api/alembic.ini upgrade head
```

Run in separate terminals, using the same environment and private `STUDIO_DATA_DIR`:

```sh
uvicorn studio.main:app --host 0.0.0.0 --port 8000 --no-access-log
celery -A studio.jobs:celery worker --queues=cpu --concurrency=1 --prefetch-multiplier=1 --max-tasks-per-child=8 --hostname=cpu@%h
STUDIO_WORKER_QUEUE=maintenance celery -A studio.jobs:celery worker --pool=solo --queues=maintenance --concurrency=1 --beat --schedule=.data/maintenance-schedule --hostname=maintenance@%h
npm run dev
# Frontend :3000; its same-origin /api/v1 proxy reaches the API on :8000.
```

Production frontend build/start:

```sh
STUDIO_API_ORIGIN=http://127.0.0.1:8000 npm run build
npm start
```

`npm start` prepares the static/public assets and runs the built standalone server, not the incompatible `next start`. In a Vercel deployment use the `apps/web` root and an actual HTTPS backend; do not put a private localhost address in browser code.

## Verify real processing

See [verification instructions and evidence](docs/PLATFORM_VERIFICATION.md). The backend suite resets **only** the guarded PostgreSQL `studio_test` database and Redis database 8. Create those dedicated targets first; never point tests at user data.

```sh
. .venv/bin/activate
python scripts/make-fixtures.py
python scripts/download-independent-fixture.py
python scripts/make-platform-fixtures.py
pytest -c services/api/pyproject.toml services/api/tests -q
npm run build
# With API, CPU worker, maintenance and frontend already running:
npm run test:platform
python scripts/verify-platform.py --clips 20
```

Fixtures include independently sourced Big Buck Bunny footage and encoded NASA-photo/tone-derived transformations. They are not a replacement for filmed camera/speech footage or physical-device tests. Model weights, private media, runtime data and generated artifacts are Git-ignored.

## Documentation

- [Implementation plan and acceptance gates](docs/AI_PLATFORM_PLAN.md)
- [Deployment, environment, operations and model staging](docs/PLATFORM_DEPLOYMENT.md)
- [Architecture/security boundaries](docs/PLATFORM_ARCHITECTURE.md)
- [Executed verification and remaining acceptance work](docs/PLATFORM_VERIFICATION.md)
- [Dependency/model licenses and distribution obligations](docs/PLATFORM_LICENSES.md)

Historical editor commands are explicitly named `dev:legacy`, `build:legacy` and `preview:legacy`. Its [architecture](docs/ARCHITECTURE.md) and [verification](docs/VERIFICATION.md) do not verify the new platform.

### Verified CI and frontend-only deployment

[Platform CI 51366248807](https://github.com/reyyanking110/VidEdit/actions/runs/51366248807) passes with real worker-image/PostgreSQL/Redis/private-S3 integration, a 20-source render and three browser checks. [The Vercel Next.js preview](https://videdit-studio-4d9ri2stq-reyyanabbas658-gmailcoms-projects.vercel.app) is built but **has no durable cloud backend connected**; use the live development preview for the running CPU MVP. The historical production editor has not been replaced.

### Dependency security checkpoint

The CPU face runtime now uses MediaPipe Tasks 0.10.35 with the same reviewed, checksum-verified small BlazeFace asset. The obsolete JAX/Protobuf stack is removed. A review of all 71 locked Python distributions still reports an **unpatched Pillow ImageMath advisory** in a path this application does not invoke; the environment is not claimed vulnerability-free. See [the security checkpoint](docs/PLATFORM_SECURITY.md) for scope and production-release gates.
