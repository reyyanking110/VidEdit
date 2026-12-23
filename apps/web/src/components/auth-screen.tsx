'use client';
import { ArrowRight, Check, LockKeyhole, RotateCw, Upload } from 'lucide-react';
import { useState } from 'react';
import { api, errorMessage, setCsrf } from '@/lib/api';
import type { User } from '@/lib/types';
import { Brand, Spinner } from './ui';

export function AuthScreen({
  allowRegistration,
  connected,
  serviceError,
  refresh,
  onAuth,
}: {
  allowRegistration: boolean;
  connected: boolean;
  serviceError: string;
  refresh: () => void;
  onAuth: (user: User) => void;
}) {
  const [register, setRegister] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await api<{ user: User; csrf_token: string }>(
        `/auth/${register ? 'register' : 'login'}`,
        'POST',
        { email, password },
      );
      setCsrf(response.csrf_token);
      onAuth(response.user);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="auth-shell">
      <header className="auth-header">
        <Brand />
        <span className="eyebrow desktop-only">THOUGHTFUL, AUTOMATIC POST-PRODUCTION</span>
        <span className="private-label">
          <LockKeyhole size={13} /> Private by design
        </span>
      </header>
      <main className="auth-main">
        <section className="auth-story">
          <span className="eyebrow accent">LESS EDITING. MORE CREATING.</span>
          <h1>
            Your footage.
            <br />
            Its full potential.
          </h1>
          <p className="story-lead">
            Understand what you shot. Choose what gets better. Leave the processing to your studio.
          </p>
          <div className="story-steps">
            <div>
              <span>01</span>
              <p>
                <strong>Bring the raw footage.</strong>One clip or an entire shoot.
              </p>
            </div>
            <div>
              <span>02</span>
              <p>
                <strong>You make the choices.</strong>Evidence-led suggestions. Nothing applied
                silently.
              </p>
            </div>
            <div>
              <span>03</span>
              <p>
                <strong>Come back to the finished work.</strong>Compare, preview, and download.
              </p>
            </div>
          </div>
          <div className="story-foot">
            <Upload size={15} />
            <span>Cloud processing. No heavy rendering on your phone.</span>
          </div>
        </section>
        <section className="auth-card" aria-labelledby="auth-title">
          <div className="auth-card-top">
            <span className="eyebrow">YOUR CREATIVE SPACE</span>
            <span className="card-mark">
              <Check size={19} />
            </span>
          </div>
          <h2 id="auth-title">{register ? 'Make yourself at home.' : 'Back to your studio.'}</h2>
          <p>
            {register
              ? 'Create an account for your private projects.'
              : 'Sign in to pick up where you left off.'}
          </p>
          {!connected && (
            <div role="status" className="notice warning">
              <strong>Processing service not connected</strong>
              <p>
                {serviceError ||
                  'This deployment needs a configured FastAPI backend, database, storage and workers. Uploads and AI results are never simulated.'}
              </p>
              <button className="text-button" onClick={refresh}>
                <RotateCw size={14} /> Check connection
              </button>
            </div>
          )}
          <form onSubmit={submit}>
            <label className="field">
              Email address
              <input
                type="email"
                autoComplete="email"
                required
                maxLength={254}
                placeholder="you@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
            <label className="field">
              Password
              <input
                type="password"
                autoComplete={register ? 'new-password' : 'current-password'}
                required
                minLength={12}
                maxLength={128}
                placeholder={register ? 'At least 12 characters' : 'Your password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
            {error && (
              <p role="alert" className="form-error">
                {error}
              </p>
            )}
            <button className="button primary full" disabled={busy || !connected}>
              {busy ? (
                <Spinner />
              ) : (
                <>
                  {register ? 'Create your studio' : 'Enter your studio'}
                  <ArrowRight size={17} />
                </>
              )}
            </button>
          </form>
          {allowRegistration ? (
            <p className="auth-switch">
              {register ? 'Already have an account?' : 'New here?'}{' '}
              <button
                className="text-button"
                onClick={() => {
                  setRegister(!register);
                  setError('');
                }}
              >
                {register ? 'Sign in' : 'Create an account'}
              </button>
            </p>
          ) : (
            <p className="auth-switch">Accounts are created by this installation’s operator.</p>
          )}
          <p className="auth-privacy">
            <LockKeyhole size={12} /> Private uploads. Expiring downloads. No paid AI APIs.
          </p>
        </section>
      </main>
      <footer className="auth-footer">
        <span>Built for the footage worth keeping.</span>
        <span>Model availability depends on your installation. Unavailable tools stay off.</span>
      </footer>
    </div>
  );
}
