import math
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Credentials(Contract):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=12, max_length=128)

    @field_validator("email")
    @classmethod
    def email_valid(cls, value):
        value = value.strip().lower()
        if "@" not in value or len(value.split("@")) != 2 or "." not in value.split("@")[1]:
            raise ValueError("Enter a valid email address.")
        return value


class ProjectInput(Contract):
    name: str = Field(min_length=1, max_length=120)

    @field_validator("name")
    @classmethod
    def clean(cls, value):
        if not value.strip():
            raise ValueError("A project name is required.")
        return value.strip()


class UploadInput(Contract):
    name: str = Field(min_length=1, max_length=200)
    size: int = Field(gt=0)
    mime: str = Field(max_length=100)
    fingerprint: str = Field(min_length=16, max_length=256)
    kind: Literal["video", "music"] = "video"

    @field_validator("name")
    @classmethod
    def filename(cls, value):
        if any(c in value for c in ("/", "\\", "\x00", "\r", "\n")) or value in (".", ".."):
            raise ValueError("Use a filename without path separators or control characters.")
        return value


class TimeRange(Contract):
    start: float = Field(ge=0)
    end: float = Field(gt=0)

    @model_validator(mode="after")
    def ordered(self):
        if self.end <= self.start:
            raise ValueError("The end must follow the start.")
        return self


class Cut(TimeRange):
    asset_id: UUID


class Operations(Contract):
    quality_enhancement: bool = False
    stabilization: bool = False
    noise_reduction: bool = False
    lighting_correction: bool = False
    color_correction: bool = False
    cinematic_grading: bool = False
    audio_enhancement: bool = False
    captions: bool = False
    subtitles: bool = False
    background_music: bool = False
    smart_cropping: bool = False
    unwanted_section_removal: bool = False
    silent_section_removal: bool = False
    upscaling: bool = False
    transitions: bool = False
    neural_restoration: bool = False
    neural_upscaling: bool = False
    neural_audio: bool = False
    horizon_correction: bool = False
    motion_smoothing: bool = False


class Profile(Contract):
    operations: Operations = Field(default_factory=Operations)
    mode: Literal["individual", "combined"] = "individual"
    aspect: Literal["original", "16:9", "9:16", "1:1"] = "original"
    resolution: Literal[720, 1080, 2160] = 720
    language: str | None = Field(
        default=None, min_length=2, max_length=12, pattern=r"^[a-z]{2,3}(-[A-Z]{2})?$"
    )
    music_asset_id: UUID | None = None
    music_volume: float = Field(default=0.15, ge=0, le=1)
    strength: Literal["gentle", "balanced"] = "gentle"
    cuts: list[Cut] = Field(default_factory=list, max_length=100)
    asset_ids: list[UUID] = Field(default_factory=list, max_length=50)

    @model_validator(mode="after")
    def consistency(self):
        if self.operations.background_music and not self.music_asset_id:
            raise ValueError("Select an uploaded soundtrack before enabling background music.")
        if self.operations.smart_cropping and self.aspect == "original":
            raise ValueError("Choose a target aspect ratio for smart cropping.")
        if self.operations.unwanted_section_removal and not self.cuts:
            raise ValueError(
                "Explicitly select the portions to remove. Nothing is removed by default."
            )
        if self.operations.transitions:
            raise ValueError(
                "Transitions are not implemented in this MVP; no silent no-op is allowed."
            )
        if len(set(self.asset_ids)) != len(self.asset_ids):
            raise ValueError("A source may only appear once in a processing batch.")
        return self


class Diagnosis(Contract):
    issue: str
    start: float = Field(ge=0)
    end: float = Field(gt=0)
    confidence: float = Field(ge=0, le=1)
    confidence_kind: Literal["measurement_estimate", "model_reported"]
    evidence: dict
    recommended_operation: str
    solution: str
    side_effects: list[str]
    source: str


class SemanticObservation(TimeRange):
    description: str = Field(min_length=1, max_length=1000)
    subjects: list[str] = Field(default_factory=list, max_length=20)
    activities: list[str] = Field(default_factory=list, max_length=20)
    important: bool = False
    confidence: float = Field(ge=0, le=1)


class SemanticResult(Contract):
    summary: str = Field(min_length=1, max_length=3000)
    observations: list[SemanticObservation] = Field(max_length=30)


def merge_ranges(ranges: list[dict], duration: float) -> list[tuple[float, float]]:
    merged: list[tuple[float, float]] = []
    for item in sorted(ranges, key=lambda r: r["start"]):
        start, end = float(item["start"]), float(item["end"])
        if (
            not all(math.isfinite(x) for x in (start, end))
            or start < 0
            or end > duration + 0.05
            or start >= end
        ):
            raise ValueError("Removal timestamps must lie inside the source video.")
        end = min(end, duration)
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(end, merged[-1][1]))
        else:
            merged.append((start, end))
    return merged


def keep_ranges(removals: list[dict], duration: float) -> list[tuple[float, float]]:
    result = []
    cursor = 0.0
    for start, end in merge_ranges(removals, duration):
        if start - cursor >= 0.08:
            result.append((cursor, start))
        cursor = end
    if duration - cursor >= 0.08:
        result.append((cursor, duration))
    if not result:
        raise ValueError("The selected removals would leave no video to export.")
    return result
