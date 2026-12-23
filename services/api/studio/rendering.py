"""Whitelisted CPU operations. Every optional filter is controlled by the saved profile."""

from pathlib import Path

import numpy as np

from .contracts import Profile
from .media import InvalidMedia, probe, run_ffmpeg


def output_dimensions(
    info: dict, profile: Profile, short_edge: int | None = None
) -> tuple[int, int]:
    width, height = info["width"], info["height"]
    if profile.aspect != "original":
        rw, rh = map(int, profile.aspect.split(":"))
        ratio = rw / rh
    else:
        ratio = width / height
    limit = short_edge or min(
        profile.resolution,
        min(width, height) if not profile.operations.upscaling else profile.resolution,
    )
    if profile.operations.smart_cropping and not profile.operations.upscaling:
        # Filling a new aspect can otherwise enlarge a square/landscape source
        # despite the explicit upscaling switch being off.
        fill_budget = min(width / ratio, height) if ratio >= 1 else min(width, height * ratio)
        limit = min(limit, fill_budget)
    out_width, out_height = (limit * ratio, limit) if ratio >= 1 else (limit, limit / ratio)
    result = max(2, int(out_width) // 2 * 2), max(2, int(out_height) // 2 * 2)
    if result[0] * result[1] > 3840 * 2160:
        raise ValueError(
            "This output size exceeds the worker 4K pixel budget. Choose a lower resolution."
        )
    return result


def visual_filters(
    profile: Profile, analysis: dict, dimensions: tuple[int, int], reference=False
) -> list[str]:
    ops = profile.operations
    result = ["fps=30"]
    rows = analysis["measurements"]["frames"]
    if not reference:
        if ops.noise_reduction:
            result.append(
                "hqdn3d=1.5:1.5:3:3" if profile.strength == "gentle" else "hqdn3d=3:3:5:5"
            )
        if ops.lighting_correction:
            luma = float(np.median([row["luma"] for row in rows]))
            correction = max(-0.15, min(0.15, (105 - luma) / 255))
            result.append(f"eq=brightness={correction:.6f}")
        if ops.color_correction:
            neutrals = [row["neutral_rgb"] for row in rows if row["neutral_rgb"]]
            if not neutrals:
                raise ValueError("Color correction requires neutral-pixel evidence.")
            channels = np.median(np.asarray(neutrals), axis=0)
            shifts = np.clip((channels.mean() - channels) / 255, -0.06, 0.06)
            result.append(
                f"colorbalance=rs={shifts[0]:.6f}:gs={shifts[1]:.6f}:bs={shifts[2]:.6f}:pl=1"
            )
        if ops.cinematic_grading:
            result += ["eq=contrast=1.05:saturation=0.92", "colorbalance=rs=0.015:bs=-0.015"]
        if ops.quality_enhancement:
            result.append(
                "unsharp=5:5:0.35:5:5:0"
                if profile.strength == "gentle"
                else "unsharp=5:5:0.6:5:5:0"
            )
    width, height = dimensions
    if ops.smart_cropping and not reference:
        observations = analysis["subjects"]["observations"]
        if not observations:
            raise ValueError(
                "No model-detected subject anchor is available; refusing a fake smart crop."
            )
        # A single robust anchor, explicitly not multi-object tracking or identity recognition.
        prominent = {}
        for item in observations:
            box = item["box"]
            area = box["width"] * box["height"]
            if item["timestamp"] not in prominent or area > prominent[item["timestamp"]][0]:
                prominent[item["timestamp"]] = (
                    area,
                    box["x"] + box["width"] / 2,
                    box["y"] + box["height"] / 2,
                )
        x, y = np.median([v[1:] for v in prominent.values()], axis=0)
        result += [
            f"scale={width}:{height}:force_original_aspect_ratio=increase:flags=lanczos",
            f"crop={width}:{height}:x=max(0\\,min(iw-ow\\,iw*{x:.6f}-ow/2)):y=max(0\\,min(ih-oh\\,ih*{y:.6f}-oh/2))",
        ]
    else:
        result += [
            f"scale={width}:{height}:force_original_aspect_ratio=decrease:flags=lanczos",
            f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black",
        ]
    return [*result, "setsar=1", "format=yuv420p"]


def srt_text(segments: list[dict], kept: list[tuple[float, float]]) -> str:
    def stamp(value):
        ms = max(0, round(value * 1000))
        hours, ms = divmod(ms, 3600000)
        minutes, ms = divmod(ms, 60000)
        seconds, ms = divmod(ms, 1000)
        return f"{hours:02}:{minutes:02}:{seconds:02},{ms:03}"

    rows, offset = [], 0.0
    for start, end in kept:
        for segment in segments:
            left, right = max(start, float(segment["start"])), min(end, float(segment["end"]))
            if right - left > 0.04 and segment["text"].strip():
                words = segment.get("words") or []
                selected_words = [
                    word for word in words if start <= (word["start"] + word["end"]) / 2 < end
                ]
                if words and not selected_words:
                    continue
                text = (
                    (
                        "".join(word["text"] for word in selected_words).strip()
                        if words
                        else segment["text"].strip()
                    )
                    .replace("\r", "")
                    .replace("\x00", "")
                )
                if selected_words:
                    left, right = (
                        max(left, selected_words[0]["start"]),
                        min(right, selected_words[-1]["end"]),
                    )
                rows.append(
                    f"{len(rows) + 1}\n{stamp(offset + left - start)} --> {stamp(offset + right - start)}\n{text}\n"
                )
        offset += end - start
    return "\n".join(rows)


def concat_videos(
    paths: list[Path], destination: Path, duration: float, progress=None, cancelled=None
):
    listing = destination.with_suffix(".concat.txt")
    if any(path.parent != destination.parent for path in paths):
        raise ValueError("Concat inputs must be controlled worker scratch files.")
    listing.write_text("".join(f"file '{path.name}'\n" for path in paths))
    run_ffmpeg(
        [
            "-protocol_whitelist",
            "file,pipe",
            "-f",
            "concat",
            "-safe",
            "1",
            "-i",
            listing,
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "20",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "160k",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-movflags",
            "+faststart",
            destination,
        ],
        duration,
        progress,
        cancelled,
    )


def render_asset(
    source: Path,
    destination: Path,
    info: dict,
    analysis: dict,
    profile: Profile,
    kept: list[tuple[float, float]],
    dimensions: tuple[int, int],
    progress=None,
    cancelled=None,
    reference=False,
    transcript: list[dict] | None = None,
):
    ops = profile.operations
    current = source
    if ops.stabilization and not reference:
        transforms = destination.with_suffix(".trf")
        run_ffmpeg(
            [
                "-protocol_whitelist",
                "file,pipe",
                "-i",
                source,
                "-vf",
                f"vidstabdetect=shakiness=5:accuracy=9:result={transforms}",
                "-an",
                "-f",
                "null",
                "-",
            ],
            info["duration"],
            (lambda p: progress(p * 0.15)) if progress else None,
            cancelled,
        )
        stable = destination.with_name(destination.stem + "-stable.mp4")
        run_ffmpeg(
            [
                "-protocol_whitelist",
                "file,pipe",
                "-i",
                source,
                "-map",
                "0:v:0",
                "-map",
                "0:a:0?",
                "-vf",
                f"vidstabtransform=input={transforms}:smoothing=15:optzoom=1:crop=black:interpol=bicubic",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "18",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "160k",
                "-ac",
                "2",
                "-ar",
                "48000",
                "-movflags",
                "+faststart",
                stable,
            ],
            info["duration"],
            (lambda p: progress(0.15 + p * 0.2)) if progress else None,
            cancelled,
        )
        current = stable
    segments = []
    duration = sum(end - start for start, end in kept)
    offset = 0.0
    for index, (start, end) in enumerate(kept):
        segment_path = destination.with_name(destination.stem + f"-part-{index}.mp4")
        length = end - start
        args = ["-protocol_whitelist", "file,pipe", "-ss", f"{start:.6f}", "-i", current]
        if not info["has_audio"]:
            args += ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]
        video_filters = visual_filters(profile, analysis, dimensions, reference)
        if ops.captions and not reference:
            if not transcript:
                raise ValueError("No genuinely recognized speech is available for captions.")
            subtitles = destination.with_name(destination.stem + f"-part-{index}.srt")
            subtitles.write_text(srt_text(transcript, [(start, end)]), encoding="utf8")
            video_filters.append(
                f"subtitles=filename={subtitles}:force_style='FontName=DejaVu Sans,FontSize=18,Outline=1,Alignment=2'"
            )
        audio_filters = []
        if ops.audio_enhancement and info["has_audio"] and not reference:
            audio_filters += [
                "highpass=f=70",
                "afftdn=nf=-25:tn=1",
                "loudnorm=I=-16:TP=-1.5:LRA=11",
            ]
        audio_filters += [
            f"apad=whole_dur={length:.6f}",
            f"atrim=duration={length:.6f}",
            "asetpts=PTS-STARTPTS",
        ]
        args += [
            "-map",
            "0:v:0",
            "-map",
            "0:a:0" if info["has_audio"] else "1:a:0",
            "-t",
            f"{length:.6f}",
            "-vf",
            ",".join(video_filters),
            "-af",
            ",".join(audio_filters),
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "20",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "160k",
            "-ac",
            "2",
            "-ar",
            "48000",
            "-movflags",
            "+faststart",
            segment_path,
        ]
        base = 0.35 if ops.stabilization and not reference else 0
        start_progress = offset / duration
        fraction = length / duration
        callback = (
            (
                lambda p, base=base, s=start_progress, f=fraction: progress(
                    base + (1 - base) * (0.9 * (s + p * f))
                )
            )
            if progress
            else None
        )
        run_ffmpeg(args, length, callback, cancelled)
        segments.append(segment_path)
        offset += length
    if len(segments) == 1:
        segments[0].replace(destination)
    else:
        concat_videos(
            segments,
            destination,
            duration,
            (lambda p: progress(0.9 + p * 0.1)) if progress else None,
            cancelled,
        )
    if progress:
        progress(1.0)


def mix_music(
    source: Path,
    music: Path,
    destination: Path,
    duration: float,
    volume: float,
    progress=None,
    cancelled=None,
):
    run_ffmpeg(
        [
            "-protocol_whitelist",
            "file,pipe",
            "-i",
            source,
            "-stream_loop",
            "-1",
            "-i",
            music,
            "-filter_complex",
            f"[1:a]volume={volume:.6f}[music];[0:a][music]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[a]",
            "-map",
            "0:v:0",
            "-map",
            "[a]",
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-b:a",
            "160k",
            "-ac",
            "2",
            "-t",
            f"{duration:.6f}",
            "-movflags",
            "+faststart",
            destination,
        ],
        duration,
        progress,
        cancelled,
    )


def verify_output(path: Path, expected_duration: float, dimensions: tuple[int, int]) -> dict:
    info = probe(path)
    if (info["width"], info["height"]) != dimensions:
        raise InvalidMedia(
            "Output verification failed: unexpected frame size. The file was not published."
        )
    if abs(info["duration"] - expected_duration) > max(0.2, expected_duration * 0.002):
        raise InvalidMedia(
            "Output verification failed: the processed duration does not match the selected execution plan."
        )
    if path.stat().st_size < 1000:
        raise InvalidMedia("Output verification failed: the file is unexpectedly small.")
    return {
        "status": "passed",
        "actual": info,
        "expected_duration": expected_duration,
        "expected_dimensions": list(dimensions),
        "bytes": path.stat().st_size,
        "checks": ["decodable first frame", "dimensions", "duration", "nonempty output"],
        "note": "These checks establish functional validity, not a guarantee of perceptual improvement.",
    }
