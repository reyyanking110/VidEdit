'use client';
import {
  ArrowRight,
  AudioLines,
  Check,
  ChevronDown,
  Crop,
  Film,
  Languages,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  WandSparkles,
} from 'lucide-react';
import type { Capabilities, Operation, Profile, Project } from '@/lib/types';

const groups = [
  {
    title: 'Picture, with care.',
    subtitle: 'Restore balance. Preserve the character.',
    icon: WandSparkles,
    ids: [
      'quality_enhancement',
      'noise_reduction',
      'lighting_correction',
      'color_correction',
      'cinematic_grading',
      'upscaling',
    ],
  },
  {
    title: 'A steadier perspective.',
    subtitle: 'Keep the focus where it belongs.',
    icon: Crop,
    ids: ['stabilization', 'smart_cropping'],
  },
  {
    title: 'Make every word count.',
    subtitle: 'Cleaner audio and readable speech.',
    icon: AudioLines,
    ids: ['audio_enhancement', 'captions', 'subtitles', 'background_music'],
  },
  {
    title: 'Keep what matters.',
    subtitle: 'Only remove what you explicitly choose.',
    icon: Film,
    ids: ['unwanted_section_removal', 'silent_section_removal'],
  },
];
const advanced = [
  'neural_restoration',
  'neural_upscaling',
  'neural_audio',
  'horizon_correction',
  'motion_smoothing',
  'transitions',
];

function OperationRow({
  operation,
  selected,
  recommended,
  toggle,
}: {
  operation: Operation;
  selected: boolean;
  recommended: boolean;
  toggle: () => void;
}) {
  return (
    <div className={`operation ${!operation.available ? 'unavailable' : ''}`}>
      <label>
        <span className="operation-copy">
          <span className="operation-title">
            {operation.label}
            {recommended && <span className="recommended">Suggested</span>}
            {!operation.available && <span className="unavailable-tag">Unavailable</span>}
          </span>
          <span className="operation-description">
            {operation.available ? operation.description : operation.reason}
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={selected}
          disabled={!operation.available}
          onChange={toggle}
          aria-label={operation.label}
        />
        <span className="switch" aria-hidden="true">
          <span>{selected && <Check size={10} />}</span>
        </span>
      </label>
      {operation.available && operation.side_effects.length > 0 && (
        <details className="operation-effects">
          <summary>
            Consider the trade-offs
            <ChevronDown size={11} />
          </summary>
          <ul>
            {operation.side_effects.map((effect) => (
              <li key={effect}>{effect}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function EnhancementPanel({
  project,
  capabilities,
  profile,
  change,
  review,
  busy,
  uploadMusic,
  dirty,
}: {
  project: Project;
  capabilities: Capabilities;
  profile: Profile;
  change: (profile: Profile) => void;
  review: () => void;
  busy: boolean;
  uploadMusic: (files: File[]) => void;
  dirty: boolean;
}) {
  const catalog = Object.fromEntries(
    capabilities.operations.map((operation) => [operation.id, operation]),
  );
  const recommended = new Set(
    Object.values(project.analyses).flatMap((analysis) => analysis.recommendations),
  );
  const selected = Object.values(profile.operations).filter(Boolean).length;
  const videos = project.assets.filter((asset) => asset.kind === 'video');
  const music = project.assets.filter((asset) => asset.kind === 'music' && asset.state === 'ready');
  const selectedIds = profile.asset_ids.length
    ? profile.asset_ids
    : videos.map((asset) => asset.id);
  function toggle(id: string) {
    change({ ...profile, operations: { ...profile.operations, [id]: !profile.operations[id] } });
  }
  function applySuggestions() {
    const operations = { ...profile.operations };
    for (const id of recommended) if (catalog[id]?.available) operations[id] = true;
    change({ ...profile, operations });
  }
  return (
    <div className="enhancement-panel">
      <div className="section-intro">
        <div>
          <span className="eyebrow">YOU’RE IN THE DIRECTOR’S CHAIR</span>
          <h2>A little better. On your terms.</h2>
          <p>Every optional improvement starts off. Your choices always have the final say.</p>
        </div>
        {recommended.size > 0 && (
          <button className="button secondary" onClick={applySuggestions}>
            <Sparkles size={15} /> Select available suggestions
          </button>
        )}
      </div>
      <div className="enhancement-layout">
        <div className="operation-groups">
          {groups.map((group) => (
            <section key={group.title} className="operation-group">
              <div className="group-title">
                <group.icon size={19} strokeWidth={1.4} />
                <div>
                  <h3>{group.title}</h3>
                  <p>{group.subtitle}</p>
                </div>
              </div>
              {group.ids.map(
                (id) =>
                  catalog[id] && (
                    <div key={id}>
                      <OperationRow
                        operation={catalog[id]}
                        selected={!!profile.operations[id]}
                        recommended={recommended.has(id)}
                        toggle={() => toggle(id)}
                      />
                      {id === 'smart_cropping' && profile.operations.smart_cropping && (
                        <p className="setting-inline-note">
                          Choose a target aspect ratio in Export. Framing uses a prominent detected
                          face, not arbitrary object tracking. It will fail rather than substitute a
                          center crop.
                        </p>
                      )}
                      {id === 'background_music' && profile.operations.background_music && (
                        <div className="conditional-settings">
                          <label className="field">
                            Your soundtrack
                            <select
                              value={profile.music_asset_id || ''}
                              onChange={(event) =>
                                change({ ...profile, music_asset_id: event.target.value || null })
                              }
                            >
                              <option value="">Choose a validated audio upload</option>
                              {music.map((asset) => (
                                <option key={asset.id} value={asset.id}>
                                  {asset.name}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="button secondary upload-audio">
                            <Plus size={14} />
                            Upload soundtrack
                            <input
                              className="sr-only"
                              type="file"
                              accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg"
                              onChange={(event) => {
                                uploadMusic(Array.from(event.target.files || []));
                                event.target.value = '';
                              }}
                            />
                          </label>
                          <label className="field">
                            Music volume · {Math.round(profile.music_volume * 100)}%
                            <input
                              type="range"
                              min="0"
                              max="1"
                              step="0.01"
                              value={profile.music_volume}
                              onChange={(event) =>
                                change({ ...profile, music_volume: Number(event.target.value) })
                              }
                            />
                          </label>
                          <p className="fine-print">
                            Use only audio you have rights to. No track is added or generated
                            automatically.
                          </p>
                        </div>
                      )}
                      {(id === 'captions' || id === 'subtitles') && profile.operations[id] && (
                        <p className="setting-inline-note">
                          Uses genuine locally recognized speech. Select the spoken language in
                          Export; translation is not included.
                        </p>
                      )}
                      {id === 'unwanted_section_removal' &&
                        profile.operations.unwanted_section_removal && (
                          <div className="conditional-settings">
                            <p className="fine-print">
                              Exact source ranges to remove, in seconds. Original files stay
                              unchanged.
                            </p>
                            {profile.cuts.map((cut, index) => (
                              <div className="cut-row" key={index}>
                                <label className="field">
                                  Clip
                                  <select
                                    value={cut.asset_id}
                                    onChange={(event) =>
                                      change({
                                        ...profile,
                                        cuts: profile.cuts.map((item, n) =>
                                          n === index
                                            ? { ...item, asset_id: event.target.value }
                                            : item,
                                        ),
                                      })
                                    }
                                  >
                                    {videos
                                      .filter((asset) => selectedIds.includes(asset.id))
                                      .map((asset) => (
                                        <option key={asset.id} value={asset.id}>
                                          {asset.name}
                                        </option>
                                      ))}
                                  </select>
                                </label>
                                <label className="field">
                                  From
                                  <input
                                    aria-label={`Removal ${index + 1} start`}
                                    type="number"
                                    min="0"
                                    step="0.1"
                                    value={cut.start}
                                    onChange={(event) =>
                                      change({
                                        ...profile,
                                        cuts: profile.cuts.map((item, n) =>
                                          n === index
                                            ? { ...item, start: Number(event.target.value) }
                                            : item,
                                        ),
                                      })
                                    }
                                  />
                                </label>
                                <label className="field">
                                  To
                                  <input
                                    aria-label={`Removal ${index + 1} end`}
                                    type="number"
                                    min="0.1"
                                    step="0.1"
                                    value={cut.end}
                                    onChange={(event) =>
                                      change({
                                        ...profile,
                                        cuts: profile.cuts.map((item, n) =>
                                          n === index
                                            ? { ...item, end: Number(event.target.value) }
                                            : item,
                                        ),
                                      })
                                    }
                                  />
                                </label>
                                <button
                                  className="icon-button"
                                  aria-label={`Delete removal ${index + 1}`}
                                  onClick={() =>
                                    change({
                                      ...profile,
                                      cuts: profile.cuts.filter((_, n) => n !== index),
                                    })
                                  }
                                >
                                  <Trash2 size={15} />
                                </button>
                              </div>
                            ))}
                            <button
                              className="text-button"
                              disabled={!videos.length}
                              onClick={() =>
                                change({
                                  ...profile,
                                  cuts: [
                                    ...profile.cuts,
                                    { asset_id: selectedIds[0], start: 0, end: 1 },
                                  ],
                                })
                              }
                            >
                              <Plus size={14} />
                              Add a removal range
                            </button>
                          </div>
                        )}
                    </div>
                  ),
              )}
            </section>
          ))}
          <details className="advanced-operations">
            <summary>
              Additional model-dependent tools<span>Not yet implemented</span>
              <ChevronDown size={15} />
            </summary>
            <p className="fine-print">
              These are not selectable, and are not silently substituted with basic filters.
            </p>
            {advanced.map(
              (id) =>
                catalog[id] && (
                  <OperationRow
                    key={id}
                    operation={catalog[id]}
                    selected={false}
                    recommended={false}
                    toggle={() => {}}
                  />
                ),
            )}
          </details>
        </div>
        <aside className="export-card">
          <div className="export-title">
            <SlidersHorizontal size={17} />
            <h3>The finishing details</h3>
          </div>
          <label className="field">
            Output
            <select
              value={profile.mode}
              onChange={(event) =>
                change({ ...profile, mode: event.target.value as Profile['mode'] })
              }
            >
              <option value="individual">Individual enhanced clips</option>
              <option value="combined">One combined sequence</option>
            </select>
          </label>
          <label className="field">
            Aspect ratio
            <select
              value={profile.aspect}
              onChange={(event) =>
                change({ ...profile, aspect: event.target.value as Profile['aspect'] })
              }
            >
              <option value="original">Original proportions</option>
              <option value="16:9">16:9 · Landscape</option>
              <option value="9:16">9:16 · Portrait</option>
              <option value="1:1">1:1 · Square</option>
            </select>
          </label>
          <label className="field">
            Resolution · short edge
            <select
              value={profile.resolution}
              onChange={(event) =>
                change({
                  ...profile,
                  resolution: Number(event.target.value) as Profile['resolution'],
                })
              }
            >
              <option value={720}>Up to 720p</option>
              <option value={1080}>Up to 1080p</option>
              <option value={2160}>Up to 2160p</option>
            </select>
          </label>
          <p className="fine-print setting-note">
            Never enlarged unless upscaling is on. Export normalizes to H.264/AAC at 30 fps. Aspect
            changes use letterboxing unless subject-aware framing is selected.
          </p>
          <label className="field">
            Enhancement strength
            <select
              value={profile.strength}
              onChange={(event) =>
                change({ ...profile, strength: event.target.value as Profile['strength'] })
              }
            >
              <option value="gentle">Gentle · preserve texture</option>
              <option value="balanced">Balanced</option>
            </select>
          </label>
          <label className="field">
            <span>
              <Languages size={13} /> Spoken language
            </span>
            <select
              value={profile.language || ''}
              onChange={(event) => change({ ...profile, language: event.target.value || null })}
            >
              <option value="">Detect automatically</option>
              <option value="en">English</option>
              <option value="ur">Urdu</option>
              <option value="hi">Hindi</option>
              <option value="ar">Arabic</option>
              <option value="es">Spanish</option>
              <option value="fr">French</option>
              <option value="de">German</option>
              <option value="pt">Portuguese</option>
            </select>
          </label>
          <details className="source-selection">
            <summary>
              Included clips
              <span>
                {selectedIds.length}/{videos.length}
              </span>
              <ChevronDown size={14} />
            </summary>
            {videos.map((asset) => (
              <label key={asset.id}>
                <input
                  type="checkbox"
                  checked={selectedIds.includes(asset.id)}
                  disabled={selectedIds.length === 1 && selectedIds[0] === asset.id}
                  onChange={(event) =>
                    change({
                      ...profile,
                      asset_ids: event.target.checked
                        ? [...selectedIds, asset.id]
                        : selectedIds.filter((id) => id !== asset.id),
                    })
                  }
                />
                {asset.name}
              </label>
            ))}
          </details>
          {profile.mode === 'combined' && (
            <p className="fine-print">
              Clips follow their upload order. The first clip sets “original” proportions; smaller
              sources are not silently upscaled. No transition or music is added unless explicitly
              selected.
            </p>
          )}
          <div className="export-summary">
            <span>
              {selected} improvement{selected === 1 ? '' : 's'} selected
            </span>
            <span>{dirty ? 'Unsaved choices' : 'Saved choices'}</span>
          </div>
          <button
            className="button primary full"
            disabled={busy || !videos.length}
            onClick={review}
          >
            Review execution plan
            <ArrowRight size={16} />
          </button>
          <p className="fine-print centered">Nothing processes until you confirm the plan.</p>
        </aside>
      </div>
    </div>
  );
}
