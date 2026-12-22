# Security Summary

**Reviewed Files**: 44 (application source, configuration, JSON, documentation, and build files, excluding `node_modules`, `dist`, binary assets, and `bun.lock`)
**Issues Resolved**: 4 (plus 2 manual follow-up items)

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Hardcoded Personal Email / Admin Fallback | `src/server/auth.ts` | 12–16 | A personal email address was hardcoded as the fallback admin account when `ADMIN_EMAIL` was not set. | Medium | Fixed | Removed the hardcoded email address and read `ADMIN_EMAIL` strictly from environment variables with an explicit non-empty guard helper (`isConfiguredAdminEmail`). |
| Permissive CORS Fallback & Missing Headers | `server.ts` | 67–131 | When `CORS_ORIGINS` was empty, the server allowed requests from any browser origin, and did not send standard browser hardening headers or safe JSON error responses. | Medium | Fixed | Restricted cross-origin API access to `Origin`-less server requests, strictly same-origin requests (`Host` / `X-Forwarded-Host`), `APP_URL`, or explicit `CORS_ORIGINS` entries (returning `403` JSON for disallowed origins). Disabled `X-Powered-By`, added `X-Content-Type-Options`, `Referrer-Policy`, and `Permissions-Policy` headers (omitting `X-Frame-Options` for preview embedding), and added a safe JSON error handler. |
| Incomplete Git Ignore Exclusions | `.gitignore` | 1–40 | Did not explicitly exclude private key files, service account JSON files, credential files, local secret directories, or internal AI Studio attachments/artifacts. | Medium | Fixed | Added explicit rules for `.env`, `.env.*` (keeping `!.env.example`), `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.jks`, `*.keystore`, service account/credential JSON patterns, `secrets/`, `.secrets/`, `certs/`, `.aistudio/`, and `public/assets/aistudio/`. |
| Incomplete Env Var Documentation | `.env.example` | 1–38 | Several referenced runtime/migration variables (`PORT`, `NODE_ENV`, `CORS_ORIGINS`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`) were not listed in the template. | Low | Fixed | Added all referenced variables with safe placeholder values only and zero real secrets. |
| Public Firebase Web Config Key | `firebase-applet-config.json`, `src/lib/firebase.ts`, `src/lib/firebase-admin.ts` | — | `firebase-applet-config.json` was statically imported and tracked in Git, triggering GitHub Secret Scanning alerts on the `AIza...` Web API key. | Low | Fixed | Switched backend to read `FIREBASE_*` env vars first (with untracked local file fallback via dynamic `fs`), switched frontend to initialize at runtime from `GET /api/firebase-config` (zero keys in bundle or repo), and added `firebase-applet-config.json` to `.gitignore`. Rotate the alerted key and remove it from GitHub history/index if already pushed. |
| Dev Dependency Advisory | `bun.lock` (`drizzle-kit` → `esbuild`) | — | Read-only dependency audit reported 1 moderate advisory affecting the transitive `esbuild` dev server used by `drizzle-kit`. | Low | Needs Follow-Up | Left unupgraded to avoid breaking schema tooling changes; affects local dev server tooling only, not production runtime code. Upgrade `drizzle-kit` when a patched release is available. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Private API Keys | `src/server/ai.ts`, `src/lib/firebase-admin.ts` | `GEMINI_API_KEY` and Firebase Admin logic remain exclusively on the backend; frontend files contain zero private keys or admin credentials. |
| Passwords & Tokens | `src/server/auth.ts` | Passwords use `scrypt` with per-user random salt and `timingSafeEqual`. `toPublicUser` strips `passwordHash`. `JWT_SECRET` reads from `process.env` with an ephemeral random fallback in development. |
| Database Queries | `src/db/index.ts`, `src/server/matchService.ts`, `server.ts` | All queries use parameterized Drizzle ORM builders; no raw interpolated SQL strings or hardcoded database credentials exist in source. |
| Frontend Rendering | `src/components/*`, `src/App.tsx` | Safe React text rendering throughout with no `dangerouslySetInnerHTML`, `innerHTML`, `eval`, or token storage in `localStorage` (only the integer ball sequence counter is stored locally). |
| Role-Based Access Control | `src/server/auth.ts`, `server.ts` | Admin and write routes enforce `requireAuth` and `requireAdmin` using the current role loaded from PostgreSQL rather than client claims. |

## PoC Verification

### 1. Untrusted Cross-Origin API Request Denied
#### Summary
| Field | Value |
|---|---|
| Issue Type | Permissive Cross-Origin Access (CORS) |
| Impact | Medium |
| Affected File | `server.ts:67–131` |
| Test Scenario | `GET /api/health` with header `Origin: https://evil.example` |

#### How It Was Fixed
The server now checks `Origin` against an explicit allowlist (`CORS_ORIGINS` + `APP_URL`) and the request's own host (`X-Forwarded-Host` / `Host`). Unlisted cross-origin browser requests to `/api/*` are blocked immediately before route handlers run.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request arrives at Express with `Origin: https://evil.example` on `/api/health` | Enters origin guard middleware at `server.ts:113` |
| 2 | `isAllowedOrigin()` checks `allowedOrigins` and compares `evil.example` to request host | Returns `false` |
| 3 | Middleware responds with HTTP `403` JSON `{ "error": "Cross-origin request denied." }` and omits `Access-Control-Allow-Origin` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Untrusted third-party browser origins can no longer read API responses when `CORS_ORIGINS` is unset.

### 2. Empty `ADMIN_EMAIL` Never Grants Admin Role
#### Summary
| Field | Value |
|---|---|
| Issue Type | Hardcoded Admin Email Fallback |
| Impact | Medium |
| Affected File | `src/server/auth.ts:12–16, 122–172` |
| Test Scenario | Signup or Firebase sync with `ADMIN_EMAIL` unset (`""`) and any email (including empty string or the previously hardcoded email) |

#### How It Was Fixed
Removed the hardcoded fallback email and centralized checks in `isConfiguredAdminEmail(email)`, which requires `Boolean(DEFAULT_ADMIN_EMAIL)` to be true before comparing lowercased trimmed emails.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `resolveInitialRole()` or `syncFirebaseUser()` evaluates the user's email | Calls `isConfiguredAdminEmail(email)` |
| 2 | `Boolean(DEFAULT_ADMIN_EMAIL)` evaluates to `false` when `ADMIN_EMAIL` is unset | Immediately returns `false` |
| 3 | Account is assigned the least-privilege `'fan'` role | **Handled Safely** |

#### Conclusion
**Fix Verified** - No personal email is exposed in source code, and an unset `ADMIN_EMAIL` can never unintentionally promote a user to admin.

### 3. Safe Error Handling on Malformed JSON Payloads
#### Summary
| Field | Value |
|---|---|
| Issue Type | Verbose Error Responses |
| Impact | Low |
| Affected File | `server.ts:791–808` |
| Test Scenario | `POST /api/auth/login` with malformed JSON body `{bad` |

#### How It Was Fixed
Added an Express error-handling middleware that converts JSON parse failures to a clean `400` JSON response and masks unexpected `/api/*` errors behind a generic `500` JSON message while logging details server-side.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `express.json()` throws `SyntaxError` with `'body' in err` | Passed to Express error handler at `server.ts:792` |
| 2 | Error handler detects malformed JSON body | Returns `400 { "error": "Invalid JSON request body." }` without stack trace |
| 3 | Final result | **Handled Safely** |

#### Conclusion
**Fix Verified** - Internal stack traces and framework signatures (`X-Powered-By`) are no longer exposed to callers.
