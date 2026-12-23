import shutil
from datetime import timedelta
from pathlib import Path
from uuid import UUID

from sqlalchemy import delete, select

from .auth import aware
from .config import settings
from .contracts import Profile
from .database import now, session_scope
from .intelligence import VideoIntelligenceDirector, frame_metrics
from .media import InvalidMedia, make_proxy, make_thumbnail, probe, run_ffmpeg
from .models import (
    AuthSession,
    Caption,
    MediaAsset,
    OutputAsset,
    ProcessingJob,
    Project,
    UploadSession,
    VideoAnalysis,
)
from .providers import transcribe
from .rendering import (
    concat_videos,
    mix_music,
    output_dimensions,
    render_asset,
    srt_text,
    verify_output,
)
from .storage import storage


def asset_prefix(project: Project, asset: MediaAsset) -> str:
    return f"users/{project.user_id}/projects/{project.id}/media/{asset.id}"


def materialize(key: str, destination: Path, size=0):
    if destination.exists() and (not size or destination.stat().st_size == size):
        return destination
    if size and shutil.disk_usage(destination.parent).free < size * 2 + 128 * 1024**2:
        raise OSError(
            "Insufficient worker scratch storage. Add disk capacity or process a smaller batch."
        )
    storage().download(key, destination)
    return destination


def _load(context):
    with session_scope() as db:
        job = db.get(ProcessingJob, context.id)
        project = db.get(Project, job.project_id)
        return job, project


def run_job(context):
    job, project = _load(context)
    scratch = settings().data_dir / "scratch" / str(job.id)
    scratch.mkdir(parents=True, exist_ok=True)
    if job.kind == "ingest":
        ingest(context, job, project, scratch)
    elif job.kind == "analysis":
        analyze(context, job, project, scratch)
    elif job.kind == "render":
        process(context, job, project, scratch)
    elif job.kind == "delete":
        delete_project(project.id)
    else:
        raise ValueError("Unknown job kind.")


def ingest(context, job, project, scratch):
    context.total_steps = 1
    with session_scope() as db:
        asset = db.get(MediaAsset, UUID(job.plan["asset_id"]))
        asset.state = "validating"

    def work(progress):
        source = materialize(asset.source_key, scratch / "source.media", asset.size)
        try:
            info = probe(source, require_video=asset.kind == "video")
            allowed = {
                "mov",
                "mp4",
                "m4a",
                "3gp",
                "3g2",
                "mj2",
                "matroska",
                "webm",
                "avi",
                "wav",
                "mp3",
                "ogg",
                "flac",
                "aac",
            }
            if not allowed.intersection(info["format"].split(",")):
                raise InvalidMedia(
                    "This media container is not allowed. Upload a supported local video/audio file, not a playlist or network manifest."
                )
            if asset.kind == "music" and info["video_codec"]:
                raise InvalidMedia("A soundtrack must be an audio file, not another video.")
            prefix = asset_prefix(project, asset)
            proxy_key, thumbnail_key = None, None
            if asset.kind == "video":
                proxy = scratch / "source-proxy.mp4"
                make_proxy(source, proxy, info, lambda p: progress(p * 0.8), context.cancelled)
                thumbnail = scratch / "thumbnail.jpg"
                make_thumbnail(source, thumbnail, info, context.cancelled)
                proxy_key, thumbnail_key = prefix + "/proxy.mp4", prefix + "/thumbnail.jpg"
                storage().put(proxy, proxy_key, "video/mp4")
                storage().put(thumbnail, thumbnail_key, "image/jpeg")
            context.check()
            with session_scope() as db:
                current = db.get(MediaAsset, asset.id)
                current.media_info = info
                current.proxy_key = proxy_key
                current.thumbnail_key = thumbnail_key
                current.state = "ready"
                current.error = None
            progress(1)
            return {"asset_id": str(asset.id), "source_key": asset.source_key}
        except InvalidMedia as error:
            with session_scope() as db:
                current = db.get(MediaAsset, asset.id)
                current.state = "invalid"
                current.error = str(error)[-1500:]
            storage().delete(asset.source_key)
            raise

    context.step(
        "Validate media and generate a real preview",
        work,
        lambda c: storage().exists(c["source_key"]),
    )


def analyze(context, job, project, scratch):
    ids = job.plan["asset_ids"]
    context.total_steps = len(ids)
    for index, id in enumerate(ids):
        with session_scope() as db:
            asset = db.get(MediaAsset, UUID(id))
            if not asset or asset.project_id != project.id or asset.state != "ready":
                raise ValueError("A requested source is missing or has not passed validation.")
        source = scratch / f"{asset.id}.source"
        proxy = scratch / f"{asset.id}-proxy.mp4"

        def work(progress, asset=asset, source=source, proxy=proxy):
            materialize(asset.source_key, source, asset.size)
            materialize(asset.proxy_key, proxy)
            result = VideoIntelligenceDirector().analyze(
                source, proxy, asset.media_info, progress, context.cancelled
            )
            context.check()
            with session_scope() as db:
                analysis = VideoAnalysis(asset_id=asset.id, result=result)
                db.add(analysis)
                db.flush()
                if result["speech"]["status"] == "complete":
                    for segment in result["speech"]["segments"]:
                        db.add(
                            Caption(
                                asset_id=asset.id,
                                analysis_id=analysis.id,
                                start=segment["start"],
                                end=segment["end"],
                                text=segment["text"],
                                language=result["speech"]["language"],
                            )
                        )
                return {"analysis_id": str(analysis.id)}

        def valid(checkpoint):
            with session_scope() as db:
                return db.get(VideoAnalysis, UUID(checkpoint["analysis_id"])) is not None

        context.step(
            f"Analyze clip {index + 1}/{len(ids)}: measured frames, subjects and audio", work, valid
        )
        source.unlink(missing_ok=True)
        proxy.unlink(missing_ok=True)


def _checkpoint_valid(checkpoint):
    keys = [checkpoint[key] for key in ("render_key", "reference_key")]
    if checkpoint.get("subtitle_key"):
        keys.append(checkpoint["subtitle_key"])
    return all(storage().exists(key) for key in keys)


def process(context, job, project, scratch):
    profile = Profile.model_validate(job.plan["profile"])
    entries = job.plan["assets"]
    context.total_steps = len(entries) + (1 if profile.mode == "combined" else len(entries))
    with session_scope() as db:
        assets = [db.get(MediaAsset, UUID(entry["asset_id"])) for entry in entries]
    shared_short = None
    if profile.mode == "combined" and not profile.operations.upscaling:
        shared_short = min(
            profile.resolution,
            *(min(output_dimensions(asset.media_info, profile)) for asset in assets),
        )
    prefix = f"users/{project.user_id}/projects/{project.id}/jobs/{job.id}"
    prepared = []
    for index, (entry, asset) in enumerate(zip(entries, assets, strict=True)):
        context.check()
        with session_scope() as db:
            analysis_row = db.get(VideoAnalysis, UUID(entry["analysis_id"]))
            if not analysis_row or analysis_row.asset_id != asset.id:
                raise ValueError("An immutable source analysis is missing.")
            analysis = analysis_row.result
        dimensions = output_dimensions(
            assets[0].media_info if profile.mode == "combined" else asset.media_info,
            profile,
            shared_short,
        )
        render_path = scratch / f"render-{asset.id}.mp4"
        reference_path = scratch / f"reference-{asset.id}.mp4"
        source = scratch / f"{asset.id}.source"
        kept = [tuple(pair) for pair in entry["keep_ranges"]]

        def work(
            progress,
            asset=asset,
            source=source,
            analysis=analysis,
            render_path=render_path,
            reference_path=reference_path,
            kept=kept,
            dimensions=dimensions,
            entry=entry,
        ):
            materialize(asset.source_key, source, asset.size)
            transcript = analysis["speech"].get("segments")
            if profile.operations.captions or profile.operations.subtitles:
                if analysis["speech"].get("status") != "complete" or (
                    profile.language and profile.language != analysis["speech"].get("language")
                ):
                    transcript = transcribe(
                        source,
                        asset.media_info["duration"],
                        profile.language,
                        cancelled=context.cancelled,
                    )["segments"]
                if not transcript:
                    raise ValueError(
                        "No speech was recognized. Captions/subtitles were not fabricated; disable them or re-analyze supported speech."
                    )
            render_asset(
                source,
                render_path,
                asset.media_info,
                analysis,
                profile,
                kept,
                dimensions,
                lambda p: progress(p * 0.7),
                context.cancelled,
                transcript=transcript,
            )
            render_asset(
                source,
                reference_path,
                asset.media_info,
                analysis,
                profile,
                kept,
                dimensions,
                lambda p: progress(0.7 + p * 0.25),
                context.cancelled,
                reference=True,
            )
            render_key = f"{prefix}/checkpoints/{asset.id}.mp4"
            reference_key = f"{prefix}/checkpoints/{asset.id}-reference.mp4"
            storage().put(render_path, render_key, "video/mp4")
            storage().put(reference_path, reference_key, "video/mp4")
            subtitle_key = None
            if profile.operations.subtitles:
                subtitle_path = scratch / f"{asset.id}.srt"
                subtitle_path.write_text(srt_text(transcript, kept), encoding="utf8")
                subtitle_key = f"{prefix}/captions/{asset.id}.srt"
                storage().put(subtitle_path, subtitle_key, "application/x-subrip")
            return {
                "render_key": render_key,
                "reference_key": reference_key,
                "subtitle_key": subtitle_key,
                "dimensions": list(dimensions),
                "duration": entry["expected_duration"],
                "asset_id": str(asset.id),
                "name": asset.name,
            }

        checkpoint = context.step(
            f"Enhance clip {index + 1}/{len(entries)}: selected operations only",
            work,
            _checkpoint_valid,
        )
        # A retry may have removed local scratch but persisted the completed per-clip checkpoint.
        materialize(checkpoint["render_key"], render_path)
        materialize(checkpoint["reference_key"], reference_path)
        prepared.append((checkpoint, render_path, reference_path))
        source.unlink(missing_ok=True)
    if profile.mode == "combined":

        def combine(progress):
            final = scratch / "combined.mp4"
            reference = scratch / "combined-reference.mp4"
            total = sum(item[0]["duration"] for item in prepared)
            concat_videos(
                [item[1] for item in prepared],
                final,
                total,
                lambda p: progress(p * 0.3),
                context.cancelled,
            )
            concat_videos(
                [item[2] for item in prepared],
                reference,
                total,
                lambda p: progress(0.3 + p * 0.2),
                context.cancelled,
            )
            return publish(
                context,
                project,
                job,
                profile,
                final,
                reference,
                tuple(prepared[0][0]["dimensions"]),
                total,
                None,
                "Enhanced sequence.mp4",
                prefix,
                scratch,
                lambda p: progress(0.5 + p * 0.5),
            )

        context.step(
            "Assemble, verify and publish the selected sequence",
            combine,
            lambda c: _output_valid(c),
        )
    else:
        for index, (checkpoint, render_path, reference_path) in enumerate(prepared):
            context.step(
                f"Verify and publish output {index + 1}/{len(prepared)}",
                lambda progress, c=checkpoint, r=render_path, b=reference_path: publish(
                    context,
                    project,
                    job,
                    profile,
                    r,
                    b,
                    tuple(c["dimensions"]),
                    c["duration"],
                    UUID(c["asset_id"]),
                    Path(c["name"]).stem[:150] + " — enhanced.mp4",
                    prefix,
                    scratch,
                    progress,
                ),
                _output_valid,
            )
    if profile.operations.subtitles:
        with session_scope() as db:
            for checkpoint, _, _ in prepared:
                if checkpoint["subtitle_key"] and not db.scalar(
                    select(OutputAsset).where(OutputAsset.object_key == checkpoint["subtitle_key"])
                ):
                    db.add(
                        OutputAsset(
                            project_id=project.id,
                            job_id=job.id,
                            asset_id=UUID(checkpoint["asset_id"]),
                            name=Path(checkpoint["name"]).stem[:150] + ".srt",
                            object_key=checkpoint["subtitle_key"],
                            size=storage().size(checkpoint["subtitle_key"]),
                            verification={
                                "status": "passed",
                                "kind": "subtitles",
                                "note": "Source-clip time mapping after explicit cuts; individual SRT, not a fabricated transcript.",
                            },
                            expires_at=now() + timedelta(days=settings().retention_days),
                        )
                    )


def _output_valid(checkpoint):
    with session_scope() as db:
        output = db.get(OutputAsset, UUID(checkpoint["output_id"]))
        return output is not None and all(
            storage().exists(key)
            for key in (output.object_key, output.proxy_key, output.reference_key)
            if key
        )


def publish(
    context,
    project,
    job,
    profile,
    final,
    reference,
    dimensions,
    duration,
    asset_id,
    name,
    prefix,
    scratch,
    progress,
):
    if profile.operations.background_music:
        with session_scope() as db:
            music = db.get(MediaAsset, profile.music_asset_id)
            if not music or music.project_id != project.id or music.state != "ready":
                raise ValueError("The explicitly selected soundtrack is missing.")
        music_path = materialize(music.source_key, scratch / "soundtrack.media", music.size)
        mixed = final.with_name(final.stem + "-music.mp4")
        mix_music(
            final,
            music_path,
            mixed,
            duration,
            profile.music_volume,
            lambda p: progress(p * 0.2),
            context.cancelled,
        )
        mixed.replace(final)
    verification = verify_output(final, duration, dimensions)
    run_ffmpeg(
        [
            "-protocol_whitelist",
            "file,pipe",
            "-i",
            final,
            "-map",
            "0:v:0",
            "-map",
            "0:a:0?",
            "-f",
            "null",
            "-",
        ],
        duration,
        lambda p: progress(0.2 + p * 0.2),
        context.cancelled,
    )
    verification["checks"].append("full FFmpeg video/audio decode")
    # Compare actual signal measurements, not an invented overall "AI quality score".
    import av

    with av.open(str(final)) as enhanced, av.open(str(reference)) as original:
        verification["comparison"] = {
            "before": frame_metrics(next(original.decode(video=0)).to_ndarray(format="rgb24")),
            "after": frame_metrics(next(enhanced.decode(video=0)).to_ndarray(format="rgb24")),
            "note": "First-frame technical measurements; these do not establish universal perceptual improvement.",
        }
    preview = final.with_name(final.stem + "-preview.mp4")
    make_proxy(
        final,
        preview,
        verification["actual"],
        lambda p: progress(0.4 + p * 0.25),
        context.cancelled,
    )
    baseline = final.with_name(final.stem + "-before.mp4")
    make_proxy(
        reference,
        baseline,
        probe(reference),
        lambda p: progress(0.65 + p * 0.25),
        context.cancelled,
    )
    context.check()
    label = str(asset_id) if asset_id else "combined"
    key = f"{prefix}/outputs/{label}.mp4"
    proxy_key = f"{prefix}/outputs/{label}-preview.mp4"
    reference_key = f"{prefix}/outputs/{label}-before.mp4"
    storage().put(final, key, "video/mp4")
    storage().put(preview, proxy_key, "video/mp4")
    storage().put(baseline, reference_key, "video/mp4")
    context.check()
    with session_scope() as db:
        output = db.scalar(select(OutputAsset).where(OutputAsset.object_key == key))
        if not output:
            output = OutputAsset(
                project_id=project.id,
                job_id=job.id,
                asset_id=asset_id,
                name=name,
                object_key=key,
                proxy_key=proxy_key,
                reference_key=reference_key,
                size=final.stat().st_size,
                verification=verification,
                expires_at=now() + timedelta(days=settings().retention_days),
            )
            db.add(output)
            db.flush()
        id = output.id
    progress(1)
    return {"output_id": str(id)}


def delete_project(project_id: UUID):
    with session_scope() as db:
        project = db.get(Project, project_id)
        if not project:
            return
        active = list(
            db.scalars(
                select(ProcessingJob).where(
                    ProcessingJob.project_id == project_id,
                    ProcessingJob.state.in_(("queued", "running")),
                )
            )
        )
        for job in active:
            job.cancel_requested = True
        if active:
            project.deleted_at = project.deleted_at or now()
            return
        uploads = list(
            db.execute(
                select(UploadSession, MediaAsset)
                .join(MediaAsset, UploadSession.asset_id == MediaAsset.id)
                .where(MediaAsset.project_id == project_id, UploadSession.state == "open")
            )
        )
        for upload, asset in uploads:
            storage().abort(asset.source_key, upload.provider_upload_id)
        storage().delete_prefix(f"users/{project.user_id}/projects/{project.id}")
        db.delete(project)


def cleanup_retention():
    with session_scope() as db:
        project_ids = list(
            db.scalars(
                select(Project.id).where(
                    (Project.expires_at <= now()) | Project.deleted_at.is_not(None)
                )
            )
        )
        expired_uploads = list(
            db.execute(
                select(UploadSession, MediaAsset)
                .join(MediaAsset, UploadSession.asset_id == MediaAsset.id)
                .where(UploadSession.expires_at <= now(), UploadSession.state == "open")
            )
        )
        for upload, asset in expired_uploads:
            storage().abort(asset.source_key, upload.provider_upload_id)
            upload.state = "expired"
            asset.state = "expired"
        db.execute(delete(AuthSession).where(AuthSession.expires_at <= now()))
    for id in project_ids:
        delete_project(id)
    scratch = settings().data_dir / "scratch"
    if scratch.exists():
        import time

        for path in scratch.iterdir():
            if path.is_dir() and time.time() - path.stat().st_mtime > 86400:
                try:
                    job_id = UUID(path.name)
                except ValueError:
                    # Abandoned bounded ASR temporary directories have a speech-
                    # prefix, not a job UUID. They must not break retention.
                    job_id = None
                with session_scope() as db:
                    job = db.get(ProcessingJob, job_id) if job_id else None
                    active = (
                        job
                        and job.state == "running"
                        and job.heartbeat_at
                        and aware(job.heartbeat_at)
                        > now() - timedelta(seconds=settings().job_lease_seconds)
                    )
                if not active:
                    shutil.rmtree(path, ignore_errors=True)
