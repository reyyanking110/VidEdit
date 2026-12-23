'use client';
import { Download, Film, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { errorMessage, mediaLink } from '@/lib/api';
import { bytes, timestamp, type Asset, type Output } from '@/lib/types';
import { Modal, Spinner } from './ui';

export function Thumbnail({ asset }: { asset: Asset }) {
  const ref = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!asset.has_thumbnail) return;
    let alive = true;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        mediaLink('media', asset.id, 'thumbnail')
          .then((url) => {
            if (alive) setUrl(url);
          })
          .catch(() => {});
      }
    });
    if (ref.current) observer.observe(ref.current);
    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [asset.id, asset.has_thumbnail]);
  return (
    <div className="thumbnail" ref={ref}>
      {url ? <img src={url} alt="" loading="lazy" /> : <Film size={22} strokeWidth={1.3} />}
    </div>
  );
}
export function SourcePreview({
  asset,
  start = 0,
  close,
}: {
  asset: Asset;
  start?: number;
  close: () => void;
}) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    mediaLink('media', asset.id, 'preview')
      .then((url) => {
        if (alive) setUrl(url);
      })
      .catch((error) => {
        if (alive) setError(errorMessage(error));
      });
    return () => {
      alive = false;
    };
  }, [asset.id]);
  return (
    <Modal title={asset.name} close={close} wide>
      <div className="source-video">
        {url ? (
          <video
            controls
            playsInline
            preload="metadata"
            src={url}
            onLoadedMetadata={(event) => {
              event.currentTarget.currentTime = start;
            }}
            onError={() =>
              setError(
                'Preview could not load. Close and reopen to refresh its private access link.',
              )
            }
          />
        ) : (
          !error && <Spinner />
        )}
      </div>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <p className="fine-print modal-note">
        Private low-resolution proxy · {asset.metadata.width} × {asset.metadata.height} source ·{' '}
        {timestamp(asset.metadata.duration)}. Originals are retained unchanged.
      </p>
    </Modal>
  );
}

export function ResultsPanel({
  outputs,
  onError,
}: {
  outputs: Output[];
  onError: (message: string) => void;
}) {
  const videos = outputs.filter((output) => output.kind !== 'subtitles');
  const [selectedId, setSelectedId] = useState('');
  const selected = videos.find((output) => output.id === selectedId) || videos[0];
  const [downloading, setDownloading] = useState('');
  async function download(output: Output) {
    setDownloading(output.id);
    try {
      const url = await mediaLink('outputs', output.id, 'download');
      const link = document.createElement('a');
      link.href = url;
      link.download = output.name;
      link.rel = 'noopener';
      document.body.append(link);
      link.click();
      link.remove();
    } catch (error) {
      onError(errorMessage(error));
    } finally {
      setDownloading('');
    }
  }
  if (!outputs.length)
    return (
      <div className="panel-empty">
        <Film size={36} strokeWidth={1} />
        <h2>The good part is on its way.</h2>
        <p>
          Verified outputs appear here after processing. You’ll be able to compare the original
          reference with your enhanced result and download the real file.
        </p>
      </div>
    );
  return (
    <div className="results-panel">
      <div className="section-intro">
        <div>
          <span className="eyebrow">A FRESH PERSPECTIVE</span>
          <h2>See the difference for yourself.</h2>
          <p>Functional checks passed. You decide whether the result feels right.</p>
        </div>
      </div>
      {selected && (
        <>
          <div className="result-selector">
            <label className="sr-only" htmlFor="output-selection">
              Compare output
            </label>
            <select
              id="output-selection"
              value={selected.id}
              onChange={(event) => setSelectedId(event.target.value)}
            >
              {videos.map((output) => (
                <option key={output.id} value={output.id}>
                  {output.name}
                </option>
              ))}
            </select>
            <span className="verified-mark">✓ Decode verified</span>
          </div>
          <Comparison key={selected.id} output={selected} onError={onError} />
          <div className="result-meta">
            <div>
              <h3>{selected.name}</h3>
              <p>
                {selected.verification.actual?.width} × {selected.verification.actual?.height} ·{' '}
                {timestamp(selected.verification.actual?.duration)} · {bytes(selected.size)}
              </p>
            </div>
            <button
              className="button primary"
              disabled={downloading === selected.id}
              onClick={() => download(selected)}
            >
              {downloading === selected.id ? <Spinner /> : <Download size={16} />}Download MP4
            </button>
          </div>
          <details className="verification-details">
            <summary>What was actually verified?</summary>
            <ul>
              {selected.verification.checks?.map((check) => (
                <li key={check}>{check}</li>
              ))}
            </ul>
            <p>{selected.verification.note}</p>
            {selected.verification.comparison && (
              <>
                <p>{selected.verification.comparison.note}</p>
                <dl className="measurement-pair">
                  <div>
                    <dt>First-frame luma</dt>
                    <dd>
                      {Number(selected.verification.comparison.before.luma).toFixed(1)} →{' '}
                      {Number(selected.verification.comparison.after.luma).toFixed(1)}
                    </dd>
                  </div>
                  <div>
                    <dt>First-frame edge detail variance</dt>
                    <dd>
                      {Number(selected.verification.comparison.before.laplacian_variance).toFixed(
                        1,
                      )}{' '}
                      →{' '}
                      {Number(selected.verification.comparison.after.laplacian_variance).toFixed(1)}
                    </dd>
                  </div>
                </dl>
              </>
            )}
          </details>
        </>
      )}
      {outputs.some((output) => output.kind === 'subtitles') && (
        <section className="subtitle-downloads">
          <h3>Subtitle files</h3>
          <p className="fine-print">
            Individual source-clip SRT files, retimed for selected removals.
          </p>
          {outputs
            .filter((output) => output.kind === 'subtitles')
            .map((output) => (
              <button
                key={output.id}
                className="button secondary"
                onClick={() => download(output)}
                disabled={downloading === output.id}
              >
                <Download size={15} />
                {output.name}
              </button>
            ))}
        </section>
      )}
      <p className="fine-print result-retention">
        Private outputs expire on{' '}
        {new Date(outputs[0].expires_at).toLocaleDateString(undefined, { dateStyle: 'medium' })}.
        Download the files you want to keep.
      </p>
    </div>
  );
}

function Comparison({ output, onError }: { output: Output; onError: (message: string) => void }) {
  const [links, setLinks] = useState<{ before: string; after: string }>();
  const [split, setSplit] = useState(50);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [loading, setLoading] = useState(true);
  const before = useRef<HTMLVideoElement>(null),
    after = useRef<HTMLVideoElement>(null);
  const errorCallback = useRef(onError);
  errorCallback.current = onError;
  useEffect(() => {
    let alive = true;
    Promise.all([
      mediaLink('outputs', output.id, 'comparison'),
      mediaLink('outputs', output.id, 'preview'),
    ])
      .then(([before, after]) => {
        if (alive) setLinks({ before, after });
      })
      .catch((error) => {
        if (alive) {
          errorCallback.current(errorMessage(error));
          setLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [output.id]);
  async function toggle() {
    if (!before.current || !after.current) return;
    if (playing) {
      before.current.pause();
      after.current.pause();
      setPlaying(false);
    } else {
      try {
        before.current.currentTime = after.current.currentTime;
        await Promise.all([before.current.play(), after.current.play()]);
        setPlaying(true);
      } catch {
        before.current.pause();
        after.current.pause();
        setPlaying(false);
        onError('Playback was interrupted. Tap play again after both private previews load.');
      }
    }
  }
  function seek(value: number) {
    if (before.current && after.current) {
      before.current.currentTime = value;
      after.current.currentTime = value;
      setTime(value);
    }
  }
  return (
    <div className="comparison">
      <div className="comparison-stage">
        {loading && (
          <div className="comparison-loading">
            <Spinner />
            <span>Loading private previews</span>
          </div>
        )}
        {links && (
          <>
            <video
              ref={before}
              src={links.before}
              className="comparison-video"
              playsInline
              muted
              preload="metadata"
              aria-label="Original reference"
              onError={() =>
                onError(
                  'The original comparison link expired or failed. Reopen Results to refresh it.',
                )
              }
            />
            <div className="enhanced-layer" style={{ clipPath: `inset(0 0 0 ${split}%)` }}>
              <video
                ref={after}
                src={links.after}
                className="comparison-video"
                playsInline
                muted={muted}
                preload="metadata"
                aria-label="Enhanced result"
                onLoadedData={() => setLoading(false)}
                onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
                onTimeUpdate={(event) => {
                  const value = event.currentTarget.currentTime;
                  setTime(value);
                  if (before.current && Math.abs(before.current.currentTime - value) > 0.15)
                    before.current.currentTime = value;
                }}
                onEnded={() => {
                  before.current?.pause();
                  setPlaying(false);
                }}
                onError={() =>
                  onError(
                    'The enhanced preview link expired or failed. Reopen Results to refresh it.',
                  )
                }
              />
            </div>
          </>
        )}
        <span className="comparison-label before-label">ORIGINAL REFERENCE</span>
        <span className="comparison-label after-label">ENHANCED</span>
        <div className="comparison-divider" style={{ left: `${split}%` }}>
          <span>‹ ›</span>
        </div>
        <input
          className="comparison-slider"
          type="range"
          min="0"
          max="100"
          value={split}
          aria-label="Before and after split"
          onChange={(event) => setSplit(Number(event.target.value))}
        />
      </div>
      <div className="comparison-controls">
        <button
          className="icon-button"
          aria-label={playing ? 'Pause comparison' : 'Play comparison'}
          onClick={toggle}
          disabled={!links || loading}
        >
          {playing ? <Pause size={17} /> : <Play size={17} />}
        </button>
        <span className="playback-time">
          {timestamp(time)} <span>/ {timestamp(duration)}</span>
        </span>
        <input
          className="playback-seek"
          aria-label="Playback position"
          type="range"
          min="0"
          max={duration || 1}
          step="0.05"
          value={time}
          onChange={(event) => seek(Number(event.target.value))}
        />
        <button
          className="icon-button"
          aria-label={muted ? 'Hear enhanced audio' : 'Mute enhanced audio'}
          onClick={() => setMuted(!muted)}
        >
          {muted ? <VolumeX size={17} /> : <Volume2 size={17} />}
        </button>
      </div>
      <p className="comparison-caption">
        Drag to compare · Both are lightweight previews. “Original reference” matches the selected
        sequence, cuts and export format, with optional visual/audio improvements off. Audio
        playback is the enhanced track.
      </p>
    </div>
  );
}
