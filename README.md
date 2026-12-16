# RAGAVI — Retrieval-Augmented Generation Assisted Virtual Intelligence

**RAGAVI** (*Retrieval-Augmented Generation Assisted Virtual Intelligence*) is a full-stack, cloud-hosted real-time voice and document AI assistant built with **React + Vite**, **FastAPI**, **PyMuPDF**, **LangChain**, **LangGraph**, **Sentence Transformers**, **Supabase (PostgreSQL + pgvector + Storage + Auth)**, and the **Google Gemini API**.

Users can sign in with Google OAuth, upload PDF documents, extract page-numbered text, index 384-dimensional vector embeddings into Supabase `pgvector`, stream real-time answers in both text and **Voice Chat (`VC`)** mode, inspect exact source citations with page numbers and similarity scores, and continue persistent conversations.

---

## Architecture Summary

```
React + Vite Frontend (Vercel)
        │  HTTPS REST + Supabase Auth Bearer JWT
        ▼
FastAPI Backend (Render Free Tier Docker)
  ├── PyMuPDF               ──▶ PDF validation & page-preserving extraction
  ├── LangChain Splitters   ──▶ Overlapping text chunks with page metadata
  ├── Sentence Transformers ──▶ all-MiniLM-L6-v2 (384-d L2-normalized vectors)
  ├── Supabase Client       ──▶ Private PDF Storage + pgvector HNSW RPC + Chat history
  └── LangGraph StateGraph  ──▶ retrieve_context -> evaluate_context -> Gemini / refusal
```

For detailed Mermaid diagrams of every pipeline, see [`ARCHITECTURE.md`](ARCHITECTURE.md).
For a deep beginner-to-interview study reference, see [`TECHNICAL_LEARNING_GUIDE.md`](TECHNICAL_LEARNING_GUIDE.md).

---

## Technology Stack & Hosting Trade-offs (Measured & Verified)

During local profiling (`psutil` RSS measurement on Python 3.12 with CPU-only PyTorch `2.15.0+cpu`), we measured the actual backend memory footprint:
- Python baseline: **17.3 MB**
- FastAPI + LangGraph + LangChain + PyMuPDF imports: **167.0 MB**
- Importing `torch` + `transformers` + `sentence-transformers`: **499.7 MB**
- Loading `sentence-transformers/all-MiniLM-L6-v2` (384-d) & running `.encode()`: **611.3 MB RSS**

Because `sentence-transformers` + PyTorch requires **~612 MB RSS** even with a single worker (`--workers 1`), **512 MB free tiers (such as Render Free Tier)** face Out-Of-Memory (`OOMKilled`) crashes unless memory is increased. Below is the verified platform trade-off matrix:

| Layer | Recommended Service | RAM / Limits | Credit Card / Cost | Key Caveats |
| --- | --- | --- | --- | --- |
| **Frontend** | **Vercel** (Hobby) | 100 GB bandwidth/mo | Free, **no credit card** | Personal / non-commercial projects only on Hobby plan. |
| **Database, Vector Store, Storage & Auth** | **Supabase** (Free) | 500 MB DB (`pgvector`), 1 GB Storage | Free, **no credit card** | Pauses after **7 days** of zero DB activity (optional keep-alive workflow included in `.github/workflows/supabase-keepalive.yml`). |
| **Backend (Recommended Free Tier with ≥1 GiB RAM)** | **Google Cloud Run** | Up to **2 GiB RAM** inside Always Free allowance (180k vCPU-s, 360k GiB-s, 2M reqs/mo) | **$0 within Always Free quota**, **requires credit/debit card** for billing verification | Scales to zero when idle; container cold start ~5–12s with pre-cached model in `backend/Dockerfile`. |
| **Backend (No-Card PaaS Alternative)** | **Render** (`render.yaml` included) | Free tier = **512 MB RAM** (OOM risk with PyTorch); Standard = **2 GB RAM** | Free tier has no card (**insufficient RAM** for PyTorch + SentenceTransformers); 2 GB tier is paid ($25/mo) | Free services spin down after **15 min** inactivity (30–50s cold start) and have no persistent local disk. |
| **Backend (ML Docker Alternative)** | **Hugging Face Spaces** (`cpu-basic`) | **16 GB RAM**, 2 vCPU, port `7860` | Free compute (`cpu-basic`), though Docker SDK creation may require HF **PRO** ($9/mo) depending on account | Sleeps after **48 hours** of inactivity. |
| **Embeddings** | `sentence-transformers/all-MiniLM-L6-v2` | **384 dimensions**, ~90 MB weights | Open-source (Apache 2.0), runs locally on CPU | Pre-cached inside `backend/Dockerfile` so cold starts do not re-download from Hugging Face Hub. |
| **LLM** | Google Gemini API (`gemini-3.8-flash`) | Per-project RPM/TPM/RPD quotas | Free tier via Google AI Studio (**no credit card**) | Legacy `gemini-2.5-flash` was retired/routed to `gemini-3.5-flash-lite` in 2026. Free-tier prompts may be reviewed by Google. |

---

## Project Structure

```
.
├── ARCHITECTURE.md                  # System, ingestion, RAG, and deployment diagrams
├── TECHNICAL_LEARNING_GUIDE.md      # Complete technical & interview preparation guide
├── render.yaml                      # Render Docker blueprint for FastAPI backend
├── supabase/migrations/
│   ├── 001_initial_schema.sql       # pgvector, 4 tables, HNSW index, RLS, private bucket
│   └── 002_match_document_chunks.sql# Cosine similarity RPC function match_document_chunks
├── sample_docs/
│   ├── generate_samples.py          # PyMuPDF script generating sample PDFs
│   ├── company_remote_work_policy.pdf
│   └── cloud_rag_architecture_notes.pdf
├── backend/
│   ├── Dockerfile                   # Slim CPU-PyTorch container with pre-cached model
│   ├── requirements.txt
│   ├── .env.example
│   ├── app/
│   │   ├── main.py                  # FastAPI entry point + CORS
│   │   ├── core/                    # Config, Supabase Auth JWT verification, client factory
│   │   ├── schemas/                 # Pydantic request/response models
│   │   ├── services/                # PDF extraction, chunking, embeddings, storage, pgvector
│   │   ├── rag/                     # LangGraph StateGraph, grounded prompts, Gemini integration
│   │   └── api/                     # REST endpoints (/health, /documents, /chat, /conversations)
│   ├── scripts/verify_live.py       # End-to-end live deployment smoke tester
│   └── tests/                       # Pytest test suite (16+ test cases)
└── frontend/
    ├── vercel.json                  # Vercel SPA rewrite + security headers
    ├── .env.example
    └── src/
        ├── api/                     # Supabase Auth client & FastAPI REST wrapper
        ├── components/              # Auth, Sidebar, Dashboard, Documents, Chat, Citations
        ├── styles/                  # CSS design tokens & responsive dark theme
        └── tests/apiClient.test.js  # Frontend network failure & API error tests
```

---

## Local Development Setup

### 1. Configure Supabase Cloud Project (`mdzecfnugqdriukzmsnp`)
1. Open your Supabase project (`https://mdzecfnugqdriukzmsnp.supabase.co`) and **run the automated database migration script** (no manual SQL copying needed):
   ```powershell
   $env:SUPABASE_ACCESS_TOKEN="sbp_your_personal_access_token"
   .\backend\.venv\Scripts\python.exe backend/scripts/apply_migrations.py --project-ref mdzecfnugqdriukzmsnp
   ```
   *(Alternatively, paste [`supabase/setup_all.sql`](supabase/setup_all.sql) directly into the Supabase Dashboard **SQL Editor**.)*
2. Enable **Google OAuth** under **Authentication -> Providers -> Google**:
   - In Google Cloud Console -> Credentials -> OAuth 2.0 Client ID, add Authorized Redirect URI:
     `https://mdzecfnugqdriukzmsnp.supabase.co/auth/v1/callback`
   - Paste your Google Client ID and Client Secret into Supabase **Google Provider** settings.
   - Under **Authentication -> URL Configuration**, set **Site URL** (e.g., `http://localhost:5173` locally or `https://your-app.vercel.app` in production) and add both local and Vercel URLs to **Redirect URLs**.
3. Copy your **Project URL** (`https://mdzecfnugqdriukzmsnp.supabase.co`) and **anon public key** from **Project Settings -> API**.
4. Obtain a **Gemini API Key** from [Google AI Studio](https://aistudio.google.com/apikey).

### 2. Run the FastAPI Backend
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install torch --index-url https://download.pytorch.org/whl/cpu
pip install -r requirements.txt
copy .env.example .env
# Fill in SUPABASE_URL, SUPABASE_ANON_KEY, GOOGLE_API_KEY inside backend/.env
uvicorn app.main:app --reload --port 8000
```

### 3. Run the React + Vite Frontend
```powershell
cd frontend
npm install
copy .env.example .env
# Fill in VITE_API_BASE_URL=http://localhost:8000, VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY
npm run dev
```
Open `http://localhost:5173`.

---

## Running Automated Tests

### Backend (`pytest`)
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```

### Frontend (`node --test` + Vite build)
```powershell
cd frontend
npm test
npm run build
```

---

## Cloud Deployment Guide (Free Tier)

### Step A: Push Code to GitHub
Create a new GitHub repository and push this project (ensure `.env` files are never committed; `.gitignore` excludes them).

### Step B: Deploy Backend (Google Cloud Run — Recommended for ≥1 GiB RAM, or Render)

#### Option 1: Google Cloud Run (2 GiB RAM Always Free Quota — Requires Billing Card, $0 Within Quota)
```powershell
cd backend
gcloud run deploy ragavi-api `
  --source . `
  --region us-central1 `
  --allow-unauthenticated `
  --memory 1Gi `
  --cpu 1 `
  --max-instances 2 `
  --set-env-vars "ENVIRONMENT=production,GEMINI_MODEL=gemini-3.8-flash,EMBEDDING_MODEL_NAME=sentence-transformers/all-MiniLM-L6-v2,EMBEDDING_DIMENSION=384,SUPABASE_URL=...,SUPABASE_ANON_KEY=...,GOOGLE_API_KEY=...,CORS_ORIGINS=https://your-vercel-app.vercel.app"
```

#### Option 2: Render (`render.yaml` included)
1. Log in to [render.com](https://render.com) and click **New -> Blueprint** pointing to your GitHub repo (`render.yaml`).
2. Render builds `backend/Dockerfile` with CPU PyTorch and pre-caches `sentence-transformers/all-MiniLM-L6-v2`.
3. Configure secrets in Render Dashboard (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GOOGLE_API_KEY`, `CORS_ORIGINS`).
4. **Important:** Render Free Tier provides 512 MB RAM, whereas Sentence Transformers + PyTorch uses ~611 MB RSS. Select a 2 GB RAM tier on Render (paid) for reliable production stability, or use Google Cloud Run (`--memory 1Gi` or `2Gi`).
5. Verify `GET https://<your-backend-url>/health` returns HTTP `200`.

### Step C: Deploy Frontend to Vercel (Hobby Free Tier)
1. Log in to [vercel.com](https://vercel.com) and import the GitHub repository.
2. Set **Root Directory** to `frontend` (Framework Preset: `Vite`).
3. Add environment variables in Vercel Project Settings:
   - `VITE_API_BASE_URL` = `https://your-backend.onrender.com`
   - `VITE_SUPABASE_URL` = `https://your-project-ref.supabase.co`
   - `VITE_SUPABASE_ANON_KEY` = `your-supabase-anon-key`
4. Deploy, then add your live Vercel URL to `CORS_ORIGINS` on Render and to **Supabase -> Authentication -> URL Configuration -> Redirect URLs**.

### Step D: Verify Live Deployment
Run the included verification script against your live URLs:
```powershell
python backend/scripts/verify_live.py `
  --api-url https://your-backend.onrender.com `
  --supabase-url https://your-project-ref.supabase.co `
  --supabase-anon-key YOUR_ANON_KEY `
  --email your-test-user@example.com `
  --password YourTestPassword123!
```

---

## REST API Endpoints

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Health check, model config, and Supabase connectivity |
| `GET` | `/auth/me` | Bearer JWT | Returns authenticated Supabase user info |
| `DELETE` | `/auth/profile` | Bearer JWT | Deletes user documents, Storage PDFs, vectors, chats, and profile |
| `POST` | `/documents/upload` | Bearer JWT | Validates, extracts, chunks, embeds, and stores PDF |
| `GET` | `/documents` | Bearer JWT | Lists documents owned by the authenticated user |
| `GET` | `/documents/{document_id}` | Bearer JWT | Fetches single document metadata (enforces ownership) |
| `DELETE` | `/documents/{document_id}` | Bearer JWT | Deletes PDF from Storage and cascades chunks in DB |
| `POST` | `/chat/query` | Bearer JWT | Runs LangGraph RAGAVI workflow and persists conversation turns |
| `POST` | `/chat/stream` | Bearer JWT | Streams real-time status events, Gemini tokens, and final citations via SSE |
| `GET` | `/conversations` | Bearer JWT | Lists recent conversations for the user |
| `GET` | `/conversations/{conversation_id}/messages` | Bearer JWT | Fetches ordered message history and citations |
| `DELETE` | `/conversations/{conversation_id}` | Bearer JWT | Deletes conversation and its messages |
