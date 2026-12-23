import type { MediaAsset, Project } from './engine/types';
import { validateProject } from './engine/model';

const DATABASE = 'videdit-local-studio';
let dbPromise: Promise<IDBDatabase> | undefined;
const storedSources = new Map<string, File>();
let saveQueue: Promise<unknown> = Promise.resolve();
function open() {
  return (dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('assets', { keyPath: 'id' });
      request.result.createObjectStore('workspace');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      dbPromise = undefined;
      reject(
        new Error('Browser storage is unavailable. Export a project file to keep your edits.'),
      );
    };
  }));
}
function complete(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(
        new Error(
          'Could not save locally. Device storage may be full. Download your project file now.',
        ),
      );
    transaction.onabort = () =>
      reject(new Error('Local save was interrupted. Download a project file to keep your edits.'));
  });
}
export function saveWorkspace(project: Project, assets: MediaAsset[]): Promise<void> {
  const next = saveQueue.then(() => persistWorkspace(project, assets));
  saveQueue = next.catch(() => {});
  return next;
}
async function persistWorkspace(project: Project, assets: MediaAsset[]) {
  const db = await open();
  const transaction = db.transaction(['assets', 'workspace'], 'readwrite');
  const done = complete(transaction);
  const store = transaction.objectStore('assets');
  // Blobs are stored once; an edit does not re-write every source video.
  for (const asset of assets) {
    // A relink can have exactly the same name, size and timestamp but different bytes.
    if (storedSources.get(asset.id) !== asset.file) store.put(asset);
  }
  const keys = store.getAllKeys();
  keys.onsuccess = () => {
    const ids = new Set(assets.map((a) => a.id));
    for (const id of keys.result) if (!ids.has(String(id))) store.delete(id);
  };
  transaction
    .objectStore('workspace')
    .put({ project, assetIds: assets.map((a) => a.id), savedAt: Date.now() }, 'current');
  await done;
  storedSources.clear();
  for (const asset of assets) storedSources.set(asset.id, asset.file);
}
export async function loadWorkspace(): Promise<{ project: Project; assets: MediaAsset[] } | null> {
  const db = await open();
  const transaction = db.transaction(['assets', 'workspace'], 'readonly');
  const done = complete(transaction);
  const workspaceRequest = transaction.objectStore('workspace').get('current');
  const assetsRequest = transaction.objectStore('assets').getAll();
  await done;
  if (!workspaceRequest.result) return null;
  const { project, assetIds } = workspaceRequest.result as { project: Project; assetIds: string[] };
  const assets = (assetsRequest.result as MediaAsset[]).filter((a) => assetIds.includes(a.id));
  for (const asset of assets) storedSources.set(asset.id, asset.file);
  if (!project || project.version !== 1 || !Array.isArray(project.clips))
    throw new Error(
      'The saved workspace is damaged. Import a project backup or start a new project.',
    );
  return { project, assets };
}
export function projectFile(project: Project, assets: MediaAsset[]) {
  return new File(
    [
      JSON.stringify(
        {
          format: 'videdit-project',
          version: 1,
          project,
          media: assets.map(
            ({
              id,
              name,
              kind,
              duration,
              width,
              height,
              hasAudio,
              audioDecodable,
              videoStart,
              file,
            }) => ({
              id,
              name,
              kind,
              duration,
              width,
              height,
              hasAudio,
              audioDecodable,
              videoStart,
              size: file.size,
              lastModified: file.lastModified,
            }),
          ),
        },
        null,
        2,
      ),
    ],
    `${project.name.replace(/[^\w -]/g, '').slice(0, 80) || 'project'}.videdit.json`,
    { type: 'application/json' },
  );
}
export function parseProjectFile(source: string, existing: MediaAsset[]) {
  if (source.length > 2 * 1024 ** 2)
    throw new Error(
      'Project files must be smaller than 2 MB; source videos are linked separately.',
    );
  try {
    const data = JSON.parse(source);
    if (
      data.format !== 'videdit-project' ||
      data.version !== 1 ||
      !Array.isArray(data.media) ||
      data.media.length > 300 ||
      typeof data.project?.name !== 'string' ||
      data.project.name.length > 120
    )
      throw new Error('Not a supported VidEdit project file.');
    const media = data.media as (Omit<MediaAsset, 'file' | 'thumbnail'> & {
      size: number;
      lastModified: number;
    })[];
    const ids = new Set<string>();
    const assets: MediaAsset[] = media.map((meta) => {
      if (
        typeof meta.id !== 'string' ||
        ids.has(meta.id) ||
        typeof meta.name !== 'string' ||
        meta.name.length > 250 ||
        !['video', 'audio', 'image'].includes(meta.kind) ||
        !Number.isFinite(meta.duration) ||
        meta.duration <= 0 ||
        !Number.isFinite(meta.size)
      )
        throw new Error('Invalid media manifest.');
      ids.add(meta.id);
      const match = existing.find(
        (a) => (a.id === meta.id || a.name === meta.name) && a.file.size === meta.size,
      );
      return match
        ? { ...match, id: meta.id }
        : { ...meta, file: new File([], meta.name), thumbnail: '' };
    });
    const project = data.project as Project;
    if (
      !Array.isArray(project.texts) ||
      !Array.isArray(project.clips) ||
      !project.clips.every(
        (c) => typeof c.name === 'string' && c.name.length <= 250 && typeof c.id === 'string',
      )
    )
      throw new Error('Invalid timeline.');
    // Validate metadata and editing ranges before accepting. Actual missing files are intentionally relinkable.
    validateProject(project, assets);
    return { project, assets, missing: assets.filter((a) => !a.file.size).length };
  } catch (error) {
    throw new Error(
      `Cannot open project. ${error instanceof Error ? error.message : 'Invalid JSON.'}`,
    );
  }
}
