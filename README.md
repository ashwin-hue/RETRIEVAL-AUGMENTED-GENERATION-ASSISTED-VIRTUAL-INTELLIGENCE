# RAGAVI — Retrieval-Augmented Generation Assisted Virtual Intelligence

**RAGAVI** (*Retrieval-Augmented Generation Assisted Virtual Intelligence*) is a cloud-hosted document intelligence and real-time voice AI assistant built with **React + Vite**, **FastAPI**, **PyMuPDF**, **LangChain**, **LangGraph**, **Sentence Transformers**, **Supabase (PostgreSQL + pgvector + Storage + Google OAuth)**, **Groq API**, **Microsoft Edge Neural TTS (`edge-tts`)**, and **Google Gemini API** (fallback).

Users sign in with Google OAuth, upload PDF documents, extract page-numbered text, index 384-dimensional vector embeddings into Supabase `pgvector`, stream real-time AI answers in **AI Chat** and live **Voice Chat**, listen via neural speech synthesis, inspect page citations, and manage persistent conversations.

---

## Architecture Summary

```
React 18 + Vite Frontend (Vercel)
        │  HTTPS REST + SSE + Supabase Auth Bearer JWT
        ▼
FastAPI Backend (Docker · Render / Cloud Container Runtime)
  ├── PyMuPDF               ──▶ PDF validation & page-by-page extraction
  ├── LangChain Splitters   ──▶ Overlapping text chunks with page metadata
  ├── Sentence Transformers ──▶ all-MiniLM-L6-v2 (384-d normalized CPU vectors)
  ├── Supabase Client       ──▶ Private PDF Storage + pgvector HNSW RPC + Chat DB
  ├── LangGraph StateGraph  ──▶ Intent routing -> pgvector retrieval -> Context eval
  ├── Groq API              ──▶ openai/gpt-oss-120b (Primary LLM) + whisper-large-v3-turbo (STT)
  ├── Google Gemini API     ──▶ gemini-3.8-flash (Fallback LLM)
  └── Edge Neural TTS       ──▶ edge-tts en-US-EmmaNeural (audio/mpeg voice output)
```

For pipeline diagrams, see [`ARCHITECTURE.md`](ARCHITECTURE.md).
For detailed implementation walkthroughs, see [`TECHNICAL_LEARNING_GUIDE.md`](TECHNICAL_LEARNING_GUIDE.md).

---

## Tech Stack Used in This Project

| Layer | Technology | Role in RAGAVI |
| --- | --- | --- |
| **Frontend UI** | **React 18**, **Vite 6**, **JavaScript**, **CSS** | Single-page workspace (`Overview`, `Documents`, `AI Chat`, `Voice Chat`, `Profile`) |
| **Frontend Libraries & Effects** | `@supabase/supabase-js`, `lucide-react`, `matter-js`, WebAudio `AudioContext` / `AnalyserNode`, `MediaRecorder`, Web Speech API | Google OAuth client, icons, interactive folder physics, WebGL2 backdrops (`Heatwave`, `Ferrofluid`), custom navigation/drawer surfaces (`OptionWheel`, `FolderFloat`, `Shredder`, `GlassSurface`), real-time voice audio capture & playback |
| **Frontend Hosting** | **Vercel** (`frontend/vercel.json`) | Static Vite SPA hosting with SPA rewrites and security headers |
| **Backend Framework** | **Python 3.12**, **FastAPI**, **Uvicorn** (`--workers 1`), **Pydantic v2** | Async/sync REST API, SSE streaming, schema validation, CORS, and JWT enforcement |
| **PDF Extraction** | **PyMuPDF** (`pymupdf`) | `%PDF-` file validation, SHA-256 deduplication, page-preserving text extraction |
| **Text Chunking** | **LangChain** (`langchain`, `langchain-core`, `langchain-text-splitters`) | `RecursiveCharacterTextSplitter` (`CHUNK_SIZE=750`, `CHUNK_OVERLAP=120`) and prompt templates |
| **AI Workflow Orchestration** | **LangGraph** (`langgraph` `StateGraph`) | Stateful routing across conversational, workspace-inventory, document-grounded RAG, and insufficient-context nodes |
| **Embeddings** | **Sentence Transformers** (`sentence-transformers/all-MiniLM-L6-v2`) on **CPU PyTorch** | 384-dimensional L2-normalized semantic embeddings pre-cached in Docker |
| **Primary LLM** | **Groq API** (`langchain-groq`, `openai/gpt-oss-120b`) | Fast token streaming and grounded / conversational answer generation |
| **Fallback LLM** | **Google Gemini API** (`langchain-google-genai`, `gemini-3.8-flash`) | Configurable fallback LLM when `LLM_PROVIDER=gemini` or Groq is unconfigured |
| **Voice Input (STT)** | **Groq Whisper** (`groq` SDK, `whisper-large-v3-turbo`) + Web Speech API | Speech-to-text via `POST /voice/transcribe` with VAD fallback from browser `SpeechRecognition` |
| **Voice Output (TTS)** | **Microsoft Edge Neural TTS** (`edge-tts`, `en-US-EmmaNeural`) + Web `SpeechSynthesis` | Neural `audio/mpeg` speech via `POST /voice/speak` for Voice Chat and Chat speaker playback |
| **Database, Vector Store, Auth & Storage** | **Supabase** (PostgreSQL + `pgvector`, Storage, Auth, RLS) | `documents`, `document_chunks` (`vector(384)` + HNSW index), `conversations`, `messages`, `match_document_chunks` RPC, private `documents` bucket, and Google OAuth 2.0 JWTs |
| **Backend Container & Automation** | **Docker** (`backend/Dockerfile`), **Render** (`render.yaml`), **GitHub Actions** | Single-worker slim Python 3.12 container and optional Supabase keep-alive cron workflow |

---

## Project Structure

```
.
├── .github/workflows/
│   └── supabase-keepalive.yml          # Optional 4-day ping preventing Supabase Free Tier pause
├── .gitignore
├── ARCHITECTURE.md                     # Architecture & workflow diagrams
├── README.md
├── TECHNICAL_LEARNING_GUIDE.md         # In-depth technical reference guide
├── render.yaml                         # Render Docker blueprint
├── supabase/
│   ├── setup_all.sql                   # Combined database + pgvector + RLS + storage setup script
│   └── migrations/
│       ├── 001_initial_schema.sql      # pgvector, 4 tables, HNSW index, RLS, private bucket
│       └── 002_match_document_chunks.sql # Cosine similarity RPC function
├── backend/
│   ├── .env.example
│   ├── Dockerfile                      # Python 3.12 slim + CPU PyTorch + pre-cached MiniLM model
│   ├── requirements.txt
│   └── app/
│       ├── main.py                     # FastAPI entry point, CORS, lifespan warmup, PostgREST handlers
│       ├── core/                       # Settings, Supabase Auth JWT verification, Supabase clients
│       ├── schemas/                    # Pydantic models for health, documents, chat, voice
│       ├── services/                   # PDF extraction, chunking, embeddings, storage, pgvector retriever
│       ├── rag/                        # LangGraph StateGraph, prompts, Groq/Gemini LLM factory
│       └── api/                        # Routes for health, auth, documents, chat, and voice
└── frontend/
    ├── .env.example
    ├── index.html
    ├── package.json
    ├── package-lock.json
    ├── vercel.json                     # Vercel SPA rewrite & HTTP security headers
    ├── vite.config.js
    └── src/
        ├── App.jsx
        ├── main.jsx
        ├── api/                        # FastAPI HTTP/SSE/audio client & Supabase Auth client
        ├── assets/                     # Sign-in hero artwork
        ├── components/                 # Auth, Dashboard, Documents, AI Chat, Voice Chat, Profile, Status pages
        ├── styles/                     # Design tokens, global CSS, and component layout styles
        └── utils/                      # Routing, plain-text formatting, voice segmentation & neural speech player
```

---

## Local Development Setup

### 1. Configure Supabase (`PostgreSQL + pgvector + Storage + Google OAuth`)
1. Open your Supabase Dashboard **SQL Editor** and run [`supabase/setup_all.sql`](supabase/setup_all.sql) (or run `001_initial_schema.sql` then `002_match_document_chunks.sql` in order).
2. Enable **Google** under **Authentication -> Providers -> Google**:
   - Add your Supabase callback URL (`https://<your-project-ref>.supabase.co/auth/v1/callback`) as an Authorized Redirect URI in Google Cloud Console.
   - Copy your Google Client ID and Client Secret into Supabase.
   - Under **Authentication -> URL Configuration**, set **Site URL** (e.g., `http://localhost:5173` or your Vercel URL) and add both local and production URLs to **Redirect URLs**.
3. Copy your **Project URL** and **anon key** from **Project Settings -> API**.
4. Create a **Groq API Key** in [GroqCloud Console](https://console.groq.com/keys) (and optionally a **Gemini API Key** in [Google AI Studio](https://aistudio.google.com/apikey) for fallback).

### 2. Run the FastAPI Backend
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install torch --index-url https://download.pytorch.org/whl/cpu
pip install -r requirements.txt
copy .env.example .env
# Set SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, GROQ_API_KEY (and optional GOOGLE_API_KEY)
uvicorn app.main:app --reload --port 8000
```

### 3. Run the React + Vite Frontend
```powershell
cd frontend
npm install
copy .env.example .env
# Set VITE_API_BASE_URL=http://localhost:8000, VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY
npm run dev
```
Open `http://localhost:5173`.

---

## Cloud Deployment Guide

### 1. Deploy Backend (`Docker` on Render or Google Cloud Run)
- **Memory note:** Loading CPU PyTorch + `sentence-transformers/all-MiniLM-L6-v2` with `--workers 1` requires **~611 MB RSS**. Render's 512 MB Free plan can hit `OOMKilled` crashes under load; use a **2 GB** Render instance via [`render.yaml`](render.yaml) or deploy [`backend/Dockerfile`](backend/Dockerfile) to a container host with at least **1–2 GiB RAM** (such as Google Cloud Run).
- Set environment variables: `ENVIRONMENT=production`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `LLM_PROVIDER=groq`, `GROQ_API_KEY`, `GROQ_MODEL=openai/gpt-oss-120b`, optional `GOOGLE_API_KEY`, `GEMINI_MODEL=gemini-3.8-flash`, `EMBEDDING_MODEL_NAME=sentence-transformers/all-MiniLM-L6-v2`, `EMBEDDING_DIMENSION=384`, and `CORS_ORIGINS=https://your-app.vercel.app`.
- Verify `GET https://<your-backend-url>/health` returns HTTP `200`.

### 2. Deploy Frontend (`Vercel`)
1. Import the GitHub repository in [vercel.com](https://vercel.com) with **Root Directory** set to `frontend` (Framework Preset: `Vite`).
2. Add environment variables in Vercel:
   - `VITE_API_BASE_URL` = `https://<your-backend-url>`
   - `VITE_SUPABASE_URL` = `https://<your-project-ref>.supabase.co`
   - `VITE_SUPABASE_ANON_KEY` = your Supabase anon key
3. Redeploy and ensure your live Vercel URL is listed in backend `CORS_ORIGINS` and Supabase **Authentication -> URL Configuration -> Redirect URLs**.

---

## REST API Endpoints

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Health check, active LLM/embedding config, and Supabase connectivity |
| `GET` | `/auth/me` | Bearer JWT | Returns authenticated Supabase user info |
| `DELETE` | `/auth/profile` | Bearer JWT | Deletes user documents, Storage PDFs, vector chunks, chats, and profile |
| `POST` | `/documents/upload` | Bearer JWT | Validates, extracts, chunks, embeds, and stores a PDF |
| `GET` | `/documents` | Bearer JWT | Lists documents owned by the authenticated user |
| `GET` | `/documents/{document_id}` | Bearer JWT | Fetches single document metadata (enforces ownership) |
| `DELETE` | `/documents/{document_id}` | Bearer JWT | Deletes PDF from Storage and cascades chunks in PostgreSQL |
| `POST` | `/chat/query` | Bearer JWT | Runs the LangGraph RAGAVI pipeline and persists conversation turns |
| `POST` | `/chat/stream` | Bearer JWT | Streams status stages, LLM tokens, and final citations over SSE |
| `GET` | `/conversations` | Bearer JWT | Lists recent conversations for the authenticated user |
| `GET` | `/conversations/{conversation_id}/messages` | Bearer JWT | Fetches ordered message history and citations |
| `DELETE` | `/conversations/{conversation_id}` | Bearer JWT | Deletes a conversation and its messages |
| `POST` | `/voice/transcribe` | Bearer JWT | Transcribes recorded audio clips using Groq `whisper-large-v3-turbo` |
| `POST` | `/voice/speak` | Bearer JWT | Synthesizes speech audio (`audio/mpeg`) using `edge-tts` (`en-US-EmmaNeural`) |
