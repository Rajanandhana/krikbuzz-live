import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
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

export async function signInWithGoogle() {
  const authInstance = cachedAuth ?? (await initFirebaseAuth());
  if (!authInstance) {
    throw new Error(
      'Google Sign-In is not configured on the server. Set FIREBASE_API_KEY and Firebase project variables.',
    );
  }
  return signInWithRedirect(authInstance, googleAuthProvider);
}

export async function handleRedirectResult(): Promise<User | null> {
  const authInstance = cachedAuth ?? (await initFirebaseAuth());
  if (!authInstance) return null;
  try {
    const res = await getRedirectResult(authInstance);
    return res ? res.user : null;
  } catch {
    return null;
  }
}

export async function firebaseLogOut() {
  if (!cachedAuth) return;
  await signOut(cachedAuth);
}
