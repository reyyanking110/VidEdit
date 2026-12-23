'use client';
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  CircleHelp,
  Cloud,
  Film,
  Folder,
  LogOut,
  MoreHorizontal,
  Plus,
  ScanLine,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, errorMessage, setCsrf } from '@/lib/api';
import {
  isActive,
  timestamp,
  type Asset,
  type Capabilities,
  type Job,
  type Plan,
  type Profile,
  type Project,
  type ProjectSummary,
  type User,
} from '@/lib/types';
import { AnalysisPanel } from './analysis-panel';
import { AuthScreen } from './auth-screen';
import { ClipsPanel } from './clips-panel';
import { EnhancementPanel } from './enhancement-panel';
import { ResultsPanel, SourcePreview } from './media';
import { Brand, Modal, Spinner } from './ui';
import { useUploads } from './use-uploads';

type Tab = 'clips' | 'analysis' | 'enhance' | 'results';
const tabs: { id: Tab; label: string; icon: typeof Film }[] = [
  { id: 'clips', label: 'Source clips', icon: Film },
  { id: 'analysis', label: 'Intelligence', icon: ScanLine },
  { id: 'enhance', label: 'Enhancements', icon: SlidersHorizontal },
  { id: 'results', label: 'Your results', icon: ArrowDownToLine },
];

export function Studio() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [connected, setConnected] = useState(true);
  const [serviceError, setServiceError] = useState('');
  const [allowRegistration, setAllowRegistration] = useState(false);
  const connection = useCallback(async () => {
    try {
      const status = await api<{ allow_registration: boolean }>('/health');
      setAllowRegistration(status.allow_registration === true);
      setConnected(true);
      setServiceError('');
    } catch (error) {
      setConnected(false);
      setServiceError(errorMessage(error));
    }
  }, []);
  useEffect(() => {
    void connection();
  }, [connection]);
  useEffect(() => {
    let alive = true;
    api<{ user: User; csrf_token: string }>('/auth/me')
      .then((response) => {
        if (alive) {
          setCsrf(response.csrf_token);
          setUser(response.user);
        }
      })
      .catch((error) => {
        if (alive && (!(error instanceof ApiError) || error.status !== 401)) {
          setConnected(false);
          setServiceError(errorMessage(error));
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (
      process.env.NODE_ENV === 'production' &&
      'serviceWorker' in navigator &&
      window.isSecureContext
    )
      navigator.serviceWorker.register('/sw.js').catch(() => {});
  }, []);
  if (loading)
    return (
      <main className="boot-screen">
        <Brand />
        <Spinner />
        <p>Opening your private studio…</p>
      </main>
    );
  if (!user)
    return (
      <AuthScreen
        allowRegistration={allowRegistration}
        connected={connected}
        serviceError={serviceError}
        refresh={connection}
        onAuth={setUser}
      />
    );
  return (
    <Workspace
      key={user.id}
      user={user}
      logout={() => {
        setCsrf('');
        setUser(null);
      }}
    />
  );
}

function Workspace({ user, logout }: { user: User; logout: () => void }) {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectId, setProjectId] = useState('');
  const [project, setProject] = useState<Project | null>(null);
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [dirty, setDirty] = useState(false);
  const profileProject = useRef('');
  const [tab, setTab] = useState<Tab>('clips');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [newProject, setNewProject] = useState(false);
  const [projectName, setProjectName] = useState('');
  const [help, setHelp] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [removeAsset, setRemoveAsset] = useState<Asset | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [preview, setPreview] = useState<{ asset: Asset; time?: number } | null>(null);
  const [online, setOnline] = useState(true);
  const selectedId = useRef('');
  selectedId.current = projectId;
  const fetching = useRef(false);
  const refreshRef = useRef<() => void>(() => {});
  const uploads = useUploads(user.id, () => refreshRef.current());
  const loadingProject = !!projectId && (!project || project.id !== projectId);
  const loadProjects = useCallback(async () => {
    const list = await api<ProjectSummary[]>('/projects');
    setProjects(list);
    return list;
  }, []);
  const loadProject = useCallback(async (id: string) => {
    const response = await api<Project>(`/projects/${id}`);
    if (selectedId.current !== id) return;
    setProject(response);
    if (profileProject.current !== id) {
      profileProject.current = id;
      setProfile(response.profile);
      setDirty(false);
    }
  }, []);
  const refresh = useCallback(() => {
    const id = selectedId.current;
    if (id && !fetching.current) {
      fetching.current = true;
      loadProject(id)
        .catch((error) => {
          setError(errorMessage(error));
        })
        .finally(() => {
          fetching.current = false;
        });
    }
  }, [loadProject]);
  refreshRef.current = refresh;
  useEffect(() => {
    let alive = true;
    loadProjects()
      .then((list) => {
        if (!alive) return;
        let previous = '';
        try {
          previous = localStorage.getItem(`studio-project:${user.id}`) || '';
        } catch {}
        setProjectId(list.some((item) => item.id === previous) ? previous : list[0]?.id || '');
      })
      .catch((error) => setError(errorMessage(error)));
    return () => {
      alive = false;
    };
  }, [loadProjects, user.id]);
  useEffect(() => {
    if (!projectId) {
      setProject(null);
      return;
    }
    setTab('clips');
    setError('');
    loadProject(projectId).catch((error) => setError(errorMessage(error)));
    try {
      localStorage.setItem(`studio-project:${user.id}`, projectId);
    } catch {}
  }, [projectId, user.id, loadProject]);
  const active = project?.jobs.filter(isActive) || [];
  const uploading = uploads.tasks.some(
    (task) => task.state === 'uploading' || task.state === 'waiting',
  );
  useEffect(() => {
    if (!projectId) return;
    const interval = setInterval(refresh, active.length || uploading ? 1200 : 8000);
    return () => clearInterval(interval);
  }, [projectId, active.length, uploading, refresh]);
  useEffect(() => {
    let alive = true;
    const update = () =>
      api<Capabilities>('/capabilities')
        .then((response) => {
          if (alive) setCapabilities(response);
        })
        .catch((error) => {
          if (alive) setError(errorMessage(error));
        });
    update();
    const interval = setInterval(update, 30_000);
    return () => {
      alive = false;
      clearInterval(interval);
    };
  }, []);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  useEffect(() => {
    function warn(event: BeforeUnloadEvent) {
      if (dirty) event.preventDefault();
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  async function action(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) logout();
      else setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  function changeProfile(value: Profile) {
    setProfile(value);
    setDirty(true);
    setPlan(null);
  }
  async function create(event: React.FormEvent) {
    event.preventDefault();
    await action(async () => {
      const response = await api<ProjectSummary>('/projects', 'POST', { name: projectName.trim() });
      await loadProjects();
      setProjectId(response.id);
      setNewProject(false);
      setProjectName('');
    });
  }
  function addFiles(files: File[], kind: 'video' | 'music' = 'video') {
    if (!projectId || !capabilities) return;
    if (!online) {
      setError(
        'You’re offline. Reconnect before starting a new upload. Existing completed parts are retained.',
      );
      return;
    }
    const pending = uploads.tasks.filter(
      (task) =>
        task.projectId === projectId &&
        task.state !== 'complete' &&
        !project?.assets.some(
          (asset) => asset.name === task.file.name && asset.size === task.file.size,
        ),
    ).length;
    if (files.length + (project?.assets.length || 0) + pending > capabilities.limits.max_clips) {
      setError(
        `This project can hold up to ${capabilities.limits.max_clips} media sources. Choose a smaller batch.`,
      );
      return;
    }
    if (files.some((file) => file.size > capabilities.limits.max_file_bytes || !file.size)) {
      setError(
        'A selected file is empty or exceeds this installation’s file-size limit. No new uploads were started.',
      );
      return;
    }
    if (
      files.some(
        (file) =>
          !(
            kind === 'video' ? /\.(mp4|mov|webm|mkv|m4v|avi)$/i : /\.(wav|mp3|m4a|aac|ogg|flac)$/i
          ).test(file.name),
      )
    ) {
      setError(
        'Choose supported video or audio files. The worker will also validate their real contents.',
      );
      return;
    }
    uploads.add(files, projectId, kind);
  }
  async function analyze() {
    await action(async () => {
      await api(`/projects/${projectId}/analysis`, 'POST');
      setTab('analysis');
      await loadProject(projectId);
    });
  }
  async function review() {
    if (!profile) return;
    await action(async () => {
      await api(`/projects/${projectId}/settings`, 'PUT', profile);
      setDirty(false);
      setPlan(await api<Plan>(`/projects/${projectId}/plan`, 'POST', profile));
    });
  }
  async function start() {
    if (!profile || !plan) return;
    await action(async () => {
      await api(`/projects/${projectId}/jobs`, 'POST', profile);
      setPlan(null);
      setTab('results');
      await loadProject(projectId);
    });
  }
  async function cancel(id: string) {
    await action(async () => {
      await api(`/jobs/${id}/cancel`, 'POST');
      await loadProject(projectId);
    });
  }
  async function retry(id: string) {
    await action(async () => {
      await api(`/jobs/${id}/retry`, 'POST');
      await loadProject(projectId);
    });
  }
  const videos = project?.assets.filter((asset) => asset.kind === 'video') || [];
  const ready = videos.length > 0 && videos.every((asset) => asset.state === 'ready');
  const analyzed = videos.length > 0 && videos.every((asset) => project?.analyses[asset.id]);
  const selectedCount = profile ? Object.values(profile.operations).filter(Boolean).length : 0;
  const latestFailure = project?.jobs.find((job) => job.state === 'failed');
  const currentUploads = uploads.tasks.filter((task) => task.projectId === projectId);

  return (
    <div className="studio-shell">
      <header className="studio-header">
        <a href="/" className="brand-link" aria-label="Video Studio home">
          <Brand />
        </a>
        <div className="header-center">
          <span className="eyebrow">YOUR PRIVATE WORKSPACE</span>
        </div>
        <div className="header-actions">
          <span className={`worker-status ${capabilities?.worker_online ? 'online' : ''}`}>
            <span />
            {!online
              ? 'Offline'
              : capabilities?.worker_online
                ? 'Processing service ready'
                : 'Workers offline'}
          </span>
          <button
            className="icon-button"
            aria-label="Studio information"
            onClick={() => setHelp(true)}
          >
            <CircleHelp size={19} strokeWidth={1.5} />
          </button>
          <button
            className="icon-button"
            aria-label="Sign out"
            onClick={() =>
              action(async () => {
                await api('/auth/logout', 'POST');
                logout();
              })
            }
          >
            <LogOut size={18} strokeWidth={1.5} />
          </button>
        </div>
      </header>
      <div className="workspace-layout">
        <aside className="project-sidebar">
          <div className="sidebar-heading">
            <span className="eyebrow">YOUR PROJECTS</span>
            <button
              className="icon-button"
              aria-label="New project"
              onClick={() => {
                setNewProject(true);
                setProjectName('');
              }}
            >
              <Plus size={17} />
            </button>
          </div>
          <nav aria-label="Projects">
            {projects.map((item) => (
              <button
                key={item.id}
                className={`project-nav ${item.id === projectId ? 'selected' : ''}`}
                aria-current={item.id === projectId ? 'page' : undefined}
                onClick={() => setProjectId(item.id)}
              >
                <Folder size={16} strokeWidth={1.4} />
                <span>{item.name}</span>
                {item.id === projectId && <span className="project-selected-dot" />}
              </button>
            ))}
            {!projects.length && (
              <p className="sidebar-empty">
                A clean slate.
                <br />
                Your next project starts here.
              </p>
            )}
          </nav>
          <div className="sidebar-bottom">
            <ShieldCheck size={18} strokeWidth={1.3} />
            <p>
              Made to be yours.<span>Private files. Explicit choices.</span>
            </p>
            <button className="text-button" onClick={() => setHelp(true)}>
              Storage & privacy
              <ArrowRight size={12} />
            </button>
          </div>
        </aside>
        <main className="workspace-main">
          <div className="mobile-project-bar">
            <select
              aria-label="Current project"
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
            >
              <option value="" disabled>
                Choose a project
              </option>
              {projects.map((item) => (
                <option value={item.id} key={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            <button
              className="icon-button"
              aria-label="Create a new project"
              onClick={() => {
                setNewProject(true);
                setProjectName('');
              }}
            >
              <Plus size={18} />
            </button>
          </div>
          {error && (
            <div role="alert" className="error-banner">
              <span>{error}</span>
              <button
                className="icon-button"
                aria-label="Dismiss error"
                onClick={() => setError('')}
              >
                <X size={16} />
              </button>
            </div>
          )}
          {!online && (
            <div className="notice warning">
              <Cloud size={16} />
              <div>
                <strong>You’re offline.</strong>
                <p>
                  Server jobs may continue. Reconnect to refresh progress, preview or resume
                  uploads.
                </p>
              </div>
            </div>
          )}
          {!projectId ? (
            <section className="welcome">
              <span className="eyebrow accent">A LITTLE LESS WORK. A LOT MORE POSSIBILITY.</span>
              <h1>
                Make room for
                <br />
                your next story.
              </h1>
              <p>
                Bring your raw clips into a project. Your studio will take a closer look, then help
                you finish them—your way.
              </p>
              <button
                className="button primary"
                onClick={() => {
                  setNewProject(true);
                  setProjectName('');
                }}
              >
                <Plus size={17} />
                Start a project
              </button>
              <div className="welcome-foot">
                <Film size={17} />
                <span>
                  A single moment or a whole shoot. Up to {capabilities?.limits.max_clips || '50'}{' '}
                  clips per project.
                </span>
              </div>
            </section>
          ) : loadingProject || !capabilities || !profile ? (
            <div className="workspace-loading">
              <Spinner />
              <p>Opening project…</p>
            </div>
          ) : (
            project && (
              <>
                <section className="project-header">
                  <div>
                    <div className="project-breadcrumb">
                      <span>WORKSPACE</span>
                      <span>/</span>
                      <span>
                        PROJECT{' '}
                        {String(projects.findIndex((item) => item.id === project.id) + 1).padStart(
                          2,
                          '0',
                        )}
                      </span>
                    </div>
                    <h1>
                      {project.name}
                      <details className="project-menu">
                        <summary aria-label="Project options">
                          <MoreHorizontal size={23} />
                        </summary>
                        <div>
                          <button
                            onClick={() => {
                              setProjectName(project.name);
                              setRenaming(true);
                            }}
                          >
                            Rename project
                          </button>
                          <button onClick={() => setDeleting(true)}>
                            <Trash2 size={14} />
                            Delete project
                          </button>
                        </div>
                      </details>
                    </h1>
                    <p>
                      {videos.length
                        ? `${videos.length} source clip${videos.length === 1 ? '' : 's'} · ${timestamp(videos.reduce((total, asset) => total + (asset.metadata.duration || 0), 0))} of footage`
                        : 'A clean canvas for your raw footage.'}
                    </p>
                  </div>
                  <div className="project-header-action">
                    {tab === 'clips' && (
                      <button
                        className="button primary"
                        disabled={busy || !ready || active.length > 0 || uploading}
                        onClick={analyze}
                      >
                        {busy ? <Spinner /> : <ScanLine size={16} />}
                        {analyzed ? 'Analyze again' : 'Analyze footage'}
                        <ArrowRight size={15} />
                      </button>
                    )}
                    {tab === 'analysis' && analyzed && (
                      <button className="button primary" onClick={() => setTab('enhance')}>
                        <SlidersHorizontal size={16} />
                        Choose improvements
                      </button>
                    )}
                    {tab === 'results' && project.outputs.length > 0 && (
                      <button className="button secondary" onClick={() => setTab('enhance')}>
                        Adjust & process again
                        <ArrowRight size={15} />
                      </button>
                    )}
                  </div>
                </section>
                <nav className="workflow-tabs" aria-label="Project workflow">
                  {tabs.map((item, index) => (
                    <button
                      key={item.id}
                      className={tab === item.id ? 'active' : ''}
                      aria-current={tab === item.id ? 'step' : undefined}
                      onClick={() => setTab(item.id)}
                    >
                      <span className="tab-number">0{index + 1}</span>
                      <item.icon size={15} />
                      <span>{item.label}</span>
                      {item.id === 'enhance' && selectedCount > 0 && (
                        <span className="tab-count">{selectedCount}</span>
                      )}
                      {item.id === 'results' && project.outputs.length > 0 && (
                        <span className="tab-count">{project.outputs.length}</span>
                      )}
                    </button>
                  ))}
                </nav>
                {active.length > 0 && (
                  <div className="job-stack" aria-live="polite">
                    {active.slice(0, 2).map((job) => (
                      <JobCard
                        key={job.id}
                        job={job}
                        cancel={() => cancel(job.id)}
                        disabled={busy}
                      />
                    ))}
                    {active.length > 2 && (
                      <p className="fine-print">
                        {active.length - 2} more sources are queued for validation. The worker
                        processes one task at a time.
                      </p>
                    )}
                    {!capabilities.worker_online && (
                      <p className="fine-print">
                        No worker heartbeat is currently available. Saved jobs wait in the queue;
                        they are not being shown as actively processing.
                      </p>
                    )}
                  </div>
                )}
                {latestFailure && !active.length && (
                  <div className="notice warning">
                    <div>
                      <strong>
                        {latestFailure.kind === 'ingest'
                          ? 'A source could not be validated.'
                          : 'Processing stopped safely.'}
                      </strong>
                      <p>{latestFailure.error}</p>
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() => retry(latestFailure.id)}
                      >
                        Retry saved job
                        <ArrowRight size={14} />
                      </button>
                    </div>
                  </div>
                )}
                {tab === 'clips' && (
                  <ClipsPanel
                    project={project}
                    capabilities={capabilities}
                    uploads={currentUploads}
                    addFiles={(files) => addFiles(files)}
                    preview={(asset) => setPreview({ asset })}
                    remove={setRemoveAsset}
                    pause={uploads.pause}
                    resume={uploads.resume}
                  />
                )}
                {tab === 'analysis' && (
                  <AnalysisPanel
                    project={project}
                    preview={(asset, time) => setPreview({ asset, time })}
                    goEnhance={() => setTab('enhance')}
                  />
                )}
                {tab === 'enhance' && (
                  <EnhancementPanel
                    project={project}
                    capabilities={capabilities}
                    profile={profile}
                    change={changeProfile}
                    review={review}
                    busy={busy || active.length > 0}
                    uploadMusic={(files) => addFiles(files, 'music')}
                    dirty={dirty}
                  />
                )}
                {tab === 'results' && <ResultsPanel outputs={project.outputs} onError={setError} />}
                <footer className="workspace-footer">
                  <span>
                    <ShieldCheck size={13} />
                    Private project ·{' '}
                    {capabilities.storage === 'local'
                      ? 'Private development disk'
                      : 'Private S3 storage'}
                  </span>
                  <span>
                    Scheduled deletion{' '}
                    {new Date(project.expires_at).toLocaleDateString(undefined, {
                      dateStyle: 'medium',
                    })}
                    <button className="text-button" onClick={() => setHelp(true)}>
                      Details
                      <ArrowRight size={11} />
                    </button>
                  </span>
                </footer>
              </>
            )
          )}
        </main>
      </div>
      {(newProject || renaming) && (
        <Modal
          error={error}
          title={renaming ? 'Rename your project' : 'A new beginning.'}
          close={() => {
            setNewProject(false);
            setRenaming(false);
          }}
        >
          <p className="modal-lead">
            {renaming
              ? 'Give this collection a name that feels right.'
              : 'Give your footage a place to come together.'}
          </p>
          <form
            onSubmit={
              renaming
                ? (event) => {
                    event.preventDefault();
                    action(async () => {
                      await api(`/projects/${projectId}`, 'PATCH', { name: projectName.trim() });
                      await Promise.all([loadProjects(), loadProject(projectId)]);
                      setRenaming(false);
                    });
                  }
                : create
            }
          >
            <label className="field">
              Project name
              <input
                autoFocus
                required
                maxLength={120}
                value={projectName}
                onChange={(event) => setProjectName(event.target.value)}
                placeholder="A weekend worth keeping"
              />
            </label>
            <button className="button primary full" disabled={busy || !projectName.trim()}>
              {busy ? (
                <Spinner />
              ) : (
                <>
                  {renaming ? 'Save name' : 'Create project'}
                  <ArrowRight size={16} />
                </>
              )}
            </button>
          </form>
        </Modal>
      )}
      {plan && (
        <Modal error={error} title="Your choices. The plan." close={() => setPlan(null)}>
          <p className="modal-lead">Nothing beyond these selected operations will be applied.</p>
          <div className="plan-summary">
            <span>
              {plan.assets.length} clip{plan.assets.length === 1 ? '' : 's'}
            </span>
            <span>{timestamp(plan.duration_seconds)} planned duration</span>
            <span>
              {profile?.mode === 'combined' ? 'One combined sequence' : 'Individual outputs'}
            </span>
          </div>
          <h3 className="small-heading">SELECTED IMPROVEMENTS</h3>
          {plan.selected_operations.length ? (
            <ul className="plan-operations">
              {plan.selected_operations.map((id) => (
                <li key={id}>
                  <Check size={14} />
                  {capabilities?.operations.find((operation) => operation.id === id)?.label || id}
                </li>
              ))}
            </ul>
          ) : (
            <p className="fine-print">
              No optional enhancements. This exports a format-normalized version only.
            </p>
          )}
          <p className="fine-print">{plan.export_note}</p>
          <details className="plan-tradeoffs">
            <summary>
              Review expected side effects
              <ChevronDown size={14} />
            </summary>
            <ul>
              {Array.from(new Set(plan.assets.flatMap((asset) => asset.warnings))).map((effect) => (
                <li key={effect}>{effect}</li>
              ))}
            </ul>
          </details>
          {profile?.operations.unwanted_section_removal ||
          profile?.operations.silent_section_removal ? (
            <details className="plan-tradeoffs">
              <summary>
                Exact retained source intervals
                <ChevronDown size={14} />
              </summary>
              {plan.assets.map((asset) => (
                <div key={asset.asset_id}>
                  <strong>{asset.name}</strong>
                  <p>
                    {asset.keep_ranges
                      .map(([start, end]) => `${start.toFixed(2)}s–${end.toFixed(2)}s`)
                      .join(', ')}
                  </p>
                </div>
              ))}
            </details>
          ) : null}
          <div className="notice subtle">
            <Cloud size={16} />
            <p>
              {capabilities?.worker_online
                ? 'Processing runs on the server. You can close this tab after the job is queued.'
                : 'Workers are currently offline. The job will be saved in the durable queue, not shown as running.'}
            </p>
          </div>
          <button className="button primary full" disabled={busy} onClick={start}>
            {busy ? (
              <Spinner />
            ) : (
              <>
                <Sparkles size={16} />
                {capabilities?.worker_online
                  ? 'Start automatic processing'
                  : 'Queue automatic processing'}
                <ArrowRight size={16} />
              </>
            )}
          </button>
          <button className="text-button modal-back" onClick={() => setPlan(null)}>
            <ArrowLeft size={14} />
            Back to my choices
          </button>
        </Modal>
      )}
      {preview && (
        <SourcePreview asset={preview.asset} start={preview.time} close={() => setPreview(null)} />
      )}
      {removeAsset && (
        <Modal error={error} title="Remove this source?" close={() => setRemoveAsset(null)}>
          <p className="modal-lead">{removeAsset.name}</p>
          <p className="fine-print">
            The uploaded original, previews and analysis will be deleted. Already completed outputs
            are retained until you delete them or the project expires. Active project jobs must
            finish or be cancelled first.
          </p>
          <button
            className="button danger full"
            disabled={busy}
            onClick={() =>
              action(async () => {
                await api(`/media/${removeAsset.id}`, 'DELETE');
                setRemoveAsset(null);
                await loadProject(projectId);
              })
            }
          >
            Remove source
            <Trash2 size={15} />
          </button>
        </Modal>
      )}
      {deleting && (
        <Modal error={error} title="Delete this project?" close={() => setDeleting(false)}>
          <p className="modal-lead">{project?.name}</p>
          <p className="fine-print">
            Access is revoked immediately. Active jobs are cancelled, and the original uploads,
            previews, analysis and outputs are permanently removed. Download anything you want to
            keep first.
          </p>
          <button
            className="button danger full"
            disabled={busy}
            onClick={() =>
              action(async () => {
                await api(`/projects/${projectId}`, 'DELETE');
                const list = await loadProjects();
                setProjectId(list[0]?.id || '');
                setDeleting(false);
              })
            }
          >
            Delete project permanently
            <Trash2 size={15} />
          </button>
        </Modal>
      )}
      {help && (
        <Modal title="Your studio, behind the scenes." close={() => setHelp(false)}>
          <div className="help-content">
            <section>
              <ShieldCheck size={19} />
              <h3>Private, not browser-only.</h3>
              <p>
                {capabilities?.privacy ||
                  'Media is sent to your configured service for private analysis and processing.'}{' '}
                Access is account-scoped. Downloads use expiring links; anyone you share a live link
                with can use it until it expires.
              </p>
            </section>
            <section>
              <Cloud size={19} />
              <h3>A clear retention policy.</h3>
              <p>
                Projects, source files and outputs expire after{' '}
                {capabilities?.limits.retention_days || 7} days. Incomplete uploads expire after 24
                hours. Access stops at expiry, and the scheduler removes the stored objects.
                Deleting a project revokes application access immediately. Previously issued S3
                links can work until their objects are removed or the links expire. This app does
                not configure your provider’s backups or object version history.
              </p>
            </section>
            <section>
              <ScanLine size={19} />
              <h3>Real work. Honest limits.</h3>
              <p>
                Measurements are not semantic understanding. Confidence estimates are uncalibrated;
                brief events can be missed between sampled frames. Unsupported tools are disabled
                rather than simulated.
              </p>
              {capabilities && (
                <div className="provider-list">
                  {Object.entries(capabilities.providers).map(([name, provider]) => (
                    <div key={name}>
                      <span className={`provider-dot ${provider.available ? 'available' : ''}`} />
                      <div>
                        <strong>{provider.model}</strong>
                        <span>
                          {provider.available
                            ? 'Configured locally; per-analysis results record actual inference.'
                            : provider.reason}{' '}
                          · {provider.license}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
            <p className="fine-print">
              {capabilities?.runtime === 'development'
                ? `This is a development installation using ${capabilities.storage === 'local' ? 'private local disk' : 'private S3-compatible storage'} and PostgreSQL/Redis/Celery. This status does not certify a production or GPU deployment.`
                : 'Installation operators configure and maintain storage, workers, retention scheduling and model assets.'}{' '}
              Android browser emulation is not a physical-device certification.
            </p>
            <span className="signed-in-as">Signed in as {user.email}</span>
          </div>
        </Modal>
      )}
    </div>
  );
}

function JobCard({ job, cancel, disabled }: { job: Job; cancel: () => void; disabled: boolean }) {
  return (
    <section className="job-card">
      <div className="job-card-head">
        <span className="job-icon">
          {job.state === 'running' ? <Spinner /> : <Cloud size={19} strokeWidth={1.3} />}
        </span>
        <div>
          <span className="eyebrow">
            {job.state === 'queued'
              ? 'SAVED IN THE QUEUE'
              : job.kind === 'analysis'
                ? 'UNDERSTANDING YOUR FOOTAGE'
                : job.kind === 'ingest'
                  ? 'PREPARING YOUR SOURCE'
                  : 'MAKING YOUR CHOICES REAL'}
          </span>
          <h3>{job.phase}</h3>
        </div>
        <span className="job-percent">
          {Math.floor(job.progress * 100)}
          <small>%</small>
        </span>
      </div>
      <div className="progress-track">
        <span style={{ width: `${job.progress * 100}%` }} />
      </div>
      <div className="job-card-foot">
        <span>
          {job.state === 'queued'
            ? 'Waiting for a worker, not a simulated countdown.'
            : 'Measured work completed · not a remaining-time estimate.'}
        </span>
        <button
          className="text-button"
          disabled={disabled || job.cancel_requested}
          onClick={cancel}
        >
          {job.cancel_requested ? 'Cancelling…' : 'Cancel job'}
        </button>
      </div>
      {job.steps.length > 0 && (
        <details className="job-steps">
          <summary>
            Processing steps
            <ChevronDown size={13} />
          </summary>
          {job.steps.map((step) => (
            <div key={step.key}>
              <span>
                {step.state === 'completed' ? <Check size={12} /> : <span className="step-dot" />}
                {step.key}
              </span>
              <span>{Math.floor(step.progress * 100)}%</span>
            </div>
          ))}
        </details>
      )}
    </section>
  );
}
