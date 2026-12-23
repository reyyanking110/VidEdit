'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '@/lib/api';
import { uploadFile, type UploadTask } from '@/lib/uploads';

export function useUploads(userId: string, onUploaded: () => void) {
  const [tasks, setTasks] = useState<UploadTask[]>([]);
  const running = useRef(new Map<string, AbortController>());
  const callback = useRef(onUploaded);
  callback.current = onUploaded;
  const update = useCallback(
    (id: string, patch: Partial<UploadTask>) =>
      setTasks((items) => items.map((item) => (item.id === id ? { ...item, ...patch } : item))),
    [],
  );
  useEffect(() => {
    for (const task of tasks) {
      if (running.current.size >= 2) break;
      if (task.state !== 'waiting' || running.current.has(task.id)) continue;
      const controller = new AbortController();
      running.current.set(task.id, controller);
      update(task.id, { state: 'uploading' });
      uploadFile(task, userId, controller.signal, (progress) => update(task.id, { progress }))
        .then(() => {
          update(task.id, { state: 'complete', progress: 1 });
          callback.current();
        })
        .catch((error) =>
          update(task.id, {
            state: controller.signal.aborted ? 'paused' : 'failed',
            error: controller.signal.aborted ? undefined : errorMessage(error),
          }),
        )
        .finally(() => {
          running.current.delete(task.id);
          setTasks((items) => [...items]);
        });
    }
  }, [tasks, update, userId]);
  useEffect(() => {
    const active = running.current;
    return () => {
      for (const controller of active.values()) controller.abort();
    };
  }, []);
  useEffect(() => {
    function warn(event: BeforeUnloadEvent) {
      if (running.current.size) event.preventDefault();
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  function add(files: File[], projectId: string, kind: 'video' | 'music') {
    setTasks((items) => [
      ...items,
      ...files
        .filter(
          (file) =>
            !items.some(
              (item) =>
                item.projectId === projectId &&
                item.file.name === file.name &&
                item.file.size === file.size &&
                item.state !== 'failed',
            ),
        )
        .map((file) => ({
          id: crypto.randomUUID(),
          file,
          projectId,
          kind,
          progress: 0,
          state: 'waiting' as const,
        })),
    ]);
  }
  return {
    tasks,
    add,
    pause: (id: string) => {
      running.current.get(id)?.abort();
      update(id, { state: 'paused' });
    },
    resume: (id: string) => update(id, { state: 'waiting', error: undefined }),
    clear: () => setTasks((items) => items.filter((item) => item.state !== 'complete')),
  };
}
