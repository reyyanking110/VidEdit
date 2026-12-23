"""Video Intelligence Director: measured evidence plus independently identified model results."""

import logging
import math
import os
import selectors
import signal
import subprocess
import time
from pathlib import Path

import av
import cv2
import numpy as np

from .config import settings
from .contracts import Diagnosis
from .media import Cancelled, ffmpeg
from .providers import FaceDetector, provider_status, transcribe, understand

cv2.setNumThreads(1)


def frame_metrics(rgb: np.ndarray) -> dict:
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    blurred = cv2.GaussianBlur(gray, (3, 3), 0)
    gradient = cv2.magnitude(cv2.Sobel(gray, cv2.CV_32F, 1, 0), cv2.Sobel(gray, cv2.CV_32F, 0, 1))
    flat = gradient < 8
    residual = gray.astype(np.float32) - blurred
    noise = (
        float(np.median(np.abs(residual[flat]))) * 1.4826
        if np.count_nonzero(flat) > gray.size * 0.1
        else None
    )
    neutral = (rgb.max(axis=2).astype(float) - rgb.min(axis=2) < 35) & (gray > 40) & (gray < 215)
    neutral_rgb = rgb[neutral].mean(axis=0).tolist() if np.mean(neutral) > 0.05 else None
    return {
        "luma": round(float(gray.mean()), 3),
        "shadow_fraction": round(float(np.mean(gray < 20)), 4),
        "highlight_fraction": round(float(np.mean(gray > 248)), 4),
        "laplacian_variance": round(float(cv2.Laplacian(gray, cv2.CV_32F).var()), 3),
        "edge_fraction": round(float(np.mean(gradient > 30)), 4),
        "flat_noise_mad": round(noise, 3) if noise is not None else None,
        "neutral_rgb": [round(float(v), 3) for v in neutral_rgb] if neutral_rgb else None,
    }


def _pcm_blocks(process, duration, cancelled):
    """Bounded IO with deadline/cancellation even if a decoder stops producing bytes."""
    selector = selectors.DefaultSelector()
    selector.register(process.stdout, selectors.EVENT_READ)
    pending = bytearray()
    deadline = time.monotonic() + min(settings().task_time_limit, max(90, duration * 2))
    try:
        while True:
            if cancelled and cancelled():
                raise Cancelled("Audio analysis cancelled.")
            if time.monotonic() > deadline:
                raise ValueError("Audio decoding exceeded the configured time budget.")
            if not selector.select(timeout=0.25):
                continue
            block = os.read(process.stdout.fileno(), 32768)
            if not block:
                break
            pending.extend(block)
            while len(pending) >= 32000:
                yield bytes(pending[:32000])
                del pending[:32000]
        if pending:
            yield bytes(pending)
    finally:
        selector.close()


def audio_measurements(path: Path, duration: float, cancelled=None) -> dict:
    process = subprocess.Popen(
        [
            ffmpeg(),
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-threads",
            "1",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
            str(path),
            "-map",
            "0:a:0",
            "-t",
            str(duration),
            "-vn",
            "-ac",
            "1",
            "-ar",
            "16000",
            "-f",
            "f32le",
            "pipe:1",
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
    )
    windows, sum_squares, count, peak, clipped = [], 0.0, 0, 0.0, 0
    try:
        for block in _pcm_blocks(process, duration, cancelled):
            if cancelled and cancelled():
                raise Cancelled("Audio analysis cancelled.")
            values = np.frombuffer(block[: len(block) // 4 * 4], dtype="<f4")
            if not len(values):
                continue
            power = float(np.dot(values, values))
            rms = math.sqrt(power / len(values))
            spectrum = np.abs(np.fft.rfft(values[:4096])) ** 2 + 1e-14
            flatness = float(np.exp(np.log(spectrum).mean()) / spectrum.mean())
            windows.append(
                {
                    "start": count / 16000,
                    "end": min(duration, (count + len(values)) / 16000),
                    "rms_dbfs": round(20 * math.log10(max(rms, 1e-6)), 3),
                    "spectral_flatness": round(flatness, 4),
                }
            )
            sum_squares += power
            peak = max(peak, float(np.max(np.abs(values))))
            clipped += int(np.count_nonzero(np.abs(values) >= 0.995))
            count += len(values)
        process.wait(timeout=20)
        if process.returncode:
            raise ValueError("The audio stream could not be decoded.")
    finally:
        if process.poll() is None:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait(timeout=5)
        process.stdout.close()
    silent = []
    for window in windows:
        if window["rms_dbfs"] < -48:
            if silent and abs(silent[-1]["end"] - window["start"]) < 0.05:
                silent[-1]["end"] = window["end"]
            else:
                silent.append({"start": window["start"], "end": window["end"]})
    return {
        "status": "complete",
        "rms_dbfs": round(20 * math.log10(max(math.sqrt(sum_squares / max(count, 1)), 1e-6)), 3),
        "peak_dbfs": round(20 * math.log10(max(peak, 1e-6)), 3),
        "clipped_fraction": round(clipped / max(count, 1), 6),
        "broadband_windows": sum(
            w["spectral_flatness"] > 0.45 and w["rms_dbfs"] > -42 for w in windows
        ),
        "window_count": len(windows),
        "silent_sections": [w for w in silent if w["end"] - w["start"] >= 1],
        "method": "Bounded 16 kHz mono PCM windows; levels/flatness are measurements, not speech/noise classification.",
    }


def _diagnoses(
    samples: list[dict], interval: float, duration: float, audio: dict, motion: dict
) -> list[dict]:
    result = []

    def emit(issue, selected, operation, solution, effects, confidence=0.7):
        if not selected:
            return
        groups = []
        for row in selected:
            if groups and row["timestamp"] - groups[-1][-1]["timestamp"] <= interval * 1.6:
                groups[-1].append(row)
            else:
                groups.append([row])
        for group in groups[:12]:
            result.append(
                Diagnosis(
                    issue=issue,
                    start=group[0]["timestamp"],
                    end=min(duration, group[-1]["timestamp"] + interval),
                    confidence=confidence,
                    confidence_kind="measurement_estimate",
                    evidence={"samples": len(group), "first_measurement": group[0]},
                    recommended_operation=operation,
                    solution=solution,
                    side_effects=effects,
                    source="OpenCV sampled-frame measurements",
                ).model_dump()
            )

    emit(
        "Low exposure candidate",
        [r for r in samples if r["luma"] < 48 and r["shadow_fraction"] > 0.25],
        "lighting_correction",
        "Gently lift exposure; review whether the darkness was intentional.",
        ["Lifting shadows can reveal noise and change intentional low-key lighting."],
        0.78,
    )
    emit(
        "Clipped highlight candidate",
        [r for r in samples if r["highlight_fraction"] > 0.15],
        "lighting_correction",
        "Reduce brightness conservatively. Already clipped detail cannot be recovered by this filter.",
        ["Bright backgrounds may be intentional; lost highlight information cannot be restored."],
        0.7,
    )
    emit(
        "Possible fine-grain noise in flat areas",
        [r for r in samples if (r["flat_noise_mad"] or 0) > 3],
        "noise_reduction",
        "Apply conservative spatial/temporal noise reduction.",
        ["Fine texture may soften; moving objects may exhibit trails."],
        0.58,
    )
    emit(
        "Low edge detail candidate",
        [r for r in samples if r["edge_fraction"] > 0.025 and r["laplacian_variance"] < 40],
        "quality_enhancement",
        "Apply gentle detail enhancement. This does not recover detail that was never captured.",
        [
            "Sharpening may create halos or emphasize noise; softness alone does not prove motion blur."
        ],
        0.56,
    )
    if motion.get("shake_candidate"):
        result.append(
            Diagnosis(
                issue="Irregular camera-motion candidate",
                start=0,
                end=duration,
                confidence=0.65,
                confidence_kind="measurement_estimate",
                evidence=motion,
                recommended_operation="stabilization",
                solution="Run two-pass stabilization and inspect intentional pans and moving subjects.",
                side_effects=["Stabilization crops the frame and can warp rolling-shutter motion."],
                source="OpenCV tracked-feature affine motion",
            ).model_dump()
        )
    if audio.get("status") == "complete" and (
        audio["rms_dbfs"] < -29
        or audio["clipped_fraction"] > 0.0005
        or audio["broadband_windows"] > max(2, audio["window_count"] * 0.3)
    ):
        result.append(
            Diagnosis(
                issue="Audio levels or broadband-bed candidate",
                start=0,
                end=duration,
                confidence=0.65,
                confidence_kind="measurement_estimate",
                evidence=audio,
                recommended_operation="audio_enhancement",
                solution="Use conservative spectral cleanup and loudness normalization; listen before accepting.",
                side_effects=[
                    "Noise reduction can introduce artifacts or remove ambience. Clipped speech cannot be fully restored."
                ],
                source="Decoded PCM level/spectral measurements",
            ).model_dump()
        )
    return result


class VideoIntelligenceDirector:
    VERSION = "director-0.2.0"

    def analyze(self, source: Path, proxy: Path, info: dict, progress=None, cancelled=None) -> dict:
        cfg, duration = settings(), info["duration"]
        providers = provider_status()
        interval = max(cfg.sample_interval_seconds, duration / cfg.max_analysis_samples)
        targets = np.arange(0, max(0.001, duration - 0.03), interval)[: cfg.max_analysis_samples]
        semantic_indices = set(
            int(i)
            for i in np.linspace(0, max(0, len(targets) - 1), min(8, len(targets)), dtype=int)
        )
        samples, subjects, scene_changes, motion_vectors, semantic_frames = [], [], [], [], []
        previous_gray, previous_hist = None, None
        detector = None
        if providers["subjects"]["available"]:
            try:
                detector = FaceDetector()
            except Exception:
                logging.getLogger(__name__).exception("Face detector initialization failed")
                providers["subjects"].update(
                    available=False,
                    reason="The face detector could not initialize on this worker; frame-quality measurements remain available.",
                )
        try:
            with av.open(str(proxy), options={"protocol_whitelist": "file,pipe"}) as container:
                for index, target in enumerate(targets):
                    if cancelled and cancelled():
                        raise Cancelled("Video analysis cancelled.")
                    container.seek(
                        int(float(target) * av.time_base), backward=True, any_frame=False
                    )
                    frame = None
                    for candidate in container.decode(video=0):
                        if float(candidate.time or 0) + 0.001 >= float(target):
                            frame = candidate
                            break
                    if frame is None:
                        continue
                    time = min(duration, float(frame.time or target))
                    rgb = frame.to_ndarray(format="rgb24")
                    row = {"timestamp": round(time, 3), **frame_metrics(rgb)}
                    samples.append(row)
                    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
                    hist = cv2.calcHist([rgb], [0, 1, 2], None, [8, 8, 8], [0, 256] * 3)
                    cv2.normalize(hist, hist)
                    cut = (
                        previous_hist is not None
                        and cv2.compareHist(previous_hist, hist, cv2.HISTCMP_BHATTACHARYYA) > 0.65
                    )
                    if cut:
                        scene_changes.append(round(time, 3))
                    if previous_gray is not None and not cut:
                        points = cv2.goodFeaturesToTrack(
                            previous_gray, maxCorners=150, qualityLevel=0.02, minDistance=10
                        )
                        if points is not None and len(points) >= 12:
                            tracked, status, _ = cv2.calcOpticalFlowPyrLK(
                                previous_gray, gray, points, None
                            )
                            if tracked is not None:
                                good = status.ravel() == 1
                                if np.count_nonzero(good) >= 10:
                                    transform, inliers = cv2.estimateAffinePartial2D(
                                        points[good], tracked[good], method=cv2.RANSAC
                                    )
                                    if transform is not None and inliers.mean() > 0.5:
                                        motion_vectors.append(
                                            [float(transform[0, 2]), float(transform[1, 2])]
                                        )
                    if detector:
                        subjects.extend(detector.detect(rgb, time)[:5])
                    if providers["semantic"]["available"] and index in semantic_indices:
                        semantic_frames.append((time, rgb.copy()))
                    previous_gray, previous_hist = gray, hist
                    if progress:
                        progress((index + 1) / max(len(targets), 1) * 0.7)
        finally:
            if detector:
                detector.close()
        if not samples:
            raise ValueError("No frames could be sampled for analysis.")
        movement = np.asarray(motion_vectors)
        jitter = (
            float(np.median(np.linalg.norm(np.diff(movement, axis=0), axis=1)))
            if len(movement) > 3
            else 0
        )
        motion = {
            "tracked_pairs": len(motion_vectors),
            "median_translation_acceleration_px": round(jitter, 4),
            "shake_candidate": len(motion_vectors) >= 5 and jitter > 2.5,
            "limitation": "Sampled global motion, not a guarantee of handheld shake detection or rolling-shutter correction.",
        }
        audio = (
            audio_measurements(source, duration, cancelled)
            if info["has_audio"]
            else {"status": "not_applicable", "reason": "No audio track."}
        )
        if progress:
            progress(0.8)
        semantic = {"status": "unavailable", "reason": providers["semantic"]["reason"]}
        if providers["semantic"]["available"]:
            try:
                semantic = understand(semantic_frames, duration, cancelled=cancelled)
            except Cancelled:
                raise
            except Exception as error:
                semantic = {
                    "status": "unavailable",
                    "reason": f"Semantic inference failed; no summary was invented: {str(error)[:300]}",
                }
        speech = (
            {"status": "unavailable", "reason": providers["speech"]["reason"]}
            if info["has_audio"]
            else {"status": "not_applicable", "reason": "No audio track."}
        )
        if info["has_audio"] and providers["speech"]["available"]:
            try:
                speech = transcribe(
                    source,
                    duration,
                    cancelled=cancelled,
                    progress=(lambda p: progress(0.85 + p * 0.14)) if progress else None,
                )
            except Cancelled:
                raise
            except Exception as error:
                speech = {
                    "status": "unavailable",
                    "reason": f"Speech inference failed; no transcript was invented: {str(error)[:300]}",
                }
        diagnoses = _diagnoses(samples, interval, duration, audio, motion)
        if progress:
            progress(1.0)
        return {
            "schema_version": 1,
            "director_version": self.VERSION,
            "status": "complete"
            if semantic["status"] == "complete"
            and speech["status"] in ("complete", "not_applicable")
            else "partial",
            "metadata": info,
            "sampled_timestamps": [r["timestamp"] for r in samples],
            "coverage": {
                "sample_count": len(samples),
                "interval_seconds": interval,
                "duration_seconds": duration,
                "note": "Sampled analysis can miss short events. Model confidence and measurement estimates are not calibrated probabilities.",
            },
            "measurements": {"frames": samples, "audio": audio, "camera_motion": motion},
            "scene_changes": scene_changes,
            "subjects": {
                "status": "complete" if detector else "unavailable",
                "observations": subjects,
                "model": providers["subjects"],
                "limitations": "Face anchors only, not identity recognition, crowd counting, arbitrary object detection or activity understanding.",
            },
            "understanding": semantic,
            "speech": speech,
            "diagnoses": diagnoses,
            "recommendations": sorted({d["recommended_operation"] for d in diagnoses}),
            "providers": providers,
        }
