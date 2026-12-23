import fs from 'node:fs';
import path from 'node:path';
import { initializeApp, getApps, getApp, cert, type ServiceAccount } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

interface LocalFirebaseConfig {
  projectId?: string;
  authDomain?: string;
  apiKey?: string;
  appId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
}

const DEFAULT_PROJECT_ID = 'magnetic-karst-16t0w';
const DEFAULT_AUTH_DOMAIN = 'magnetic-karst-16t0w.firebaseapp.com';

const isPlaceholderValue = (val: string | undefined): boolean => {
  if (!val) return true;
  const trimmed = val.trim().toLowerCase();
  return (
    !trimmed ||
    trimmed.startsWith('your_') ||
    trimmed.includes('your_project_id') ||
    trimmed.includes('_here')
  );
};

// Read optional untracked local config file when running in AI Studio preview.
// In production (e.g., Render), supply FIREBASE_* environment variables instead.
function loadLocalFirebaseConfig(): LocalFirebaseConfig {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as LocalFirebaseConfig;
    return {
      projectId: isPlaceholderValue(parsed.projectId) ? undefined : parsed.projectId?.trim(),
      authDomain: isPlaceholderValue(parsed.authDomain) ? undefined : parsed.authDomain?.trim(),
      apiKey: isPlaceholderValue(parsed.apiKey) ? undefined : parsed.apiKey?.trim(),
      appId: isPlaceholderValue(parsed.appId) ? undefined : parsed.appId?.trim(),
      storageBucket: isPlaceholderValue(parsed.storageBucket)
        ? undefined
        : parsed.storageBucket?.trim(),
      messagingSenderId: isPlaceholderValue(parsed.messagingSenderId)
        ? undefined
        : parsed.messagingSenderId?.trim(),
    };
  } catch (err) {
    console.warn('[firebase-admin] Unable to parse local firebase-applet-config.json:', err);
    return {};
  }
}

const localConfig = loadLocalFirebaseConfig();

const isFirebaseHostedDomain = (domain: string): boolean =>
  domain.endsWith('.firebaseapp.com') || domain.endsWith('.web.app');

const baseProjectId = localConfig.projectId?.trim() || DEFAULT_PROJECT_ID;
const envProjectId = process.env['FIREBASE_PROJECT_ID']?.trim();
const resolvedProjectId = envProjectId || baseProjectId;

if (envProjectId && localConfig.projectId && envProjectId !== localConfig.projectId) {
  console.warn(
    `[firebase-admin] Using FIREBASE_PROJECT_ID (${envProjectId}) over local config (${localConfig.projectId}).`,
  );
}

const baseAuthDomain =
  localConfig.authDomain?.trim() && isFirebaseHostedDomain(localConfig.authDomain.trim())
    ? localConfig.authDomain.trim()
    : DEFAULT_AUTH_DOMAIN;

const envAuthDomain = process.env['FIREBASE_AUTH_DOMAIN']?.trim();
const resolvedAuthDomain =
  envAuthDomain && isFirebaseHostedDomain(envAuthDomain) ? envAuthDomain : baseAuthDomain;

if (envAuthDomain && envAuthDomain !== resolvedAuthDomain) {
  console.warn(
    `[firebase-admin] Ignoring invalid FIREBASE_AUTH_DOMAIN (${envAuthDomain}); keeping ${resolvedAuthDomain}.`,
  );
}

export const resolvedFirebaseConfig = {
  projectId: resolvedProjectId,
  authDomain: resolvedAuthDomain,
  apiKey: process.env['FIREBASE_API_KEY']?.trim() || localConfig.apiKey?.trim() || '',
  appId: process.env['FIREBASE_APP_ID']?.trim() || localConfig.appId?.trim() || '',
  storageBucket:
    process.env['FIREBASE_STORAGE_BUCKET']?.trim() || localConfig.storageBucket?.trim() || '',
  messagingSenderId:
    process.env['FIREBASE_MESSAGING_SENDER_ID']?.trim() ||
    localConfig.messagingSenderId?.trim() ||
    '',
};

function createAdminApp() {
  if (getApps().length) return getApp();

  const serviceAccountRaw = process.env['FIREBASE_SERVICE_ACCOUNT_JSON']?.trim();
  if (serviceAccountRaw) {
    try {
      const serviceAccount = JSON.parse(serviceAccountRaw) as ServiceAccount & {
        project_id?: string;
      };
      if (
        serviceAccount.project_id &&
        serviceAccount.project_id !== resolvedFirebaseConfig.projectId
      ) {
        console.warn(
          `[firebase-admin] Service account project (${serviceAccount.project_id}) differs from FIREBASE_PROJECT_ID (${resolvedFirebaseConfig.projectId}).`,
        );
      }
      return initializeApp({
        credential: cert(serviceAccount),
        projectId: resolvedFirebaseConfig.projectId,
      });
    } catch (err) {
      console.warn(
        '[firebase-admin] Failed to parse FIREBASE_SERVICE_ACCOUNT_JSON; falling back to projectId-only token verification:',
        err instanceof Error ? err.message : 'invalid JSON',
      );
    }
  }

  return initializeApp({
    projectId: resolvedFirebaseConfig.projectId,
  });
}

const adminApp = createAdminApp();

export const adminAuth = getAuth(adminApp);
