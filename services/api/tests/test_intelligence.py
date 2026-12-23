from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from studio.config import settings
from studio.intelligence import VideoIntelligenceDirector, audio_measurements
from studio.media import Cancelled, InvalidMedia, make_proxy, probe
from studio.providers import FaceDetector, provider_status

ROOT = Path(__file__).resolve().parents[3]


@pytest.mark.parametrize(
    "name", ["colors.mp4", "colors.mov", "colors.webm", "portrait.mp4", "rotated.mp4"]
)
def test_actual_container_and_orientation(name):
    info = probe(ROOT / "tests/fixtures" / name)
    assert info["duration"] > 1
    if name in ("portrait.mp4", "rotated.mp4"):
        assert (info["width"], info["height"]) == (360, 640)
    if name == "rotated.mp4":
        assert info["rotation"] == 90


def test_invalid_source_is_not_accepted_as_a_video():
    with pytest.raises(InvalidMedia):
        probe(ROOT / "tests/fixtures/invalid.mp4")


def test_actual_pinned_neural_face_inference(footage):
    provider = provider_status()["subjects"]
    assert provider["available"], provider["reason"]
    detector = FaceDetector()
    try:
        observations = detector.detect(
            np.asarray(Image.open(footage / "astronaut.png").convert("RGB")), 1.5
        )
        assert observations and observations[0]["kind"] == "face_anchor"
        assert observations[0]["timestamp"] == 1.5
        assert observations[0]["confidence"] > 0.6
        box = observations[0]["box"]
        assert 0 <= box["x"] < box["x"] + box["width"] <= 1
        assert 0 <= box["y"] < box["y"] + box["height"] <= 1
        with pytest.raises(ValueError, match="RGB uint8"):
            detector.detect(np.zeros((128, 128), dtype=np.uint8), 0)
        assert not detector.detect(np.zeros((128, 128, 3), dtype=np.uint8), 0)
    finally:
        detector.close()


@pytest.mark.parametrize(
    "name,issue",
    [("dark", "Low exposure candidate"), ("overexposed", "Clipped highlight candidate")],
)
def test_real_measured_exposure_diagnoses_without_invented_understanding(
    name, issue, footage, tmp_path
):
    source = footage / f"{name}.mp4"
    info = probe(source)
    proxy = tmp_path / "proxy.mp4"
    make_proxy(source, proxy, info)
    progress = []
    result = VideoIntelligenceDirector().analyze(source, proxy, info, progress.append)
    assert any(row["issue"] == issue for row in result["diagnoses"]), result["measurements"][
        "frames"
    ]
    assert result["understanding"]["status"] == "unavailable"
    assert "summary" not in result["understanding"]
    assert result["speech"]["status"] == "unavailable"
    assert "segments" not in result["speech"]
    assert result["status"] == "partial"
    for diagnosis in result["diagnoses"]:
        assert 0 <= diagnosis["start"] < diagnosis["end"] <= info["duration"]
        assert diagnosis["evidence"] and diagnosis["side_effects"] and diagnosis["source"]
    assert progress[-1] == 1 and progress == sorted(progress)


def test_long_encoded_video_sampling_is_bounded(footage, tmp_path, monkeypatch):
    monkeypatch.setattr(settings(), "max_analysis_samples", 8)
    source = footage / "long.mp4"
    info = probe(source)
    proxy = tmp_path / "proxy.mp4"
    make_proxy(source, proxy, info)
    result = VideoIntelligenceDirector().analyze(source, proxy, info)
    assert info["duration"] == 120
    assert 0 < result["coverage"]["sample_count"] <= 8
    assert result["coverage"]["interval_seconds"] >= 15


def test_actual_audio_silence_is_measured(footage):
    result = audio_measurements(footage / "silence.mp4", 6)
    assert result["status"] == "complete"
    assert len(result["silent_sections"]) == 1
    section = result["silent_sections"][0]
    assert 1 <= section["start"] < section["end"] <= 3.1
    assert section["end"] - section["start"] >= 1


def test_analysis_cancellation_is_not_converted_to_a_fake_result(footage):
    source = footage / "stable.mp4"
    with pytest.raises(Cancelled):
        VideoIntelligenceDirector().analyze(source, source, probe(source), cancelled=lambda: True)


def test_face_model_checksum_is_enforced_before_native_loading(tmp_path, monkeypatch):
    from studio import providers

    altered = tmp_path / "changed.tflite"
    altered.write_bytes(b"not the reviewed model")
    monkeypatch.setattr(providers, "FACE_MODEL_PATH", altered)
    assert not provider_status()["subjects"]["available"]
    with pytest.raises(ValueError, match="reviewed face model/runtime"):
        FaceDetector()


def test_native_face_initialization_failure_is_disclosed_not_invented(footage, monkeypatch):
    from studio import intelligence

    def unavailable():
        raise RuntimeError("Simulated missing native dependency")

    monkeypatch.setattr(intelligence, "FaceDetector", unavailable)
    source = footage / "dark.mp4"
    result = VideoIntelligenceDirector().analyze(source, source, probe(source))
    assert result["subjects"]["status"] == "unavailable"
    assert result["subjects"]["observations"] == []
    assert not result["providers"]["subjects"]["available"]
    assert "could not initialize" in result["providers"]["subjects"]["reason"]
    assert any(row["issue"] == "Low exposure candidate" for row in result["diagnoses"])
