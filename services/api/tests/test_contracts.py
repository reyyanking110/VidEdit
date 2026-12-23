import pytest
from pydantic import ValidationError

from studio.contracts import Profile, UploadInput, keep_ranges
from studio.rendering import output_dimensions, srt_text
from studio.storage import safe_key


def test_no_optional_operation_is_applied_by_default():
    assert not any(Profile().operations.model_dump().values())


@pytest.mark.parametrize(
    "payload",
    [
        {"operations": {"transitions": True}},
        {"operations": {"background_music": True}},
        {"operations": {"smart_cropping": True}},
        {"operations": {"unwanted_section_removal": True}},
        {"operations": {"invented_filter": True}},
        {"music_volume": float("nan")},
        {"asset_ids": ["not-a-uuid"]},
    ],
)
def test_invalid_or_implicit_settings_are_rejected(payload):
    with pytest.raises(ValidationError):
        Profile.model_validate(payload)


def test_keep_ranges_only_remove_explicit_selections():
    assert keep_ranges([], 10) == [(0, 10)]
    assert keep_ranges(
        [{"start": 2, "end": 4}, {"start": 3, "end": 5}, {"start": 8, "end": 9}], 10
    ) == [(0, 2), (5, 8), (9, 10)]
    with pytest.raises(ValueError):
        keep_ranges([{"start": 0, "end": 10}], 10)
    with pytest.raises(ValueError):
        keep_ranges([{"start": 9, "end": 12}], 10)


@pytest.mark.parametrize("key", ["../secrets", "/etc/passwd", "a/../../private", "a\\b", ""])
def test_private_storage_paths_cannot_escape(key):
    with pytest.raises(ValueError):
        safe_key(key)


def test_filenames_are_not_paths():
    with pytest.raises(ValidationError):
        UploadInput(name="../clip.mp4", size=123, mime="video/mp4", fingerprint="a" * 24)


def test_export_budget_and_no_implicit_upscale():
    assert output_dimensions({"width": 640, "height": 360}, Profile()) == (640, 360)
    assert output_dimensions({"width": 360, "height": 640}, Profile()) == (360, 640)
    assert output_dimensions(
        {"width": 640, "height": 360}, Profile(operations={"upscaling": True})
    ) == (1280, 720)
    with pytest.raises(ValueError):
        output_dimensions(
            {"width": 4000, "height": 500}, Profile(resolution=2160, operations={"upscaling": True})
        )


def test_subtitles_are_retimed_after_removal():
    # Deliberately hand-authored test transcript: not an ASR result or model evidence.
    segments = [
        {"start": 0.5, "end": 1.5, "text": "First line"},
        {"start": 4, "end": 5, "text": "Second line"},
    ]
    result = srt_text(segments, [(0, 2), (4, 6)])
    assert "00:00:00,500 --> 00:00:01,500" in result
    assert "00:00:02,000 --> 00:00:03,000" in result
    assert "First line" in result and "Second line" in result


def test_cut_captions_exclude_recognized_words_from_removed_ranges():
    segments = [
        {
            "start": 0,
            "end": 3,
            "text": "keep discard again",
            "words": [
                {"start": 0, "end": 0.5, "text": " keep"},
                {"start": 1, "end": 1.5, "text": " discard"},
                {"start": 2, "end": 2.5, "text": " again"},
            ],
        }
    ]
    result = srt_text(segments, [(0, 1), (2, 3)])
    assert "discard" not in result and "keep" in result and "again" in result


def test_subject_framing_does_not_enlarge_when_upscaling_is_off():
    square = {"width": 512, "height": 512}
    profile = Profile(operations={"smart_cropping": True}, aspect="9:16")
    assert output_dimensions(square, profile) == (288, 512)
    profile.operations.upscaling = True
    assert output_dimensions(square, profile) == (720, 1280)
