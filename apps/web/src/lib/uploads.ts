import { api, csrfToken } from './api';

type Upload = {
  id: string;
  asset_id: string;
  state: string;
  part_bytes: number;
  part_count: number;
  parts: { number: number; size: number; etag: string }[];
};
export type UploadTask = {
  id: string;
  file: File;
  projectId: string;
  kind: 'video' | 'music';
  progress: number;
  state: 'waiting' | 'uploading' | 'paused' | 'failed' | 'complete';
  error?: string;
};

/** Fingerprint only bounded edge samples, not the entire multi-GB source in browser memory. */
export async function fingerprint(file: File) {
  const edge = 256 * 1024;
  const payload = new Blob([
    `${file.name}:${file.size}:${file.lastModified}:`,
    file.slice(0, edge),
    file.slice(Math.max(edge, file.size - edge)),
  ]);
  const digest = await crypto.subtle.digest('SHA-256', await payload.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
function saved(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function remember(key: string, id: string | null) {
  try {
    if (id) localStorage.setItem(key, id);
    else localStorage.removeItem(key);
  } catch {
    /* Resumption still works during this session. */
  }
}

function sendPart(
  url: string,
  file: Blob,
  signal: AbortSignal,
  onProgress: (bytes: number) => void,
) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException('Upload paused.', 'AbortError'));
    const request = new XMLHttpRequest();
    request.open('PUT', url);
    if (url.startsWith('/')) {
      request.withCredentials = true;
      request.setRequestHeader('X-CSRF-Token', csrfToken());
    }
    request.timeout = 180_000;
    const abort = () => request.abort();
    const done = () => signal.removeEventListener('abort', abort);
    signal.addEventListener('abort', abort, { once: true });
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded);
    };
    request.onload = () => {
      done();
      request.status >= 200 && request.status < 300
        ? resolve()
        : reject(
            new Error(`Part upload failed (${request.status}). Retrying keeps completed parts.`),
          );
    };
    request.onerror = () => {
      done();
      reject(new Error('The upload connection was interrupted. Resume when you are online.'));
    };
    request.ontimeout = () => {
      done();
      reject(
        new Error('The part upload timed out. You can resume without reuploading completed parts.'),
      );
    };
    request.onabort = () => {
      done();
      reject(new DOMException('Upload paused.', 'AbortError'));
    };
    request.send(file);
  });
}
export async function uploadFile(
  task: UploadTask,
  userId: string,
  signal: AbortSignal,
  onProgress: (fraction: number) => void,
) {
  const hash = await fingerprint(task.file);
  const key = `studio-upload:${userId}:${task.projectId}:${hash}`;
  let upload: Upload | undefined;
  const existing = saved(key);
  if (existing) {
    try {
      const result = await api<Upload>(`/uploads/${existing}`, 'GET', undefined, signal);
      if (result.state === 'open') upload = result;
      else if (result.state === 'completed') {
        remember(key, null);
        onProgress(1);
        return;
      }
    } catch (error) {
      if (signal.aborted) throw error;
    }
  }
  if (!upload) {
    upload = await api<Upload>(
      `/projects/${task.projectId}/uploads`,
      'POST',
      {
        name: task.file.name,
        size: task.file.size,
        mime: task.file.type || 'application/octet-stream',
        fingerprint: hash,
        kind: task.kind,
      },
      signal,
    );
    remember(key, upload.id);
  }
  const complete = new Set((upload.parts || []).map((part) => part.number));
  let sent = (upload.parts || []).reduce((total, part) => total + part.size, 0);
  onProgress(sent / task.file.size);
  for (let number = 1; number <= upload.part_count; number++) {
    if (signal.aborted) throw new DOMException('Upload paused.', 'AbortError');
    if (complete.has(number)) continue;
    const part = task.file.slice(
      (number - 1) * upload.part_bytes,
      Math.min(number * upload.part_bytes, task.file.size),
    );
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const signed = await api<{ url: string }>(
          `/uploads/${upload.id}/parts/${number}/sign`,
          'GET',
          undefined,
          signal,
        );
        await sendPart(signed.url, part, signal, (current) =>
          onProgress(Math.min(0.999, (sent + current) / task.file.size)),
        );
        lastError = undefined;
        break;
      } catch (error) {
        if (signal.aborted) throw error;
        lastError = error;
      }
    }
    if (lastError) throw lastError;
    sent += part.size;
    onProgress(Math.min(0.999, sent / task.file.size));
  }
  await api(`/uploads/${upload.id}/complete`, 'POST', undefined, signal);
  remember(key, null);
  onProgress(1);
}
