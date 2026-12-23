'use client';
import {
  AudioLines,
  Check,
  CloudUpload,
  FileVideo,
  Pause,
  Play,
  Plus,
  RotateCw,
  Trash2,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { bytes, timestamp, type Asset, type Capabilities, type Project } from '@/lib/types';
import type { UploadTask } from '@/lib/uploads';
import { Thumbnail } from './media';

export function ClipsPanel({
  project,
  capabilities,
  uploads,
  addFiles,
  preview,
  remove,
  pause,
  resume,
}: {
  project: Project;
  capabilities: Capabilities;
  uploads: UploadTask[];
  addFiles: (files: File[]) => void;
  preview: (asset: Asset) => void;
  remove: (asset: Asset) => void;
  pause: (id: string) => void;
  resume: (id: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const videos = project.assets.filter((asset) => asset.kind === 'video');
  const completedNames = new Set(
    uploads.filter((task) => task.state === 'complete').map((task) => task.file.name),
  );
  const pending = uploads.filter(
    (task) =>
      task.state !== 'complete' || !project.assets.some((asset) => asset.name === task.file.name),
  );
  return (
    <div className="clips-panel">
      <div
        className={`dropzone ${dragging ? 'dragging' : ''} ${videos.length ? 'compact' : ''}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          addFiles(Array.from(event.dataTransfer.files));
        }}
      >
        <input
          ref={input}
          data-testid="video-upload"
          className="sr-only"
          type="file"
          accept="video/*,.mp4,.mov,.webm,.mkv,.m4v,.avi"
          multiple
          aria-label="Upload raw videos"
          onChange={(event) => {
            addFiles(Array.from(event.target.files || []));
            event.target.value = '';
          }}
        />
        <div className="upload-symbol">
          <CloudUpload size={28} strokeWidth={1.3} />
        </div>
        <div>
          <span className="eyebrow">START WITH WHAT YOU SHOT</span>
          <h2>{videos.length ? 'There’s room for more.' : 'Raw footage. Fresh possibilities.'}</h2>
          <p>Drop your clips here, or choose them from your device.</p>
        </div>
        <button className="button primary" onClick={() => input.current?.click()}>
          <Plus size={17} />
          {videos.length ? 'Add videos' : 'Choose raw videos'}
        </button>
        <p className="upload-limits">
          MP4, MOV, WebM, MKV · Up to {capabilities.limits.max_clips} clips ·{' '}
          {bytes(capabilities.limits.max_file_bytes)} per file
        </p>
      </div>
      {pending.length > 0 && (
        <section className="upload-queue" aria-label="Upload queue">
          <div className="list-heading">
            <h3>On their way</h3>
            <span>2 simultaneous uploads · Completed parts are resumable</span>
          </div>
          {pending.map((task) => (
            <div className="upload-task" key={task.id}>
              <FileVideo size={20} strokeWidth={1.3} />
              <div className="upload-task-copy">
                <div>
                  <strong>{task.file.name}</strong>
                  <span>{Math.floor(task.progress * 100)}%</span>
                </div>
                <div className="progress-track">
                  <span style={{ width: `${task.progress * 100}%` }} />
                </div>
                <p>
                  {task.error ||
                    (task.state === 'uploading'
                      ? `${bytes(task.file.size * task.progress)} of ${bytes(task.file.size)}`
                      : task.state === 'waiting'
                        ? 'Waiting for an upload slot'
                        : task.state === 'paused'
                          ? 'Paused · completed parts are retained'
                          : 'Upload received · validation is queued')}
                </p>
              </div>
              {task.state === 'uploading' || task.state === 'waiting' ? (
                <button
                  className="icon-button"
                  aria-label={`Pause ${task.file.name}`}
                  onClick={() => pause(task.id)}
                >
                  <Pause size={15} />
                </button>
              ) : (
                task.state !== 'complete' && (
                  <button
                    className="icon-button"
                    aria-label={`Resume ${task.file.name}`}
                    onClick={() => resume(task.id)}
                  >
                    <RotateCw size={15} />
                  </button>
                )
              )}
            </div>
          ))}
        </section>
      )}
      {project.assets.length > 0 && (
        <section className="source-list">
          <div className="list-heading">
            <h3>
              Your source material <span>{videos.length}</span>
            </h3>
            <span>Originals always stay untouched</span>
          </div>
          {project.assets
            .filter(
              (asset) =>
                !pending.some(
                  (task) => task.file.name === asset.name && asset.state === 'uploading',
                ),
            )
            .map((asset) => (
              <div className="asset-row" key={asset.id}>
                {asset.kind === 'music' ? (
                  <div className="thumbnail">
                    <AudioLines size={23} strokeWidth={1.3} />
                  </div>
                ) : (
                  <button
                    className="thumbnail-button"
                    disabled={!asset.has_proxy || asset.state !== 'ready'}
                    onClick={() => preview(asset)}
                    aria-label={`Preview ${asset.name}`}
                  >
                    <Thumbnail asset={asset} />
                    {asset.has_proxy && (
                      <span className="thumb-play">
                        <Play size={12} fill="currentColor" />
                      </span>
                    )}
                  </button>
                )}
                <div className="asset-copy">
                  <strong>{asset.name}</strong>
                  <p>
                    {asset.state === 'ready' ? (
                      <>
                        {asset.kind === 'video' && (
                          <>
                            {timestamp(asset.metadata.duration)} <span>·</span>{' '}
                            {asset.metadata.width} × {asset.metadata.height} <span>·</span>{' '}
                            {Number(asset.metadata.fps).toFixed(2)} fps <span>·</span>{' '}
                          </>
                        )}
                        {bytes(asset.size)}
                      </>
                    ) : (
                      asset.error ||
                      (asset.state === 'uploading' && !completedNames.has(asset.name)
                        ? 'Waiting for file parts · reselect the same file to resume'
                        : asset.state === 'invalid'
                          ? 'Validation failed'
                          : asset.state === 'aborted' || asset.state === 'expired'
                            ? 'Upload closed · remove and reupload this source'
                            : 'Worker validation and preview generation queued')
                    )}
                  </p>
                </div>
                <span className={`asset-state ${asset.state}`}>
                  <span />
                  {asset.state === 'ready' ? (
                    <>
                      <Check size={12} />
                      Ready
                    </>
                  ) : asset.state === 'invalid' ? (
                    'Invalid'
                  ) : asset.state === 'uploading' ? (
                    'Uploading'
                  ) : asset.state === 'validating' ? (
                    'Validating'
                  ) : asset.state === 'uploaded' ? (
                    'Queued'
                  ) : (
                    asset.state
                  )}
                </span>
                <button
                  className="icon-button asset-delete"
                  aria-label={`Remove ${asset.name}`}
                  onClick={() => remove(asset)}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
        </section>
      )}
      {!videos.length && (
        <div className="empty-promises">
          <div>
            <span>01</span>
            <h3>Understand</h3>
            <p>Real analysis, grounded in your footage.</p>
          </div>
          <div>
            <span>02</span>
            <h3>Choose</h3>
            <p>Only the improvements you want.</p>
          </div>
          <div>
            <span>03</span>
            <h3>Compare</h3>
            <p>See, hear and keep the difference.</p>
          </div>
        </div>
      )}
    </div>
  );
}
