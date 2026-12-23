# Autonomous platform verification

Date: **2026-12-23**. This record concerns `apps/web` / `services/api` on `arena/dc002c42-videdit`, not the historical Vite editor. Executed results are separated from authored infrastructure/model adapters and future acceptance work.

## Executed in this sandbox

| Check                          | Actual result                                                                          | Boundary                                                                                               |
| ------------------------------ | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Production Next.js build       | Passed, including TypeScript; latest production run completed in 28.25 s               | CPU sandbox; not a Vercel deployment                                                                   |
| Independent TypeScript check   | Passed with `npm --prefix apps/web run typecheck`                                      | Generated Next types must first exist/build/typegen                                                    |
| Clean frontend lock install    | `npm --prefix apps/web ci --no-fund --no-audit`: 92 packages, 11 s, exit 0, npm 10.9.8 | Replaces the earlier failed initial npm install; not an API container build                            |
| Frontend dependency audit      | 0 info/low/moderate/high/critical vulnerabilities reported by npm audit                | Audit result at test time, not a security guarantee                                                    |
| Backend regression             | **75 passed, 2 skipped**, 49.30 s; real PostgreSQL/Redis/media                         | Includes the Tasks-runtime/checksum/degraded-native regressions; local S3 skips do not count as a pass |
| Complete browser suite         | **3 passed**, 53.7 s, real desktop + Android-touch workflows and auth checks           | Latest Tasks-runtime API/worker source, signup disclosures and standalone frontend exercised           |
| Live distributed 20-clip batch | **Passed**, latest 76.57 s including a 120-second source                               | Small fixture batch, not a 20×long-4K/GPU capacity claim                                               |
| Scheduled maintenance          | Actual separate consumer received/succeeded `studio.maintenance` every minute          | Live heartbeat/task execution, not a months-long retention/durability test                             |
| Production server entry        | Correct standalone entry starts cleanly on `0.0.0.0:3000`                              | Old `next start` warning fixed; latest source rebuilt and full browser suite passed                    |
| Ruff / source integrity        | API checks/format and `git diff --check` passed on the prior revision                  | Rechecked before final delivery                                                                        |

### Latest Tasks-runtime / 20-source evidence

`.venv/bin/python scripts/verify-platform.py --clips 20 --include-long --output artifacts/platform/live-batch-tasks.json` passed in **76.57 s** with the migrated MediaPipe Tasks runtime. Two upload threads sent 20 actual fixture files, including one encoded 120-second source. All 20 real analyses were correctly partial for the absent semantic/speech providers and contained **68 positive face observations**. Only lighting correction was selected. Planned **202.032 s**, actual **202.033333 s**, **226×128** (the smaller source budget is honored without implicitly enabling upscaling), H.264/AAC stereo/48 kHz, **4,681,686 bytes**. Full decode/output verification, actual private download and deletion/grant revocation passed. First-frame luma changed from **39.223** to **78.775**; this is measured filter behavior, not proof of universal aesthetic improvement. The fixtures are photo/tone/animation derivatives, not 20 independent filmed scenes or production-scale load.

### Earlier short-source 20-clip evidence

Command: `.venv/bin/python scripts/verify-platform.py --clips 20`

- Two concurrent HTTP upload threads; 20 ingests dispatched to the real CPU Celery queue.
- Actual analyses for all 20 clips; partial semantic/speech states disclosed correctly, **40 positive face-anchor observations** in the photo-derived fixtures.
- All optional operations initially off; only `lighting_correction` selected in the saved combined execution plan.
- Real intermediate progress observed through queued/running/succeeded job states.
- Planned duration **85.04 s**; actual output **85.033333 s**, **640×360**, H.264 + AAC/stereo/48 kHz, approximately 30 fps.
- Actual private MP4 download **3,720,180 bytes**, streamed and SHA-256 recorded, then project deletion and revoked application download confirmed.
- Evidence: ignored `artifacts/platform/live-batch.json` and `.mp4`; source verifier is committed. No user footage, credentials or signed download URLs are committed.

### Additional live single-clip / 120-second workflow

`.venv/bin/python scripts/verify-platform.py --clips 1 --include-long --output artifacts/platform/live-long.json` passed in **60.29 s** while the browser suite shared the CPU queue. An actual 120-second repeated photo/tone source was ingested, sampled/analyzed, explicitly lighting-corrected, fully rendered/verified and privately downloaded (**2,498,297 bytes**, **128×128**, H.264/AAC stereo/48 kHz, **120.0 s** at 30 fps), then deleted with grant revocation. The project response retained 30 bounded face observations. This verifies one encoded two-minute workflow, **not** filmed speech, a maximum-length clip or physical Android performance.

### Backend coverage

The suite uses guarded PostgreSQL **`studio_test`** and Redis **database 8**, never SQLite. It exercises:

- Auth, CSRF/Origin checks, account isolation, invalid/unsupported settings and private ownership checks.
- Real multipart interruption/list/resume/completion idempotence, size checks, source/download digest equality, invalid-content deletion, Range 206 and no-store responses.
- Valid codec/container/orientation fixtures and bounded sampling of a 120-second encoded clip.
- Positive pinned MediaPipe Tasks neural face inference, rejected changed weight bytes/native-unavailable disclosure and measured dark/overexposed/audio-silence findings. Semantic/speech sections remain explicitly unavailable.
- Real pixel changes for selected exposure/detail/denoise/white balance/grading; absence of unselected lighting changes; explicit upscaling, face-informed portrait crop and two-pass vid.stab.
- Explicit cut/silence duration changes, actual audio leveling and 880 Hz selected soundtrack mixing.
- FFmpeg caption burn-in with **hand-labelled test text**, not ASR evidence, and retimed subtitle contracts.
- Actual FFmpeg cancellation, cancel-before-run, duplicate-lease exclusion, transient failure/checkpoint reuse, expiry/deletion and stale-task recovery.
- Production secret/password/storage/origin guards, closed signup/secure cookies, local operator account creation, staged-file integrity and old speech-scratch cleanup.

Backend tests capture queue dispatch and directly execute tasks for isolation. The separate live 20-source verifiers are the evidence that the HTTP/broker/worker path ran; unit tests alone are not distributed-scale or kill/restart evidence.

### Browser/device boundary

The suite uploads two actual files, waits for validation and real partial analysis, checks zero initially enabled switches, selects only lighting, reviews/starts the plan, observes completion, plays synchronized comparison, downloads MP4 and reloads persisted projects. It checks responsive widths 320/393/768/1440 and denies unauthenticated private API access. Screenshots and downloaded outputs are in ignored `artifacts/platform/`.

Android coverage is **Chromium emulation**: Android user agent, 393×851 viewport, touch enabled, reported 4 GB device-memory/four-core tier. It is **not** a physical phone test, Android system picker/resume certification, thermal/memory-limit enforcement or a promise for every 4 GB device.

## Fixtures and provenance

`make-platform-fixtures.py` makes ten small encoded transformations: stable, shaky, dark, overexposed, noisy, blurred, tinted, noisy audio, silence and a 120-second repeated-source fixture. A public-domain NASA astronaut photograph supplies the face anchor fixture, not filmed people/activity validation. Dark/overexposed fixtures derive from independently sourced Big Buck Bunny footage. Tone/noise fixtures are not recorded human speech.

Independent footage is checksum-pinned to GitHub blob `81d11df5f2c8ed6e33a1350d98e800d943bac7e9`, SHA-256 `543a4ad9fef4c9e0004ec9482cb7225c2574b0f889291e8270b1c4d61dbc1ab8`. NASA source blob `834cda0012478c5edc8d43bade96d315dedeaab4`, SHA-256 `88431cd9653ccd539741b555fb0a46b61558b301d4110412b5bc28b5e3ea6cb5`; the exact scikit-image v0.24.0 data attribution is recorded by the generator.

## Executed clean-worker-image CI

**[Run 51366248807](https://github.com/reyyanking110/VidEdit/actions/runs/51366248807) succeeded** on code commit `bf2d6ae21e4d329598c0d10f4bd6080f2f6c7125`; job `158699083107`, 2026-12-23 15:15:50–15:23:31 UTC. Artifact `17677845630` (`autonomous-platform-verification`, 4,633,322 bytes) contains the backend JUnit/logs, live output evidence and browser results. The Actions log-download host is restricted from this sandbox; the run/job/step conclusions and bounded diagnostic annotations were read through the GitHub API instead of claiming to have downloaded that artifact.

Executed successfully:

- Clean locked frontend/Python installation, `pip check`, frontend npm audit, source formatting and Ruff checks.
- API image build with native OpenCV/MediaPipe/EGL/GLES, real detector construction and FFmpeg capability guards; separate selected BSD Redis image build.
- PostgreSQL 18.7, authenticated Redis 7.2.17 and private SeaweedFS 4.59. The backend suite ran **in the built Debian worker image** with the two real-S3 contracts enabled, including actual private multipart PUT/ListParts/resume/complete, signed download, anonymous denial, Range 206, deletion and multipart abort.
- Alembic migration, production Next.js build, and real image-based API/CPU/maintenance services. Node/browser orchestration runs on the CI host; only named test/runtime environment variables are forwarded and no Docker socket is mounted into the application container.
- Real 20-source upload → partial analysis → explicitly selected lighting → render/verification → private **3,716,594-byte** MP4 download → project deletion, **59.9 s**. This CI batch uses the shorter fixtures, independently of the local 20-source/120-second-source pass above.
- **3 browser tests passed, 43.0 s**, including desktop, Android-touch/4 GB-tier **emulation**, private authentication and responsive states.

The earlier service-health/authentication failures were corrected. Native GitHub-host MediaPipe imports encountered a PortAudio/PulseAudio initialization failure in an unused microphone dependency; this was **not** hidden by fake detections or bypassed assertions. CI now verifies the actual headless Debian worker runtime, whose native detector and positive inference tests pass. The separate historical-editor run `51362758592` also succeeded. These are functional/integration results, not full Compose, cloud durability, penetration-test, model/GPU or physical-device certification.

## Remaining gates and verification boundaries

- **Qwen and Whisper:** exact provider adapters, model revisions, manifests and bounded code exist; weights and successful semantic/speech inference are absent. No general object/activity/important-moment/ASR-quality acceptance is claimed.
- **Storage production boundary:** real dedicated SeaweedFS contracts and an actual S3-backed worker/browser workflow now pass in CI. This does not verify a different production provider, HTTPS ingress/CORS, backups, versioning, lifecycle enforcement or long-term durability. The failed s3rver experiment was not counted as a pass.
- **Containers/Compose:** API and Redis image builds plus image-based Python tests/API/workers pass in CI. Full Compose orchestration and the frontend Docker image still need execution. There is no Docker daemon in this sandbox; its native development environment has a historical cv2 overlay and available ANGLE libraries, not a pristine native install.
- **Optional models image/GPU:** no model-runtime image build, CUDA compatibility, successful inference or GPU stress evidence.
- **Long media/load:** A 120-second encoded single-clip workflow and a small 20-source live sequence are not 2-hour/maximum-file/50-source 4K capacity certification. Full long-workflow/live worker-kill/broker/storage chaos tests remain.
- **Features intentionally unavailable:** neural restoration, Real-ESRGAN, DeepFilterNet, horizon correction, motion interpolation and transitions. Captions/subtitles cannot be offered successfully without genuine ASR weights/results.
- **Cloud:** no durable backend/worker/GPU/storage infrastructure or production credentials are configured. The new Next frontend preview `dpl_BiNBtngPyzWP7tKg3SSDPycJa4fU` is **READY** (build + TypeScript succeeded), with no configured cloud API. The historical production URL remains the manual editor; neither is accepted as a full platform deployment. No unrelated connected resource was modified.
- **Physical Android:** no device available. Filmed real-camera/speech and representative HDR/variable-rate/rolling-shutter inputs still need acceptance testing.
- **License/security release review:** core declared licenses and model-card evidence are recorded; complete transitive/bundled binary, CUDA, provider-backup and redistribution review remains an operator/release gate. The current 71-distribution PyPI metadata review leaves **one affected distribution: Pillow 13.0.0**, with no patched release listed; the ImageMath path is not called by the application. See `PLATFORM_SECURITY.md`. Dependency audit and functional tests are not a penetration test.

## Reproduce

See [deployment](PLATFORM_DEPLOYMENT.md) for native/container setup. Generate independent and derived fixtures, create dedicated test DB/Redis targets, then run:

```sh
.venv/bin/pytest -c services/api/pyproject.toml services/api/tests -q
npm --prefix apps/web run typecheck
STUDIO_API_ORIGIN=http://127.0.0.1:8000 npm run build
# API, cpu worker, maintenance and standalone frontend running:
npm run test:platform
.venv/bin/python scripts/verify-platform.py --clips 20
# Optional additional actual 120-second encoded workflow:
.venv/bin/python scripts/verify-platform.py --clips 1 --include-long --output artifacts/platform/live-long.json
```

`.github/workflows/platform.yml` is intended to exercise clean Python/Next install, a native-library API image build, exact selected Redis, dedicated private SeaweedFS multipart/Range/deletion contracts, real workers and browser uploads. Both historical-browser and new platform workflows have now produced successful runs, recorded above. Future changes still require their own appropriate checks; merely adding or reusing a workflow definition is not a pass.

**Final specification acceptance remains open** until actual semantic/audio intelligence, selected processing, comparison and download run together on the configured cloud service from a physical Android browser, with the remaining feature/security/resource gates addressed.
