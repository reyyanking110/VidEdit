# Verification record

Date: **2026-12-23**. These are executed checks, not a speculative feature checklist.

## Starting point and boundaries

The starting checkout contained only `# VidEdit` in README.md. No master specification or attachments were provided. The independently chosen baseline is documented in IMPLEMENTATION_PLAN.md and README.md. Compliance with an unseen specification is **not** claimed.

Test environment: Node 22.22.3, Playwright 1.58.2, packaged Chromium **143.0.7499.0**, Python 3.11, imageio-ffmpeg 0.8.2 / FFmpeg 9.0.2. Sandbox: **3.8 GiB RAM, no swap**. Vite 7.3.8 and Vitest 4.1.12 were used for the final regression run. Native H.264, VP8/VP9 and Opus were available; native AAC encoding was not. The local AAC-only WASM fallback was exercised successfully.

## Final local test runs

| Check                                               | Executed result                                                                                      |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| TypeScript + Vite production build                  | PASS; workers, codec chunks and self-hosted fonts emitted; no errors or chunk-budget warnings        |
| Vitest                                              | **8 / 8 passed**                                                                                     |
| Real-media Chromium browser suite                   | **16 / 16 passed**, approximately 2.3 minutes                                                        |
| Built production frontend under deployment CSP      | **6 / 6 passed**, approximately 1.4 minutes                                                          |
| Independent FFmpeg decode of five exported videos   | **5 / 5 passed**, video frame counts and non-silent audio verified where expected                    |
| Full dependency audit (including development tools) | 0 reported vulnerabilities (`npm audit`); Vite 7.3.8 / Vitest 4.1.12 with patched transitive tooling |
| Formatting                                          | Checked with Prettier; sources, tests and deployment configuration are formatted                     |

Development and production reports are saved as ignored artifacts. CI repeats fixture generation, the build, browser tests and independent output decoding; its remote status is recorded separately rather than assumed from local results.

## Actual media and engine checks

- H.264/AAC MP4, real MOV, VP9/Opus WebM, 48 kHz WAV, AAC/M4A, JPEG, PNG and WebP inputs were probed/decoded. Invalid MP4 and unsupported surround WAV were explicitly rejected. SVG still images are deliberately unsupported.
- Independently sourced **Big Buck Bunny** footage from `mediaelement/mediaelement-files` was read, trimmed to 0.5 seconds, rendered and decoded. This fixture is not shipped with the application.
- A real MP4 with **display-matrix rotation metadata** was imported as 360×640 and rendered to a correctly oriented portrait MP4. Decoded output pixels matched the independently obtained source orientation.
- A source-colored MP4 was trimmed/reordered into blue at 2× speed → red → still image, with text and mixed soundtrack. Result: **48 frames**, two-second edit, **66,435 bytes** WebM. Decoded pixels, text pixels, audio RMS and monotonic progress were asserted.
- Asymmetric quadrant footage objectively verified quarter-turn rotation, horizontal mirror and fit/letterboxing. Pixel tests also verified monochrome/brightness and exact fade behavior.
- Decoded PCM verified linked audio fades, a genuinely silent muted interval, and the expected approximately **880 Hz** pitch when a **440 Hz** source was played at **2×** speed. Unsupported surround audio is rejected instead of discarding channels.
- MP4 worker rendering produced actual **H.264 + AAC**, including the local fallback: **24 frames**, **19,161 bytes**, independently decoded successfully.
- Worker cancellation and subsequent rendering both passed. UI cancellation/restart passed in both development and production builds.

## Complete interface-driven workflows

Desktop tests used real file-input uploads, not mocked asset records:

1. Start a new project; upload `colors.mp4`.
2. Trim source in/out, change speed, play/pause, seek by keyboard and split.
3. Duplicate, undo/redo, reorder, and apply a monochrome look.
4. Add/edit timed text; import and download actual SRT captions; add and mix a WAV soundtrack.
5. Rename the project; download a project JSON backup; reload the browser and restore actual File data from IndexedDB.
6. Export MP4 through the worker, preview the generated video and trigger a real browser download.

Result: **640×360**, approximately **3.03 seconds including AAC padding**, **72 frames**, **106,634 bytes**, independently decoded video/audio. Source footage and project data were not sent to a processing endpoint.

Additional real interactions passed: pointer-drag trim handles, drag reorder, native focused-button Space playback, fullscreen entry/exit, project backup/open/relink via actual file chooser events, scene-analysis worker detection/application/undo, invalid-import recovery, and focus containment in export dialogs. A same-name/same-size/same-timestamp relink regression test verifies that replacement file **bytes**, not merely metadata, are persisted.

## Mobile and memory evidence — not physical certification

- Android 13 user-agent, touch input, a **390×844** viewport, and reported **4 GB** device-memory tier were emulated in Chromium.
- The touch workflow imported portrait MP4, trimmed it, changed framing/rotation, added text, played/paused and downloaded a real portrait WebM.
- Result: **360×640**, **1.5 seconds**, **36 frames**, **114,997 bytes**, independently decoded. The source intentionally had no audio track.
- Responsive bounds were checked at **320, 360, 390, 768, 1024 and 1440 px**. No document horizontal overflow; the export control remained inside the viewport. Mobile drawers and dialogs were exercised.
- The recommended 720p/24 fps default and memory guidance were verified in the emulated 4 GB tier.

### Longer production-UI render

The real built frontend rendered a **28-second / 672-frame, 1280×720, 24 fps MP4**, with seven clips, detailed scenic imagery, text, and a mixed soundtrack:

| Measurement                        | Observed                                            |
| ---------------------------------- | --------------------------------------------------- |
| Render wall time                   | **14.55 seconds**                                   |
| Output size                        | **9,381,578 bytes**                                 |
| Decoded duration                   | **28.032 seconds**, including AAC padding           |
| Independently decoded video frames | **672**                                             |
| Peak summed Chromium RSS           | **1,159.27 MiB**                                    |
| Peak measured main-thread JS heap  | **9.54 MiB**                                        |
| Maximum sampled UI response ping   | **12.25 ms**, 36 samples                            |
| Local output                       | OPFS scratch file present; streamed output verified |

**Interpretation limits:** Linux Chromium in a 3.8 GiB sandbox is not a 4 GB Android handset. Summed RSS can double-count shared pages; main-thread JS heap excludes worker/native allocations. Results do not measure Android thermal throttling, OS file-picker behavior, low-storage conditions or long-running background-tab suspension. Maximum-size projects and 4K phone exports are not certified.

## Local-processing verification

The complete desktop workflow records browser request method and origin. Assertions found:

- **No POST/PUT or other upload requests.**
- **No off-origin processing traffic.**
- Only application/static assets and local blob/data resources; production CSP further restricts connections.

The frontend has no server API, video upload route, Supabase client, analytics SDK or external AI endpoint. Sources are File/Blob-backed; decode/composite/encode/mux occurs in browser workers. AAC fallback assets are same-origin. Output is streamed into browser-local OPFS. There is no full-FFmpeg video runtime.

## Bugs found and fixed before release

- Source-accurate split/trim edge guards and minimum duration validation.
- Codec fallback: Linux native AAC encoding unavailable; a lazy local AAC encoder was implemented and tested rather than dropping audio.
- Severe intermediate GPU-canvas readback overhead: direct native VideoSample compositing replaced the extra canvas copy. A 12-frame scenic sample improved from approximately **3.45 s to 0.20 s** in a controlled local comparison. Full regression tests passed afterward.
- Neutral color adjustments no longer create unnecessary filter operations; conservative-tier WebM prefers VP8 when available.
- Preview aspect fitting corrected on narrow screens; resized views and portrait formats are covered.
- Cold paused previews could display text on black because `loadeddata` preceded a drawable GPU frame. A `requestVideoFrameCallback` redraw now paints the presented frame. A real pixel-level test covers initial demo load, local upload, and paused red → blue → red seeks without ever pressing Play.
- Desktop 1440×960, mobile 390×844 and small-mobile 320×760 production screenshots were visually reviewed after the fix; the underlying scenic frame, text, controls and timelines are visible.
- Relinked preview object URLs are invalidated correctly; identical metadata no longer prevents new source bytes being stored.
- Rapid seek/play handling, duplicate Space activation on focused buttons, and renderer cancellation/restart were corrected and tested.
- Fixture rotation metadata was checked with FFmpeg and corrected to use an actual display matrix, not a no-op metadata tag.

## Deployment

A new `videdit-studio` Vercel project was created with explicit user approval. No unrelated Vercel project or Supabase resource was modified.

- **Live URL:** https://videdit-studio.vercel.app
- Vercel deployment `dpl_66dBVqChnWrjLrCmXsww1mCmjZ4W` reached **READY / PROMOTED** from commit `b7c2c50` on `arena/dc002c42-videdit`. Node **22.x** was honored. Vercel executed `npm ci` and `npm run build` successfully and reported zero dependency vulnerabilities.
- The public HTTPS page was fetched successfully without sign-in. Production content is accessible on the assigned project domain; no deployment protection was weakened.
- **Live browser workflow verification: 6 / 6 PASS.** The actual public HTTPS site was tested from a GitHub runner: desktop local-file import/edit/audio/captions → MP4 download, scene analysis and invalid-import recovery, Android-touch/4 GB memory-tier emulation → WebM download, cancellation/restart/focus, cold paused-frame rendering, and pointer/fullscreen/backup/open/relink/responsive interactions.
- HTTPS response verification also **passed**: unauthenticated HTTP 200, exact deployed CSP/security headers, same-origin JavaScript and demo media availability, and correct MIME types. The desktop workflow's same-origin/no-upload assertions passed on the live site, not just on localhost.
- [GitHub CI run 51320217850](https://github.com/reyyanking110/VidEdit/actions/runs/51320217850) completed **SUCCESS** on 2026-12-23, 11:29 UTC. Job duration: **4m44s**. It independently repeated 8 unit tests, all 16 development browser tests, all 6 local production workflows, all 6 live HTTPS workflows, the full dependency audit, formatting/build, and FFmpeg decoding of the four engine/UI outputs. The separate 28-second memory benchmark is local sandbox evidence, not a CI/physical-device result.
- CI tested commit `ea9b719`; its application source, production assets and lockfile are identical to the deployed `b7c2c50`. Subsequent verification-record edits do not change the served application.
- CI uploaded the `real-media-verification` artifact (ID `17656309655`, 320,604 bytes), including `live-test-results.json`, `live-deployment-evidence.json`, network evidence, decoded-output evidence and real exported videos. Artifacts have seven-day retention; the run status, source tests and this dated record remain available.
- The sandbox cannot directly reach arbitrary internet hosts, so its own Playwright navigation to Vercel is blocked by environment egress restrictions. Live workflows were therefore executed on the GitHub runner rather than falsely labeling localhost checks as live-site tests.
- The first GitHub CI run stopped at downloading the independently sourced fixture. A pinned, anonymous GitHub blob download with checksum validation and bounded retries replaced the repository-token-dependent command. The actual download passed locally and on the successful CI rerun.

## Unverified / intentionally absent

Physical Android devices (including actual 4 GB phones), Safari/Firefox certification, all codec/container variants, arbitrary maximum-limit project sizes, multi-hour workloads, out-of-disk failure stress, background mobile-tab suspension, cloud persistence/collaboration, generative video/audio, automatic transcription and background removal. Scene detection is a bounded histogram heuristic, not semantic AI.

Artifacts, ignored by Git: development-test-results.json, production-test-results.json, engine-evidence.json, ui-network-evidence.json, memory-benchmark.json, independent-decode-evidence.json, editor screenshots and actual exported MP4/WebM files under `artifacts/`.
