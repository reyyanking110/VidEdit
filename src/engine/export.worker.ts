import { renderProject } from './render';
import { errorMessage } from './media';
import type { ExportSettings, MediaAsset, Project } from './types';

let controller: AbortController | null = null;
self.onmessage = async (
  event: MessageEvent<
    | { type: 'start'; project: Project; assets: MediaAsset[]; settings: ExportSettings }
    | { type: 'cancel' }
  >,
) => {
  if (event.data.type === 'cancel') {
    controller?.abort();
    return;
  }
  if (controller) return;
  controller = new AbortController();
  try {
    const result = await renderProject(
      event.data.project,
      event.data.assets,
      event.data.settings,
      controller.signal,
      (progress) => self.postMessage({ type: 'progress', progress }),
      (storageKey) => self.postMessage({ type: 'storage', storageKey }),
    );
    self.postMessage({ type: 'complete', result });
  } catch (error) {
    self.postMessage({
      type: 'error',
      message: errorMessage(error),
      cancelled: controller.signal.aborted,
    });
  } finally {
    controller = null;
  }
};
