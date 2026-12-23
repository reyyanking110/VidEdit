# Autonomous platform architecture and trust boundaries

The primary application is `apps/web` + `services/api`. `src/` is the historical manual editor, not the product workflow.

## Request/data path

```text
Android/desktop Next.js PWA
  ├── same-origin authenticated /api/v1 → FastAPI → PostgreSQL
  ├── bounded signed multipart PUTs → private S3-compatible storage
  └── short-lived private media grant → retention-bounded S3 GET/Range
FastAPI → saved processing job → Redis/Celery cpu or gpu queue
  worker: materialize one source → validate/proxy/analyze → saved diagnoses
  explicit profile → immutable plan → per-source render checkpoints
  → verify full decode/dimensions/duration → publish comparison/output
maintenance queue + singleton beat → retention cleanup + stale-job recovery
```

Browser code never connects to a backend using sandbox `localhost`. The server-side Next rewrite is build-time configuration; the browser sees relative API URLs. Production uses direct multipart storage uploads rather than routing a large file through frontend serverless functions. The private local-disk storage adapter is for development only.

## Persistence

PostgreSQL/Alembic schema contains UUID-backed users, sessions, projects, media assets, upload sessions, analyses, enhancement profiles, processing jobs, processing steps, captions, output assets and processing logs. Foreign keys/cascades, ownership joins and query indexes are declared in `models.py` and the migration. Analyses and execution plans retain the model/measurement versions used; a worker loads the specific analysis referenced by its saved plan.

A completed upload creates a durable DB ingest job before attempting broker dispatch. Maintenance recovers saved-but-undispatched/stale tasks. Redis locks and database worker tokens prevent duplicate lease holders from publishing. Per-source completed checkpoints can be reused after transient failure; a final publication transaction rechecks project expiry/cancellation/lease ownership. Outputs are only listed when their owning job succeeded.

## Analysis: evidence, not a canned director

- PyAV validates an actual container/track/frame and rotation. FFmpeg generates private thumbnails and proxies and decodes PCM. Untrusted network manifests are not accepted as source playlists; processing protocols are restricted to local `file,pipe`.
- OpenCV samples a bounded proxy (default ≤300 frames, at least one-second spacing). Exposure/clipping, edge/detail, flat-area noise and global feature-motion measures are labelled **candidates**, not ground-truth defects or semantic AI. Scene cuts are sampled histogram changes; brief events can be missed.
- MediaPipe BlazeFace performs actual neural close-face detection using the vendored checksum-pinned Apache-2.0 weight asset and MediaPipe Tasks 0.10.35. It supplies face anchors, not identity, sensitive attributes, arbitrary object detection or crowd counting.
- Optional Qwen uses at most eight chronological frames, local safetensors only, no remote code, a reviewed revision and file inventory. Schema/timestamp validation rejects malformed output. Instructions visible in footage are content, never commands or filter expressions.
- Optional faster-whisper uses staged multilingual CTranslate2 weights, bounded 120-second PCM chunks and word timestamps. Recognition can be wrong; language selection is not translation. Missing providers/failures produce unavailable/partial sections, not invented summaries or transcripts.
- Every diagnosis carries timestamps, confidence kind, evidence, recommended operation, proposed solution and side effects. Confidence values are explicitly uncalibrated estimates. Recommendations do not mutate settings.

## Explicit processing

All optional switches start off. Strict Pydantic profiles reject unknown/invalid combinations, unsupported capabilities and missing prerequisites. The UI's explicit “select suggestions” action is advisory convenience, not automatic approval. A reviewed plan stores exact source IDs/analysis IDs/keep intervals/selected operations. A separate confirmation creates the render job.

Whitelisted CPU implementations include gentle unsharp, hqdn3d, measured exposure/neutral-pixel balance, explicit creative grading, two-pass vid.stab, afftdn/high-pass/loudnorm, Lanczos scaling, a prominent detected-face crop, explicit cut/silence ranges and selected user-supplied audio. Smart framing does not silently enlarge sources when upscaling is off. No arbitrary user/model-generated FFmpeg command is executed.

Normalization (H.264/AAC, 30 fps, selected aspect/short-edge budget) is disclosed and separate from optional enhancements. A before-reference is rendered with the same normalization and retained intervals, without optional improvements. Comparison uses synchronized proxies; the reference is not a claim of byte-identical source playback. Final output checks probe the actual streams and fully decode the file; before/after measurements demonstrate effects but do not certify subjective improvement.

Captions require genuine successful transcription. Word timestamps remove text from explicitly cut ranges, and output SRT timing follows retained intervals/sequence offsets. Unsupported neural restoration/super-resolution/voice models, horizon correction, interpolation and transitions fail closed.

## Bounded work and reliability

- Browser fingerprinting reads bounded file-edge samples only; it is a resume identifier, not a full-file integrity digest. File upload uses Blob slices, a default 8 MiB part, two concurrent files and provider part listing after interruption.
- Server chunks stream to private temporary files with expected size/time limits; no whole-upload read into application RAM. S3 downloads/uploads use bounded transfer concurrency. Workers materialize sources to scratch and remove them after each analysis/render step; project outputs/checkpoints use disk, not large in-memory arrays.
- FFmpeg runs in its own process group with bounded stderr, actual `out_time_us` progress, cancellation and a deadline. PCM analysis uses selector-driven bounded reads so a stalled decoder does not prevent cancellation. Optional ASR has bounded per-chunk samples.
- CPU/GPU/maintenance queues are separate. Default worker concurrency/prefetch is one; GPU solo avoids pre-fork CUDA initialization. Model/FFmpeg thread/resource limits and scratch-capacity checks are explicit. Task logs' Python RSS excludes child-process/GPU memory.
- Job/step state, attempts, heartbeats and checkpoints are persisted. Recovery/retries are not evidence of maximum-scale fault tolerance; distributed kill/broker/storage chaos tests are an additional acceptance gate.

## Security and deletion

Opaque random sessions are stored as token hashes; passwords use Argon2id through the established library. Session cookies are HttpOnly/SameSite and secure in production. Mutation requests require an approved Origin plus a session-bound CSRF token. Authentication throttling fails closed if Redis is unavailable. Public registration is explicitly controlled; local operator account creation prompts for a password rather than putting it in argv.

Owner checks apply to projects/media/uploads/analyses/jobs/outputs. Private paths never become a static directory. Upload grants name one owner/session/part; direct S3 signatures include expected content length. Final part counts/sizes are verified before completion. Private download grants are short-lived bearer links; do not log/share them casually. Provider URL lifetime cannot extend the original grant or media retention deadline.

Deletion/expiry blocks new application access immediately. Active workers are cancelled before final project object/database cleanup. Previously issued S3 URLs can work until physical deletion or their own expiry, and bytes already downloaded cannot be recalled. Provider backups/versioned objects require separate policies. Maintenance runs every minute and readiness requires its consumer heartbeat; authorization still enforces expiry if it is down.

Production requires HTTPS origins, non-placeholder secrets and private S3. Database/queue/storage internals must be isolated from the Internet. Next uses nonce-based script CSP, no arbitrary remote core AI endpoint and public-only PWA offline caching. No user account/video API/private HTML is placed into the service-worker cache.

This is an implemented/tested CPU MVP with explicit remaining model/cloud/hardware gates, not a complete security audit or an assertion that the full supplied specification has passed.
