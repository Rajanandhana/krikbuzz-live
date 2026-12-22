# Krikbuzz Live — GitHub & Deployment Security Checklist

## Public Configuration vs. Private Secrets

| Item | Classification | Where It Lives |
|---|---|---|
| `FIREBASE_PROJECT_ID` (`magnetic-karst-16t0w`) | Public config | Env var / `.env.example` |
| `FIREBASE_AUTH_DOMAIN` (`magnetic-karst-16t0w.firebaseapp.com`) | Public config | Env var / `.env.example` |
| `FIREBASE_API_KEY`, `FIREBASE_APP_ID`, `FIREBASE_STORAGE_BUCKET`, `FIREBASE_MESSAGING_SENDER_ID` | Public browser Web SDK config (still keep restricted by HTTP referrer & API list; kept out of Git via `.gitignore` to avoid Secret Scanning noise) | Render env vars / local untracked `firebase-applet-config.json` |
| `GEMINI_API_KEY` | **Private backend secret** | AI Studio Secrets / Render env vars only |
| `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME` | **Private backend credentials** | AI Studio Secrets / Render env vars only |
| `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD` | **Private migration credentials** | Local migration shell / Secrets only |
| `JWT_SECRET` | **Private backend secret** | Render env vars only (`openssl rand -hex 32`) |
| `ADMIN_EMAIL` | Sensitive config | Render env vars only |
| Firebase Admin service account JSON / private keys (`*.pem`, `*.key`) | **Private backend secret** | Never commit; excluded by `.gitignore` |

## Required GitHub Protections
1. **Secret scanning** — Repo **Settings → Code security → Secret scanning → Enable**.
2. **Push protection** — Enable **Push protection** right below Secret scanning to block pushes containing detected secrets before they enter history.
3. **CI Gitleaks workflow** — Included at `.github/workflows/secret-scan.yml` (runs automatically on every push and PR using `.gitleaks.toml`).
4. **Local pre-commit hook** — Install once on your machine:
   ```bash
   pip install pre-commit
   pre-commit install
   pre-commit run --all-files
   ```

## Pre-Push Checklist (Run Before Every Commit/Push)
1. Confirm `.env*` (except `.env.example`), `firebase-applet-config.json`, `*.pem`, `*.key`, and service account JSONs are **not** staged:
   ```bash
   git status
   git diff --cached --name-only
   ```
2. Run a local secret scan (if `gitleaks` is installed):
   ```bash
   gitleaks protect --staged --config=.gitleaks.toml
   ```
3. Verify `.env.example` contains **only** placeholder values.
4. Build and type-check without errors:
   ```bash
   npm run build
   npm run lint
   ```
5. Confirm Firebase Authorized Domains in Firebase Console include your production Render domain and AI Studio preview domains, and confirm HTTP referrer + API restrictions are applied to your Firebase Web API key in Google Cloud Console.
