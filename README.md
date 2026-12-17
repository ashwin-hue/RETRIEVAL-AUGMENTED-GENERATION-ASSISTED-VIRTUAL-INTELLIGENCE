<div align="center">

<h1><img src="docs/assets/hero.svg" alt="RAGAVI — Retrieval-Augmented Generation Assisted Virtual Intelligence" width="100%"></h1>

<img src="docs/assets/tagline.svg" alt="Chat with your PDFs in real time. Page-cited answers, streamed live. Talk to your documents with voice." width="720">

<br><br>

<img src="docs/assets/stack-marquee.svg" alt="Technology stack: React, Vite, Netlify, FastAPI, PyMuPDF, LangChain, LangGraph, ONNX Runtime, Supabase pgvector, Groq, Gemini, edge-tts" width="100%">

</div>

<br>

**RAGAVI** (*Retrieval-Augmented Generation Assisted Virtual Intelligence*) is a cloud-hosted document intelligence and real-time voice AI assistant built with **React + Vite**, **FastAPI**, **PyMuPDF**, **LangChain**, **LangGraph**, **ONNX Runtime** (`sentence-transformers/all-MiniLM-L6-v2`), **Supabase (PostgreSQL + pgvector + Storage + Google OAuth)**, **Groq API**, **Microsoft Edge Neural TTS (`edge-tts`)**, and **Google Gemini API** (fallback).

Users sign in with Google OAuth, upload PDF documents, extract page-numbered text, index 384-dimensional vector embeddings into Supabase `pgvector`, stream real-time AI answers in **AI Chat** and live **Voice Chat**, listen via neural speech synthesis, inspect page citations, and manage persistent conversations across desktop and mobile devices.

<div align="center">
<img src="docs/assets/stats.svg" alt="384-d embeddings, 750/120 chunking, 14 REST endpoints, about 208 MB backend memory" width="100%">
</div>

<img src="docs/assets/divider.svg" alt="" width="100%">

## 🏗️ Architecture Summary

<div align="center">
<img src="docs/assets/architecture.svg" alt="Animated architecture diagram: React frontend on Netlify, FastAPI backend, Supabase, Groq, Gemini and edge-tts" width="100%">
</div>

<details>
<summary><b>Plain-text architecture diagram</b></summary>

```
React 18 + Vite Frontend (Netlify · Responsive Desktop & Mobile SPA)
        │  HTTPS REST + SSE + Supabase Auth Bearer JWT + Cold-Start Wake Polling
        ▼
FastAPI Backend (Docker · Render Free 512 MB · --workers 1)
  ├── PyMuPDF               ──▶ PDF validation & page-by-page extraction
  ├── LangChain Splitters   ──▶ Overlapping text chunks with page metadata
  ├── Embeddings (ONNX)     ──▶ all-MiniLM-L6-v2 (384-d normalized vectors via onnxruntime)
  ├── Supabase Client       ──▶ Private PDF Storage + pgvector HNSW RPC + Chat DB
  ├── LangGraph StateGraph  ──▶ Intent routing -> pgvector retrieval -> Context eval
  ├── Groq API              ──▶ openai/gpt-oss-120b (Primary LLM) + whisper-large-v3-turbo (STT)
  ├── Google Gemini API     ──▶ gemini-3.8-flash (Fallback LLM)
  └── Edge Neural TTS       ──▶ edge-tts en-US-EmmaNeural (audio/mpeg voice output)
```

</details>

For pipeline diagrams, see [`ARCHITECTURE.md`](ARCHITECTURE.md).
For detailed implementation walkthroughs, see [`TECHNICAL_LEARNING_GUIDE.md`](TECHNICAL_LEARNING_GUIDE.md).

<img src="docs/assets/divider.svg" alt="" width="100%">

## ⚡ How It Works

### 1. Document Ingestion

<div align="center">
<img src="docs/assets/ingestion-pipeline.svg" alt="Animated ingestion pipeline: upload, validate, extract, chunk, embed, index" width="100%">
</div>

- **Validate:** every upload must start with the `%PDF-` header, stay within `MAX_FILE_SIZE_MB=10`, and is deduplicated per user by SHA-256.
- **Extract:** PyMuPDF reads text page by page so every chunk preserves its exact page number.
- **Chunk:** LangChain's `RecursiveCharacterTextSplitter` creates overlapping chunks (`CHUNK_SIZE=750`, `CHUNK_OVERLAP=120`).
- **Embed & index:** quantized `sentence-transformers/all-MiniLM-L6-v2` running on **ONNX Runtime** produces 384-dimensional L2-normalized vectors stored in `document_chunks` (`vector(384)` with HNSW cosine index), while the source PDF lives in the private `documents` Supabase Storage bucket.

### 2. From Question to Cited Answer

<div align="center">
<img src="docs/assets/query-flow.svg" alt="Animated LangGraph flow: intent router, conversational, workspace inventory, document RAG, context evaluation, insufficient context, answer generation, streamed response" width="100%">
</div>

- A **LangGraph `StateGraph`** routes each turn across conversational chat, workspace document inventory, or document-grounded RAG retrieval.
- The RAG path executes `match_document_chunks` RPC (cosine similarity over `pgvector`) and evaluates whether retrieved evidence suffices; weak matches route to an honest insufficient-context response instead of hallucinating.
- **Groq** (`openai/gpt-oss-120b`) streams the answer, with **Google Gemini** (`gemini-3.8-flash`) available as a configurable fallback.
- `POST /chat/stream` emits status stages, live token deltas, and verified page citations over SSE, persisting threads in `conversations` and `messages`.

### 3. Real-Time Voice Chat

<div align="center">
<img src="docs/assets/voice-pipeline.svg" alt="Animated voice pipeline: speak, transcribe, retrieve, generate, synthesize, play" width="100%">
</div>

- The browser captures speech via `MediaRecorder` with voice-activity detection (`AudioContext` / `AnalyserNode`) and Web Speech API `SpeechRecognition` support.
- `POST /voice/transcribe` transcribes audio clips with Groq `whisper-large-v3-turbo` and passes questions through the RAGAVI LangGraph pipeline.
- `POST /voice/speak` synthesizes natural speech via `edge-tts` (`en-US-EmmaNeural`) as `audio/mpeg`, driving live WebAudio playback and reactive WebGL `Ferrofluid` spikes.

<img src="docs/assets/divider.svg" alt="" width="100%">

## 🧰 Tech Stack Used in This Project

| Layer | Technology | Role in RAGAVI |
| --- | --- | --- |
| **Frontend UI** | **React 18**, **Vite 6**, **JavaScript**, **CSS** | Responsive workspace across desktop, tablet, and mobile (`Overview`, `Documents`, `AI Chat`, `Voice Chat`, `Profile`, `BackendWakeScreen`, `404`/`Offline` views) |
| **Frontend Libraries & Effects** | `@supabase/supabase-js`, `lucide-react`, `matter-js`, WebAudio `AudioContext` / `AnalyserNode`, `MediaRecorder`, Web Speech API | Google OAuth client, icons, interactive folder physics, WebGL2 backdrops (`Heatwave`, `Ferrofluid`), custom navigation/drawer surfaces (`OptionWheel`, `FolderFloat`, `Shredder`, `GlassSurface`), real-time voice capture & playback |
| **Frontend Hosting** | **Netlify** (`frontend/netlify.toml`, `frontend/public/_redirects`), **Vercel** (`frontend/vercel.json`) | Static Vite SPA hosting with SPA fallback rewrites, security headers, and `SECRETS_SCAN_OMIT_KEYS` for public `VITE_*` variables |
| **Backend Framework** | **Python 3.12**, **FastAPI**, **Uvicorn** (`--workers 1`), **Pydantic v2** | Async/sync REST API, SSE streaming, schema validation, CORS, and JWT enforcement |
| **PDF Extraction** | **PyMuPDF** (`pymupdf`) | `%PDF-` file validation, SHA-256 deduplication, page-preserving text extraction |
| **Text Chunking** | **LangChain** (`langchain`, `langchain-core`, `langchain-text-splitters`) | `RecursiveCharacterTextSplitter` (`CHUNK_SIZE=750`, `CHUNK_OVERLAP=120`) and prompt templates |
| **AI Workflow Orchestration** | **LangGraph** (`langgraph` `StateGraph`) | Stateful routing across conversational, workspace-inventory, document-grounded RAG, and insufficient-context nodes |
| **Embeddings** | **ONNX Runtime** (`onnxruntime`) + `tokenizers` (`sentence-transformers/all-MiniLM-L6-v2` quantized) | 384-d L2-normalized semantic vectors (~208 MB total backend RSS, fits 512 MB free tiers without PyTorch) |
| **Primary LLM** | **Groq API** (`langchain-groq`, `openai/gpt-oss-120b`) | Fast token streaming and grounded / conversational answer generation |
| **Fallback LLM** | **Google Gemini API** (`langchain-google-genai`, `gemini-3.8-flash`) | Configurable fallback LLM when `LLM_PROVIDER=gemini` or Groq is unconfigured |
| **Voice Input (STT)** | **Groq Whisper** (`groq` SDK, `whisper-large-v3-turbo`) + Web Speech API | Speech-to-text via `POST /voice/transcribe` with VAD fallback from browser `SpeechRecognition` |
| **Voice Output (TTS)** | **Microsoft Edge Neural TTS** (`edge-tts`, `en-US-EmmaNeural`) + Web `SpeechSynthesis` | Neural `audio/mpeg` speech via `POST /voice/speak` for Voice Chat and Chat speaker playback |
| **Database, Vector Store, Auth & Storage** | **Supabase** (PostgreSQL + `pgvector`, Storage, Auth, RLS) | `documents`, `document_chunks` (`vector(384)` + HNSW index), `conversations`, `messages`, `match_document_chunks` RPC, private `documents` bucket, and Google OAuth 2.0 JWTs |
| **Backend Container & Automation** | **Docker** (`backend/Dockerfile`), **Render** (`render.yaml`), **GitHub Actions** | Single-worker slim Python 3.12 container with pre-cached ONNX model and optional Supabase keep-alive cron workflow |

<img src="docs/assets/divider.svg" alt="" width="100%">

## 📁 Project Structure

```
.
├── .github/workflows/
│   └── supabase-keepalive.yml          # Optional 4-day ping preventing Supabase Free Tier pause
├── .gitignore
├── ARCHITECTURE.md                     # Architecture & workflow diagrams
├── README.md
├── TECHNICAL_LEARNING_GUIDE.md         # In-depth technical reference guide
├── render.yaml                         # Render Docker blueprint (Free 512 MB)
├── docs/
│   └── assets/                         # Animated SVG visuals used by this README
├── supabase/
│   ├── setup_all.sql                   # Combined database + pgvector + RLS + storage setup script
│   └── migrations/
│       ├── 001_initial_schema.sql      # pgvector, 4 tables, HNSW index, RLS, private bucket
│       └── 002_match_document_chunks.sql # Cosine similarity RPC function
├── backend/
│   ├── .env.example
│   ├── Dockerfile                      # Python 3.12 slim + ONNX Runtime + pre-cached MiniLM ONNX model
│   ├── requirements.txt
│   └── app/
│       ├── main.py                     # FastAPI entry point, CORS, lifespan warmup, PostgREST handlers
│       ├── core/                       # Settings, Supabase Auth JWT verification, Supabase clients
│       ├── schemas/                    # Pydantic models for health, documents, chat, voice
│       ├── services/                   # PDF extraction, chunking, ONNX embeddings, storage, pgvector retriever
│       ├── rag/                        # LangGraph StateGraph, prompts, Groq/Gemini LLM factory
│       └── api/                        # Routes for health, auth, documents, chat, and voice
└── frontend/
    ├── .env.example
    ├── index.html
    ├── netlify.toml                    # Netlify build, SPA redirects, security headers & secrets-scan config
    ├── package.json
    ├── package-lock.json
    ├── vercel.json                     # Optional Vercel SPA rewrite & HTTP security headers
    ├── vite.config.js
    ├── public/
    │   └── _redirects                  # Static SPA fallback rule for dist/ deployments
    └── src/
        ├── App.jsx                     # App shell, responsive nav, backend wake pre-warming & routing
        ├── main.jsx
        ├── api/                        # FastAPI HTTP/SSE/audio client & Supabase Auth client
        ├── assets/                     # Sign-in hero artwork
        ├── components/                 # Auth, Dashboard, Documents, AI Chat, Voice Chat, Profile, Wake & Status pages
        ├── styles/                     # Design tokens, global CSS, and responsive layout styles
        └── utils/                      # Routing, plain-text formatting, voice segmentation & neural speech player
```

<img src="docs/assets/divider.svg" alt="" width="100%">

## 🚀 Local Development Setup

<div align="center">
<img src="docs/assets/terminal.svg" alt="Animated terminal: start the backend with uvicorn, then the frontend with npm run dev" width="100%">
</div>

### 1. Configure Supabase (`PostgreSQL + pgvector + Storage + Google OAuth`)
1. Open your Supabase Dashboard **SQL Editor** and run [`supabase/setup_all.sql`](supabase/setup_all.sql) (or run `001_initial_schema.sql` then `002_match_document_chunks.sql` in order).
2. Enable **Google** under **Authentication -> Providers -> Google**:
   - Add your Supabase callback URL (`https://<your-project-ref>.supabase.co/auth/v1/callback`) as an Authorized Redirect URI in Google Cloud Console.
   - Copy your Google Client ID and Client Secret into Supabase.
   - Under **Authentication -> URL Configuration**, set **Site URL** (e.g., `http://localhost:5173` or your live Netlify URL) and add both local (`http://localhost:5173/**`) and production (`https://<your-site>.netlify.app/**`) URLs to **Redirect URLs**.
3. Copy your **Project URL** and **anon key** from **Project Settings -> API**.
4. Create a **Groq API Key** in [GroqCloud Console](https://console.groq.com/keys) (and optionally a **Gemini API Key** in [Google AI Studio](https://aistudio.google.com/apikey) for fallback).

### 2. Run the FastAPI Backend
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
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

<img src="docs/assets/divider.svg" alt="" width="100%">

## ☁️ Cloud Deployment Guide

<div align="center">
<img src="docs/assets/deploy-pipeline.svg" alt="Animated deployment flow: Supabase, backend image, backend host, Netlify frontend, health check" width="100%">
</div>

### 1. Deploy Backend (`Docker` on Render Free 512 MB)
- **Memory footprint:** Quantized `onnxruntime` (`onnx/model_quint8_avx2.onnx` for `sentence-transformers/all-MiniLM-L6-v2`) with `--workers 1` runs at **~208 MB RSS**, fitting comfortably inside **Render's 512 MB Free tier** (via [`render.yaml`](render.yaml) or [`backend/Dockerfile`](backend/Dockerfile)).
- Set environment variables: `ENVIRONMENT=production`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `LLM_PROVIDER=groq`, `GROQ_API_KEY`, `GROQ_MODEL=openai/gpt-oss-120b`, optional `GOOGLE_API_KEY`, `GEMINI_MODEL=gemini-3.8-flash`, `EMBEDDING_MODEL_NAME=sentence-transformers/all-MiniLM-L6-v2`, `EMBEDDING_DIMENSION=384`, and `CORS_ORIGINS=https://<your-site>.netlify.app,http://localhost:5173`.
- Verify `GET https://<your-backend-url>/health` returns HTTP `200`.
- **Cold-start handling:** Free Render instances sleep after 15 minutes of inactivity (~50s boot). [`App.jsx`](frontend/src/App.jsx) pre-warms `/health` on load and presents [`BackendWakeScreen.jsx`](frontend/src/components/BackendWakeScreen.jsx) until ready.

### 2. Deploy Frontend (`Netlify` / `Vercel`)
1. Import the GitHub repository in **Netlify** with **Base directory** = `frontend`, **Build command** = `npm run build`, and **Publish directory** = `dist` (configured in [`frontend/netlify.toml`](frontend/netlify.toml)).
2. Add build-scoped environment variables in **Netlify → Site configuration → Environment variables**:
   - `VITE_API_BASE_URL` = `https://<your-backend-url>`
   - `VITE_SUPABASE_URL` = `https://<your-project-ref>.supabase.co`
   - `VITE_SUPABASE_ANON_KEY` = your Supabase anon key
   - `SECRETS_SCAN_OMIT_KEYS` = `VITE_SUPABASE_URL,VITE_SUPABASE_ANON_KEY,VITE_SUPABASE_PUBLISHABLE_KEY,VITE_API_BASE_URL`
3. Trigger **Clear cache and deploy site**, and ensure your live Netlify URL is listed in Supabase **Authentication -> URL Configuration -> Redirect URLs** and backend `CORS_ORIGINS`.

<img src="docs/assets/divider.svg" alt="" width="100%">

## 🔌 REST API Endpoints

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Health check, active LLM/embedding config, and Supabase connectivity |
| `GET` | `/auth/me` | Bearer JWT | Returns authenticated Supabase user info |
| `DELETE` | `/auth/profile` | Bearer JWT | Deletes user documents, Storage PDFs, vector chunks, chats, and profile |
| `POST` | `/documents/upload` | Bearer JWT | Validates, extracts, chunks, embeds, and stores a PDF |
| `GET` | `/documents` | Bearer JWT | Lists documents owned by the authenticated user |
| `GET` | `/documents/{document_id}` | Bearer JWT | Fetches single document metadata (enforces ownership) |
| `DELETE` | `/documents/{document_id}` | Bearer JWT | Deletes PDF from Storage and cascades chunks in PostgreSQL |
| `POST` | `/chat/query` | Bearer JWT | Runs the LangGraph RAG pipeline and persists conversation turns |
| `POST` | `/chat/stream` | Bearer JWT | Streams status stages, LLM tokens, and final citations over SSE |
| `GET` | `/conversations` | Bearer JWT | Lists recent conversations for the authenticated user |
| `GET` | `/conversations/{conversation_id}/messages` | Bearer JWT | Fetches ordered message history and citations |
| `DELETE` | `/conversations/{conversation_id}` | Bearer JWT | Deletes a conversation and its messages |
| `POST` | `/voice/transcribe` | Bearer JWT | Transcribes recorded audio clips using Groq `whisper-large-v3-turbo` |
| `POST` | `/voice/speak` | Bearer JWT | Synthesizes speech audio (`audio/mpeg`) using `edge-tts` (`en-US-EmmaNeural`) |

<br>

<div align="center">
<img src="docs/assets/footer.svg" alt="Upload. Ask. Listen." width="100%">
</div>
