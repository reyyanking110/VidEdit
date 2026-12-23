import subprocess

import av
import numpy as np
import pytest

from studio.contracts import Profile, keep_ranges
from studio.intelligence import VideoIntelligenceDirector, audio_measurements, frame_metrics
from studio.media import Cancelled, ffmpeg, filters, probe, run_ffmpeg
from studio.rendering import mix_music, output_dimensions, render_asset, verify_output


def frame(path):
    with av.open(str(path)) as container:
        return next(container.decode(video=0)).to_ndarray(format="rgb24")


def analysis(path):
    return VideoIntelligenceDirector().analyze(path, path, probe(path))


def render(source, destination, operations, result=None, **kwargs):
    profile = Profile(operations=operations, **kwargs)
    info = probe(source)
    result = result or analysis(source)
    dimensions = output_dimensions(info, profile)
    render_asset(source, destination, info, result, profile, [(0, info["duration"])], dimensions)
    verification = verify_output(destination, info["duration"], dimensions)
    return result, verification


@pytest.mark.parametrize(
    "name,operation",
    [
        ("blurred", "quality_enhancement"),
        ("noisy", "noise_reduction"),
        ("dark", "lighting_correction"),
        ("overexposed", "lighting_correction"),
        ("tinted", "color_correction"),
        ("stable", "cinematic_grading"),
    ],
)
def test_selected_picture_operations_change_real_pixels(name, operation, footage, tmp_path):
    source = footage / f"{name}.mp4"
    target = tmp_path / "output.mp4"
    render(source, target, {operation: True})
    before, after = frame(source), frame(target)
    assert before.shape == after.shape
    difference = np.mean(np.abs(before.astype(float) - after.astype(float)))
    assert difference > 0.2
    if name == "dark":
        assert frame_metrics(after)["luma"] > frame_metrics(before)["luma"] + 5
    if name == "overexposed":
        assert frame_metrics(after)["luma"] < frame_metrics(before)["luma"] - 5
    if name == "blurred":
        assert (
            frame_metrics(after)["laplacian_variance"] > frame_metrics(before)["laplacian_variance"]
        )


def test_unselected_operations_are_not_silently_applied(footage, tmp_path):
    source = footage / "dark.mp4"
    target = tmp_path / "unchanged.mp4"
    report = analysis(source)
    assert "lighting_correction" in report["recommendations"]
    render(source, target, {}, report)
    assert abs(frame_metrics(frame(target))["luma"] - frame_metrics(frame(source))["luma"]) < 1


def test_explicit_lanczos_upscale_changes_dimensions(footage, tmp_path):
    target = tmp_path / "upscaled.mp4"
    _, result = render(footage / "stable.mp4", target, {"upscaling": True})
    assert result["actual"]["width"] == 720 and result["actual"]["height"] == 720


def test_actual_model_anchor_drives_portrait_crop(footage, tmp_path):
    target = tmp_path / "portrait.mp4"
    source = footage / "stable.mp4"
    report = analysis(source)
    assert report["subjects"]["observations"]
    _, result = render(source, target, {"smart_cropping": True}, report, aspect="9:16")
    assert result["actual"]["width"] / result["actual"]["height"] == pytest.approx(9 / 16, abs=0.01)
    assert result["actual"]["width"] < result["actual"]["height"]


def test_actual_two_pass_stabilization_runs(footage, tmp_path):
    assert {"vidstabdetect", "vidstabtransform"} <= filters()
    source = footage / "shaky.mp4"
    target = tmp_path / "stabilized.mp4"
    render(source, target, {"stabilization": True})
    assert list(tmp_path.glob("*.trf"))
    assert np.mean(np.abs(frame(source).astype(float) - frame(target).astype(float))) > 1
    # Functional effect, not a blanket claim that every shot is perceptually improved.


def test_explicit_removal_and_measured_silence_change_duration(footage, tmp_path):
    source = footage / "silence.mp4"
    report = analysis(source)
    for name, removed in [
        ("cut", [{"start": 1, "end": 3}]),
        ("silence", report["measurements"]["audio"]["silent_sections"]),
    ]:
        kept = keep_ranges(removed, 6)
        target = tmp_path / f"{name}.mp4"
        profile = Profile()
        render_asset(source, target, probe(source), report, profile, kept, (512, 512))
        expected = sum(end - start for start, end in kept)
        assert expected < 5
        assert verify_output(target, expected, (512, 512))["status"] == "passed"


def test_audio_enhancement_changes_actual_signal_levels(footage, tmp_path):
    source = footage / "noisy-audio.mp4"
    target = tmp_path / "audio.mp4"
    before = audio_measurements(source, 6)
    render(source, target, {"audio_enhancement": True})
    after = audio_measurements(target, 6)
    assert abs(before["rms_dbfs"] - after["rms_dbfs"]) > 2
    assert abs(after["rms_dbfs"] + 16) < abs(before["rms_dbfs"] + 16)


def test_only_explicit_music_is_mixed(footage, tmp_path):
    source = footage / "stable.mp4"
    target = tmp_path / "mixed.mp4"
    music = tmp_path / "music.wav"
    run_ffmpeg(
        [
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=880:sample_rate=48000",
            "-t",
            "2",
            "-c:a",
            "pcm_s16le",
            music,
        ],
        2,
    )
    mix_music(source, music, target, 6, 0.5)

    def pcm(path):
        return np.frombuffer(
            subprocess.check_output(
                [
                    ffmpeg(),
                    "-loglevel",
                    "error",
                    "-i",
                    str(path),
                    "-map",
                    "0:a:0",
                    "-t",
                    "1",
                    "-ar",
                    "48000",
                    "-ac",
                    "1",
                    "-f",
                    "f32le",
                    "pipe:1",
                ]
            ),
            dtype="<f4",
        )

    before, after = pcm(source), pcm(target)
    frequency = np.fft.rfftfreq(len(after), 1 / 48000)
    index = np.argmin(np.abs(frequency - 880))
    assert abs(np.fft.rfft(after)[index]) > abs(np.fft.rfft(before)[index]) * 5


def test_real_caption_filter_with_hand_labelled_test_text(footage, tmp_path):
    # Verifies subtitle burn-in only. This fixture is NOT presented as recognized speech.
    source = footage / "stable.mp4"
    target = tmp_path / "captions.mp4"
    profile = Profile(operations={"captions": True})
    info = probe(source)
    report = analysis(source)
    render_asset(
        source,
        target,
        info,
        report,
        profile,
        [(0, 6)],
        (512, 512),
        transcript=[{"start": 0, "end": 6, "text": "Hand-labelled filter test"}],
    )
    difference = np.mean(
        np.abs(frame(source)[400:].astype(float) - frame(target)[400:].astype(float))
    )
    assert difference > 1


def test_ffmpeg_cancellation_terminates_the_real_subprocess(footage, tmp_path):
    with pytest.raises(Cancelled):
        run_ffmpeg(
            [
                "-stream_loop",
                "-1",
                "-i",
                footage / "stable.mp4",
                "-t",
                "120",
                "-c:v",
                "libx264",
                tmp_path / "cancel.mp4",
            ],
            120,
            cancelled=lambda: True,
        )
