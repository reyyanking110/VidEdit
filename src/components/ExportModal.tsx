import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpRight,
  Check,
  CircleCheck,
  Film,
  HardDrive,
  LockKeyhole,
  Monitor,
  ShieldCheck,
} from 'lucide-react';
import { duration, outputDimensions } from '../engine/model';
import { readableSize } from '../engine/media';
import { startExport } from '../engine/export-client';
import { estimateExportBytes, removeExportFile } from '../engine/render';
import type {
  Capabilities,
  ExportProgress,
  ExportResult,
  ExportSettings,
  MediaAsset,
  Project,
} from '../engine/types';
import { Modal } from './ui';

export function ExportModal({
  project,
  assets,
  capabilities,
  onClose,
}: {
  project: Project;
  assets: MediaAsset[];
  capabilities: Capabilities | null;
  onClose: () => void;
}) {
  const [settings, setSettings] = useState<ExportSettings>({
    format: capabilities?.mp4 ? 'mp4' : 'webm',
    height: 720,
    fps: 24,
    quality: 'standard',
    includeAudio: true,
  });
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const cancelRef = useRef<(() => void) | null>(null);
  const startedRef = useRef(0);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(
      () => setElapsed((performance.now() - startedRef.current) / 1000),
      1000,
    );
    return () => clearInterval(timer);
  }, [busy]);
  useEffect(() => () => cancelRef.current?.(), []);
  useEffect(() => {
    if (!result) return;
    const objectUrl = URL.createObjectURL(result.file);
    setUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
      setTimeout(() => {
        void removeExportFile(result.storageKey);
      }, 60_000);
    };
  }, [result]);
  const start = async () => {
    setError('');
    setBusy(true);
    setProgress({
      phase: 'preparing',
      progress: 0,
      frame: 0,
      totalFrames: Math.ceil(duration(project) * settings.fps),
    });
    startedRef.current = performance.now();
    setElapsed(0);
    const run = startExport(project, assets, settings, setProgress);
    cancelRef.current = run.cancel;
    try {
      setResult(await run.result);
    } catch (error) {
      if ((error as Error).name !== 'AbortError') setError((error as Error).message);
      setProgress(null);
    } finally {
      setBusy(false);
      cancelRef.current = null;
    }
  };
  const dims = outputDimensions(project, Math.round((settings.height * 16) / 9));
  const remaining =
    progress && progress.progress > 0.05
      ? Math.max(0, Math.round(elapsed / progress.progress - elapsed))
      : null;
  return (
    <Modal
      title={
        result ? 'Your story is ready.' : busy ? 'Making the final cut.' : 'Ready for the world?'
      }
      eyebrow="EXPORT YOUR STORY"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      {result ? (
        <div className="export-success">
          <div className="success-symbol">
            <CircleCheck size={36} />
          </div>
          <p>Rendered right here. Not in the cloud.</p>
          <video controls playsInline src={url} aria-label="Exported video" />
          <div className="export-file-meta">
            <Film size={17} />
            <span>
              <strong>{result.file.name}</strong>
              <small>
                {result.width} × {result.height} · {result.frames} frames ·{' '}
                {readableSize(result.file.size)}
              </small>
            </span>
            <Check size={17} />
          </div>
          <a
            className="primary-button download-button"
            href={url || undefined}
            download={result.file.name}
            onClick={() => setDownloaded(true)}
          >
            <ArrowDownToLine size={17} />
            {downloaded ? 'Download again' : 'Download video'}
          </a>
          <button className="text-button" onClick={onClose}>
            Back to the studio <ArrowUpRight size={14} />
          </button>
          <p className="fine-print">
            {downloaded
              ? 'Download started. Check your browser’s downloads.'
              : 'Save the video to your device when you’re ready.'}
          </p>
        </div>
      ) : busy ? (
        <div className="export-progress">
          <div
            className="progress-ring"
            style={{ '--progress': `${(progress?.progress ?? 0) * 100}%` } as React.CSSProperties}
          >
            <div>
              <span>
                {Math.floor((progress?.progress ?? 0) * 100)}
                <small>%</small>
              </span>
              <span>
                {progress?.phase === 'preparing'
                  ? 'Preparing'
                  : progress?.phase === 'finalizing'
                    ? 'Finishing up'
                    : 'Rendering'}
              </span>
            </div>
          </div>
          <h3>A great story is worth a moment.</h3>
          <p>
            {progress?.phase === 'preparing'
              ? 'Starting your local encoder…'
              : `${progress?.frame} of ${progress?.totalFrames} frames`}
            {remaining !== null && progress?.phase === 'rendering'
              ? ` · About ${remaining}s left`
              : ''}
          </p>
          <div className="privacy-callout">
            <ShieldCheck size={21} />
            <div>
              <strong>Your footage stays on your device</strong>
              <p>Keep this tab open. No server receives your video.</p>
            </div>
          </div>
          <button className="secondary-button" onClick={() => cancelRef.current?.()}>
            Cancel export
          </button>
        </div>
      ) : (
        <>
          <p className="modal-intro">The last step between your idea and the big picture.</p>
          <div className="export-summary">
            <div
              className="export-mini-preview"
              style={{
                backgroundImage: `url(${assets.find((a) => a.id === project.clips[0]?.assetId)?.thumbnail || ''})`,
              }}
            >
              <Film size={21} />
            </div>
            <div>
              <strong>{project.name}</strong>
              <small>
                {duration(project).toFixed(1)} seconds <span>·</span> {project.clips.length} clips
              </small>
            </div>
            <span className="local-pill">
              <LockKeyhole size={11} /> Local
            </span>
          </div>
          <div className="export-settings">
            <label className="select-field">
              Format
              <select
                aria-label="Export format"
                value={settings.format}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, format: e.target.value as ExportSettings['format'] }))
                }
              >
                <option value="mp4" disabled={!capabilities?.mp4}>
                  MP4 · H.264 + AAC{!capabilities?.mp4 ? ' (unavailable)' : ''}
                </option>
                <option value="webm" disabled={!capabilities?.webm}>
                  WebM · VP8/VP9 + Opus{!capabilities?.webm ? ' (unavailable)' : ''}
                </option>
              </select>
            </label>
            <div className="export-settings-pair">
              <label className="select-field">
                Resolution
                <select
                  aria-label="Export resolution"
                  value={settings.height}
                  onChange={(e) =>
                    setSettings((s) => ({
                      ...s,
                      height: +e.target.value as ExportSettings['height'],
                    }))
                  }
                >
                  {[360, 480, 720, 1080].map((h) => (
                    <option value={h} key={h}>
                      {h}p {h === 720 && capabilities?.lowMemory ? '— Recommended' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="select-field">
                Frame rate
                <select
                  aria-label="Export frame rate"
                  value={settings.fps}
                  onChange={(e) => setSettings((s) => ({ ...s, fps: +e.target.value as 24 | 30 }))}
                >
                  <option value="24">24 fps · Cinematic</option>
                  <option value="30">30 fps · Smooth</option>
                </select>
              </label>
            </div>
            <label className="select-field">
              Quality
              <select
                aria-label="Export quality"
                value={settings.quality}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, quality: e.target.value as 'standard' | 'high' }))
                }
              >
                <option value="standard">Balanced · A little lighter</option>
                <option value="high">High · A little sharper</option>
              </select>
            </label>
            <label className="check-field">
              <input
                type="checkbox"
                checked={settings.includeAudio}
                onChange={(e) => setSettings((s) => ({ ...s, includeAudio: e.target.checked }))}
              />
              <span>Include audio</span>
            </label>
          </div>
          <div className="export-estimate">
            <span>
              <Monitor size={14} />
              {dims.width} × {dims.height}
            </span>
            <span>
              <HardDrive size={14} />~{readableSize(estimateExportBytes(project, settings))}
            </span>
          </div>
          {capabilities?.lowMemory && (
            <p className="memory-note">
              Optimized for your device: 720p, 24 fps is recommended for 4 GB of memory. Larger
              exports may take longer.
            </p>
          )}
          {error && (
            <div className="error-message" role="alert">
              {error}
            </div>
          )}
          {!capabilities?.webCodecs && (
            <div className="error-message">
              Local export requires a recent Chrome or Edge browser with WebCodecs, served over
              HTTPS.
            </div>
          )}
          <button
            className="primary-button export-start"
            disabled={
              !capabilities?.webCodecs ||
              !(settings.format === 'mp4' ? capabilities?.mp4 : capabilities?.webm)
            }
            onClick={() => {
              void start();
            }}
          >
            <span>Export video</span>
            <ArrowUpRight size={18} />
          </button>
          <p className="export-privacy">
            <ShieldCheck size={13} />
            100% on-device. No uploads. No watermarks.
          </p>
        </>
      )}
    </Modal>
  );
}
