import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpRight,
  Captions,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Clapperboard,
  CloudOff,
  Cpu,
  FilePlus2,
  FolderOpen,
  HardDrive,
  Keyboard,
  LoaderCircle,
  LockKeyhole,
  Maximize,
  Music2,
  Pause,
  Pencil,
  Play,
  Plus,
  ShieldCheck,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Type,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { MediaPanel, type Tool } from './components/MediaPanel';
import { Inspector, type Selection } from './components/Inspector';
import { Timeline } from './components/Timeline';
import { ExportModal } from './components/ExportModal';
import { IconButton, Modal, downloadFile } from './components/ui';
import {
  addText,
  clamp,
  duplicateClip,
  duration,
  emptyProject,
  formatTime,
  makeClip,
  outputDimensions,
  removeClip,
  segmentAt,
  segments,
  splitClip,
  uid,
} from './engine/model';
import { detectCapabilities, errorMessage, probeMedia } from './engine/media';
import { PreviewController } from './engine/preview';
import { cleanOldExports } from './engine/render';
import { parseSrt, toSrt } from './engine/captions';
import type { Capabilities, MediaAsset, TextOverlay } from './engine/types';
import { loadWorkspace, parseProjectFile, projectFile, saveWorkspace } from './storage';
import { useHistory } from './use-history';
import './styles.css';

const tools = [
  { id: 'media', label: 'Media', Icon: FolderOpen },
  { id: 'text', label: 'Text', Icon: Type },
  { id: 'audio', label: 'Audio', Icon: Music2 },
  { id: 'captions', label: 'Captions', Icon: Captions },
  { id: 'assist', label: 'Assist', Icon: Sparkles },
] as const;
async function demoWorkspace() {
  const read = async (path: string, name: string, type: string, id: string) => {
    const response = await fetch(path);
    if (!response.ok)
      throw new Error('The demo media could not be loaded. You can still import your own files.');
    return probeMedia(
      new File([await response.blob()], name, { type, lastModified: 1797984000000 }),
      id,
    );
  };
  const video = await read(
    '/demo/alpine-lake.mp4',
    'Alpine morning.mp4',
    'video/mp4',
    'demo-video',
  );
  const image = await read(
    '/demo/alpine-lake.jpg',
    'A little stillness.jpg',
    'image/jpeg',
    'demo-image',
  );
  const audio = await read('/demo/quiet-places.m4a', 'Quiet places.m4a', 'audio/mp4', 'demo-audio');
  const p = emptyProject();
  p.name = 'The great escape';
  p.clips = [
    { ...makeClip(video), name: 'Alpine morning', out: 4, muted: true },
    { ...makeClip(video), name: 'By the water', in: 4, out: 8, muted: true, filter: 'warm' },
    { ...makeClip(image), name: 'A little stillness', out: 4 },
  ];
  p.texts = [
    {
      id: uid(),
      text: 'Somewhere,\nout there.',
      start: 0,
      end: 4,
      x: 0.5,
      y: 0.49,
      size: 0.12,
      color: '#ffffff',
      style: 'title',
    },
    {
      id: uid(),
      text: 'A LITTLE FURTHER FROM THE EVERYDAY',
      start: 0,
      end: 4,
      x: 0.5,
      y: 0.7,
      size: 0.022,
      color: '#ffffff',
      style: 'title',
    },
    {
      id: uid(),
      text: 'Less scrolling. More wandering.',
      start: 4,
      end: 8,
      x: 0.5,
      y: 0.85,
      size: 0.047,
      color: '#ffffff',
      style: 'caption',
    },
    {
      id: uid(),
      text: 'Take the long way home.',
      start: 8,
      end: 12,
      x: 0.5,
      y: 0.5,
      size: 0.08,
      color: '#ffffff',
      style: 'title',
    },
  ];
  p.music = {
    id: uid(),
    name: 'Quiet places',
    assetId: audio.id,
    start: 0,
    in: 0,
    out: 12,
    volume: 0.65,
    fadeIn: 1,
    fadeOut: 2,
  };
  return { project: p, assets: [video, image, audio] };
}

export default function App() {
  const [initialProject] = useState(emptyProject);
  const history = useHistory(initialProject);
  const { project, set, endMerge } = history;
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [selection, setSelection] = useState<Selection>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [tool, setTool] = useState<Tool>('media');
  const [panelOpen, setPanelOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [allowSave, setAllowSave] = useState(true);
  const [importing, setImporting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'loading' | 'saving' | 'saved' | 'error'>('loading');
  const [storageError, setStorageError] = useState('');
  const [modal, setModal] = useState<'export' | 'help' | 'rename' | 'new' | 'demo' | null>(null);
  const [newName, setNewName] = useState('');
  const [toast, setToast] = useState<{ message: string; error: boolean } | null>(null);
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const preview = useRef<PreviewController | null>(null);
  const mediaInput = useRef<HTMLInputElement>(null);
  const projectInput = useRef<HTMLInputElement>(null);
  const captionInput = useRef<HTMLInputElement>(null);
  const relinkInput = useRef<HTMLInputElement>(null);
  const relinkId = useRef('');
  const menu = useRef<HTMLDivElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const projectRef = useRef(project);
  projectRef.current = project;
  const assetsRef = useRef(assets);
  assetsRef.current = assets;
  const importBusy = useRef(false);
  const notify = useCallback((message: string, error = false) => {
    clearTimeout(toastTimer.current);
    setToast({ message, error });
    if (!error) toastTimer.current = setTimeout(() => setToast(null), 5000);
  }, []);
  const total = duration(project);
  const dims = outputDimensions(project, 960);
  const isDemo = !!assets.length && assets.every((a) => a.id.startsWith('demo-'));
  const seek = useCallback((value: number) => {
    const target = clamp(value, 0, duration(projectRef.current));
    setTime(target);
    preview.current?.seek(target);
  }, []);
  const select = useCallback((value: Selection) => {
    setSelection(value);
  }, []);
  const openImport = useCallback(() => {
    preview.current?.pause();
    mediaInput.current?.click();
  }, []);
  const downloadProject = useCallback(() => {
    downloadFile(projectFile(projectRef.current, assetsRef.current));
    notify(
      'Project backup downloaded. Keep your original media files to relink on another device.',
    );
  }, [notify]);

  useEffect(() => {
    let stopped = false;
    void detectCapabilities().then((value) => {
      if (!stopped) setCaps(value);
    });
    void cleanOldExports();
    const initialize = async () => {
      try {
        const saved = await loadWorkspace();
        const workspace = saved ?? (await demoWorkspace());
        if (stopped) return;
        history.reset(workspace.project);
        setAssets(workspace.assets);
        setSelection(
          workspace.project.clips[0] ? { type: 'clip', id: workspace.project.clips[0].id } : null,
        );
      } catch (error) {
        if (!stopped) {
          setAllowSave(false);
          setStorageError(errorMessage(error));
          setSaveStatus('error');
          notify(errorMessage(error), true);
        }
      } finally {
        if (!stopped) setReady(true);
      }
    };
    void initialize();
    return () => {
      stopped = true;
      clearTimeout(toastTimer.current);
    };
  }, []); // Workspace is loaded once; subsequent changes are versioned locally.

  useEffect(() => {
    if (!canvas.current) return;
    preview.current = new PreviewController(
      canvas.current,
      projectRef.current,
      setTime,
      setPlaying,
      (message) => notify(message, true),
    );
    return () => {
      preview.current?.dispose();
      preview.current = null;
    };
  }, [notify]);
  useEffect(() => {
    preview.current?.update(project, assets);
    void document.fonts.ready.then(() => {
      if (preview.current && !playing)
        preview.current.seek(Math.min(time, duration(projectRef.current)));
    });
  }, [project, assets]);
  useEffect(() => {
    preview.current?.setMuted(muted);
  }, [muted]);
  useEffect(() => {
    const screen = canvas.current?.parentElement;
    const stage = screen?.parentElement;
    if (!screen || !stage) return;
    const fit = () => {
      const style = getComputedStyle(stage);
      const w = Math.max(
        1,
        stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
      );
      const h = Math.max(
        1,
        stage.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom),
      );
      const width = project.clips.length ? Math.min(w, (h * project.width) / project.height) : w;
      screen.style.width = `${width}px`;
      screen.style.height = `${project.clips.length ? (width * project.height) / project.width : h}px`;
    };
    const observer = new ResizeObserver(fit);
    observer.observe(stage);
    fit();
    return () => observer.disconnect();
  }, [project.width, project.height, project.clips.length]);
  useEffect(() => {
    if (!ready || !allowSave) return;
    setSaveStatus('saving');
    let active = true;
    const timer = setTimeout(() => {
      void saveWorkspace(project, assets)
        .then(() => {
          if (active) {
            setSaveStatus('saved');
            setStorageError('');
          }
        })
        .catch((error) => {
          if (active) {
            setSaveStatus('error');
            setStorageError(errorMessage(error));
          }
        });
    }, 700);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [project, assets, ready, allowSave]);
  useEffect(() => {
    const valid =
      selection?.type === 'clip'
        ? project.clips.some((c) => c.id === selection.id)
        : selection?.type === 'text'
          ? project.texts.some((t) => t.id === selection.id)
          : selection?.type === 'music'
            ? !!project.music
            : false;
    if (!valid && selection)
      setSelection(project.clips[0] ? { type: 'clip', id: project.clips[0].id } : null);
  }, [project, selection]);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: MouseEvent) => {
      if (!menu.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', escape);
    };
  }, [menuOpen]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (saveStatus === 'saving' || saveStatus === 'error' || importing) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [saveStatus, importing]);

  const togglePlay = () => {
    if (playing) preview.current?.pause();
    else void preview.current?.play();
  };
  const split = () => {
    const id = selection?.type === 'clip' ? selection.id : segmentAt(project, time)?.clip.id;
    const seg = segments(project).find((s) => s.clip.id === id);
    if (!id || !seg) return;
    if (time - seg.start < 0.1 || seg.end - time < 0.1) {
      notify('Move the playhead inside the selected clip to make a cut.');
      return;
    }
    set((p) => splitClip(p, id, time));
    notify('A clean cut. Your original footage is untouched.');
  };
  const duplicate = () => {
    if (selection?.type !== 'clip') return;
    const result = duplicateClip(project, selection.id);
    const index = result.clips.findIndex((c) => c.id === selection.id);
    set(result);
    setSelection({ type: 'clip', id: result.clips[index + 1].id });
  };
  const remove = () => {
    if (!selection) return;
    if (selection.type === 'clip') set((p) => removeClip(p, selection.id));
    if (selection.type === 'text')
      set((p) => ({ ...p, texts: p.texts.filter((t) => t.id !== selection.id) }));
    if (selection.type === 'music') set((p) => ({ ...p, music: null }));
  };
  const addAsset = (asset: MediaAsset) => {
    if (!asset.file.size) {
      relinkId.current = asset.id;
      relinkInput.current?.click();
      return;
    }
    if (asset.kind === 'audio') {
      if (!project.clips.length) {
        notify('Add a video or image first, then add your soundtrack.');
        return;
      }
      const music = {
        id: uid(),
        name: asset.name.replace(/\.[^.]+$/, ''),
        assetId: asset.id,
        start: 0,
        in: 0,
        out: asset.duration,
        volume: 0.7,
        fadeIn: 0,
        fadeOut: 0.5,
      };
      set((p) => ({ ...p, music }));
      setSelection({ type: 'music', id: music.id });
    } else {
      if (project.clips.length >= 300) {
        notify('This timeline has reached its 300-clip safety limit.', true);
        return;
      }
      const clip = makeClip(asset);
      const start = total;
      set((p) => ({ ...p, clips: [...p.clips, clip] }));
      setSelection({ type: 'clip', id: clip.id });
      setTime(start);
    }
    setPanelOpen(false);
    setAllowSave(true);
  };
  const addTextLayer = (style: TextOverlay['style']) => {
    if (!total) {
      notify('Add a video or image to the timeline first.');
      return;
    }
    const result = addText(project, time, style);
    const added = result.texts.at(-1)!;
    set(result);
    setSelection({ type: 'text', id: added.id });
    setPanelOpen(false);
    setInspectorOpen(true);
    seek(added.start);
  };
  const importFiles = async (files: FileList | File[]) => {
    if (importBusy.current || !files.length) return;
    if (assetsRef.current.length + files.length > 300) {
      notify('Use at most 300 media files per workspace.', true);
      return;
    }
    importBusy.current = true;
    setImporting(true);
    preview.current?.pause();
    let added = 0;
    const errors: string[] = [];
    for (const file of Array.from(files)) {
      try {
        const missing = assetsRef.current.find((a) => a.name === file.name && !a.file.size);
        const asset = await probeMedia(file, missing?.id);
        if (missing) {
          if (
            missing.kind !== asset.kind ||
            projectRef.current.clips.some(
              (c) =>
                c.assetId === missing.id && asset.kind !== 'image' && c.out > asset.duration + 0.05,
            )
          )
            throw new Error(
              'The replacement file does not match this project’s source duration or type.',
            );
          setAssets((previous) => previous.map((a) => (a.id === missing.id ? asset : a)));
        } else {
          const existing = assetsRef.current.find(
            (a) =>
              a.name === asset.name &&
              a.file.size === asset.file.size &&
              a.file.lastModified === asset.file.lastModified,
          );
          const resolved = existing ?? asset;
          if (!existing) setAssets((previous) => [...previous, resolved]);
          if (resolved.kind !== 'audio') {
            const clip = makeClip(resolved);
            set((p) => ({ ...p, clips: [...p.clips, clip] }));
            setSelection({ type: 'clip', id: clip.id });
          }
        }
        added++;
        if (!asset.audioDecodable)
          notify(
            'Imported video, but its audio format is not supported here. Mute the clip or use a different source.',
            true,
          );
      } catch (error) {
        errors.push(errorMessage(error));
      }
    }
    setImporting(false);
    importBusy.current = false;
    setPanelOpen(false);
    setAllowSave(true);
    if (errors.length) notify(errors.join('\n'), true);
    else if (added)
      notify(
        `${added} ${added === 1 ? 'file' : 'files'} imported. No uploads. Just possibilities.`,
      );
  };
  const relink = async (file: File) => {
    const id = relinkId.current;
    const previous = assets.find((a) => a.id === id);
    if (!previous) return;
    try {
      setImporting(true);
      const replacement = await probeMedia(file, id);
      if (
        previous.kind !== replacement.kind ||
        project.clips.some(
          (c) =>
            c.assetId === id && replacement.kind !== 'image' && c.out > replacement.duration + 0.05,
        )
      )
        throw new Error('This file does not match the original media type or duration.');
      setAssets((all) => all.map((a) => (a.id === id ? replacement : a)));
      notify('Source relinked. Your edits are right where you left them.');
    } catch (error) {
      notify(errorMessage(error), true);
    } finally {
      setImporting(false);
    }
  };
  const importProject = async (file: File) => {
    try {
      if (file.size > 2 * 1024 ** 2) throw new Error('Project files must be smaller than 2 MB.');
      const restored = parseProjectFile(await file.text(), assets);
      preview.current?.pause();
      history.reset(restored.project);
      setAssets(restored.assets);
      setTime(0);
      setAllowSave(true);
      setSelection({ type: 'clip', id: restored.project.clips[0].id });
      setTool('media');
      notify(
        restored.missing
          ? `Project opened. Relink ${restored.missing} original media ${restored.missing === 1 ? 'file' : 'files'} in the media library.`
          : 'Project opened. Welcome back to your story.',
      );
    } catch (error) {
      notify(errorMessage(error), true);
    }
  };
  const importCaptions = async (file: File) => {
    if (!total) {
      notify('Add a video or image first.');
      return;
    }
    try {
      if (file.size > 1024 ** 2) throw new Error('SRT files must be smaller than 1 MB.');
      const texts = parseSrt(await file.text(), total);
      if (project.texts.length + texts.length > 500)
        throw new Error('This would exceed the 500-layer text limit.');
      set((p) => ({ ...p, texts: [...p.texts, ...texts] }));
      notify(
        texts.length
          ? `${texts.length} captions imported and ready to edit.`
          : 'No captions fall within this timeline.',
      );
    } catch (error) {
      notify(errorMessage(error), true);
    }
  };
  const resetWorkspace = async (demo: boolean) => {
    preview.current?.pause();
    setModal(null);
    setReady(false);
    try {
      const next = demo ? await demoWorkspace() : { project: emptyProject(), assets: [] };
      history.reset(next.project);
      setAssets(next.assets);
      setTime(0);
      setSelection(next.project.clips[0] ? { type: 'clip', id: next.project.clips[0].id } : null);
      setTool('media');
      setAllowSave(true);
      setPanelOpen(false);
      setInspectorOpen(false);
      setToast(null);
    } catch (error) {
      notify(errorMessage(error), true);
    } finally {
      setReady(true);
    }
  };
  const fullScreen = () => {
    const screen = canvas.current?.parentElement;
    if (!screen?.requestFullscreen) {
      notify('Fullscreen is not supported by this browser.');
      return;
    }
    void screen
      .requestFullscreen()
      .catch(() =>
        notify('Your browser blocked fullscreen. Try opening the studio in its own tab.'),
      );
  };
  const actions = useRef<(e: KeyboardEvent) => void>(() => {});
  actions.current = (event) => {
    const target = event.target as HTMLElement;
    if (
      target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]') ||
      document.querySelector('[role="dialog"]')
    )
      return;
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) history.redo();
      else history.undo();
      return;
    }
    if (mod && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      setTool('media');
      setPanelOpen(true);
      setTimeout(
        () => document.querySelector<HTMLInputElement>('[aria-label="Search your media"]')?.focus(),
        0,
      );
      return;
    }
    if (mod && event.key.toLowerCase() === 'o') {
      event.preventDefault();
      openImport();
      return;
    }
    if (mod && event.shiftKey && event.key.toLowerCase() === 's') {
      event.preventDefault();
      downloadProject();
      return;
    }
    if (mod || event.altKey) return;
    if (event.code === 'Space' && !target.closest('button, a')) {
      event.preventDefault();
      togglePlay();
    }
    if (event.key.toLowerCase() === 's') {
      event.preventDefault();
      split();
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      remove();
    }
    if (event.key.toLowerCase() === 'm') setMuted((m) => !m);
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      seek(time - (event.shiftKey ? 1 : 1 / project.fps));
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      seek(time + (event.shiftKey ? 1 : 1 / project.fps));
    }
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => actions.current(e);
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

  return (
    <div
      className="studio"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault();
      }}
      onDrop={(event) => {
        if (event.dataTransfer.files.length) {
          event.preventDefault();
          void importFiles(event.dataTransfer.files);
        }
      }}
    >
      <input
        className="sr-only"
        aria-label="Import media files"
        type="file"
        multiple
        ref={mediaInput}
        accept="video/*,audio/*,image/jpeg,image/png,image/webp,.mkv,.mov,.m4a"
        onChange={(event) => {
          if (event.target.files) void importFiles(event.target.files);
          event.target.value = '';
        }}
      />
      <input
        className="sr-only"
        aria-label="Open project file"
        type="file"
        ref={projectInput}
        accept=".json"
        onChange={(e) => {
          if (e.target.files?.[0]) void importProject(e.target.files[0]);
          e.target.value = '';
        }}
      />
      <input
        className="sr-only"
        aria-label="Import SRT file"
        type="file"
        ref={captionInput}
        accept=".srt"
        onChange={(e) => {
          if (e.target.files?.[0]) void importCaptions(e.target.files[0]);
          e.target.value = '';
        }}
      />
      <input
        className="sr-only"
        aria-label="Relink media file"
        type="file"
        ref={relinkInput}
        accept="video/*,audio/*,image/*"
        onChange={(e) => {
          if (e.target.files?.[0]) void relink(e.target.files[0]);
          e.target.value = '';
        }}
      />
      <header className="app-header">
        <a
          className="brand"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            setModal('help');
          }}
          aria-label="Frame — AI Video Studio"
        >
          <span className="brand-mark">
            <svg viewBox="0 0 28 28" fill="none" aria-hidden="true">
              <path d="M6 7h16v5H11v4h9v5h-9v4H6V7Z" fill="currentColor" />
              <path d="m17 4 8 5-8 5V4Z" fill="currentColor" />
            </svg>
          </span>
          <strong>
            frame<span aria-hidden="true">✦</span>
          </strong>
          <span className="brand-subtitle">AI VIDEO STUDIO</span>
        </a>
        <span className="header-divider" />
        <div className="project-menu-wrap" ref={menu}>
          <button
            className="project-toggle"
            aria-label="Project menu"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <span>
              <strong>{project.name}</strong>
              <small className={saveStatus === 'error' ? 'save-error' : ''}>
                {saveStatus === 'loading' ? (
                  'Opening your studio…'
                ) : saveStatus === 'saving' ? (
                  <>
                    <LoaderCircle className="spin" size={10} /> Saving on this device
                  </>
                ) : saveStatus === 'error' ? (
                  'Not saved — download a backup'
                ) : (
                  <>
                    <Check size={10} /> All changes saved locally
                  </>
                )}
              </small>
            </span>
            <ChevronDown size={14} />
          </button>
          {menuOpen && (
            <div role="menu" aria-label="Project actions" className="project-menu">
              {[
                { label: 'New project', Icon: FilePlus2, action: () => setModal('new') },
                {
                  label: 'Rename project',
                  Icon: Pencil,
                  action: () => {
                    setNewName(project.name);
                    setModal('rename');
                  },
                },
                {
                  label: 'Open project file',
                  Icon: FolderOpen,
                  action: () => projectInput.current?.click(),
                },
                { label: 'Download project file', Icon: ArrowDownToLine, action: downloadProject },
                { label: 'Load demo project', Icon: Clapperboard, action: () => setModal('demo') },
                { label: 'About & shortcuts', Icon: Keyboard, action: () => setModal('help') },
              ].map(({ label, Icon, action }) => (
                <button
                  role="menuitem"
                  key={label}
                  onClick={() => {
                    setMenuOpen(false);
                    action();
                  }}
                >
                  <Icon size={15} />
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
        <nav className="header-mode" aria-label="Workspace mode">
          <span className="active">
            <span />
            Editor
          </span>
          <ChevronRight size={12} />
          <span>Make something great.</span>
        </nav>
        <div className="header-actions">
          <span className="local-badge">
            <ShieldCheck size={14} />
            <span>100% on-device</span>
          </span>
          <IconButton
            label="Help and keyboard shortcuts"
            className="help-button"
            onClick={() => setModal('help')}
          >
            <CircleHelp size={19} />
          </IconButton>
          <button
            className="primary-button header-export"
            disabled={!ready || !project.clips.length || importing}
            onClick={() => {
              preview.current?.pause();
              setModal('export');
            }}
          >
            <span>Export video</span>
            <ArrowUpRight size={17} />
          </button>
        </div>
      </header>
      <div className="app-body">
        <nav className="tool-rail" aria-label="Editor tools">
          <div>
            {tools.map(({ id, label, Icon }) => (
              <button
                key={id}
                className={tool === id ? 'active' : ''}
                aria-pressed={tool === id}
                onClick={() => {
                  setTool(id);
                  setPanelOpen(true);
                  setInspectorOpen(false);
                }}
              >
                <span>
                  <Icon size={21} />
                  {id === 'assist' && <i />}
                </span>
                <small>{label}</small>
              </button>
            ))}
          </div>
          <div className="rail-bottom">
            <IconButton label="Keyboard shortcuts" onClick={() => setModal('help')}>
              <Keyboard size={19} />
            </IconButton>
            <span className="avatar">
              f<span />
            </span>
          </div>
        </nav>
        <main className="main-workspace">
          <div className="editor-upper">
            <MediaPanel
              tool={tool}
              project={project}
              assets={assets}
              selection={selection}
              open={panelOpen}
              importing={importing}
              onClose={() => setPanelOpen(false)}
              onImport={openImport}
              onAddAsset={addAsset}
              onRelink={(id) => {
                relinkId.current = id;
                relinkInput.current?.click();
              }}
              onAddText={addTextLayer}
              onImportSrt={() => captionInput.current?.click()}
              onDownloadSrt={() =>
                downloadFile(
                  new Blob([toSrt(project.texts)], { type: 'text/plain' }),
                  `${project.name}-captions.srt`,
                )
              }
              onSelect={select}
              onSeek={seek}
              set={set}
              notify={notify}
            />
            <section className="preview-panel" aria-label="Video preview panel">
              <div className="preview-heading">
                <div>
                  <h2>Preview</h2>
                  <span className="small-badge">{isDemo ? 'DEMO PROJECT' : 'LIVE CANVAS'}</span>
                </div>
                <div>
                  <label className="aspect-control">
                    <svg viewBox="0 0 16 12" width="14" height="12" fill="none" aria-hidden="true">
                      <rect x="1" y="1" width="14" height="10" rx="2" stroke="currentColor" />
                    </svg>
                    <select
                      aria-label="Project aspect ratio"
                      value={`${project.width}:${project.height}`}
                      onChange={(e) => {
                        const [width, height] = e.target.value.split(':').map(Number);
                        set((p) => ({ ...p, width, height }));
                      }}
                    >
                      <option value="1920:1080">16:9 Landscape</option>
                      <option value="1080:1920">9:16 Portrait</option>
                      <option value="1080:1080">1:1 Square</option>
                      <option value="1080:1350">4:5 Social</option>
                    </select>
                    <ChevronDown size={12} />
                  </label>
                  <IconButton
                    className="mobile-settings"
                    label="Open clip settings"
                    onClick={() => {
                      setInspectorOpen(true);
                      setPanelOpen(false);
                    }}
                  >
                    <SlidersHorizontal size={17} />
                  </IconButton>
                </div>
              </div>
              <div
                className={`preview-stage ${project.height > project.width ? 'portrait-stage' : ''}`}
              >
                <div
                  className={`preview-screen ${!project.clips.length ? 'empty-preview-screen' : ''}`}
                  style={{ aspectRatio: `${project.width}/${project.height}` }}
                >
                  <canvas
                    ref={canvas}
                    width={dims.width}
                    height={dims.height}
                    aria-label="Video preview"
                    data-testid="video-preview"
                    style={{ visibility: project.clips.length && ready ? 'visible' : 'hidden' }}
                    onDoubleClick={fullScreen}
                  />
                  {!ready ? (
                    <div className="preview-loading">
                      <LoaderCircle className="spin" size={29} />
                      <strong>Opening your studio…</strong>
                      <span>A little space for your next big idea.</span>
                    </div>
                  ) : !project.clips.length ? (
                    <div className="empty-preview">
                      <span>
                        <Clapperboard size={34} />
                      </span>
                      <h1>Your story starts here.</h1>
                      <p>A clip. An idea. A little possibility.</p>
                      <button className="primary-button" onClick={openImport}>
                        <Plus size={16} />
                        Import your media
                      </button>
                      <button className="text-button" onClick={() => setModal('demo')}>
                        Or take the demo for a spin <ArrowUpRight size={13} />
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
              <div className="preview-controls">
                <div className="preview-volume">
                  <IconButton
                    label={muted ? 'Unmute preview (M)' : 'Mute preview (M)'}
                    onClick={() => setMuted((m) => !m)}
                  >
                    {muted ? <VolumeX size={17} /> : <Volume2 size={17} />}
                  </IconButton>
                  <span>Preview</span>
                </div>
                <div className="playback-controls">
                  <IconButton
                    label="Previous clip"
                    disabled={!total}
                    onClick={() => {
                      const previous = [...segments(project)]
                        .reverse()
                        .find((s) => s.start < time - 0.1);
                      seek(previous?.start ?? 0);
                    }}
                  >
                    <SkipBack size={16} />
                  </IconButton>
                  <button
                    className="play-button"
                    aria-label={playing ? 'Pause preview' : 'Play preview'}
                    disabled={!ready || !total}
                    onClick={togglePlay}
                  >
                    {playing ? (
                      <Pause size={18} fill="currentColor" />
                    ) : (
                      <Play size={18} fill="currentColor" />
                    )}
                  </button>
                  <IconButton
                    label="Next clip"
                    disabled={!total}
                    onClick={() =>
                      seek(segments(project).find((s) => s.start > time + 0.1)?.start ?? total)
                    }
                  >
                    <SkipForward size={16} />
                  </IconButton>
                  <div className="preview-time">
                    <span data-testid="playhead-time">{formatTime(time, true)}</span>
                    <b>/</b>
                    <span>{formatTime(total, true)}</span>
                  </div>
                </div>
                <IconButton label="Fullscreen preview" onClick={fullScreen}>
                  <Maximize size={16} />
                </IconButton>
              </div>
              <div className="preview-footnote">
                <span className="tiny-status-dot" />
                {isDemo
                  ? 'A small escape. A whole lot of possibility.'
                  : `Local preview · ${dims.width} × ${dims.height} · Original files untouched`}
                <span>{project.fps} FPS</span>
              </div>
            </section>
          </div>
          <Timeline
            project={project}
            assets={assets}
            time={time}
            selection={selection}
            onSeek={seek}
            onSelect={select}
            onImport={openImport}
            onSplit={split}
            onDuplicate={duplicate}
            onDelete={remove}
            undo={history.undo}
            redo={history.redo}
            canUndo={history.canUndo}
            canRedo={history.canRedo}
            set={set}
            endMerge={endMerge}
          />
        </main>
        <Inspector
          project={project}
          assets={assets}
          selection={selection}
          open={inspectorOpen}
          onClose={() => setInspectorOpen(false)}
          set={set}
          endMerge={endMerge}
        />
      </div>
      <footer className="status-bar">
        <span>
          <LockKeyhole size={11} />
          Your creativity stays on your device.
          {isDemo && (
            <span className="demo-credit">
              Demo: animated AI-generated still & synthesized audio
            </span>
          )}
        </span>
        <span>
          <Cpu size={12} />
          {caps?.webCodecs ? 'WebCodecs engine' : 'Checking browser capabilities'}
          <i />
          {caps?.lowMemory ? 'Memory-friendly mode' : 'Local processing'}
        </span>
      </footer>
      {storageError && (
        <div className="storage-warning" role="alert">
          <HardDrive size={16} />
          <p>{storageError}</p>
          <button onClick={downloadProject}>Download backup</button>
        </div>
      )}
      {toast && (
        <div
          className={`toast ${toast.error ? 'toast-error' : ''}`}
          role={toast.error ? 'alert' : 'status'}
        >
          {toast.error ? <CircleHelp size={17} /> : <Check size={17} />}
          <span>{toast.message}</span>
          <IconButton label="Dismiss notification" onClick={() => setToast(null)}>
            <X size={15} />
          </IconButton>
        </div>
      )}
      {modal === 'export' && (
        <ExportModal
          project={project}
          assets={assets}
          capabilities={caps}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'help' && <HelpModal onClose={() => setModal(null)} />}
      {modal === 'rename' && (
        <Modal
          title="Give your story a name."
          eyebrow="THE LITTLE DETAILS"
          onClose={() => setModal(null)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const name = newName.trim();
              if (name) {
                set((p) => ({ ...p, name }));
                setModal(null);
              }
            }}
          >
            <label className="select-field">
              Project name
              <input
                aria-label="Project name"
                autoFocus
                maxLength={120}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
            </label>
            <button
              className="primary-button export-start"
              type="submit"
              disabled={!newName.trim()}
            >
              Save name <Check size={16} />
            </button>
          </form>
        </Modal>
      )}
      {(modal === 'new' || modal === 'demo') && (
        <Modal
          title={modal === 'new' ? 'A fresh start.' : 'A little creative escape.'}
          eyebrow={modal === 'new' ? 'NEW PROJECT' : 'EXPLORE THE DEMO'}
          onClose={() => setModal(null)}
        >
          <p className="modal-intro">
            {modal === 'new'
              ? 'Start a new story in this browser workspace.'
              : 'Open a 12-second sample project with editable clips, text and a soundtrack. Demo footage is an animated AI-generated photograph, not camera footage.'}
          </p>
          <div className="privacy-callout">
            <HardDrive size={23} />
            <p>
              This replaces the current workspace. Download your project backup first if you want to
              return to it. Keep your original media files, too.
            </p>
          </div>
          <button className="wide-button" onClick={downloadProject}>
            <ArrowDownToLine size={16} />
            Download current project backup
          </button>
          <button
            className="primary-button export-start"
            onClick={() => {
              void resetWorkspace(modal === 'demo');
            }}
          >
            {modal === 'new' ? 'Create new project' : 'Open demo project'}
            <ArrowUpRight size={17} />
          </button>
        </Modal>
      )}
    </div>
  );
}
function HelpModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal
      title="A little space to create."
      eyebrow="FRAME · AI VIDEO STUDIO"
      onClose={onClose}
      wide
    >
      <p className="modal-intro">
        A real, local-first editor. Your footage never has to leave your browser.
      </p>
      <div className="help-grid">
        <section>
          <h3>
            <Keyboard size={17} /> The shortcuts
          </h3>
          {[
            ['Play / pause', 'Space'],
            ['Split at playhead', 'S'],
            ['Delete selected layer', 'Delete'],
            ['Undo / redo', 'Ctrl ⌘ + Z / ⇧ Z'],
            ['Previous / next frame', '← / →'],
            ['Jump one second', '⇧ + ← / →'],
            ['Mute preview', 'M'],
            ['Import media', 'Ctrl ⌘ + O'],
            ['Find media', 'Ctrl ⌘ + K'],
            ['Download project file', 'Ctrl ⌘ + ⇧ + S'],
          ].map(([label, key]) => (
            <div className="shortcut" key={label}>
              <span>{label}</span>
              <kbd>{key}</kbd>
            </div>
          ))}
        </section>
        <section>
          <h3>
            <ShieldCheck size={17} /> The honest details
          </h3>
          <p>
            All import, decoding, scene analysis, compositing and rendering happens on your device.
            There is no media upload endpoint, analytics service, or cloud AI API.
          </p>
          <p>
            Native WebCodecs handles video. A small, local AAC-only WebAssembly encoder is loaded
            when native AAC encoding is unavailable.
          </p>
          <p>
            Use current Chrome or Edge for export. MP4 availability depends on your device’s H.264
            encoder. 720p at 24 fps is recommended for 4 GB devices; physical Android certification
            is not claimed.
          </p>
          <p>
            Auto-save lives in this browser’s IndexedDB. Clearing site data deletes it. A project
            JSON backup contains edits, not the source media.
          </p>
          <p>
            “AI Video Studio” is the project name. This build does not include generative video,
            speech transcription, or background removal. Scene detection is a histogram-based
            helper.
          </p>
          <a href="/THIRD_PARTY_NOTICES.txt" target="_blank" rel="noreferrer">
            Open-source acknowledgments <ArrowUpRight size={12} />
          </a>
        </section>
      </div>
      <div className="help-footer">
        <CloudOff size={17} />
        <span>No uploads. No watermarks. No pretending.</span>
        <span>Made for the stories only you can tell.</span>
      </div>
    </Modal>
  );
}
