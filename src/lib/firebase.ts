import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';

export interface PublicFirebaseConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  storageBucket: string;
  messagingSenderId: string;
}

export type GoogleSignInOutcome =
  | { status: 'signed_in'; user: User }
  | { status: 'redirecting' };

export interface RedirectResultOutcome {
  user: User | null;
  error: { code: string; message: string } | null;
}

const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

let cachedAuth: Auth | null = null;
let initPromise: Promise<Auth | null> | null = null;

// CRITICAL: Never override authDomain with window.location.hostname.
// authDomain MUST remain the provisioned Firebase domain (e.g. <projectId>.firebaseapp.com).
async function fetchPublicFirebaseConfig(): Promise<PublicFirebaseConfig | null> {
  const res = await fetch('/api/firebase-config', { cache: 'no-store' });
  if (!res.ok) return null;
  const payload = (await res.json()) as {
    configured?: boolean;
    config?: Partial<PublicFirebaseConfig>;
  };
  const cfg = payload.config;
  if (!payload.configured || !cfg?.apiKey || !cfg.projectId || !cfg.authDomain) {
    return null;
  }
  return {
    projectId: cfg.projectId,
    authDomain: cfg.authDomain,
    apiKey: cfg.apiKey,
    appId: cfg.appId || '',
    storageBucket: cfg.storageBucket || '',
    messagingSenderId: cfg.messagingSenderId || '',
  };
}

export function initFirebaseAuth(): Promise<Auth | null> {
  if (cachedAuth) return Promise.resolve(cachedAuth);
  if (!initPromise) {
    initPromise = fetchPublicFirebaseConfig()
      .then((cfg) => {
        if (!cfg) {
          initPromise = null;
          return null;
        }
        const app = getApps().length ? getApp() : initializeApp(cfg);
        cachedAuth = getAuth(app);
        return cachedAuth;
      })
      .catch(() => {
        initPromise = null;
        return null;
      });
  }
  return initPromise;
}

export function subscribeToAuthState(callback: (user: User | null) => void): () => void {
  let active = true;
  let unsubscribe: (() => void) | null = null;

  void initFirebaseAuth().then((authInstance) => {
    if (!active || !authInstance) return;
    unsubscribe = onAuthStateChanged(authInstance, callback);
  });

  return () => {
    active = false;
    if (unsubscribe) unsubscribe();
  };
}

export async function signInWithGoogle(): Promise<GoogleSignInOutcome> {
  const authInstance = cachedAuth ?? (await initFirebaseAuth());
  if (!authInstance) {
    throw new Error(
      'Google Sign-In is not configured on the server. Set FIREBASE_API_KEY and Firebase project variables.',
    );
  }
  try {
    const cred = await signInWithPopup(authInstance, googleAuthProvider);
    return { status: 'signed_in', user: cred.user };
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err && 'code' in err
        ? String((err as { code: unknown }).code)
        : '';
    // Automatically fall back to redirect when popups are blocked by browser/iframe policies.
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment'
    ) {
      await signInWithRedirect(authInstance, googleAuthProvider);
      return { status: 'redirecting' };
    }
    throw err;
  }
}

export async function signInWithGoogleRedirect(): Promise<void> {
  const authInstance = cachedAuth ?? (await initFirebaseAuth());
  if (!authInstance) {
    throw new Error(
      'Google Sign-In is not configured on the server. Set FIREBASE_API_KEY and Firebase project variables.',
    );
  }
  await signInWithRedirect(authInstance, googleAuthProvider);
}

export async function handleRedirectResult(): Promise<RedirectResultOutcome> {
  const authInstance = cachedAuth ?? (await initFirebaseAuth());
  if (!authInstance) return { user: null, error: null };
  try {
    const res = await getRedirectResult(authInstance);
    return { user: res ? res.user : null, error: null };
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err && 'code' in err
        ? String((err as { code: unknown }).code)
        : 'auth/redirect-failed';
    const message = err instanceof Error ? err.message : 'Google sign-in redirect failed.';
    return { user: null, error: { code, message } };
  }
}

export async function firebaseLogOut() {
  if (!cachedAuth) return;
  await signOut(cachedAuth);
}
