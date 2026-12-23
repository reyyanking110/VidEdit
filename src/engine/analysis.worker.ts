import { detectScenes } from './analysis';
import { errorMessage } from './media';
import type { MediaAsset } from './types';
self.onmessage = async (event: MessageEvent<MediaAsset>) => {
  try {
    const result = await detectScenes(event.data, new AbortController().signal, (progress) =>
      self.postMessage({ type: 'progress', progress }),
    );
    self.postMessage({ type: 'complete', result });
  } catch (error) {
    self.postMessage({ type: 'error', message: errorMessage(error) });
  }
};
