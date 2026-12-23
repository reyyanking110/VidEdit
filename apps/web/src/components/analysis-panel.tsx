'use client';
import { ArrowRight, CheckCheck, ChevronDown, Clock3, ScanLine, Waves } from 'lucide-react';
import type { Asset, Project } from '@/lib/types';
import { timestamp } from '@/lib/types';

export function AnalysisPanel({
  project,
  preview,
  goEnhance,
}: {
  project: Project;
  preview: (asset: Asset, time?: number) => void;
  goEnhance: () => void;
}) {
  const assets = project.assets.filter((asset) => asset.kind === 'video');
  const available = assets.filter((asset) => project.analyses[asset.id]);
  if (!available.length)
    return (
      <div className="panel-empty">
        <ScanLine size={34} strokeWidth={1} />
        <h2>A closer look at your footage.</h2>
        <p>
          Once your uploads are validated, run analysis to inspect frames, motion, subjects and
          audio. Every finding links back to the source.
        </p>
      </div>
    );
  const partial = available.some((asset) => project.analyses[asset.id].status !== 'complete');
  return (
    <div className="analysis-panel">
      <div className="section-intro">
        <div>
          <span className="eyebrow">THE INTELLIGENCE REPORT</span>
          <h2>Know what you’re working with.</h2>
          <p>
            {available.length} of {assets.length} clips analyzed. Suggestions are advisory, never
            automatic selections.
          </p>
        </div>
        <button className="button secondary" onClick={goEnhance}>
          Choose improvements
          <ArrowRight size={16} />
        </button>
      </div>
      {partial && (
        <div className="notice subtle">
          <ScanLine size={17} />
          <div>
            <strong>Technical analysis is ready. Content understanding is partial.</strong>
            <p>
              Locally available models and measurements ran on your footage. Missing semantic or
              speech models are identified below; no summary or transcript was invented.
            </p>
          </div>
        </div>
      )}
      {available.map((asset) => {
        const analysis = project.analyses[asset.id];
        return (
          <section className="analysis-clip" key={asset.id}>
            <div className="clip-heading">
              <span className="clip-number">
                {(asset.position + 1).toString().padStart(2, '0')}
              </span>
              <div>
                <h3>{asset.name}</h3>
                <span>
                  {timestamp(asset.metadata.duration)} · {analysis.coverage.sample_count} sampled
                  frames · {analysis.coverage.interval_seconds.toFixed(1)}s interval
                </span>
              </div>
              <button className="text-button" onClick={() => preview(asset)}>
                View source
                <ArrowRight size={14} />
              </button>
            </div>
            {analysis.understanding.status === 'complete' ? (
              <div className="semantic-summary">
                <span className="eyebrow">CONTENT UNDERSTANDING · MODEL OBSERVATIONS</span>
                <p>{analysis.understanding.summary}</p>
                {analysis.understanding.observations
                  ?.filter((item) => item.important)
                  .map((item, index) => (
                    <button
                      className="moment"
                      key={index}
                      onClick={() => preview(asset, item.start)}
                    >
                      <Clock3 size={14} />
                      <span>{timestamp(item.start)}</span>
                      {item.description}
                      <ArrowRight size={14} />
                    </button>
                  ))}
              </div>
            ) : (
              <div className="model-note">
                <ScanLine size={15} />
                <span>
                  <strong>Content understanding unavailable.</strong>{' '}
                  {analysis.understanding.reason}
                </span>
              </div>
            )}
            <div className="diagnoses">
              {analysis.diagnoses.length ? (
                analysis.diagnoses.map((diagnosis, index) => (
                  <details className="diagnosis" key={index}>
                    <summary>
                      <span className="finding-dot" />
                      <div>
                        <strong>{diagnosis.issue}</strong>
                        <span>{diagnosis.source} · estimate, not a calibrated probability</span>
                      </div>
                      <button
                        type="button"
                        className="time-tag"
                        onClick={(event) => {
                          event.preventDefault();
                          preview(asset, diagnosis.start);
                        }}
                      >
                        {timestamp(diagnosis.start)}–{timestamp(diagnosis.end)}
                      </button>
                      <ChevronDown className="detail-chevron" size={16} />
                    </summary>
                    <div className="diagnosis-body">
                      <p>{diagnosis.solution}</p>
                      <div className="side-effects">
                        <strong>Trade-offs</strong>
                        <ul>
                          {diagnosis.side_effects.map((effect) => (
                            <li key={effect}>{effect}</li>
                          ))}
                        </ul>
                      </div>
                      <details className="evidence">
                        <summary>View measured evidence</summary>
                        <pre>{JSON.stringify(diagnosis.evidence, null, 2)}</pre>
                        <p>
                          Confidence: {diagnosis.confidence.toFixed(2)} (
                          {diagnosis.confidence_kind.replaceAll('_', ' ')}).
                        </p>
                      </details>
                    </div>
                  </details>
                ))
              ) : (
                <div className="no-findings">
                  <CheckCheck size={18} />
                  <span>
                    No configured issue threshold was crossed in sampled frames. This is not a
                    guarantee that the clip has no defects.
                  </span>
                </div>
              )}
            </div>
            <div className="analysis-facts">
              <span>
                <ScanLine size={14} />
                {analysis.subjects.observations.length
                  ? 'Face anchors detected'
                  : 'No supported face anchor detected'}
              </span>
              <span>
                <Waves size={14} />
                {analysis.speech.status === 'complete'
                  ? `Speech recognized · ${analysis.speech.language}`
                  : analysis.speech.status === 'not_applicable'
                    ? 'No audio track'
                    : 'Speech model unavailable'}
              </span>
              <span>{analysis.scene_changes.length} sampled scene changes</span>
            </div>
            <p className="fine-print">
              {analysis.coverage.note} {analysis.subjects.limitations}
            </p>
          </section>
        );
      })}
    </div>
  );
}
