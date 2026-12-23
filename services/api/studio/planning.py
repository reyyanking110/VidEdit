from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from .contracts import Profile, keep_ranges
from .media import filters
from .models import MediaAsset, VideoAnalysis
from .providers import provider_status
from .rendering import output_dimensions

DESCRIPTIONS = {
    "quality_enhancement": (
        "Detail enhancement",
        "Gentle FFmpeg unsharp, not neural restoration.",
        ["Can emphasize noise or create halos."],
    ),
    "stabilization": (
        "Stabilization",
        "Real two-pass vid.stab camera-motion compensation.",
        ["Crops the image and may warp intentional movement."],
    ),
    "noise_reduction": (
        "Video noise reduction",
        "Conservative spatial/temporal filtering.",
        ["Can soften texture or leave motion trails."],
    ),
    "lighting_correction": (
        "Lighting correction",
        "Conservative exposure adjustment from measured luma.",
        ["Can reveal noise; cannot recover already clipped detail."],
    ),
    "color_correction": (
        "Color correction",
        "White-balance adjustment only when neutral-pixel evidence exists.",
        ["Can change intentional color casts."],
    ),
    "cinematic_grading": (
        "Cinematic grading",
        "A restrained, explicit color grade; not AI restoration.",
        ["Changes the original creative look."],
    ),
    "audio_enhancement": (
        "Audio cleanup & leveling",
        "Spectral noise reduction, high-pass and loudness normalization.",
        ["Can remove ambience or introduce musical artifacts."],
    ),
    "captions": (
        "Automatic captions",
        "Burn genuine locally recognized speech into video.",
        ["Recognition can be incorrect; review the transcript."],
    ),
    "subtitles": (
        "Subtitle file",
        "Export time-aligned SRT from genuine speech recognition.",
        ["Language is the spoken input language, not automatic translation."],
    ),
    "background_music": (
        "Background music",
        "Mix only the soundtrack you explicitly upload/select.",
        ["May mask dialogue; you must have rights to the audio."],
    ),
    "smart_cropping": (
        "Subject-aware framing",
        "Frame a prominent detected face in the selected aspect ratio.",
        ["May exclude other subjects; face detection is not identity recognition."],
    ),
    "unwanted_section_removal": (
        "Selected-section removal",
        "Remove only the timestamp ranges you explicitly selected.",
        ["Removal is irreversible in the export; originals are retained."],
    ),
    "silent_section_removal": (
        "Remove measured silence",
        "Remove intervals below -48 dBFS lasting at least one second.",
        ["Can remove intentional pauses or quiet ambience."],
    ),
    "upscaling": (
        "Resolution upscaling",
        "Explicit Lanczos scaling, not neural super-resolution.",
        ["Adds pixels, not recovered detail."],
    ),
    "transitions": ("Transitions", "Not implemented or verified in this MVP.", []),
    "neural_restoration": ("Neural restoration", "Not implemented or verified in this MVP.", []),
    "neural_upscaling": (
        "Real-ESRGAN super-resolution",
        "Model integration/assets have not been implemented or verified.",
        [],
    ),
    "neural_audio": (
        "DeepFilterNet speech enhancement",
        "Model integration/assets have not been implemented or verified.",
        [],
    ),
    "horizon_correction": ("Horizon correction", "Not implemented or verified in this MVP.", []),
    "motion_smoothing": ("Motion interpolation", "Not implemented or verified in this MVP.", []),
}


def operation_catalog(providers=None):
    providers = providers or provider_status()
    available_filters = filters()
    available = {key: True for key in DESCRIPTIONS}
    available["stabilization"] = {"vidstabdetect", "vidstabtransform"} <= available_filters
    available["captions"] = providers["speech"]["available"] and "subtitles" in available_filters
    available["subtitles"] = providers["speech"]["available"]
    available["smart_cropping"] = providers["subjects"]["available"]
    for key in (
        "transitions",
        "neural_restoration",
        "neural_upscaling",
        "neural_audio",
        "horizon_correction",
        "motion_smoothing",
    ):
        available[key] = False
    return [
        {
            "id": key,
            "label": label,
            "description": description,
            "side_effects": effects,
            "available": available[key],
            "reason": ""
            if available[key]
            else (
                providers["speech"]["reason"] if key in ("captions", "subtitles") else description
            ),
        }
        for key, (label, description, effects) in DESCRIPTIONS.items()
    ]


def build_plan(db: Session, project_id: UUID, profile: Profile, providers=None) -> dict:
    catalog = {item["id"]: item for item in operation_catalog(providers)}
    selected = [key for key, value in profile.operations.model_dump().items() if value]
    unsupported = [catalog[key]["label"] for key in selected if not catalog[key]["available"]]
    if unsupported:
        raise ValueError(
            "Unavailable operations were selected: "
            + ", ".join(unsupported)
            + ". Nothing was silently substituted."
        )
    assets = list(
        db.scalars(
            select(MediaAsset)
            .where(MediaAsset.project_id == project_id, MediaAsset.kind == "video")
            .order_by(MediaAsset.position, MediaAsset.created_at)
        )
    )
    if profile.asset_ids:
        by_id = {asset.id: asset for asset in assets}
        if any(id not in by_id for id in profile.asset_ids):
            raise ValueError("A selected video does not belong to this project.")
        assets = [by_id[id] for id in profile.asset_ids]
    if not assets:
        raise ValueError("Upload at least one video first.")
    if any(asset.state != "ready" for asset in assets):
        raise ValueError(
            "Wait for validation, or explicitly exclude failed/incomplete videos before processing."
        )
    if len(assets) > 50:
        raise ValueError("This worker configuration supports at most 50 source clips per batch.")
    if profile.operations.background_music:
        music = db.get(MediaAsset, profile.music_asset_id)
        if (
            not music
            or music.project_id != project_id
            or music.kind != "music"
            or music.state != "ready"
        ):
            raise ValueError("Choose a validated soundtrack owned by this project.")
    selected_ids = {asset.id for asset in assets}
    if any(cut.asset_id not in selected_ids for cut in profile.cuts):
        raise ValueError("Removal ranges must refer to selected videos in this project.")
    entries = []
    for asset in assets:
        analysis = db.scalar(
            select(VideoAnalysis)
            .where(VideoAnalysis.asset_id == asset.id)
            .order_by(VideoAnalysis.created_at.desc())
        )
        if not analysis:
            raise ValueError("Analyze every selected video before preparing an enhancement plan.")
        result = analysis.result
        output_dimensions(asset.media_info, profile)
        if profile.operations.audio_enhancement and not asset.media_info["has_audio"]:
            raise ValueError(
                f"{asset.name} has no audio to enhance. Exclude that source or disable audio cleanup; a silent no-op is not substituted."
            )
        if profile.operations.silent_section_removal and not asset.media_info["has_audio"]:
            raise ValueError(
                f"{asset.name} has no audio track to measure silence. Exclude it or disable silence removal."
            )
        if profile.operations.smart_cropping and not result["subjects"]["observations"]:
            raise ValueError(
                f"No supported face anchor was detected in {asset.name}. Disable subject-aware framing; no center-crop is substituted."
            )
        if profile.operations.color_correction and not any(
            row["neutral_rgb"] for row in result["measurements"]["frames"]
        ):
            raise ValueError(
                f"No neutral-pixel evidence was found in {asset.name}. White balance would be speculative; disable color correction."
            )
        if (profile.operations.captions or profile.operations.subtitles) and not asset.media_info[
            "has_audio"
        ]:
            raise ValueError(
                f"{asset.name} has no audio to transcribe. Select only applicable clips or disable captions/subtitles."
            )
        removals = (
            [cut.model_dump(mode="json") for cut in profile.cuts if cut.asset_id == asset.id]
            if profile.operations.unwanted_section_removal
            else []
        )
        if profile.operations.silent_section_removal:
            removals += result["measurements"]["audio"].get("silent_sections", [])
        kept = keep_ranges(removals, asset.media_info["duration"])
        entries.append(
            {
                "asset_id": str(asset.id),
                "analysis_id": str(analysis.id),
                "name": asset.name,
                "keep_ranges": kept,
                "expected_duration": sum(end - start for start, end in kept),
                "operations": selected,
                "warnings": [effect for key in selected for effect in catalog[key]["side_effects"]],
            }
        )
    return {
        "version": 1,
        "profile": profile.model_dump(mode="json"),
        "assets": entries,
        "selected_operations": selected,
        "export_note": "MP4 H.264/AAC, bounded CPU encoding. Codec/size normalization is an export step, not an AI enhancement. Optional operations not selected remain off.",
        "duration_seconds": sum(entry["expected_duration"] for entry in entries),
    }
