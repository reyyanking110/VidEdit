# Browser rendering architecture

## Separation of concerns

- `src/engine/types.ts`: serializable project/clip/text/audio/export models, plus local File-backed media assets.
- `model.ts`: immutable timeline math and transformations; speed-aware source mapping and pre-export validation.
- `media.ts`: local file probing, thumbnails, bounded waveform extraction, codec/device capability detection. No URL import API.
- `compositor.ts`: the same fit/rotation/mirror/filter/fade/text compositor is used by preview and export. The variable font is self-hosted and explicitly loaded in the export worker.
- `preview.ts`: one reusable native video element and one soundtrack element, rendering to canvas. Native media playback supplies preview audio. Sources are object URLs, not remote URLs. UI time notifications are throttled; canvas playback remains requestAnimationFrame-driven.
- `audio.ts`: a forward-only PCM cursor per active source. Linear interpolation maps output samples to source times, with source gain/fades, mono-to-stereo selection and bounded mixing. Unsupported surround sources are rejected, not silently truncated. Samples are closed promptly. Resampling intentionally changes pitch at non-unit speed.
- `render.ts`: deterministic, timestamped frame loop; output container/encoder configuration; interleaved audio/video; progress; signal cancellation; local disk targets and conservative fallback budgets.
- `export.worker.ts` / `export-client.ts`: isolated rendering worker, progress/result/error protocol, graceful cancellation plus a stuck-worker timeout and scratch-file cleanup.
- `analysis.ts` / `analysis.worker.ts`: bounded histogram hard-cut analysis, separate from rendering, with explicit source-time cuts. No neural model or semantic scene claims.
- `storage.ts`: IndexedDB blob storage and current-workspace metadata. Existing source files are not rewritten on every timeline edit. Exported JSON is metadata-only and accepts relinking.
- React components: presentation and user actions; no mock renderer, fake progress timer, server upload, or server rendering route.

## Render scheduling

The output timeline is the concatenation of clip source intervals divided by their playback speeds. For every output time `n / fps`, locate its clip and request the corresponding source sample. The final frame can have a shorter duration. Audio is scheduled on a separate integer 48 kHz sample clock and interleaved with video so the muxer does not accumulate a whole video track while waiting for audio.

Native `VideoSampleSink` samples are drawn directly through the compositor, including their file rotation/flip/aspect metadata, and closed immediately after drawing. An early implementation unnecessarily passed decoded video through a GPU canvas before copying it to the output canvas. A real scenic-video test exposed a severe software-GPU readback cost. Direct sample compositing reduced a measured 12-frame render from roughly 3.45 seconds to 0.20 seconds in this environment, and all pixel/audio tests were re-run afterward.

The output canvas uses a CPU-friendly context for readback/encoding. Image sources keep a single bitmap per active clip; the previous bitmap and media input are released at clip boundaries. Main-thread preview and worker export do not share or mutate decoders.

## Codec policy

- MP4: native H.264 video, native AAC where possible; otherwise a lazy, same-origin AAC-only WASM encoder. No silent audio removal.
- WebM: VP8 on the conservative 4 GB tier when available; otherwise VP9/VP8 based on native support. Opus audio.
- Availability is checked again at the actual output dimensions before rendering. Unsupported inputs or unavailable audio encoders produce actionable errors; user-selected audio-off is explicit.
- Quality-mode encoders are used, not real-time encoders permitted to drop frames under load.

## Memory and local storage

- Each BlobSource has a 2 MiB read cache, independent of file size.
- Incremental video decoding; native samples and small PCM chunks are explicitly closed/released.
- Source waveform extraction is capped at 30 seconds; scene analysis at 120 seconds, 64×36 pixels, four samples per second.
- Output is written with OPFS `createWritable()` and `StreamTarget` in 1 MiB chunks. File/Blob snapshots are handed to the download UI without converting the entire output to base64 or an ArrayBuffer.
- If OPFS cannot be used, the estimated output must fit a 48 MiB conservative-tier / 128 MiB larger-tier memory budget. Otherwise the application refuses the export rather than risking an unbounded allocation. Estimates are not exact codec size guarantees.
- Temporary output names are scoped; cancellation/errors clean scratch output. Completed results get a 60-second download grace period after dialog closure; interrupted stale exports are cleaned after 24 hours.
- Persistent source media is stored separately in IndexedDB. Storage failures remain visible and offer a project backup; no success is reported for a failed save.

## Privacy boundary

All media and project processing occurs in the browser. The frontend has no backend API or video upload handler, no SDK that sends files to Supabase, and no external AI service. Font, codec, worker and demo assets are self-hosted. Production CSP restricts remote connections and allows the local blob/data resources needed by the pipeline. Browser tests assert no POST/PUT requests and no off-origin processing traffic during the upload-to-export flow.

This does not mean that opening the website creates no network traffic: the host serves the application and demo files, and the hosting provider can log those ordinary requests. It does mean that selected source footage, captions and project file contents are not transmitted by the application.

## Persistence semantics and limitations

There is one autosaved workspace per browser origin, not a cloud project library. JSON backups contain edit decisions and metadata only. Files must be relinked on another device/origin. Timeline operations are non-destructive; original media bytes are not modified. Text timings remain absolute when video clips are reordered or trimmed. Undo snapshots cover edit decisions, not media blob duplication.

Tests and measured limits are maintained separately in `VERIFICATION.md`. No assertion of physical Android coverage, exhaustive format compatibility, maximum-size project reliability, or unseen master-spec compliance is made.
