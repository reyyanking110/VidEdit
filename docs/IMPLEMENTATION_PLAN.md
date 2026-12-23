# AI Video Studio — implementation and verification plan

## Starting point and scope

The checkout at 7a5b69f contained only `README.md` (`# VidEdit`). No master specification or attachments were supplied in the conversation or repository. This is an explicit, independently chosen baseline, not a claim of implementing an unavailable specification.

Build a private-by-default, local browser editor, with a real deterministic rendering engine before interface polish. No account, backend, cloud video upload, or external AI API is required. Do not market heuristic editing helpers as an AI model. Supabase is not needed for local editing and will not be provisioned unnecessarily.

## Milestones (verify in order)

1. **Engine and real encoded fixtures**: typed project model; invariant-safe trim/split/reorder/delete/speed; browser media probing; incremental frame decode/composite/encode; actual MP4/WebM output, audio and cancellation. Unit tests and browser engine smoke tests using encoded video/audio files. Fix failures before proceeding.
2. **Editor workflow**: local media library, canvas preview using the same compositor as export, sequential video timeline, selection, trim/split/duplicate/reorder/delete, undo/redo, filters, crop/fit, audio gain/mute, text overlays and SRT captions. Accessible keyboard/touch controls.
3. **Persistence and assist**: IndexedDB project + media autosave, explicit project JSON interchange/relinking, local scene-change analysis with cancellation. No invented transcription or generative AI features.
4. **Production quality**: responsive desktop/tablet/mobile layouts; capability detection; conservative memory policy for 4 GB devices; output size estimates; recoverable errors; progress/cancel; cleanup of sample/decoder/object URL resources. Automated upload-to-export, pixel/audio/duration validation and no-upload network assertions.
5. **Release**: production typecheck/build, production preview tests, deployment to a suitable Vercel project, verify deployment state and live response if network access permits. Keep deployment restrictions and physical-device testing gaps explicit.

## Verification boundaries

- Browser emulation of Android/touch/viewports and a reported 4 GB device memory tier is not physical Android certification.
- Sandbox memory is approximately 3.8 GiB. Record actual tested fixtures, outputs, codecs, durations and checks rather than promising arbitrary video sizes or codecs.
- Native codec availability varies by browser/OS. Detect before starting work; do not silently drop audio or substitute a fake export.
- Locally generated encoded fixture videos are real media files; also test an independently sourced real video when available. Do not rely only on mocked browser APIs.
- No feature is marked verified until a test has actually run and passed. Record results and remaining limitations in `docs/VERIFICATION.md`.
