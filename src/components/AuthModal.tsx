import React, { useState } from 'react';
import { X, Loader2, ShieldCheck } from 'lucide-react';
import { signInWithGoogle } from '../lib/firebase.ts';
import { apiFetch, setSessionToken, ApiError } from '../lib/api.ts';
import type { AuthUser } from './types.ts';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (user: AuthUser) => void;
}

export function AuthModal({ open, onClose, onAuthenticated }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const endpoint = mode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
      const body =
        mode === 'signup'
          ? { name: name.trim(), email: email.trim(), password }
          : { email: email.trim(), password };
      const res = await apiFetch<{ token: string; user: AuthUser }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setSessionToken(res.token);
      onAuthenticated(res.user);
      setPassword('');
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Authentication failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setGoogleBusy(true);
    try {
      const cred = await signInWithGoogle();
      const idToken = await cred.user.getIdToken();
      // Ensure memory JWT is cleared so Firebase ID token drives subsequent requests cleanly.
      setSessionToken(null);
      const res = await apiFetch<{ user: AuthUser }>('/api/auth/firebase-sync', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      onAuthenticated(res.user);
      onClose();
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (code === 'auth/popup-closed-by-user') {
        setError('Google sign-in window closed before finishing (auth/popup-closed-by-user).');
      } else if (code === 'auth/popup-blocked') {
        setError('Popup blocked by browser or preview iframe (auth/popup-blocked). Allow popups or open the app in a new tab.');
      } else if (code === 'auth/unauthorized-domain') {
        setError(
          `Domain "${window.location.hostname}" is not authorized in Firebase Console > Authentication > Authorized domains (${code}).`,
        );
      } else if (code === 'auth/operation-not-supported-in-this-environment') {
        setError('Google popup sign-in is restricted in this embedded frame. Open the app in a new tab to sign in.');
      } else {
        const msg = err instanceof Error ? err.message : 'Google sign-in could not be completed.';
        setError(code ? `${msg} (${code})` : msg);
      }
    } finally {
      setGoogleBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="kb-surface relative w-full max-w-md rounded-2xl p-6 shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sign in dialog"
          className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-lg text-[#A9B7C7] transition-colors hover:bg-white/5 hover:text-[#F7FAFC]"
        >
          <X className="h-5 w-5" />
        </button>

        <h2 id="auth-modal-title" className="font-display text-3xl font-bold tracking-tight text-[#F7FAFC]">
          {mode === 'login' ? 'Sign in to Krikbuzz Live' : 'Create your fan account'}
        </h2>
        <p className="mt-1 text-sm text-[#A9B7C7]">
          Lock over predictions, climb the live leaderboard, and join moderated fan chat.
        </p>

        <div className="mt-5 grid grid-cols-2 gap-1 rounded-lg bg-[#071426] p-1">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`min-h-[40px] rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
              mode === 'login' ? 'bg-[#122438] text-[#F7FAFC]' : 'text-[#A9B7C7] hover:text-[#F7FAFC]'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setError(null);
            }}
            className={`min-h-[40px] rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
              mode === 'signup' ? 'bg-[#122438] text-[#F7FAFC]' : 'text-[#A9B7C7] hover:text-[#F7FAFC]'
            }`}
          >
            Create Account
          </button>
        </div>

        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={googleBusy || busy}
          className="mt-5 flex min-h-[46px] w-full items-center justify-center gap-3 rounded-xl bg-[#F7FAFC] px-4 py-2.5 text-sm font-semibold text-[#071426] transition-transform hover:bg-white active:scale-[0.99] disabled:opacity-60"
        >
          {googleBusy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
              <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
              <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
              <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
              <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
            </svg>
          )}
          Continue with Google
        </button>

        <div className="my-5 flex items-center gap-3 text-xs text-[#A9B7C7]">
          <div className="h-px flex-1 bg-white/10" />
          <span>or with email</span>
          <div className="h-px flex-1 bg-white/10" />
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === 'signup' && (
            <div>
              <label htmlFor="auth-name" className="block text-xs font-medium text-[#A9B7C7]">
                Full name
              </label>
              <input
                id="auth-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Priya Sharma"
                className="mt-1.5 w-full rounded-xl border border-white/15 bg-[#071426] px-3.5 py-2.5 text-sm text-[#F7FAFC] placeholder-[#A9B7C7]/50 focus:border-[#B7F34A] focus:outline-none"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-xs font-medium text-[#A9B7C7]">
              Email address
            </label>
            <input
              id="auth-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="fan@example.com"
              className="mt-1.5 w-full rounded-xl border border-white/15 bg-[#071426] px-3.5 py-2.5 text-sm text-[#F7FAFC] placeholder-[#A9B7C7]/50 focus:border-[#B7F34A] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-xs font-medium text-[#A9B7C7]">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={mode === 'signup' ? 6 : 1}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === 'signup' ? 'At least 6 characters' : 'Your password'}
              className="mt-1.5 w-full rounded-xl border border-white/15 bg-[#071426] px-3.5 py-2.5 text-sm text-[#F7FAFC] placeholder-[#A9B7C7]/50 focus:border-[#B7F34A] focus:outline-none"
            />
          </div>

          {error && (
            <div role="alert" className="space-y-2 rounded-xl border border-[#FF4757]/40 bg-[#FF4757]/10 px-3.5 py-2.5 text-xs text-[#FF8590]">
              <p>{error}</p>
              {window.self !== window.top && (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block font-semibold text-[#B7F34A] underline underline-offset-2"
                >
                  Open Krikbuzz Live in a new tab
                </a>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={busy || googleBusy}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#B7F34A] px-4 py-2.5 text-sm font-bold text-[#071426] transition-transform hover:brightness-105 active:scale-[0.99] disabled:opacity-60"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {mode === 'login' ? 'Sign In' : 'Create Account'}
          </button>
        </form>

        <p className="mt-4 flex items-center justify-center gap-1.5 text-center text-[11px] text-[#A9B7C7]">
          <ShieldCheck className="h-3.5 w-3.5 text-[#16C7B7]" aria-hidden="true" />
          Passwords hashed server-side; roles verified from database.
        </p>
      </div>
    </div>
  );
}
