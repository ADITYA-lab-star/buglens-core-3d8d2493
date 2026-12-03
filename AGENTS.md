# AGENTS.md — BugLens Repository Context & Audit Reference

> **Purpose**: Permanent architectural and operational reference for AI coding agents working in `buglens-core-3d8d2493`.  
> **Last Audited**: 2026-12-03 (read-only audit; branch `main` at commit `88413e8`).

---

## 1. Architecture & Tech Stack

BugLens is a decoupled full-stack AI code review and repository Q&A platform structured as a monorepo with `backend/` (FastAPI) and `frontend/` (TanStack Start / React + Vite).

| Layer | Technology / Details |
| :--- | :--- |
| **Frontend Framework** | React `^19.2.0`, TypeScript `^5.8.3`, Vite `^7.3.1` |
| **Routing & SSR** | TanStack Start (`@tanstack/react-start ^1.167.50`), TanStack Router (`@tanstack/react-router ^1.168.25`), `@lovable.dev/vite-tanstack-config ^1.7.0` |
| **Client State & Caching** | `@tanstack/react-query ^5.83.0` (`QueryClient`), React Context (`AuthContext`, `ThemeProvider`), `localStorage`, native `fetch` + `ReadableStream` SSE |
| **UI & Styling** | Tailwind CSS v4 (`tailwindcss ^4.2.1`, `@tailwindcss/vite ^4.2.1`), shadcn/ui (`new-york`, Radix UI primitives), `lucide-react`, `recharts`, `sonner`, CodeMirror 6 (`@codemirror/*` with `Compartment` switching between `oneDark` and WCAG AA light theme), `react-markdown` + `remark-gfm` + `react-syntax-highlighter` |
| **Frontend Hosting** | Cloudflare Workers / Pages (`@cloudflare/vite-plugin ^1.25.5`, `wrangler.jsonc` with `nodejs_compat`, entry `src/server.ts`) |
| **Backend Framework** | FastAPI `0.136.1`, Uvicorn `0.47.0`, Pydantic `2.13.4`, `pydantic-settings 2.14.1` (Python `3.12.5` locally; `render.yaml` targets `3.11`) |
| **Database** | MongoDB Atlas via `motor==3.6.0` (async API) and `pymongo` (CLI scripts). Database name: `buglens` |
| **Vector Search (RAG)** | MongoDB Atlas `$vectorSearch` (index `vector_index` on `code_chunks.embedding`, 3072-dim cosine vectors from `gemini-embedding-001`) |
| **Authentication** | Firebase Auth (Frontend: `firebase ^12.13.0` Email/Password, Google, GitHub; Backend: `firebase-admin==6.5.0` verifying `Bearer` ID tokens) |
| **AI Providers** | Google Gemini REST API (`gemini-flash-latest`, `gemini-embedding-001`), OpenAI SDK `1.84.0` (`gpt-4o`), Anthropic Claude REST API (`claude-3-5-sonnet-20241022`) |
| **External Integrations** | GitHub REST API (`api.github.com`) via `httpx==0.28.1` (PR diffs, PR comments, git trees/blobs, plus public `.zip` archive fallback on 403) |
| **Backend Hosting** | Render (`render.yaml` web service `buglens-api`, free plan, health check `/health`) |
| **Package Managers** | `npm` (`frontend/package-lock.json`), `pip` (`backend/requirements.txt`, local `backend/venv/`) |

> **Important Stack Note**: `.agents/rules/backend-fastapi-standards.md` and `.agents/workflows/*.md` describe PostgreSQL (async SQLAlchemy) and Redis, and `backend/app/models/base.py` / `config.py` retain SQLAlchemy/PostgreSQL leftovers. **The actual runtime codebase uses MongoDB (`motor`) exclusively and has no PostgreSQL or Redis connection.**

---

## 2. Directory & File Map

```text
buglens-core-3d8d2493/
├── .agents/
│   ├── rules/backend-fastapi-standards.md   # Agent rules (note: references legacy Postgres/Redis stack)
│   └── workflows/                           # Legacy scaffold guides (initbackend.md, buildaiengine.md)
├── README.md                                # Project overview & setup instructions
├── render.yaml                              # Render IaC definition for backend (buglens-api)
├── minor_changes.txt                        # Developer backlog of 4 pending fixes
├── backend/
│   ├── requirements.txt                     # Python dependencies
│   ├── ingest_mongo.py                      # Admin CLI to chunk, embed, and ingest local repos into MongoDB
│   ├── requirements-dev.txt                 # pytest & pytest-asyncio dev/test dependencies
│   ├── pytest.ini                           # Pytest configuration (`testpaths = tests`, `asyncio_mode = auto`)
│   ├── tests/                               # Isolated backend test suite (fake MongoDB, auth, LLM, GitHub)
│   ├── ingest_mongo.py                      # Admin CLI to chunk, embed, and ingest local repos into MongoDB
│   ├── migrate_uid.py                       # CLI to backfill `uid` onto un-scoped `code_chunks` docs
│   └── app/
│       ├── main.py                          # FastAPI entry point, Firebase init, CORS, APIKeyError handler, routers, /health
│       ├── core/
│       │   ├── config.py                    # Pydantic BaseSettings (`Settings`)
│       │   ├── firebase.py                  # `init_firebase()` from `FIREBASE_SERVICE_ACCOUNT_JSON`
│       │   └── prompts.py                   # System prompts (JSON review, streaming review, RAG chat)
│       ├── db/
│       │   └── mongo.py                     # AsyncIOMotorClient singleton & `get_mongo_db` dependency
│       ├── models/
│       │   └── base.py                      # Unused SQLAlchemy `declarative_base()` leftover
│       ├── schemas/
│       │   ├── chat.py                      # IngestRequest, GitHubIngestRequest, ChatQueryRequest, ContextChunk
│       │   ├── insights.py                  # FindingItem, ReviewInsightRecord, CodeHealthInsightsResponse
│       │   ├── review.py                    # ReviewRequest, ReviewResponse, PRReviewRequest
│       │   └── settings.py                  # UserSettingsResponse (`*_configured` flags), UserSettingsUpdate
│       ├── services/
│       │   ├── api_key_resolver.py          # Shared per-uid key resolver, `MissingAPIKeyError` / `InvalidAPIKeyError`, redaction
│       │   ├── llm_factory.py               # `LLMService` ABC + OpenAIService, ClaudeService, GeminiService + `get_llm_service()`
│       │   ├── insights_service.py          # Strict structured findings validator, `review_insights` writer, aggregation
│       │   ├── rag_service.py               # Chunking, Gemini `gemini-embedding-001` batch/query embed, Atlas `$vectorSearch`
│       │   ├── github_service.py            # GitHub PR diff/comment, tree/blob fetch, ZIP fallback
│       │   └── embeddings.py                # Unused embedding helper (`gemini-embedding-2` / OpenAI fallback)
│       └── api/
│           ├── dependencies/auth.py         # `get_firebase_user` HTTPBearer verifier
│           └── endpoints/
│               ├── analytics.py             # GET /api/v1/analytics/insights?days=7|30|90
│               ├── analyze.py               # POST /api/v1/analyze/snippet (SSE) + structured findings insight save
│               ├── reviews.py               # POST /api/v1/reviews/analyze, /stream (SSE), /analyze/pr
│               ├── chat.py                  # POST /ingest, /ingest-github (SSE), GET /collections, POST /query, /repository (SSE)
│               ├── dashboard.py             # GET /api/v1/dashboard/stats, /recent
│               ├── settings.py              # GET/POST /api/v1/settings (masked credentials, `*_configured`, removal, webhook secret)
│               └── webhooks.py              # POST /api/v1/webhooks/github (& /webhook/github) HMAC PR review
└── frontend/
    ├── package.json / package-lock.json
    ├── vite.config.ts                       # @lovable.dev/vite-tanstack-config -> server entry `src/server.ts`
    ├── vitest.config.ts                     # Standalone Vitest + jsdom + React Testing Library config
    ├── wrangler.jsonc                       # Cloudflare deployment config (`buglens`)
    ├── tsconfig.json                        # Strict TS (`@/*` -> `./src/*`)
    ├── eslint.config.js / .prettierrc       # ESLint 9 + Prettier rules
    ├── components.json                      # shadcn/ui config
    └── src/
        ├── start.ts                         # TanStack Start request error middleware
        ├── server.ts                        # Cloudflare worker SSR fetch wrapper & h3 error normalizer
        ├── router.tsx                       # TanStack Router + QueryClient setup
        ├── routeTree.gen.ts                 # Auto-generated route manifest
        ├── styles.css                       # Tailwind v4 + oklch theme tokens
        ├── context/AuthContext.tsx          # Firebase AuthProvider, `useAuth()`, `getIdToken()`, clears key status on sign-out
        ├── lib/
        │   ├── api.ts                       # `resolveApiUrls`, `API_BASE_URL`, `BACKEND_URL`, `apiUrl()`, `apiFetch<T>`, shared TS types
        │   ├── apiKeyStore.ts               # External store for per-user API key configured status
        │   ├── models.ts                    # Shared `AI_MODELS` list, `getModelOption`, `parseApiKeyError`
        │   ├── firebase.ts                  # Firebase app & Email/Google/GitHub providers
        │   ├── dummy-data.ts                # Unused legacy mock data
        │   ├── error-capture.ts / error-page.ts / utils.ts
        ├── hooks/
        │   ├── useApiKeyStatus.ts           # Shared hook wrapping `apiKeyStore`
        │   ├── useDashboardData.ts          # React Query hooks (`useDashboardStats`, `useRecentReviews`, `useDashboardData`)
        │   ├── useRagChat.ts                # Unused standalone RAG SSE hook
        │   ├── useReviewStream.ts           # Unused standalone review SSE hook
        │   └── use-mobile.tsx
        ├── routes/
        │   ├── __root.tsx                   # Root HTML shell, QueryClientProvider, ThemeProvider, AuthProvider, Toaster
        │   ├── index.tsx                    # Public landing page (`/`)
        │   ├── login.tsx                    # `/login`
        │   ├── dashboard.tsx                # `/dashboard` (AuthGuard)
        │   ├── workspace.tsx                # `/workspace` (AuthGuard; Theme-aware CodeMirror + Snippet Review + PR Import)
        │   ├── repositories.tsx             # `/repositories` (AuthGuard -> full-page Repository Q&A)
        │   ├── analytics.tsx                # `/analytics` (AuthGuard -> Code Health Insights)
        │   └── settings.tsx                 # `/settings` (AuthGuard -> Settings page, supports `?tab=general|github`)
        ├── pages/
        │   ├── Login.tsx                    # Email/password + Google + GitHub login/signup
        │   ├── Settings.tsx                 # GitHub Webhook URL/secret, PAT, OpenAI, Gemini & Anthropic API keys + removal
        │   ├── Repositories.tsx             # Full-page Repository Q&A host (`RepoChatPanel` `layout="page"`)
        │   └── Analytics.tsx                # Code Health Insights UI (7/30/90d filter, top 3 recurring issues, Recharts charts, hotspots)
        ├── components/
        │   ├── AuthGuard.tsx                # Redirects unauthenticated users to `/login`
        │   ├── ApiKeyWarning.tsx            # Missing/invalid API key alert banner with `/settings?tab=general` link
        │   ├── app-shell.tsx / app-sidebar.tsx / top-navbar.tsx / theme-provider.tsx
        │   ├── ImportPR.tsx                 # GitHub PR URL form -> POST /api/v1/reviews/analyze/pr
        │   ├── RepoChat.tsx                 # Repo selector, refresh, ingest toggle, model picker, RAG chat & loading/empty/error states
        │   ├── RepoIngest.tsx               # GitHub URL ingestion UI -> POST /api/v1/chat/ingest-github (SSE)
        │   └── ui/                          # ~48 shadcn/ui primitives
        └── test/                            # Vitest suite (`setup.ts`, `smoke.test.tsx`, `repositories.test.tsx`, `workspace.test.tsx`, `settings.test.tsx`, `api-key-gating.test.tsx`, `theme-editor-sidebar.test.tsx`, `analytics.test.tsx`)
```

---

## 3. Data & API Flow

### Authentication Flow
1. User authenticates via Firebase JS SDK in `Login.tsx` / `AuthContext.tsx` (Email/Password, Google, or GitHub).
2. Client calls `getIdToken()` (`currentUser.getIdToken(true)`) and sends `Authorization: Bearer <token>`.
3. Backend protected endpoints depend on `get_firebase_user` (`app/api/dependencies/auth.py`), which verifies the token via `firebase_admin.auth.verify_id_token(..., clock_skew_seconds=10)` and extracts `uid` & `email`.

### Core Flows & Backend Endpoints (`/api/v1/*`)
- **Health**: `GET /health` → `{"status": "ok", "project": "BugLens Backend"}` (unauthenticated).
- **Per-User API Key Rules (`api_key_resolver.py`)**:
  - All user-initiated AI endpoints resolve the authenticated user's saved provider keys by `uid` from `db.user_settings` via `resolve_user_api_key` / `resolve_chat_api_keys`. **There is no fallback to server environment keys or `"dummy-key"` for signed-in users.**
  - Missing key returns HTTP `400` (`{"code": "MISSING_API_KEY", "provider": "<openai|gemini|anthropic>", "message": "..."}`) before any streaming, GitHub fetch, or DB write.
  - Repository ingestion and RAG search require the user's **Gemini** key for `gemini-embedding-001` embeddings; chatting with GPT-4o or Claude 3.5 requires both the user's Gemini key and the selected provider's key.
  - Provider key rejections return `INVALID_API_KEY` (HTTP `400` on JSON routes, SSE `event: error` on streaming routes) without exposing key values in responses or logs.
  - Frontend gating (`AI_MODELS`, `useApiKeyStatus`, `ApiKeyWarning`) keeps all 3 models visible, marks unconfigured ones once loaded (never during loading), blocks requests with missing keys while preserving user input, links to `/settings?tab=general`, refreshes immediately after Settings saves, and clears cached key status on sign-out.
- **Snippet Review (`/workspace`)**:
  - `workspace.tsx` posts `{code, language, preferred_model}` to `POST /api/v1/analyze/snippet` (`analyze.py`).
  - Resolves the user's key for `preferred_model`, streams SSE `event: token`, `event: error`, and `event: done`. After successful completion, runs structured findings extraction (`llm.extract_findings`) and stores validated metadata + findings (`source: "snippet"`, no source code) into `db.review_insights` without touching `db.reviews` (preserving Dashboard counts).
  - Alternative routes in `reviews.py`: `POST /api/v1/reviews/analyze` (structured JSON + saves `db.reviews` and `db.review_insights`) and `POST /api/v1/reviews/stream` (SSE + saves snippet insight to `db.review_insights`, does not save to `db.reviews`).
- **Manual PR Review (`/workspace`)**:
  - `ImportPR.tsx` sends `{pr_url, preferred_model}` to `POST /api/v1/reviews/analyze/pr`.
  - Backend validates the user's AI key first, then fetches raw diff from `api.github.com/repos/{owner}/{repo}/pulls/{pull_number}` (`Accept: application/vnd.github.v3.diff`), runs `llm.analyze_code(diff, "diff")`, persists to `db.reviews` and records validated structured findings (`source: "pr"`) in `db.review_insights`, and returns `ReviewResponse`.
- **Code Health Insights (`/analytics`)**:
  - `Analytics.tsx` queries `GET /api/v1/analytics/insights?days=7|30|90` (`analytics.py` -> `compute_code_health_insights`), scoped by `uid`.
  - Aggregates `counts_by_category` (`bug`, `security`, `performance`, `maintainability`, `style`), `counts_by_severity` (`critical`, `high`, `medium`, `low`), daily `trend` split by severity, `top_recurring_issues`, `top_hotspots` (files/repositories), and `analyzed_reviews_count` / `unanalyzed_reviews_count`. Unanalyzed or legacy `db.reviews` documents without structured findings are never counted as clean.
- **Automated GitHub Webhook**:
  - Mounted at both `POST /api/v1/webhooks/github` and `POST /api/v1/webhook/github` (takes optional `?user_id=<uid>`).
  - Loads `user_settings` (if `user_id` supplied) and **continues falling back to server environment keys** (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`). Verifies `X-Hub-Signature-256` with HMAC-SHA256, filters for `pull_request` (`opened`, `synchronize`, `reopened`), and queues `process_pr_review_background_task`.
  - Background task fetches PR diff, tries `gemini` → `openai` → `claude` (for configured keys, up to 3 attempts with 10s delay), and posts a markdown comment back to GitHub. Does **not** persist to `db.reviews`.
- **Repository Ingestion & RAG Q&A (`/repositories`)**:
  - Hosted full-page on `/repositories` (`Repositories.tsx` → `RepoChatPanel` `layout="page"`), removed from `/workspace`.
  - `RepoIngest.tsx` → `POST /api/v1/chat/ingest-github` (SSE). Requires user's Gemini key before fetching the GitHub tree (`GitHubService.get_repo_tree`, ZIP fallback on 403), caps at `200` files (`MAX_FILES_FRONTEND`), skips ignored dirs/binary extensions/files `> 150KB`, chunks text (`400` tokens / `50` overlap), batch-embeds (`10` chunks/call) with `gemini-embedding-001`, and inserts into `db.code_chunks` stamped with `uid`.
  - `RepoChat.tsx` → `GET /api/v1/chat/collections` (`db.code_chunks.distinct("repository_name", {"uid": uid})`, with 15s timeout and loading/empty/error+retry states) and `POST /api/v1/chat/repository` (SSE). Requires user's Gemini key (query embedding) + selected LLM key, runs Atlas `$vectorSearch` (`index: "vector_index"`, `numCandidates: 100`, `limit: 20`) followed by `$match: {repository_name, uid}`, emits `event: context`, and streams LLM tokens (`json.dumps` encoded) via `event: token`.
- **Dashboard**:
  - `useDashboardData.ts` polls `GET /api/v1/dashboard/stats` (30s) and `GET /api/v1/dashboard/recent` (15s), running MongoDB aggregation pipelines and `.find({"uid": uid}).sort("_id", -1).limit(5)` on `db.reviews`.
- **Settings (`/settings`)**:
  - `Settings.tsx` calls `GET /api/v1/settings` and `POST /api/v1/settings` on `db.user_settings` (supports `?tab=general|github`). Secrets (`github_access_token`, `openai_api_key`, `gemini_api_key`, `anthropic_api_key`) are masked as `••••••••••••••••••••••••` on response alongside `openai_configured`, `gemini_configured`, and `anthropic_configured` booleans. Unchanged masked or omitted fields keep stored keys; empty/whitespace strings remove keys; non-empty values are trimmed.

### MongoDB Collections (`buglens` database)
- **`reviews`**: `uid`, `repository_name`, `file_name`, `code_snippet`, `ai_model_used`, `metadataJson` (JSON review dict), `severity_level`, `status`, `language` (plus optional `response_time_ms`). Used by `/dashboard/stats` and `/dashboard/recent`.
- **`review_insights`**: `uid`, `source` (`snippet|pr|analyze`), `model`, `language`, `repository_name`, `file_name`, `analysis_status` (`analyzed|not_analyzed`), `findings` (validated `{category, severity, title, file}` items), `created_at` (UTC), optional `review_id`. Stores metadata and findings only (no snippet source code).
- **`user_settings`**: `uid`, `webhook_secret` (`bl_wh_<uid>_<hex>`), `github_webhook_secret` (64-char hex), `github_access_token`, `openai_api_key`, `gemini_api_key`, `anthropic_api_key`.
- **`code_chunks`**: `uid`, `repository_name`, `file_path`, `text`, `chunk_index`, `embedding` (3072-float vector), `embedding_model` (`gemini-embedding-001`), `token_count`, `ingested_at` (on CLI ingest).

---

## 4. Environment & Commands

### Required Environment Variables (Names Only)

**Backend (`backend/.env`)**:
- `MONGODB_URL` — MongoDB Atlas connection string (defaults to `mongodb://localhost:27017`)
- `FIREBASE_SERVICE_ACCOUNT_JSON` — Single-line JSON string of Firebase Admin service account credentials
- `GEMINI_API_KEY` *(optional for webhooks / admin CLI)* — Used by GitHub webhooks and `ingest_mongo.py` CLI (never used as fallback for signed-in users)
- `OPENAI_API_KEY` *(optional for webhooks)* — Used by GitHub webhooks
- `ANTHROPIC_API_KEY` *(optional for webhooks)* — Used by GitHub webhooks
- `GITHUB_ACCESS_TOKEN` *(optional)* — Fallback GitHub PAT for PR diffs/comments
- `GITHUB_WEBHOOK_SECRET` *(optional)* — Fallback HMAC secret when `user_id` is omitted or missing settings
- `ALLOWED_ORIGINS` *(optional)* — Comma-separated CORS origins (defined in `config.py` & `render.yaml`, though `main.py` currently uses `*`)
- `PROJECT_NAME`, `DATABASE_URL`, `JWT_SECRET` *(defined in `config.py` with defaults; `DATABASE_URL`/`JWT_SECRET` are unused leftovers)*

**Frontend (`frontend/.env`)**:
- `VITE_API_URL` — Backend API base URL **with** `/api/v1` (e.g., `http://localhost:8000/api/v1`)
- `VITE_BACKEND_URL` — Backend root URL **without** `/api/v1` (e.g., `http://localhost:8000`); `src/lib/api.ts` resolves both `API_BASE_URL` and `BACKEND_URL` consistently via `resolveApiUrls`
- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_STORAGE_BUCKET`
- `VITE_FIREBASE_MESSAGING_SENDER_ID`
- `VITE_FIREBASE_APP_ID`

### Setup, Run, Build & Check Commands

> **Windows Note**: PowerShell script execution policy on this machine blocks `npm.ps1`; use `npm.cmd` / `npx.cmd` in PowerShell.

**Backend** (from `backend/`):
```powershell
python -m venv venv
.\venv\Scripts\activate            # Linux/macOS: source venv/bin/activate
pip install -r requirements.txt
pip install -r requirements-dev.txt
uvicorn app.main:app --reload --port 8000

# Run isolated backend test suite (fake MongoDB, auth, LLM, GitHub; zero network):
.\venv\Scripts\pytest.exe -v

# Verify app imports cleanly:
.\venv\Scripts\python.exe -c "from app.main import app; print(app.title)"

# Admin RAG CLI tools:
python ingest_mongo.py --repo-name <name>
python ingest_mongo.py --list
python migrate_uid.py --uid <FIREBASE_UID> [--dry-run]
```

**Frontend** (from `frontend/`):
```powershell
npm.cmd install
npm.cmd run dev          # Vite dev server (default port 5173)
npm.cmd run test         # Vitest + React Testing Library + jsdom suite
npm.cmd run build        # Production build (Vite + TanStack Start + Cloudflare plugin)
npm.cmd run preview      # Preview production build
npm.cmd run lint         # ESLint + Prettier check
npm.cmd run format       # Prettier write
npx.cmd tsc --noEmit     # TypeScript type-check
```

---

## 5. Current State & Gaps

- **Branch & Tests**: Active branch `fix/editor-and-analytics` builds on `fix/repo-qa-and-api-keys` and includes isolated backend (`pytest`) and frontend (`Vitest`) test suites.
- **Known Bugs, Gaps & Technical Debt**:
  1. **Model IDs & UI Labels**: `ClaudeService.MODEL` still points to `"claude-3-5-sonnet-20241022"` (retired Oct 28, 2025) and `GeminiService.MODEL` uses `"gemini-flash-latest"` while the UI displays `"Gemini 2.5"` (preserved pending approval to update).
  2. **Encryption at Rest**: User API keys and GitHub PATs are stored as plain text in MongoDB `user_settings` (application-layer envelope encryption proposed, not yet implemented).
  3. **CORS Wildcard**: `backend/app/main.py` sets `allow_origins=["*"]` instead of `settings.cors_origins` (tracked in `minor_changes.txt`).
  4. **Metrics & Persistence Gaps**:
     - `reviews.py` does not record `response_time_ms`, so `average_response_time` in `/dashboard/stats` always returns `0.0` (`N/A` in UI).
     - `webhooks.py` does not save automated PR reviews to `db.reviews`.
  5. **Dead / Stale Artifacts**: `backend/app/models/base.py`, `backend/app/services/embeddings.py`, `frontend/src/lib/dummy-data.ts`, `frontend/src/hooks/useRagChat.ts`, `frontend/src/hooks/useReviewStream.ts`, `@codemirror/commands` / `@codemirror/language` dynamic imports not listed in `frontend/package.json`, and outdated PostgreSQL/Redis references in `.agents/`.
