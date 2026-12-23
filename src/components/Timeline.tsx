import { useEffect, useRef, useState, type PointerEvent } from 'react';
import {
  AudioLines,
  Copy,
  Film,
  Maximize2,
  Minus,
  Plus,
  Redo2,
  Scissors,
  Trash2,
  Type,
  Undo2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { clamp, clipDuration, duration, formatTime, segments, trimClip } from '../engine/model';
import type { Clip, MediaAsset, Project } from '../engine/types';
import type { Selection } from './Inspector';
import { IconButton } from './ui';

interface Props {
  project: Project;
  assets: MediaAsset[];
  time: number;
  selection: Selection;
  onSeek: (time: number) => void;
  onSelect: (selection: Selection) => void;
  onImport: () => void;
  onSplit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  set: (fn: (p: Project) => Project, merge?: string) => void;
  endMerge: () => void;
}
export function Timeline(props: Props) {
  const { project, assets, time, selection, onSeek, onSelect, set, endMerge } = props;
  const viewport = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [zoom, setZoom] = useState(1);
  const drag = useRef<{ id: string; side: 'in' | 'out'; x: number; clip: Clip } | null>(null);
  const total = duration(project);
  const list = segments(project);
  const pps = clamp((width - 150) / Math.max(total, 8), 0.3, 80) * zoom;
  const laneWidth = Math.max(width - 104, total * pps + 64);
  const tick = pps >= 70 ? 1 : pps >= 35 ? 2 : pps >= 15 ? 5 : pps >= 7 ? 10 : pps >= 2 ? 30 : 120;
  const ticks = Array.from(
    { length: Math.min(1000, Math.floor(laneWidth / pps / tick) + 1) },
    (_, i) => i * tick,
  );
  useEffect(() => {
    if (!viewport.current) return;
    const observer = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width));
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, []);
  const scrub = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    onSeek(clamp((event.clientX - box.left) / pps, 0, total));
  };
  const trimStart = (event: PointerEvent<HTMLSpanElement>, clip: Clip, side: 'in' | 'out') => {
    event.stopPropagation();
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: clip.id, side, x: event.clientX, clip };
    onSelect({ type: 'clip', id: clip.id });
  };
  const trimMove = (event: PointerEvent<HTMLSpanElement>) => {
    if (!drag.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const { clip, side, x } = drag.current;
    const asset = assets.find((a) => a.id === clip.assetId);
    const delta = ((event.clientX - x) / pps) * clip.speed;
    set(
      (p) =>
        trimClip(
          p,
          clip.id,
          side === 'in' ? clip.in + delta : clip.in,
          side === 'out' ? clip.out + delta : clip.out,
          asset?.kind === 'image' ? 3600 : (asset?.duration ?? clip.out),
        ),
      `trim-${clip.id}`,
    );
  };
  const endTrim = () => {
    drag.current = null;
    endMerge();
  };
  const allMuted = project.clips.every((c) => c.muted);
  const waveform = (asset: MediaAsset | undefined, count: number) => {
    const data = asset?.waveform;
    return Array.from({ length: count }, (_, i) => (
      <i
        key={i}
        style={{
          height: `${data?.length ? Math.max(8, Math.min(100, (data[Math.floor((i / count) * data.length)] || 0) * 380)) : 12}%`,
        }}
      />
    ));
  };
  return (
    <section className="timeline" aria-label="Timeline">
      <div className="timeline-toolbar">
        <div className="timeline-title">
          <h2>Timeline</h2>
          <span>{project.clips.length} clips</span>
        </div>
        <div className="timeline-actions">
          <IconButton label="Undo (Ctrl+Z)" disabled={!props.canUndo} onClick={props.undo}>
            <Undo2 size={16} />
          </IconButton>
          <IconButton label="Redo (Ctrl+Shift+Z)" disabled={!props.canRedo} onClick={props.redo}>
            <Redo2 size={16} />
          </IconButton>
          <span className="toolbar-divider" />
          <button className="split-button" disabled={!project.clips.length} onClick={props.onSplit}>
            <Scissors size={15} />
            <span>Split</span>
            <kbd>S</kbd>
          </button>
          <IconButton
            label="Duplicate selected clip"
            disabled={selection?.type !== 'clip'}
            onClick={props.onDuplicate}
          >
            <Copy size={15} />
          </IconButton>
          <IconButton label="Delete selected layer" disabled={!selection} onClick={props.onDelete}>
            <Trash2 size={15} />
          </IconButton>
        </div>
        <div className="timeline-zoom">
          <IconButton
            label="Zoom out timeline"
            onClick={() => setZoom((z) => Math.max(0.5, z / 1.3))}
          >
            <Minus size={14} />
          </IconButton>
          <input
            aria-label="Timeline zoom"
            type="range"
            min="0.5"
            max="4"
            step="0.1"
            value={zoom}
            onChange={(e) => setZoom(+e.target.value)}
          />
          <IconButton label="Zoom in timeline" onClick={() => setZoom((z) => Math.min(4, z * 1.3))}>
            <Plus size={14} />
          </IconButton>
          <IconButton label="Fit timeline to view" onClick={() => setZoom(1)}>
            <Maximize2 size={14} />
          </IconButton>
        </div>
      </div>
      <div className="timeline-viewport" ref={viewport}>
        <div className="timeline-content" style={{ width: laneWidth + 104 }}>
          <div
            className="timeline-ruler"
            style={{ width: laneWidth }}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              scrub(event);
            }}
            onPointerMove={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) scrub(event);
            }}
          >
            {ticks.map((t) => (
              <span className="ruler-tick" key={t} style={{ left: t * pps }}>
                {formatTime(t)}
                <i />
              </span>
            ))}
          </div>
          <div className="timeline-row video-row">
            <div className="track-label">
              <span className="track-icon">
                <Film size={15} />
              </span>
              <div>
                <strong>Video</strong>
                <small>01</small>
              </div>
            </div>
            <div
              className="track-lane video-lane"
              style={{ width: laneWidth }}
              onClick={(e) => {
                if (e.target === e.currentTarget)
                  onSeek(
                    clamp(
                      (e.clientX - e.currentTarget.getBoundingClientRect().left) / pps,
                      0,
                      total,
                    ),
                  );
              }}
            >
              {list.map(({ clip, start, end, index }) => {
                const asset = assets.find((a) => a.id === clip.assetId);
                const selected = selection?.type === 'clip' && selection.id === clip.id;
                return (
                  <div
                    role="button"
                    tabIndex={0}
                    aria-label={`Select clip ${index + 1}: ${clip.name}`}
                    aria-pressed={selected}
                    className={`timeline-clip ${selected ? 'selected' : ''} ${!asset?.file.size ? 'missing-clip' : ''}`}
                    key={clip.id}
                    style={{
                      left: start * pps,
                      width: Math.max(12, (end - start) * pps - 2),
                      backgroundImage: asset?.thumbnail
                        ? `linear-gradient(0deg, #0d0c16b3, #0d0c1622), url(${asset.thumbnail})`
                        : undefined,
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelect({ type: 'clip', id: clip.id });
                      onSeek(start);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        onSelect({ type: 'clip', id: clip.id });
                        onSeek(start);
                      }
                    }}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-videdit-clip', clip.id);
                      e.dataTransfer.effectAllowed = 'move';
                    }}
                    onDragOver={(e) => {
                      if (e.dataTransfer.types.includes('application/x-videdit-clip'))
                        e.preventDefault();
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const id = e.dataTransfer.getData('application/x-videdit-clip');
                      if (id === clip.id) return;
                      set((p) => {
                        const source = p.clips.find((c) => c.id === id);
                        if (!source) return p;
                        const clips = p.clips.filter((c) => c.id !== id);
                        const target = clips.findIndex((c) => c.id === clip.id);
                        clips.splice(target, 0, source);
                        return { ...p, clips };
                      });
                    }}
                  >
                    <span
                      className="clip-trim-handle left-handle"
                      title="Drag to trim the beginning"
                      onPointerDown={(e) => trimStart(e, clip, 'in')}
                      onPointerMove={trimMove}
                      onPointerUp={endTrim}
                      onPointerCancel={endTrim}
                    />
                    <span className="timeline-clip-name">
                      <Film size={11} />
                      {clip.name}
                    </span>
                    <span className="timeline-clip-duration">
                      {clipDuration(clip).toFixed(1)}s{clip.speed !== 1 ? ` · ${clip.speed}×` : ''}
                    </span>
                    <span
                      className="clip-trim-handle right-handle"
                      title="Drag to trim the end"
                      onPointerDown={(e) => trimStart(e, clip, 'out')}
                      onPointerMove={trimMove}
                      onPointerUp={endTrim}
                      onPointerCancel={endTrim}
                    />
                  </div>
                );
              })}
              <button
                className="timeline-add"
                aria-label="Import more media"
                style={{ left: total * pps + 8 }}
                onClick={props.onImport}
              >
                <Plus size={18} />
              </button>
            </div>
          </div>
          <div className="timeline-row audio-row">
            <div className="track-label">
              <IconButton
                label={
                  project.music
                    ? 'Select soundtrack'
                    : allMuted
                      ? 'Unmute all clips'
                      : 'Mute all clips'
                }
                onClick={() =>
                  project.music
                    ? onSelect({ type: 'music', id: project.music.id })
                    : set((p) => ({
                        ...p,
                        clips: p.clips.map((c) => ({ ...c, muted: !allMuted })),
                      }))
                }
              >
                {project.music ? (
                  <AudioLines size={15} />
                ) : allMuted ? (
                  <VolumeX size={15} />
                ) : (
                  <Volume2 size={15} />
                )}
              </IconButton>
              <div>
                <strong>{project.music ? 'Music' : 'Audio'}</strong>
                <small>{project.music ? 'Soundtrack' : 'Clip audio'}</small>
              </div>
            </div>
            <div className="track-lane audio-lane" style={{ width: laneWidth }}>
              {project.music ? (
                <button
                  className={`soundtrack-clip ${selection?.type === 'music' ? 'selected' : ''}`}
                  style={{
                    left: project.music.start * pps,
                    width: Math.max(
                      24,
                      Math.min(
                        project.music.out - project.music.in,
                        Math.max(0, total - project.music.start),
                      ) * pps,
                    ),
                  }}
                  onClick={() => onSelect({ type: 'music', id: project.music!.id })}
                >
                  <span>
                    <AudioLines size={12} />
                    {project.music.name}
                  </span>
                  <div className="waveform" aria-hidden="true">
                    {waveform(
                      assets.find((a) => a.id === project.music?.assetId),
                      Math.min(240, Math.ceil((total * pps) / 4)),
                    )}
                  </div>
                </button>
              ) : (
                list.map(
                  ({ clip, start, end }) =>
                    assets.find((a) => a.id === clip.assetId)?.hasAudio && (
                      <button
                        key={clip.id}
                        className={`soundtrack-clip clip-source-audio ${clip.muted ? 'audio-muted' : ''}`}
                        style={{ left: start * pps, width: Math.max(12, (end - start) * pps - 2) }}
                        aria-label={`Select audio for ${clip.name}`}
                        onClick={() => onSelect({ type: 'clip', id: clip.id })}
                      >
                        <div className="waveform" aria-hidden="true">
                          {waveform(
                            assets.find((a) => a.id === clip.assetId),
                            Math.min(200, Math.ceil(((end - start) * pps) / 4)),
                          )}
                        </div>
                      </button>
                    ),
                )
              )}
              {!project.music &&
                !project.clips.some((c) => assets.find((a) => a.id === c.assetId)?.hasAudio) && (
                  <span className="empty-track-note">A little music goes a long way</span>
                )}
            </div>
          </div>
          <div className="timeline-row text-row">
            <div className="track-label">
              <span className="track-icon text-track-icon">
                <Type size={16} />
              </span>
              <div>
                <strong>Text</strong>
                <small>{project.texts.length} layers</small>
              </div>
            </div>
            <div className="track-lane text-lane" style={{ width: laneWidth }}>
              {project.texts.map(
                (text, index) =>
                  text.start < total && (
                    <button
                      className={`text-clip ${selection?.type === 'text' && selection.id === text.id ? 'selected' : ''}`}
                      key={text.id}
                      style={{
                        left: text.start * pps,
                        width: Math.max(28, (Math.min(text.end, total) - text.start) * pps - 3),
                        top: 3 + (index % 2) * 22,
                      }}
                      onClick={() => {
                        onSelect({ type: 'text', id: text.id });
                        onSeek(text.start);
                      }}
                    >
                      <Type size={11} />
                      <span>{text.text.replace(/\n/g, ' ')}</span>
                    </button>
                  ),
              )}
              {!project.texts.length && (
                <span className="empty-track-note">Your words belong here</span>
              )}
            </div>
          </div>
          <div className="playhead" aria-hidden="true" style={{ left: 104 + time * pps }}>
            <span />
            <i />
          </div>
        </div>
      </div>
      <div className="timeline-bottom">
        <span>
          <i className="tiny-status-dot" />
          {total
            ? `${formatTime(total, true)} total duration`
            : 'A blank canvas. A world of possibilities.'}
        </span>
        <span>
          Drag clips to reorder <b>·</b> S to split
        </span>
      </div>
    </section>
  );
}
