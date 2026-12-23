# AI Video Studio · Frame

**Live editor:** https://videdit-studio.vercel.app — use current Chrome or Edge.

A working, private-by-default video editor with a real browser-side editing and rendering engine. Built from an initially empty VidEdit repository.

> **Scope:** the requested master specification was not present in the checkout or conversation. This is a documented, tested local-editor baseline, not a claim of implementing an unavailable specification. “AI Video Studio” is the project name; this build does **not** pretend to provide generative video, speech transcription, or background removal.

## What works

- Import local video, still images and audio; inspect actual metadata and create real thumbnails/waveform previews.
- A sequential video timeline: trim by source time or drag handles, split, duplicate, drag/reorder, delete, and undo/redo.
- Playback speed (0.25–4×), fill/fit, quarter-turn rotation, mirroring, color looks and adjustments, linked video/audio fades, source mute and gain.
- Timed, editable headings, labels, and captions; SRT import and download; text/captions are burned into exports.
- A soundtrack mixed with original clip audio, with trim, timeline offset, volume and fades.
- Local histogram-based hard-cut detection in a worker, with optional non-destructive application. This is an explicit heuristic, **not** an AI model.
- Local project/media autosave in IndexedDB; JSON edit backups; reopening and relinking original files.
- Real MP4 (H.264/AAC) and WebM (VP8/VP9 + Opus) rendering, progress, cancellation, restart, preview and download.
- Responsive desktop/mobile layouts, touch-compatible controls, keyboard shortcuts and focus-contained dialogs.

See [verification results and limits](docs/VERIFICATION.md). Features are exercised with real encoded media, decoded pixels/PCM, and interface-driven browser tests, not mocked exports.

## Run

Use **Node 22.x** and npm.

```sh
npm ci
npm run dev
# http://localhost:5173
```

No `.env` file, database, account, API key, Supabase service, remote AI model or video backend is required. Files are selected locally; they are not uploaded. The bundled demo is a short animation of an AI-generated still plus synthesized audio, clearly identified in the app.

```sh
npm run build       # TypeScript checks + production frontend, including workers
npm run preview     # production app on :4173, with the deployment CSP/security headers
npm run test        # pure timeline and caption unit tests
npm run format:check
```

## Real-media tests

Install the small Python test-only dependencies and generate the fixtures:

```sh
python -m pip install -r requirements-dev.txt
npm run fixtures

# Independent external test footage (5.3 MB; not shipped with the frontend):
npm run fixtures:download

npm run test:e2e
npm run test:production
python scripts/verify-output.py
```

`@sparticuz/chromium` supplies a real Chromium binary through npm for restricted environments. The test setup extracts its required NSS libraries when needed. Alternatively set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to an installed Chrome/Chromium executable. No browser media APIs are mocked.

Tests cover real source uploads and downloads, source-accurate edits, output pixel colors/rotation/fit/fades, decoded audio gain/mute/pitch, MP4/AAC fallback, WebM, invalid input recovery, scene analysis, save/reload/relink, mobile touch/4 GB memory-tier emulation, cancellation and focus. The production UI suite also runs under the actual CSP. FFmpeg is used **only outside the application** to generate fixtures and independently validate exported files.

An optional production-UI benchmark is available after starting `npm run preview`:

```sh
node scripts/benchmark.mjs
python scripts/verify-output.py artifacts/720p-stress.mp4
```

Outputs, browser traces, test fixtures, build artifacts and benchmark files are Git-ignored. The small bundled demo files are intentional production assets.

## Engine and privacy

The [architecture note](docs/ARCHITECTURE.md) describes the pipeline:

1. File/Blob sources are read with bounded 2 MiB caches; sources are never read wholesale into an ArrayBuffer.
2. A module worker decodes native video samples, composites each output frame, encodes video/audio, and muxes the container locally.
3. Audio is decoded/resampled/mixed in small chunks, not one whole-project AudioBuffer. Speed changes deliberately change pitch.
4. An OPFS-backed `WritableStream` receives muxed output incrementally. If local streaming is unavailable, a capped memory fallback is allowed; oversized exports are rejected with an explanation.
5. Video samples, inputs, bitmaps, workers and preview object URLs are released. Temporary OPFS exports are removed after the result closes (with a download grace period); stale exports are cleaned after 24 hours.

Native AAC encoding is unavailable in some browsers, including the test Chromium. Only then does MP4 export lazy-load a **~1.13 MB local AAC-only WASM encoder**, not the large FFmpeg video engine. It is served by the same frontend. No cross-origin isolation or SharedArrayBuffer is required.

The deployed Content Security Policy allows same-origin application assets and local `blob:`/`data:` resources, blocks arbitrary remote connections, and does not enable analytics. There is no media upload endpoint.

## Compatibility and honest limits

- **Use a current Chrome or Edge browser** with WebCodecs, over HTTPS or localhost. MP4 requires a working H.264 encoder; unavailable formats are disabled. Other browsers/codecs are not certified.
- **Android has been emulated, not physically certified.** A real 4 GB phone was not available. A 28-second 720p24 production-UI render ran in the 3.8 GiB sandbox with a reported 4 GB tier; detailed measurements and their caveats are in the verification record.
- Recommended low-memory export: **720p, 24 fps, balanced quality**. Performance depends on hardware, codec, source resolution, thermal limits, other tabs and storage.
- Safety limits: 4K or smaller input video, individual sources under 4 GB, still images under 24 MB / 32 MP, timelines at most one hour, 300 clips, 500 text layers. These are limits, **not a promise that maximum-sized projects fit every phone**.
- Mono/stereo audio only; unsupported surround sources must be converted to stereo or explicitly muted, never silently truncated. One sequential video track, independent absolute-time text layers, and one added soundtrack. Text timing does not automatically ripple with clip edits. No arbitrary multitrack video compositing or cross-clip transitions beyond clip fades.
- Scene detection samples every 250 ms, analyzes at most the first 120 seconds, and can miss gradual or semantic changes. Waveform previews sample at most the first 30 seconds.
- JSON backups contain edits and a media manifest, **not source media**. Keep originals to relink. Browser autosave is origin-specific; clearing site data deletes it. Download the rendered video before closing its result dialog.
- No speech recognition, generative video/audio, remote AI assistant, collaboration, cloud storage or authentication is implemented. Connected Supabase resources were intentionally left unchanged.

## Deployment

The app is a static Vite frontend. Vercel settings are committed in `vercel.json`: install `npm ci`, build `npm run build`, output `dist`. CSP and security headers are included. The delivery deployment was made from `arena/dc002c42-videdit`, not by overwriting `main`. On this delivery branch, CI also verifies the deployed HTTPS security headers, static media, and complete UI workflows; other branches run the local build and media suites without depending on that deployment.

Open-source acknowledgments, AAC/FFmpeg provenance, license files and rebuild links are shipped at `/THIRD_PARTY_NOTICES.txt` and `/licenses/`. Independent Big Buck Bunny test footage is attributed there but is not bundled.
