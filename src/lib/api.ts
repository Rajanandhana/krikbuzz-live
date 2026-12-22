import { initFirebaseAuth } from './firebase.ts';

// Custom email/password JWT stays strictly in JS memory (never written to localStorage/sessionStorage).
let memoryToken: string | null = null;

export function setSessionToken(token: string | null): void {
  memoryToken = token;
}

export function getMemoryToken(): string | null {
  return memoryToken;
}

export async function getActiveBearerToken(): Promise<string | null> {
  if (memoryToken) return memoryToken;
  try {
    const authInstance = await initFirebaseAuth();
    if (!authInstance) return null;
    await authInstance.authStateReady();
    if (authInstance.currentUser) {
      return await authInstance.currentUser.getIdToken();
    }
  } catch {
    return null;
  }
  return null;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly data: Record<string, unknown>;

  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit & { requireAuth?: boolean } = {},
): Promise<T> {
  const { requireAuth = false, ...init } = options;
  const headers = new Headers(init.headers);

  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const token = await getActiveBearerToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  } else if (requireAuth) {
    throw new ApiError('Please sign in to perform this action.', 401);
  }

  const response = await fetch(url, { ...init, headers });
  const text = await response.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = { error: text || 'Unexpected server response' };
  }

  if (!response.ok) {
    const msg =
      typeof parsed['error'] === 'string'
        ? parsed['error']
        : `Request failed (${response.status})`;
    throw new ApiError(msg, response.status, parsed);
  }

  return parsed as T;
}
