import {
  ChevronLeft,
  ChevronRight,
  Film,
  FlipHorizontal2,
  RotateCw,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Volume2,
  VolumeX,
  X,
  Type,
  Music2,
} from 'lucide-react';
import { useState } from 'react';
import { FILTERS } from '../engine/compositor';
import {
  clamp,
  clipDuration,
  duration,
  makeClip,
  moveClip,
  trimClip,
  updateClip,
} from '../engine/model';
import type { Clip, MediaAsset, Project, TextOverlay } from '../engine/types';
import { IconButton, NumberField, Range } from './ui';

export type Selection = { type: 'clip' | 'text' | 'music'; id: string } | null;
interface Props {
  project: Project;
  assets: MediaAsset[];
  selection: Selection;
  open: boolean;
  onClose: () => void;
  set: (fn: (p: Project) => Project, merge?: string) => void;
  endMerge: () => void;
}
export function Inspector({ project, assets, selection, open, onClose, set, endMerge }: Props) {
  const [tab, setTab] = useState('video');
  const clip =
    selection?.type === 'clip' ? project.clips.find((c) => c.id === selection.id) : undefined;
  const text =
    selection?.type === 'text' ? project.texts.find((t) => t.id === selection.id) : undefined;
  const music = selection?.type === 'music' ? project.music : null;
  const asset = assets.find((a) => a.id === (clip?.assetId ?? music?.assetId));
  const patch = (values: Partial<Clip>, merge?: string) =>
    clip && set((p) => updateClip(p, clip.id, values), merge);
  const patchText = (values: Partial<TextOverlay>, merge?: string) =>
    text &&
    set(
      (p) => ({ ...p, texts: p.texts.map((t) => (t.id === text.id ? { ...t, ...values } : t)) }),
      merge,
    );
  const maxTime = duration(project);
  return (
    <aside className={`inspector ${open ? 'inspector-open' : ''}`} aria-label="Edit settings">
      <div className="panel-heading inspector-heading">
        <div>
          <SlidersHorizontal size={16} />
          <h2>{text ? 'Text settings' : music ? 'Soundtrack' : 'Clip settings'}</h2>
        </div>
        <IconButton className="drawer-close" label="Close settings" onClick={onClose}>
          <X size={18} />
        </IconButton>
        <span className="heading-dots" aria-hidden="true">
          •••
        </span>
      </div>
      {!clip && !text && !music ? (
        <div className="inspector-empty">
          <SlidersHorizontal size={28} />
          <h3>Make it yours</h3>
          <p>Select a clip or text layer in the timeline to fine-tune your story.</p>
        </div>
      ) : (
        <div className="inspector-scroll">
          {clip && (
            <>
              <div className="selected-asset">
                <div className="selected-thumb">
                  {asset?.thumbnail ? <img src={asset.thumbnail} alt="" /> : <Film size={20} />}
                </div>
                <div>
                  <strong title={clip.name}>{clip.name}</strong>
                  <small>
                    {asset?.width} × {asset?.height} <span>·</span> {clipDuration(clip).toFixed(1)}s
                  </small>
                </div>
              </div>
              <div className="inspector-tabs" role="tablist" aria-label="Clip controls">
                {['video', 'color', 'audio'].map((t) => (
                  <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
                    {t[0].toUpperCase() + t.slice(1)}
                  </button>
                ))}
              </div>
              {tab === 'video' && (
                <>
                  <section className="settings-section">
                    <h3>
                      Transform <span>01</span>
                    </h3>
                    <label className="field-label">Frame fit</label>
                    <div className="segmented">
                      <button
                        className={clip.fit === 'cover' ? 'active' : ''}
                        onClick={() => patch({ fit: 'cover' })}
                      >
                        Fill frame
                      </button>
                      <button
                        className={clip.fit === 'contain' ? 'active' : ''}
                        onClick={() => patch({ fit: 'contain' })}
                      >
                        Fit inside
                      </button>
                    </div>
                    <div className="transform-buttons">
                      <button
                        onClick={() =>
                          patch({ rotation: ((clip.rotation + 90) % 360) as Clip['rotation'] })
                        }
                      >
                        <RotateCw size={15} /> Rotate
                      </button>
                      <button
                        className={clip.flip ? 'active' : ''}
                        onClick={() => patch({ flip: !clip.flip })}
                      >
                        <FlipHorizontal2 size={15} /> Mirror
                      </button>
                    </div>
                  </section>
                  <section className="settings-section">
                    <h3>
                      Trim & speed <span>02</span>
                    </h3>
                    <div className="number-pair">
                      <NumberField
                        label="In point"
                        value={clip.in}
                        max={clip.out - 0.1 * clip.speed}
                        onChange={(value) =>
                          set((p) =>
                            trimClip(
                              p,
                              clip.id,
                              value,
                              clip.out,
                              asset?.kind === 'image' ? 3600 : (asset?.duration ?? clip.out),
                            ),
                          )
                        }
                      />
                      <NumberField
                        label="Out point"
                        value={clip.out}
                        min={clip.in + 0.1 * clip.speed}
                        max={asset?.kind === 'image' ? 3600 : asset?.duration}
                        onChange={(value) =>
                          set((p) =>
                            trimClip(
                              p,
                              clip.id,
                              clip.in,
                              value,
                              asset?.kind === 'image' ? 3600 : (asset?.duration ?? clip.out),
                            ),
                          )
                        }
                      />
                    </div>
                    <label className="select-field">
                      Playback speed
                      <select
                        aria-label="Playback speed"
                        value={clip.speed}
                        onChange={(e) => patch({ speed: +e.target.value })}
                      >
                        {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4].map((speed) => (
                          <option value={speed} key={speed}>
                            {speed}× {speed === 1 ? '— Normal' : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="duration-readout">
                      <span>Clip duration</span>
                      <strong>{clipDuration(clip).toFixed(2)}s</strong>
                    </div>
                  </section>
                  <section className="settings-section">
                    <h3>
                      Fade <span>03</span>
                    </h3>
                    <Range
                      label="Fade in"
                      value={clip.fadeIn}
                      min={0}
                      max={Math.max(0.1, Math.min(3, clipDuration(clip)))}
                      step={0.1}
                      suffix="s"
                      onChange={(value) => patch({ fadeIn: value }, `fade-in-${clip.id}`)}
                      onEnd={endMerge}
                    />
                    <Range
                      label="Fade out"
                      value={clip.fadeOut}
                      min={0}
                      max={Math.max(0.1, Math.min(3, clipDuration(clip)))}
                      step={0.1}
                      suffix="s"
                      onChange={(value) => patch({ fadeOut: value }, `fade-out-${clip.id}`)}
                      onEnd={endMerge}
                    />
                  </section>
                  <section className="settings-section">
                    <h3>Clip order</h3>
                    <div className="transform-buttons">
                      <button
                        disabled={project.clips[0].id === clip.id}
                        onClick={() => set((p) => moveClip(p, clip.id, -1))}
                      >
                        <ChevronLeft size={15} /> Earlier
                      </button>
                      <button
                        disabled={project.clips.at(-1)?.id === clip.id}
                        onClick={() => set((p) => moveClip(p, clip.id, 1))}
                      >
                        Later <ChevronRight size={15} />
                      </button>
                    </div>
                  </section>
                </>
              )}
              {tab === 'color' && (
                <>
                  <section className="settings-section">
                    <h3>A look for every story</h3>
                    <div className="filter-grid">
                      {FILTERS.map((filter) => (
                        <button
                          key={filter.id}
                          className={clip.filter === filter.id ? 'selected' : ''}
                          onClick={() => patch({ filter: filter.id })}
                        >
                          <img
                            src={asset?.thumbnail || '/demo/alpine-lake.jpg'}
                            alt=""
                            style={{ filter: filter.css }}
                          />
                          <span>{filter.name}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                  <section className="settings-section">
                    <h3>Fine-tune</h3>
                    {(['brightness', 'contrast', 'saturation'] as const).map((key) => (
                      <Range
                        key={key}
                        label={key[0].toUpperCase() + key.slice(1)}
                        value={clip[key]}
                        min={0}
                        max={200}
                        suffix="%"
                        onChange={(value) => patch({ [key]: value }, `${key}-${clip.id}`)}
                        onEnd={endMerge}
                      />
                    ))}
                  </section>
                </>
              )}
              {tab === 'audio' && (
                <section className="settings-section">
                  <h3>Original audio</h3>
                  {asset?.hasAudio ? (
                    <>
                      <button
                        className={`wide-button ${clip.muted ? 'active' : ''}`}
                        onClick={() => patch({ muted: !clip.muted })}
                      >
                        {clip.muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
                        {clip.muted ? 'Unmute clip' : 'Mute clip'}
                      </button>
                      <Range
                        label="Clip volume"
                        value={clip.volume * 100}
                        min={0}
                        max={100}
                        suffix="%"
                        onChange={(value) => patch({ volume: value / 100 }, `volume-${clip.id}`)}
                        onEnd={endMerge}
                      />
                      <p className="fine-print">
                        Video and audio fades are linked. Changing playback speed also changes the
                        audio pitch.
                      </p>
                    </>
                  ) : (
                    <p className="muted-copy">
                      This source has no audio track. Add a soundtrack from the Audio panel.
                    </p>
                  )}
                </section>
              )}
              <button
                className="reset-button"
                onClick={() => {
                  if (!asset) return;
                  const defaults = makeClip(asset);
                  patch({
                    speed: defaults.speed,
                    volume: 1,
                    muted: false,
                    filter: 'original',
                    brightness: 100,
                    contrast: 100,
                    saturation: 100,
                    rotation: 0,
                    flip: false,
                    fit: 'cover',
                    fadeIn: 0,
                    fadeOut: 0,
                  });
                }}
              >
                <RotateCcw size={14} /> Reset adjustments
              </button>
            </>
          )}
          {text && (
            <>
              <div className="selected-asset">
                <div className="text-selected-icon">
                  <Type size={23} />
                </div>
                <div>
                  <strong>Text layer</strong>
                  <small>{(text.end - text.start).toFixed(1)}s on the timeline</small>
                </div>
              </div>
              <section className="settings-section">
                <h3>Your words</h3>
                <label className="sr-only" htmlFor="text-content">
                  Text content
                </label>
                <textarea
                  id="text-content"
                  aria-label="Text content"
                  rows={4}
                  value={text.text}
                  maxLength={1000}
                  onChange={(e) => patchText({ text: e.target.value }, `text-${text.id}`)}
                  onBlur={endMerge}
                />
                <label className="select-field">
                  Style
                  <select
                    value={text.style}
                    onChange={(e) => patchText({ style: e.target.value as TextOverlay['style'] })}
                  >
                    <option value="title">Heading</option>
                    <option value="caption">Caption</option>
                    <option value="label">Label</option>
                  </select>
                </label>
              </section>
              <section className="settings-section">
                <h3>Timing</h3>
                <div className="number-pair">
                  <NumberField
                    label="Text start"
                    value={text.start}
                    max={text.end - 0.1}
                    onChange={(value) => patchText({ start: clamp(value, 0, text.end - 0.1) })}
                  />
                  <NumberField
                    label="Text end"
                    value={text.end}
                    min={text.start + 0.1}
                    max={Math.max(maxTime, text.start + 0.1)}
                    onChange={(value) =>
                      patchText({
                        end: clamp(value, text.start + 0.1, Math.max(maxTime, text.start + 0.1)),
                      })
                    }
                  />
                </div>
              </section>
              <section className="settings-section">
                <h3>Appearance</h3>
                <Range
                  label="Text size"
                  value={text.size * 100}
                  min={2}
                  max={20}
                  step={0.5}
                  suffix="%"
                  onChange={(value) => patchText({ size: value / 100 }, `size-${text.id}`)}
                  onEnd={endMerge}
                />
                <Range
                  label="Vertical position"
                  value={text.y * 100}
                  min={5}
                  max={95}
                  suffix="%"
                  onChange={(value) => patchText({ y: value / 100 }, `y-${text.id}`)}
                  onEnd={endMerge}
                />
                <Range
                  label="Horizontal position"
                  value={text.x * 100}
                  min={5}
                  max={95}
                  suffix="%"
                  onChange={(value) => patchText({ x: value / 100 }, `x-${text.id}`)}
                  onEnd={endMerge}
                />
                <label className="color-picker">
                  Text color
                  <input
                    aria-label="Text color"
                    type="color"
                    value={text.color}
                    onChange={(e) => patchText({ color: e.target.value })}
                  />
                  <span>{text.color.toUpperCase()}</span>
                </label>
              </section>
              <button
                className="reset-button danger"
                onClick={() =>
                  set((p) => ({ ...p, texts: p.texts.filter((t) => t.id !== text.id) }))
                }
              >
                <Trash2 size={14} /> Delete text layer
              </button>
            </>
          )}
          {music && (
            <>
              <div className="selected-asset">
                <div className="audio-selected-icon">
                  <Music2 size={22} />
                </div>
                <div>
                  <strong>{music.name}</strong>
                  <small>Local soundtrack</small>
                </div>
              </div>
              <section className="settings-section">
                <h3>Mix</h3>
                <Range
                  label="Soundtrack volume"
                  value={music.volume * 100}
                  min={0}
                  max={100}
                  suffix="%"
                  onChange={(value) =>
                    set(
                      (p) => ({
                        ...p,
                        music: p.music ? { ...p.music, volume: value / 100 } : null,
                      }),
                      'music-volume',
                    )
                  }
                  onEnd={endMerge}
                />
                <div className="number-pair">
                  <NumberField
                    label="Audio in point"
                    value={music.in}
                    max={music.out - 0.1}
                    onChange={(value) =>
                      set((p) => ({
                        ...p,
                        music: p.music
                          ? { ...p.music, in: clamp(value, 0, music.out - 0.1) }
                          : null,
                      }))
                    }
                  />
                  <NumberField
                    label="Audio out point"
                    value={music.out}
                    min={music.in + 0.1}
                    max={asset?.duration}
                    onChange={(value) =>
                      set((p) => ({
                        ...p,
                        music: p.music
                          ? {
                              ...p.music,
                              out: clamp(value, music.in + 0.1, asset?.duration ?? music.out),
                            }
                          : null,
                      }))
                    }
                  />
                </div>
                <NumberField
                  label="Timeline start"
                  value={music.start}
                  max={maxTime}
                  onChange={(value) =>
                    set((p) => ({
                      ...p,
                      music: p.music ? { ...p.music, start: clamp(value, 0, maxTime) } : null,
                    }))
                  }
                />
                <Range
                  label="Music fade in"
                  value={music.fadeIn}
                  min={0}
                  max={Math.min(5, music.out - music.in)}
                  step={0.1}
                  suffix="s"
                  onChange={(value) =>
                    set(
                      (p) => ({ ...p, music: p.music ? { ...p.music, fadeIn: value } : null }),
                      'music-fade-in',
                    )
                  }
                  onEnd={endMerge}
                />
                <Range
                  label="Music fade out"
                  value={music.fadeOut}
                  min={0}
                  max={Math.min(5, music.out - music.in)}
                  step={0.1}
                  suffix="s"
                  onChange={(value) =>
                    set(
                      (p) => ({ ...p, music: p.music ? { ...p.music, fadeOut: value } : null }),
                      'music-fade-out',
                    )
                  }
                  onEnd={endMerge}
                />
              </section>
              <button
                className="reset-button danger"
                onClick={() => set((p) => ({ ...p, music: null }))}
              >
                <Trash2 size={14} /> Remove soundtrack
              </button>
            </>
          )}
        </div>
      )}
      <div className="inspector-bottom">
        <span className="tiny-status-dot" /> A little detail. A big difference.
      </div>
    </aside>
  );
}
