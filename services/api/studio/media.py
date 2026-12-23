import os
import selectors
import signal
import subprocess
import threading
import time
from collections import deque
from functools import lru_cache
from pathlib import Path

import av
import imageio_ffmpeg

from .config import settings


class Cancelled(RuntimeError):
    pass


class InvalidMedia(ValueError):
    pass


@lru_cache
def ffmpeg() -> str:
    return settings().ffmpeg_path or imageio_ffmpeg.get_ffmpeg_exe()


@lru_cache
def filters() -> set[str]:
    result = subprocess.run(
        [ffmpeg(), "-hide_banner", "-filters"],
        capture_output=True,
        text=True,
        check=True,
        timeout=20,
    )
    return {
        p[1]
        for line in result.stdout.splitlines()
        if len(p := line.split()) >= 3 and set(p[0]) <= set("TSC.")
    }


def probe(path: Path, require_video=True) -> dict:
    try:
        with av.open(
            str(path),
            options={
                "protocol_whitelist": "file,pipe",
                "format_whitelist": "mov,mp4,m4a,matroska,webm,avi,wav,mp3,ogg,flac,aac",
                "probesize": "16777216",
                "analyzeduration": "10000000",
            },
        ) as container:
            videos, audios = container.streams.video, container.streams.audio
            if require_video and not videos:
                raise InvalidMedia(
                    "No decodable video track was found. Upload MP4, MOV, WebM, MKV or AVI video."
                )
            if not videos and not audios:
                raise InvalidMedia("No supported audio or video track was found.")
            video, audio = (videos[0] if videos else None), (audios[0] if audios else None)
            duration = (
                video.duration * video.time_base
                if video and video.duration
                else (container.duration or 0) / av.time_base
            )
            duration = float(duration)
            if duration <= 0 or duration > settings().max_duration_seconds:
                raise InvalidMedia(
                    f"Video duration must be between zero and {settings().max_duration_seconds // 60} minutes."
                )
            width, height, rotation = (
                (video.width if video else 0),
                (video.height if video else 0),
                0,
            )
            if width * height > 3840 * 2160:
                raise InvalidMedia(
                    "This worker is configured for sources up to 4K. Resize larger sources first."
                )
            if video:
                frame = next(container.decode(video=0), None)
                if frame is None:
                    raise InvalidMedia("The video has no decodable frames.")
                rotation = int(getattr(frame, "rotation", 0)) % 360
                if rotation % 180:
                    width, height = height, width
            return {
                "duration": duration,
                "width": width,
                "height": height,
                "rotation": rotation,
                "fps": float(video.average_rate or 24) if video else 0,
                "video_codec": video.codec_context.name if video else None,
                "audio_codec": audio.codec_context.name if audio else None,
                "sample_rate": audio.codec_context.sample_rate if audio else None,
                "audio_channels": len(audio.codec_context.layout.channels) if audio else 0,
                "has_audio": audio is not None,
                "format": container.format.name,
            }
    except InvalidMedia:
        raise
    except Exception as error:
        raise InvalidMedia(
            "This file is corrupt, encrypted or uses a codec this worker cannot decode."
        ) from error


def run_ffmpeg(args: list[str], duration: float, progress=None, cancelled=None, timeout=None):
    """Actual FFmpeg out_time progress, bounded stderr, cancellable process group."""
    command = [
        ffmpeg(),
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostdin",
        "-y",
        "-threads",
        str(settings().ffmpeg_threads),
        "-filter_threads",
        "1",
        "-filter_complex_threads",
        "1",
        "-progress",
        "pipe:1",
        "-nostats",
        *map(str, args[:-1]),
        "-threads",
        str(settings().ffmpeg_threads),
        str(args[-1]),
    ]
    process = subprocess.Popen(
        command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True
    )
    errors = deque(maxlen=40)

    def read_errors():
        for line in iter(process.stderr.readline, b""):
            errors.append(line.decode("utf8", "replace")[-500:])

    reader = threading.Thread(target=read_errors, daemon=True)
    reader.start()
    selector = selectors.DefaultSelector()
    selector.register(process.stdout, selectors.EVENT_READ)
    start, latest = time.monotonic(), 0.0
    deadline = timeout or min(settings().task_time_limit, max(90, duration * 25))
    try:
        while process.poll() is None:
            if cancelled and cancelled():
                raise Cancelled("Processing was cancelled. Original videos were not modified.")
            if time.monotonic() - start > deadline:
                raise RuntimeError(
                    "The processing time limit was reached. Try a shorter clip or fewer operations."
                )
            for key, _ in selector.select(timeout=0.2):
                line = key.fileobj.readline().decode("ascii", "ignore").strip()
                if line.startswith("out_time_us="):
                    try:
                        latest = max(
                            latest,
                            min(0.999, int(line.split("=")[1]) / 1_000_000 / max(duration, 0.001)),
                        )
                        if progress:
                            progress(latest)
                    except ValueError:
                        pass
        reader.join(timeout=2)
        if process.returncode:
            detail = "".join(errors).strip()[-1500:]
            raise InvalidMedia(f"FFmpeg could not process this source. {detail}")
        if progress:
            progress(1.0)
    finally:
        selector.close()
        if process.poll() is None:
            os.killpg(process.pid, signal.SIGTERM)
            try:
                process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait(timeout=3)
        process.stdout.close()
        process.stderr.close()


def make_proxy(source: Path, destination: Path, info: dict, progress=None, cancelled=None):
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
            "scale=w=640:h=640:force_original_aspect_ratio=decrease:force_divisible_by=2,fps=24",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "26",
            "-g",
            "48",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "96k",
            "-ac",
            "2",
            "-movflags",
            "+faststart",
            destination,
        ],
        info["duration"],
        progress,
        cancelled,
    )


def make_thumbnail(source: Path, destination: Path, info: dict, cancelled=None):
    run_ffmpeg(
        [
            "-protocol_whitelist",
            "file,pipe",
            "-ss",
            str(min(info["duration"] / 4, 1)),
            "-i",
            source,
            "-frames:v",
            "1",
            "-vf",
            "scale=480:-2",
            "-update",
            "1",
            destination,
        ],
        1,
        cancelled=cancelled,
    )
