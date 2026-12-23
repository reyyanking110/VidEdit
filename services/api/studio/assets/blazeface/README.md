# Reviewed BlazeFace short-range weight asset

This directory intentionally contains one small (229,714-byte) Apache-2.0 model so the CPU service needs no model download or network access at runtime. The model is not newly trained or relabelled as the MediaPipe Tasks runtime version.

- File: `face_detection_short_range.tflite`.
- SHA-256: `bbff11cebd1eb27a1e004cae0b0e63ec8c551cbf34a4451148b4908b8db3eca8`.
- Origin: `mediapipe==0.10.21`, `mediapipe/modules/face_detection/face_detection_short_range.tflite` in the published PyPI wheel.
- Origin wheel: `mediapipe-0.10.21-cp311-cp311-manylinux_2_28_x86_64.whl`; PyPI SHA-256 `05dc4a9e593655a79558d05d6227d31018c2537a4bd3362b51e230cf22aecfe3`.
- Exact metadata: <https://pypi.org/pypi/mediapipe/0.10.21/json>.
- Reviewed model card: <https://storage.googleapis.com/mediapipe-assets/MediaPipe%20BlazeFace%20Model%20Card%20(Short%20Range).pdf>, Apache-2.0, June 9, 2021.
- `LICENSE` is the full Apache-2.0 text copied from that origin wheel. Retain it with the weight asset.

The runtime is independently pinned to MediaPipe Tasks **0.10.35**. The old Solutions runtime and its JAX/Protobuf dependencies are no longer required or installed by the CPU lock. The application checks the weight digest before loading the model and rejects mismatches. This model is for close-face anchors only, not identity, sensitive attributes, general objects/activities or crowd recognition. The model card describes accuracy limitations including pose, occlusion, lighting and motion.

Only this small reviewed model is vendored. Qwen/Whisper/restoration model weights remain unstaged and are not represented as implemented inference here. See `docs/PLATFORM_LICENSES.md` for the wider dependency and redistribution boundary.
