# AI Video Studio — automatic post-production platform

Status: implementation plan and CPU-MVP progress record, 2026-12-23. This document supersedes the earlier browser-editor baseline. The full product specification has now been supplied. The existing manual timeline is **not** the target product and its historical test results do not verify this platform.

## Initial inspection and deployment constraints (historical starting point)

- Current branch: `arena/dc002c42-videdit`; do not change `main` or create another branch.
- Existing implementation: Vite/React, browser-only manual editing, no server, authentication, PostgreSQL, Redis, storage service, or model inference. Preserve it as legacy/reference, not the primary product.
- Sandbox: Python 3.11, Node 22, approximately 3.8 GiB RAM/no swap, no detected GPU, Docker daemon, PostgreSQL or Redis installation. No application database, object-storage, worker-host or GPU credentials are configured.
- The existing Vercel frontend deployment is not a Python/GPU/background-worker host. Do not replace a functioning production deployment with a frontend that pretends its backend is connected.
- Network access is restricted. Large Hugging Face model weights are not staged. A configured adapter is not evidence that Qwen/Whisper inference has run.
- No unrelated Supabase project, user data, deployment, paid compute or storage resource will be changed or provisioned without authorization.

## Current implementation checkpoint

The CPU MVP now implements real private uploads, PostgreSQL/Alembic/auth, queued validation/analysis, actual MediaPipe face inference, independently selected FFmpeg processing, verified outputs and the mobile-first Next workflow. A live 20-source/two-concurrent-upload sequence and desktop/Android-emulation workflows have passed. The production frontend build and clean npm lock install pass. Scheduled maintenance has a separate live consumer. Exact results, regression boundaries and unverified gates are tracked in [PLATFORM_VERIFICATION.md](PLATFORM_VERIFICATION.md), not inferred from source files.

The clean worker-image CI run `51366248807` now passes: built API/Redis images, real PostgreSQL/Redis/private SeaweedFS contracts, queued 20-source rendering and desktop/Android-touch workflows. Full Compose/web-image boot and optional model staging/runtime execution remain separate gates. Qwen/Whisper weights/inference, disabled advanced operations, physical Android and durable backend/GPU/cloud deployment are not complete. See [deployment](PLATFORM_DEPLOYMENT.md) and [license obligations](PLATFORM_LICENSES.md).

## Target architecture

- `apps/web`: Next.js App Router, React, TypeScript, Tailwind, installable PWA shell. Mobile-first upload → analysis → enhancement selection → real processing → synchronized comparison/download. No editing timeline. Browser-facing API requests are relative; server-side proxy configuration never leaks internal localhost addresses.
- `services/api`: FastAPI, Pydantic contracts, SQLAlchemy/PostgreSQL, Alembic migrations, opaque authenticated sessions, CSRF protection, owner-scoped access checks, resumable upload orchestration, jobs/status/cancellation and expiring download grants.
- Private S3-compatible object storage in production, multipart uploads with bounded client concurrency. Explicit local-disk development adapter with bounded chunks and signed upload/download grants; never represented as deployed S3.
- Celery/Redis background workers and periodic retention cleanup. CPU and optional GPU queues are isolated; one GPU task per worker. Persisted job steps/checkpoints, retries for transient failures, actual subprocess/inference progress, cooperative cancellation and scratch cleanup.
- FFmpeg subprocesses (no shell interpolation), bounded decoding/analysis, OpenCV measurements, MediaPipe neural subject detection. Optional locally staged Qwen2.5-VL/PyTorch and faster-whisper providers must fail closed when dependencies/weights/resources are absent.

## Video Intelligence Director contract

Return typed, versioned JSON with metadata, sample/coverage details, scene boundaries, subject observations, technical/audio measurements, diagnoses, recommendations, model provenance and explicit unavailable sections.

Each diagnosis contains issue, timestamp range, confidence, confidence type (uncalibrated measurement/model estimate, not an invented calibrated probability), evidence, recommended operation and expected side effects. Exposure/noise/softness/camera-motion measurements are labeled as such, not semantic AI. Do not infer motion blur solely from low sharpness; do not call texture noise or deliberate darkness a definite defect. Do not identify people or infer sensitive personal attributes.

Qwen observations are untrusted data: schema-validate their types/timestamps, do not execute model-supplied commands/filters, and do not treat instructions visible in footage as application instructions. Missing semantic/speech models produce `unavailable` with reasons, never a canned transcript, summary, score or activity description.

## Milestones and acceptance gates

### 1. Stateful backend and real uploads

- PostgreSQL UUID tables: users, sessions, projects, media assets, upload sessions, video analysis, enhancement profiles, processing jobs, processing steps, captions, output assets and processing logs; foreign keys/indexes and migrations.
- Register/login/logout, password hashing, session expiry, CSRF, project CRUD and owner isolation.
- Initialize/list/resume/complete/abort multipart uploads, file/size validation, interrupted upload recovery, idempotent completion and private downloads. Never read an entire source into RAM.
- Test with real PostgreSQL where available; SQLite is allowed only for isolated unit tests and must not be called PostgreSQL verification.

### 2. Genuine analysis and selected automatic processing

- Validate/decode actual media; generate thumbnails and proxy previews.
- Stream/sample actual frames/PCM. Diagnose measurable exposure, clipping, softness/noise candidates, scene changes, camera motion and audio levels. Run a real distributed MediaPipe model for face/subject anchors if its pinned assets and licenses are verified.
- Implement local-files-only Qwen and Whisper adapters. Record model/version/coverage and honest capability states. Their successful inference remains unverified until actual weights/resources are supplied and exercised.
- Build an immutable execution plan from explicit user settings. All optional operations default **off**; recommendations never mutate selection. Reject unavailable operations instead of silently ignoring them.
- CPU MVP operations: conservative detail/denoise, exposure/white-balance/color/grading, real two-pass stabilization, audio spectral cleanup/leveling, optional scaling, subject-informed framing where supported, explicitly selected cuts/silence removal and user-supplied background music. Test each implemented operation against original pixels/audio/metadata.
- Separate neural restoration/super-resolution/DeepFilterNet, horizon correction, motion interpolation, transitions and model-dependent captions remain incomplete until their exact dependencies/assets are licensed, implemented and tested. Do not expose a successful no-op for these capabilities.
- Real rendering progress, cancellation, failure recovery, per-asset checkpoints and output verification before publication. Support individual outputs and an automatically assembled multi-clip output without a manual timeline.

### 3. Automatic-workflow mobile interface

- Real authentication/projects, multi-file upload queue with bounded concurrency, resumable state, real service/model readiness.
- Per-clip diagnoses with evidence/timestamps, clearly separated recommendations and settings, explicit recommended-settings action, execution-plan review and processing status.
- Original/enhanced proxy comparison, output playback and secure download. Empty states remain empty; no decorative sample analysis or fabricated completed jobs.
- Dark neutral visual system, restrained accent, generous touch targets; responsive at 320–1440 px. PWA caches only public shell assets, never private API responses, signed URLs or videos.

### 4. Reproducibility, reliability and security

- Docker Compose: PostgreSQL, Redis, private S3-compatible storage, migrations, API, CPU worker, scheduler and optional model/GPU profile; health checks, non-root processing, bounded resources, environment documentation.
- Retention defaults documented and actually enforced by a scheduled cleanup task; project/media deletion revokes access and removes stored objects and outstanding uploads.
- Real-media tests: independent footage plus deliberately transformed stable/shaky/dark/bright/noisy/speech fixtures, different rates/codecs/aspects, multi-upload batches, failed/invalid input, cancellation/retry/interruption and output comparisons.
- CI runs real database/queue/storage integration where feasible. Report separately what ran locally, in CI, in cloud and on physical Android.

### 5. Deployment and truthful delivery

- Build/test the actual Next.js production frontend and Python services; do not count the former editor's tests as platform coverage.
- Deploy frontend/backend/workers only to authorized, configured infrastructure. Vercel alone cannot meet the cloud worker/model requirements.
- Required external production configuration: Docker-capable API/worker host and TLS origin, PostgreSQL DSN, Redis DSN, private S3 bucket/credentials/public endpoint and CORS, frontend/API origins, strong session-signing secret, model asset volumes and licensed exact model revisions. Semantic Qwen inference needs an appropriately sized GPU host (or a separately benchmarked CPU configuration), not this 3.8 GiB sandbox.
- Final end-to-end AI acceptance is **not complete** until genuine semantic analysis, selected processing, comparison and download have run together against the configured service from an Android browser. Android emulation is not physical-device certification.

## Evidence policy

Maintain a new platform verification record. Preserve the old editor record as historical evidence only. Every completed feature must name an executed test or observable result; every missing model, license, service, hardware test or deployment stays listed as incomplete. No paid AI API is used for core functionality.
