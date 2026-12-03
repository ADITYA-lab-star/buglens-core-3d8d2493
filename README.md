<div align="center">
  <img src="https://img.shields.io/badge/Status-Live-success" alt="Status" />
  <img src="https://img.shields.io/badge/Frontend-React%20%7C%20Vite-blue" alt="Frontend" />
  <img src="https://img.shields.io/badge/Backend-FastAPI%20%7C%20Python-green" alt="Backend" />
  <img src="https://img.shields.io/badge/Database-MongoDB-47A248" alt="Database" />

  <h1>🐛 BugLens</h1>
  <p><strong>The AI-Powered Code Review Engine</strong></p>
  
  <p>
    BugLens is an AI coding assistant platform that automatically analyzes your pull requests and code snippets for bugs, security vulnerabilities, performance bottlenecks, and clean code violations using state-of-the-art Large Language Models.
  </p>
</div>

---

## ✨ Features

- **🤖 Multi-Model AI Engine**: Seamlessly switch between OpenAI (GPT-4o), Google (Gemini), and Anthropic (Claude) using your own saved API keys.
- **📚 Repository Q&A (`/repositories`)**: Dedicated full-page RAG workspace to index GitHub repositories and ask questions grounded in your codebase.
- **🛠️ Code Review Workspace (`/workspace`)**: Paste code snippets or import GitHub Pull Requests for real-time streaming and structured reviews.
- **⚡ Real-time GitHub Automation**: Instantly analyzes code diffs on every Pull Request via Webhooks.
- **🛡️ Secure HMAC Verification**: Enterprise-grade webhook security ensuring payloads are strictly from GitHub.
- **📊 Developer Dashboard**: Visual analytics, severity breakdowns, and a history of all AI reviews.

## 🔑 API Key Rules (BYOK)

- **User-Initiated AI Calls**: Every signed-in user request (snippet review, PR import, repository ingestion, and repository Q&A) uses that user's saved key in **Settings → General & API Keys** (`OpenAI`, `Gemini`, `Anthropic`). Server environment keys are **not** used as a fallback for signed-in users.
- **Embeddings Requirement**: Repository ingestion and search use Gemini (`gemini-embedding-001`), so indexing a repository requires a Gemini API key, and chatting with GPT-4o or Claude requires both your Gemini key and the selected provider's key.
- **Webhooks**: Automated GitHub PR webhooks (`/api/v1/webhooks/github`) continue using server environment keys (with optional per-user overrides when `?user_id=<uid>` is configured).

## 🏗️ Architecture

BugLens is built on a modern, fully-decoupled architecture.

### Frontend
- **Framework**: React 19, Vite 7, TypeScript
- **Styling**: Tailwind CSS v4, Radix UI, shadcn/ui
- **State/Routing**: TanStack Start, TanStack Router, React Query
- **Hosting**: Cloudflare Workers / Pages (`wrangler.jsonc`)

### Backend
- **Framework**: FastAPI (Python 3.12+)
- **Database**: MongoDB Atlas (via Motor AsyncIO + `$vectorSearch`)
- **AI Integrations**: OpenAI SDK, Gemini REST API, Anthropic Claude REST API
- **Hosting**: Render (`render.yaml`)

## 🚀 Getting Started

### 1. Clone the repository
```bash
git clone https://github.com/ADITYA-lab-star/buglens-core-3d8d2493.git
cd buglens-core-3d8d2493
```

### 2. Backend Setup & Tests
```bash
cd backend
python -m venv venv
source venv/bin/activate  # Or `.\venv\Scripts\activate` on Windows
pip install -r requirements.txt
pip install -r requirements-dev.txt
```
Create a `.env` file in the `backend/` directory:
```env
MONGODB_URL="mongodb+srv://<user>:<password>@cluster.mongodb.net"
FIREBASE_SERVICE_ACCOUNT_JSON='{"type":"service_account",...}'
GITHUB_WEBHOOK_SECRET="your_fallback_webhook_secret"
```
Run the backend server or tests:
```bash
uvicorn app.main:app --reload --port 8000
pytest -v                 # Windows PowerShell: .\venv\Scripts\pytest.exe -v
```

### 3. Frontend Setup & Tests
```bash
cd frontend
npm install
```
Create a `.env` file in the `frontend/` directory:
```env
VITE_BACKEND_URL="http://localhost:8000"
VITE_API_URL="http://localhost:8000/api/v1"
```
Start the development server or run checks (use `npm.cmd` / `npx.cmd` in Windows PowerShell):
```bash
npm run dev
npm run test
npx tsc --noEmit
npm run build
```

## 🔌 Webhook Configuration

BugLens can automatically review Pull Requests on any GitHub repository. 

1. Log into your BugLens dashboard and navigate to **Settings**.
2. Copy your unique **Webhook URL** and the 64-character **HMAC Secret**.
3. Go to your GitHub Repository -> **Settings** -> **Webhooks** -> **Add Webhook**.
4. Paste the URL and Secret.
5. Select **Content type**: `application/json`.
6. Select **Let me select individual events**, and check **Pull requests**.
7. Click **Add Webhook**. 

BugLens will now automatically post AI code reviews directly to your GitHub PRs!

