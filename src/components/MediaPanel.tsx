import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowRight,
  AudioLines,
  Captions,
  Check,
  ChevronRight,
  FileVideo,
  Film,
  Image as ImageIcon,
  LoaderCircle,
  LockKeyhole,
  Monitor,
  Music2,
  Plus,
  ScanLine,
  Search,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Square,
  Type,
  Upload,
  X,
} from 'lucide-react';
import { applySceneCuts } from '../engine/analysis';
import { duration, formatTime } from '../engine/model';
import { readableSize } from '../engine/media';
import type { MediaAsset, Project, TextOverlay } from '../engine/types';
import type { Selection } from './Inspector';
import { IconButton } from './ui';

export type Tool = 'media' | 'text' | 'audio' | 'captions' | 'assist';
interface Props {
  tool: Tool;
  project: Project;
  assets: MediaAsset[];
  selection: Selection;
  open: boolean;
  importing: boolean;
  onClose: () => void;
  onImport: () => void;
  onAddAsset: (asset: MediaAsset) => void;
  onRelink: (id: string) => void;
  onAddText: (style: TextOverlay['style']) => void;
  onImportSrt: () => void;
  onDownloadSrt: () => void;
  onSelect: (selection: Selection) => void;
  onSeek: (time: number) => void;
  set: (update: (p: Project) => Project) => void;
  notify: (message: string) => void;
}
export function MediaPanel(props: Props) {
  const { tool, project, assets, importing, onImport, onAddAsset } = props;
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const headings = {
    media: 'Your media',
    text: 'Say it your way',
    audio: 'Set the mood',
    captions: 'Every word matters',
    assist: 'A little head start',
  };
  const filtered = assets.filter(
    (a) =>
      (filter === 'all' || a.kind === filter) &&
      a.name.toLowerCase().includes(search.toLowerCase()),
  );
  const captions = project.texts.filter((t) => t.style === 'caption');
  return (
    <aside
      className={`asset-panel ${props.open ? 'asset-panel-open' : ''}`}
      aria-label={headings[tool]}
    >
      <div className="panel-heading">
        <div>
          <h2>{headings[tool]}</h2>
          {tool === 'media' && <span className="count-badge">{assets.length}</span>}
        </div>
        <IconButton
          className="desktop-import"
          label="Import media"
          onClick={onImport}
          disabled={importing}
        >
          <Plus size={18} />
        </IconButton>
        <IconButton className="drawer-close" label="Close media panel" onClick={props.onClose}>
          <X size={18} />
        </IconButton>
      </div>
      <div className="asset-panel-scroll">
        {tool === 'media' && (
          <>
            <button
              className={`import-dropzone ${importing ? 'importing' : ''}`}
              onClick={onImport}
              disabled={importing}
            >
              {importing ? <LoaderCircle className="spin" size={22} /> : <Upload size={21} />}
              <strong>{importing ? 'Reading your media…' : 'Drop files. Find your flow.'}</strong>
              <span>
                or <b>browse files</b> to get started
              </span>
              <small>MP4, MOV, WebM, images & audio</small>
            </button>
            <div className="media-search">
              <Search size={14} />
              <input
                aria-label="Search your media"
                placeholder="Find your footage…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <kbd>⌘ K</kbd>
            </div>
            <div className="media-tabs" aria-label="Filter media">
              {[
                ['all', 'All'],
                ['video', 'Video'],
                ['image', 'Images'],
                ['audio', 'Audio'],
              ].map(([value, label]) => (
                <button
                  aria-pressed={filter === value}
                  className={filter === value ? 'active' : ''}
                  key={value}
                  onClick={() => setFilter(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="media-grid">
              {filtered.map((asset) => (
                <div
                  className={`media-card ${!asset.file.size ? 'media-missing' : ''}`}
                  key={asset.id}
                >
                  <button
                    className="media-thumb"
                    aria-label={
                      asset.file.size ? `Add ${asset.name} to timeline` : `Relink ${asset.name}`
                    }
                    onClick={() => (asset.file.size ? onAddAsset(asset) : props.onRelink(asset.id))}
                  >
                    {asset.thumbnail ? (
                      <img src={asset.thumbnail} alt="" />
                    ) : (
                      <span
                        className={`media-icon ${asset.kind === 'audio' ? 'audio-media-icon' : ''}`}
                      >
                        {asset.kind === 'audio' ? (
                          <AudioLines size={30} />
                        ) : (
                          <FileVideo size={28} />
                        )}
                      </span>
                    )}
                    <span className="media-kind">
                      {asset.kind === 'image' ? (
                        <ImageIcon size={11} />
                      ) : asset.kind === 'audio' ? (
                        <Music2 size={11} />
                      ) : (
                        <Film size={11} />
                      )}
                    </span>
                    <span className="media-duration">
                      {asset.file.size
                        ? asset.kind === 'image'
                          ? 'JPG / PNG'
                          : formatTime(asset.duration)
                        : 'Relink file'}
                    </span>
                    <span className="media-add">
                      <Plus size={13} />
                    </span>
                  </button>
                  <strong title={asset.name}>{asset.name}</strong>
                  <small>
                    {asset.file.size ? readableSize(asset.file.size) : 'Source missing'}{' '}
                    <span>·</span>{' '}
                    {asset.kind === 'image'
                      ? 'Image'
                      : asset.kind === 'audio'
                        ? 'Audio'
                        : `${asset.width} × ${asset.height}`}
                  </small>
                </div>
              ))}
            </div>
            {!filtered.length && (
              <div className="panel-empty">
                <Film size={27} />
                <p>
                  {search
                    ? 'No media matches your search.'
                    : 'A good story starts with your footage.'}
                </p>
                <button className="text-button" onClick={onImport}>
                  Import your first clip <ArrowRight size={13} />
                </button>
              </div>
            )}
            {assets.some((a) => !a.file.size) && (
              <p className="memory-note">
                Project backups contain edits, not video files. Tap each missing file to relink the
                original.
              </p>
            )}
          </>
        )}
        {tool === 'text' && (
          <>
            <p className="panel-intro">A few words can change everything.</p>
            <div className="text-presets">
              <button onClick={() => props.onAddText('title')}>
                <span className="heading-preset">Add a heading</span>
                <Plus size={16} />
              </button>
              <button onClick={() => props.onAddText('caption')}>
                <span className="caption-preset">A caption worth reading</span>
                <Plus size={16} />
              </button>
              <button onClick={() => props.onAddText('label')}>
                <span className="label-preset">THE LITTLE DETAILS</span>
                <Plus size={16} />
              </button>
            </div>
            <div className="section-caption">
              ON YOUR TIMELINE <span>{project.texts.length}</span>
            </div>
            <div className="layer-list">
              {project.texts.map((text) => (
                <button
                  key={text.id}
                  onClick={() => {
                    props.onSelect({ type: 'text', id: text.id });
                    props.onSeek(text.start);
                  }}
                >
                  <Type size={15} />
                  <span>
                    <strong>{text.text.replace(/\n/g, ' ')}</strong>
                    <small>
                      {formatTime(text.start)} — {formatTime(text.end)}
                    </small>
                  </span>
                  <ChevronRight size={14} />
                </button>
              ))}
            </div>
          </>
        )}
        {tool === 'audio' && (
          <>
            <div className="audio-panel-hero">
              <AudioLines size={35} />
              <h3>Give your story a sound.</h3>
              <p>Bring your own music. Keep it yours.</p>
              <button className="secondary-button" onClick={onImport}>
                <Plus size={15} /> Import audio
              </button>
            </div>
            <div className="section-caption">
              YOUR AUDIO <span>{assets.filter((a) => a.hasAudio).length}</span>
            </div>
            <div className="layer-list audio-library">
              {assets
                .filter((a) => a.hasAudio)
                .map((asset) => (
                  <button key={asset.id} onClick={() => onAddAsset({ ...asset, kind: 'audio' })}>
                    <span className="audio-list-icon">
                      <Music2 size={16} />
                    </span>
                    <span>
                      <strong>{asset.name}</strong>
                      <small>
                        {formatTime(asset.duration)} · {readableSize(asset.file.size)}
                      </small>
                    </span>
                    {project.music?.assetId === asset.id ? <Check size={15} /> : <Plus size={15} />}
                  </button>
                ))}
            </div>
            <p className="fine-print">
              One soundtrack, mixed with your clips’ original audio. Use music you have the right to
              use. Waveform previews sample the first 30 seconds.
            </p>
          </>
        )}
        {tool === 'captions' && (
          <>
            <div className="captions-hero">
              <Captions size={34} />
              <h3>Let every word land.</h3>
              <p>Import an SRT file, or write captions by hand. Everything stays on-device.</p>
            </div>
            <button className="primary-button" onClick={props.onImportSrt}>
              <Upload size={15} /> Import SRT captions
            </button>
            <button className="wide-button" onClick={() => props.onAddText('caption')}>
              <Plus size={15} /> Add a caption manually
            </button>
            <div className="section-caption">
              CAPTIONS <span>{captions.length}</span>
            </div>
            <div className="layer-list">
              {captions.map((text) => (
                <button
                  key={text.id}
                  onClick={() => {
                    props.onSelect({ type: 'text', id: text.id });
                    props.onSeek(text.start);
                  }}
                >
                  <Captions size={15} />
                  <span>
                    <strong>{text.text}</strong>
                    <small>
                      {text.start.toFixed(1)}s — {text.end.toFixed(1)}s
                    </small>
                  </span>
                </button>
              ))}
            </div>
            {!!captions.length && (
              <button className="wide-button" onClick={props.onDownloadSrt}>
                <ArrowDownToLine size={15} /> Download SRT
              </button>
            )}
            <p className="fine-print">
              Captions are burned into exported video. Automatic speech transcription is not
              included.
            </p>
          </>
        )}
        {tool === 'assist' && (
          <>
            <div className="assist-hero">
              <span>
                <Sparkles size={26} />
              </span>
              <h3>
                Less busywork.
                <br />
                More creating.
              </h3>
              <p>Useful little helpers, right on your device.</p>
            </div>
            <SceneAssist {...props} />
            <section className="assist-card">
              <div className="assist-card-title">
                <Monitor size={18} />
                <h3>A frame that fits</h3>
              </div>
              <p>One story. A different perspective.</p>
              <div className="format-presets">
                {[
                  { name: 'Landscape', width: 1920, height: 1080, Icon: Monitor },
                  { name: 'Portrait', width: 1080, height: 1920, Icon: Smartphone },
                  { name: 'Square', width: 1080, height: 1080, Icon: Square },
                ].map(({ name, width, height, Icon }) => (
                  <button
                    key={name}
                    className={project.width === width && project.height === height ? 'active' : ''}
                    onClick={() => props.set((p) => ({ ...p, width, height }))}
                  >
                    <Icon size={19} />
                    <span>{name}</span>
                  </button>
                ))}
              </div>
            </section>
            <p className="fine-print">
              Scene detection is a local, histogram-based helper, not a generative AI model. It
              finds hard visual cuts, not semantic scenes. No AI API is connected.
            </p>
          </>
        )}
      </div>
      <div className="privacy-card">
        <span>
          <ShieldCheck size={18} />
        </span>
        <div>
          <strong>Your footage. Your business.</strong>
          <p>Private by design. Local by default.</p>
        </div>
        <LockKeyhole size={12} />
      </div>
    </aside>
  );
}
function SceneAssist(props: Props) {
  const clip =
    props.selection?.type === 'clip'
      ? props.project.clips.find((c) => c.id === props.selection?.id)
      : undefined;
  const asset = props.assets.find((a) => a.id === clip?.assetId);
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<{
    cuts: number[];
    analyzedDuration: number;
    truncated: boolean;
  } | null>(null);
  const [error, setError] = useState('');
  const workerRef = useRef<Worker | null>(null);
  useEffect(() => {
    setResult(null);
    setProgress(null);
    setError('');
    workerRef.current?.terminate();
    return () => workerRef.current?.terminate();
  }, [asset?.id]);
  const start = () => {
    if (!asset || asset.kind !== 'video') return;
    setError('');
    setProgress(0);
    setResult(null);
    const worker = new Worker(new URL('../engine/analysis.worker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = worker;
    worker.onmessage = (event) => {
      if (event.data.type === 'progress') setProgress(event.data.progress);
      if (event.data.type === 'complete') {
        setResult(event.data.result);
        setProgress(null);
        worker.terminate();
        workerRef.current = null;
      }
      if (event.data.type === 'error') {
        setError(event.data.message);
        setProgress(null);
        worker.terminate();
        workerRef.current = null;
      }
    };
    worker.onerror = () => {
      setError('Scene analysis could not start in this browser.');
      setProgress(null);
      worker.terminate();
    };
    worker.postMessage(asset);
  };
  const usefulCuts =
    result?.cuts.filter(
      (time) => clip && time - clip.in >= 0.1 * clip.speed && clip.out - time >= 0.1 * clip.speed,
    ) ?? [];
  return (
    <section className="assist-card">
      <div className="assist-card-title">
        <ScanLine size={18} />
        <h3>Find the cut</h3>
        <span className="small-badge">LOCAL</span>
      </div>
      <p>Detect hard scene changes in your selected clip, then split at the right moments.</p>
      {asset?.kind === 'video' ? (
        <div className="analysis-selected">
          <Film size={12} />
          <span>{clip?.name}</span>
        </div>
      ) : (
        <p className="memory-note">Select a video clip in the timeline first.</p>
      )}
      {progress !== null ? (
        <>
          <div className="analysis-progress">
            <i style={{ width: `${progress * 100}%` }} />
          </div>
          <button
            className="wide-button"
            onClick={() => {
              workerRef.current?.terminate();
              workerRef.current = null;
              setProgress(null);
            }}
          >
            Cancel analysis · {Math.floor(progress * 100)}%
          </button>
        </>
      ) : result ? (
        <>
          <p className="analysis-result">
            <Check size={14} />
            {usefulCuts.length
              ? `${usefulCuts.length} cut${usefulCuts.length === 1 ? '' : 's'} found in this clip`
              : 'No hard cuts in this clip.'}
          </p>
          {!!usefulCuts.length && (
            <button
              className="wide-button primary-subtle"
              onClick={() => {
                if (clip) {
                  props.set((p) => applySceneCuts(p, clip.id, usefulCuts));
                  props.notify(`Applied ${usefulCuts.length} scene cuts. You can undo this.`);
                  setResult(null);
                }
              }}
            >
              Apply scene cuts <ArrowRight size={14} />
            </button>
          )}
          {result.truncated && (
            <p className="fine-print">
              Analyzed the first {result.analyzedDuration}s to keep memory and processing bounded.
            </p>
          )}
          <button className="text-button" onClick={start}>
            Analyze again
          </button>
        </>
      ) : (
        <button
          className="wide-button"
          disabled={asset?.kind !== 'video' || !duration(props.project)}
          onClick={start}
        >
          <ScanLine size={15} /> Detect scene changes <ArrowRight size={14} />
        </button>
      )}
      {error && (
        <p className="error-message" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
