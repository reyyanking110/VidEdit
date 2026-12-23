import type { ExportProgress, ExportResult, ExportSettings, MediaAsset, Project } from './types';
import { removeExportFile } from './render';

export function startExport(
  project: Project,
  assets: MediaAsset[],
  settings: ExportSettings,
  onProgress: (progress: ExportProgress) => void,
) {
  const worker = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' });
  let storageKey: string | undefined;
  let abortTimer: ReturnType<typeof setTimeout> | undefined;
  let rejectPromise: (error: Error) => void;
  let settled = false;
  const cleanup = () => {
    if (abortTimer) clearTimeout(abortTimer);
    worker.terminate();
    settled = true;
  };
  const result = new Promise<ExportResult>((resolve, reject) => {
    rejectPromise = reject;
    worker.onmessage = (event) => {
      const data = event.data;
      if (data.type === 'progress') onProgress(data.progress);
      if (data.type === 'storage') storageKey = data.storageKey;
      if (data.type === 'complete') {
        cleanup();
        resolve(data.result);
      }
      if (data.type === 'error') {
        cleanup();
        void removeExportFile(storageKey);
        reject(
          data.cancelled
            ? new DOMException('Export cancelled.', 'AbortError')
            : new Error(data.message),
        );
      }
    };
    worker.onerror = (event) => {
      event.preventDefault();
      cleanup();
      void removeExportFile(storageKey);
      reject(new Error(event.message || 'The rendering worker stopped. Try a lower resolution.'));
    };
    worker.postMessage({ type: 'start', project, assets, settings });
  });
  const cancel = () => {
    if (settled) return;
    worker.postMessage({ type: 'cancel' });
    // A stuck native decoder must not leave the editor or its worker hanging indefinitely.
    abortTimer = setTimeout(() => {
      cleanup();
      void removeExportFile(storageKey);
      rejectPromise(new DOMException('Export cancelled.', 'AbortError'));
    }, 2500);
  };
  return { result, cancel };
}
