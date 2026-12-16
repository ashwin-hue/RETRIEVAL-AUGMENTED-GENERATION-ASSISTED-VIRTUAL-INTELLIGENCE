# RAGAVI — Retrieval-Augmented Generation Assisted Virtual Intelligence: Complete Technical Learning & Interview Preparation Guide

This guide documents the **exact implemented architecture, code, SQL migrations, design decisions, test results, and cloud deployment engineering** of **RAGAVI** (*Retrieval-Augmented Generation Assisted Virtual Intelligence*), a cloud-first real-time voice and RAG document intelligence assistant.

Every file path, SQL table, Python package, constant, and measurement cited in this document reflects the actual codebase and verified local runs.

---

## Table of Contents

- [A. Project Overview](#a-project-overview)
- [B. Technology Inventory](#b-technology-inventory)
- [C. Python Dependencies (`backend/requirements.txt`)](#c-python-dependencies-backendrequirementstxt)
- [D. RAG Fundamentals](#d-rag-fundamentals)
- [E. Sentence Transformers](#e-sentence-transformers)
- [F. Supabase and pgvector](#f-supabase-and-pgvector)
- [G. LangChain](#g-langchain)
- [H. LangGraph](#h-langgraph)
- [I. Gemini API](#i-gemini-api)
- [J. FastAPI](#j-fastapi)
- [K. React Frontend](#k-react-frontend)
- [L. Cloud Architecture](#l-cloud-architecture)
- [M. Complete Code Walkthrough](#m-complete-code-walkthrough)
- [N. Architecture Diagrams](#n-architecture-diagrams)
- [O. Testing and Evaluation](#o-testing-and-evaluation)
- [P. Design Decisions (Supabase pgvector vs ChromaDB)](#p-design-decisions-supabase-pgvector-vs-chromadb)
- [Q. Interview Preparation (170 Questions & Answers)](#q-interview-preparation-170-questions--answers)
- [R. Quick Revision](#r-quick-revision)

---

## A. Project Overview

### 1. Project Objective
Build a persistent, cloud-hosted real-time AI voice & document assistant (**RAGAVI — Retrieval-Augmented Generation Assisted Virtual Intelligence**) where authenticated users can upload multi-page PDF files, store both raw files and vector embeddings in the cloud, converse naturally via live streaming text or bidirectional **Voice Chat (VC)**, receive answers grounded in their documents with exact page citations, and preserve multi-turn conversation history—without relying on a local laptop staying switched on.

### 2. Problem Statement
Standard Large Language Models (LLMs) such as Gemini have three structural limitations when applied directly to private documents:
1. **No access to private knowledge**: An LLM's pre-training weights do not contain your internal PDFs, HR policies, contracts, or engineering notes.
2. **Hallucination under uncertainty**: When asked about details it does not know, a standard chat model tends to generate fluent but fabricated claims.
3. **Lack of verifiable provenance**: Without explicit retrieval metadata, a model cannot accurately tell a user *which file* and *which page* proved a statement.

### 3. Complete End-to-End Workflow
1. **Authentication**: A user signs in with **Google OAuth 2.0** via **Supabase Auth** in the React frontend, receiving a short-lived **JWT access token**.
2. **Document Upload & Validation**: The user uploads a PDF to `POST /documents/upload`. FastAPI verifies the `.pdf` extension, MIME type, file size (`<= 10 MB`), `%PDF-` magic header, and SHA-256 hash deduplication.
3. **Extraction & Chunking**: **PyMuPDF (`pymupdf`)** extracts clean text page-by-page (`1`-indexed `page_number`). **LangChain (`RecursiveCharacterTextSplitter`)** splits each page into overlapping chunks (`750` characters, `120` overlap) while retaining exact `page_number` and sequential `chunk_index` metadata.
4. **Vector Embedding & Persistence**: **Sentence Transformers (`sentence-transformers/all-MiniLM-L6-v2`)** computes L2-normalized **384-dimensional** embeddings on CPU (`batch_size=8`). The raw PDF is stored in a private **Supabase Storage** bucket (`documents`), and chunks + vectors are stored in **Supabase PostgreSQL (`document_chunks` table)** indexed by a `pgvector` HNSW cosine index. Only after all steps succeed is `documents.processing_status` updated from `'processing'` to `'completed'`.
5. **Question Answering (RAG)**: When the user submits a question via `POST /chat/query`, FastAPI loads recent conversation history, then runs a compiled **LangGraph `StateGraph`**:
   - **`retrieve_context`**: Embeds the question into a 384-d vector and invokes `match_document_chunks` RPC in Supabase `pgvector`.
   - **`evaluate_context`**: Checks whether retrieved chunks meet `SIMILARITY_THRESHOLD = 0.28` and builds numbered `[Source N]` context blocks.
   - **Conditional Branch (`route_after_evaluation`)**:
     - If sufficient context exists -> **`generate_answer`** invokes **Gemini (`gemini-3.8-flash`)** via **LangChain (`ChatGoogleGenerativeAI`)**, parses cited `[Source N]` markers, deduplicates citations by `(document_id, page_number)`, and returns grounded answers.
     - If no chunk passes the threshold -> **`insufficient_context`** skips Gemini and clearly tells the user the answer is unavailable in the uploaded PDFs, returning `citations: []`.
6. **Persistence**: Both user and assistant turns (including `sources` JSONB) are saved in Supabase's `messages` and `conversations` tables.

### 4. Why RAG Is Appropriate Here
- **Compared to Fine-Tuning**: Fine-tuning updates model weights slowly, costs money/GPU hours, cannot easily "delete" a confidential document once trained into weights, and still hallucinates exact quotes or page numbers. RAG updates instantaneously whenever a PDF is uploaded or deleted (`DELETE /documents/{id}`).
- **Compared to Stuffing Full PDFs into Context**: Even though Gemini supports 1M+ input tokens, sending entire multi-PDF collections on every chat turn increases latency, hits free-tier Tokens-Per-Minute (TPM) limits rapidly, raises costs, and weakens needle-in-a-haystack focus. Semantic retrieval via `pgvector` injects only the top-K (`5`) most relevant chunks with exact page provenance.

---

## B. Technology Inventory

| Technology | What It Is | Why Selected | Where Used | Problem Solved | If Removed | Alternatives | Advantages / Disadvantages |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **React 18 + Vite** | Component-based UI library + fast ES-module bundler | Fast dev server, clean SPA build (`dist/`), rich ecosystem | `frontend/src/*` | Interactive multi-view SaaS workspace (Overview, Docs, Chat) | No web UI; users would need curl/Swagger | Next.js, Vue, Svelte | **Pro:** Simple SPA deployment on Vercel; **Con:** Client-only rendering (SEO irrelevant for auth app) |
| **CSS Custom Properties** | Native browser styling tokens & responsive media queries | Explicit control without Tailwind build complexity; beginner-readable | `frontend/src/styles/*` | Cohesive dark SaaS theme & mobile collapse | Unstyled HTML | Tailwind CSS, Styled Components | **Pro:** Zero runtime overhead, easy to explain; **Con:** More manual CSS classes |
| **FastAPI** | Modern async-capable Python web framework | Automatic OpenAPI docs (`/docs`), Pydantic validation, dependency injection | `backend/app/main.py`, `backend/app/api/*` | Exposes typed REST endpoints & enforces JWT auth | No HTTP API layer | Flask, Django REST Framework | **Pro:** Fast, typed, OpenAPI built-in; **Con:** Fewer batteries included than Django |
| **Pydantic v2** | Data validation and settings management library | Runtime type checking & `.env` parsing | `backend/app/core/config.py`, `backend/app/schemas/*` | Rejects malformed payloads & invalid config early | Fragile manual dict checking | Marshmallow, dataclasses | **Pro:** Fast Rust `pydantic-core`; **Con:** Slight learning curve for validators |
| **PyMuPDF (`pymupdf`)** | High-speed C-backed PDF parsing library | Extracts accurate per-page text and supports in-memory byte streams | `backend/app/services/pdf_service.py`, `sample_docs/generate_samples.py` | Converts binary PDF bytes into page-numbered text | Cannot read uploaded PDFs | `pypdf`, `pdfplumber`, Unstructured | **Pro:** Very fast, clean page API; **Con:** Does not OCR scanned images without Tesseract |
| **LangChain** | Modular LLM application framework (`langchain-core`, `text-splitters`, `google-genai`) | Standardized `Document`, `RecursiveCharacterTextSplitter`, `BaseRetriever`, `ChatPromptTemplate`, LCEL | `chunking_service.py`, `vector_store_service.py`, `rag/prompts.py`, `rag/graph.py` | Cleanly composes chunking, custom pgvector retriever, prompts, and Gemini calls | Manual string slicing & custom HTTP glue code | LlamaIndex, raw SDK calls | **Pro:** Clean abstractions & swappable LLMs; **Con:** Frequent major version changes |
| **LangGraph** | Stateful directed-graph orchestration engine | Explicit nodes, shared `TypedDict` state, and conditional routing edges | `backend/app/rag/graph.py`, `backend/app/rag/state.py` | Enforces relevance threshold gate before calling Gemini | Unconditional LLM calls even on irrelevant queries | Plain `if/else` Python functions, CrewAI | **Pro:** Inspectable workflow & extensible loops; **Con:** Adds slight structural boilerplate |
| **Sentence Transformers** | Python framework for dense transformer text embeddings | Produces high-quality semantic embeddings locally without external embedding API quotas | `backend/app/services/embedding_service.py` | Converts PDF chunks & questions into 384-d vectors | Cannot compute vector embeddings for pgvector | Gemini Embeddings API, OpenAI `text-embedding-3-small`, FastEmbed | **Pro:** Zero per-token API cost, consistent 384-d vectors; **Con:** Consumes ~611 MB RAM with PyTorch |
| **PyTorch (CPU)** | Deep learning tensor runtime | Required execution engine for `SentenceTransformer` weights | `backend/Dockerfile`, `backend/.venv` | Executes forward pass of MiniLM transformer layers | `SentenceTransformer` cannot run tensor ops | ONNX Runtime (`fastembed`), CUDA PyTorch | **Pro:** Full model compatibility; **Con:** ~126 MB wheel + ~328 MB baseline RAM on import |
| **Supabase PostgreSQL + `pgvector`** | Managed Postgres database with vector column & index extension | Single persistent cloud database for relational tables, vector storage, similarity search, Auth, and Storage | `supabase/migrations/*.sql`, `vector_store_service.py` | Replaces ephemeral ChromaDB with multi-user, RLS-protected cloud vector search | No persistent storage or semantic search | Pinecone + Postgres, Qdrant + Postgres, Neon | **Pro:** Unified SQL joins + RLS + Storage on free tier; **Con:** 500 MB DB cap & 7-day pause on Free |
| **Supabase Storage** | S3-compatible object storage tied to Postgres RLS | Stores original PDF binaries privately per user | `storage_service.py`, `001_initial_schema.sql` | Keeps raw PDFs persistent when stateless containers sleep/restart | Local disk loses files on container restart | AWS S3, Cloudflare R2 | **Pro:** Same auth JWT & RLS as DB; **Con:** 1 GB free limit |
| **Google Gemini API (`gemini-3.8-flash`)** | Multimodal generative LLM via `google-genai` | Fast response latency, strong grounding instruction following, free tier in AI Studio | `backend/app/rag/graph.py` | Synthesizes cited natural-language answers from retrieved chunks | Retrieval returns raw text snippets with no synthesis | OpenAI GPT-4o-mini, Anthropic Claude, Groq Llama | **Pro:** Free tier without credit card, large context; **Con:** Free tier rate limits (RPM/TPM/RPD) |

---

## C. Python Dependencies (`backend/requirements.txt`)

Below is every line in `backend/requirements.txt`, along with the exact installed version verified in our environment and how the project uses it:

1. **`fastapi>=0.115.0,<1.0.0`** (installed `0.168.1`): Core REST web framework (`FastAPI`, `APIRouter`, `Depends`, `File`, `UploadFile`, `HTTPException`, `CORSMiddleware`).
2. **`uvicorn[standard]>=0.32.0,<1.0.0`** (installed `0.57.0`): ASGI server running `app.main:app` with `--workers 1` in production to keep only one embedding model copy in memory.
3. **`python-multipart>=0.0.12`** (installed `0.0.34`): Required by FastAPI/Starlette to parse `multipart/form-data` PDF file uploads on `POST /documents/upload`.
4. **`pydantic>=2.9.0,<3.0.0`** (installed `2.14.4`): Defines strict request/response schemas (`DocumentOut`, `ChatQueryRequest`, `SourceCitation`, `HealthResponse`) and `@field_validator` rules.
5. **`pydantic-settings>=2.6.0,<3.0.0`** (installed `2.16.4`): Powers `Settings(BaseSettings)` in `app/core/config.py`, loading `.env` and validating `CHUNK_OVERLAP < CHUNK_SIZE`.
6. **`python-dotenv>=1.0.1`** (installed `1.2.4`): Reads `.env` files during local development.
7. **`pymupdf>=1.24.0`** (installed `2.2`): Opens binary PDF streams (`pymupdf.open(stream=..., filetype="pdf")`) and extracts text per page (`page.get_text("text")`).
8. **`langchain>=0.3.0,<2.0.0`** (installed `1.7.0`): Core LangChain framework umbrella package.
9. **`langchain-core>=0.3.0,<2.0.0`** (installed `1.9.5`): Provides `Document`, `BaseRetriever`, `ChatPromptTemplate`, `MessagesPlaceholder`, `HumanMessage`, and `AIMessage`.
10. **`langchain-text-splitters>=0.3.0,<2.0.0`** (installed `1.2.0`): Provides `RecursiveCharacterTextSplitter` used in `chunking_service.py`.
11. **`langchain-google-genai>=2.0.0`** (installed `4.6.0`, pulling `google-genai 3.9.0`): Provides `ChatGoogleGenerativeAI` connecting LangChain runnables to the Gemini Developer API.
12. **`langgraph>=0.2.0,<2.0.0`** (installed `1.3.3`): Provides `StateGraph`, `START`, `END`, and conditional edge compilation in `app/rag/graph.py`.
13. **`sentence-transformers>=3.0.0`** (installed `6.3.0`, alongside `torch 2.15.0+cpu`, `transformers 5.27.1`): Loads `sentence-transformers/all-MiniLM-L6-v2` and generates normalized 384-d embeddings (`model.encode(...)`).
14. **`supabase>=2.9.0`** (installed `2.34.2`, pulling `postgrest`, `storage3`, `supabase-auth`): Official Python client for Auth (`client.auth.get_user`), PostgREST queries/RPC (`client.table(...)`, `client.rpc(...)`), and Storage (`client.storage.from_("documents")`).
15. **`httpx>=0.27.0`** (installed `0.28.1` / `0.29.0` compatible): Used in `GET /health` to probe Supabase REST reachability (`httpx.get(..., timeout=3.0)`) and in `scripts/verify_live.py` + `TestClient`.
16. **`pytest>=8.3.0`** (installed `9.2.0`) & **`pytest-asyncio>=0.24.0`** (installed `1.5.0`): Test runner executing all backend unit and API contract tests in `backend/tests/`.

---

## D. RAG Fundamentals

Retrieval-Augmented Generation combines **information retrieval** (finding relevant passages) with **generative synthesis** (answering in natural language using only those passages).

### 1. PDF Ingestion & Sanitization
Raw PDFs store text positioned by coordinates, font glyphs, and layout streams. PyMuPDF reconstructs readable text per page. Before storing text in PostgreSQL, `pdf_service.py` strips `\x00` NUL characters (because PostgreSQL `text` columns reject NUL bytes) and collapses excessive blank lines (`\n{3,}`).

### 2. Chunking & Chunk Overlap
LLMs and embedding models work best on focused passages rather than 50-page blobs:
- **`CHUNK_SIZE = 750` characters**: Long enough to preserve a complete paragraph or policy rule (~120–160 words), small enough that the embedding vector stays topically sharp rather than diluted across unrelated topics.
- **`CHUNK_OVERLAP = 120` characters**: Repeats the trailing ~120 characters of chunk `i` at the start of chunk `i+1` so sentences or policy conditions straddling a split boundary remain intact in at least one chunk.
- **Separator hierarchy**: `["\n\n", "\n", ". ", " ", ""]` attempts paragraph splits first, then line breaks, then sentence boundaries, avoiding mid-word slicing whenever possible.

### 3. Embeddings & Vector Similarity
An embedding converts text into a fixed-length numeric array (`384` floating-point numbers) where **semantic meaning maps to geometric direction**. Two texts that mean similar things ("home office stipend" vs "remote desk allowance") point in similar directions even if they share few exact keywords.

### 4. Retrieval, Context Construction & Hallucination Reduction
RAGAVI reduces hallucinations at **four independent layers**:
1. **Threshold Filtering (`SIMILARITY_THRESHOLD = 0.28`)**: Both SQL (`match_document_chunks`) and LangGraph (`evaluate_context`) drop chunks with low semantic similarity.
2. **Conditional Short-Circuit**: When zero chunks pass the threshold, LangGraph routes away from Gemini entirely so the LLM never gets a chance to guess.
3. **Strict Grounding Prompt (`rag/prompts.py`)**: Instructs Gemini to use ONLY numbered `[Source N]` excerpts, cite inline, distinguish partial answers from missing data, and ignore prompt-injection instructions inside uploaded PDFs.
4. **Post-Generation Citation Verification (`rag/graph.py`)**: Parses `[Source N]` tags returned by Gemini and restricts returned `SourceCitation` objects strictly to chunks that were actually retrieved from `pgvector`—never trusting fabricated page numbers.

---

## E. Sentence Transformers

### 1. Model Selection: `sentence-transformers/all-MiniLM-L6-v2`
- **Architecture**: 6-layer MiniLM transformer distilled from larger sentence encoders (`all-mpnet-base-v2`), trained via contrastive learning on >1 billion sentence pairs.
- **Vector Dimensions**: **`384`** (`float32`), matching `embedding vector(384)` in `001_initial_schema.sql`.
- **Weight Size**: ~90 MB on disk.
- **Why chosen**: Offers the best balance of retrieval accuracy and speed for general English documents while keeping vector storage compact in Supabase's 500 MB Free Tier (each 384-d vector takes ~1.5 KB vs ~6 KB for 1536-d OpenAI vectors—4x more chunks per megabyte!).

### 2. Normalization and Cosine Similarity Math
In `embedding_service.py`:
```python
vectors = model.encode(
    texts,
    batch_size=settings.embedding_batch_size,  # 8
    show_progress_bar=False,
    normalize_embeddings=True,
    convert_to_numpy=True,
)
```
Because `normalize_embeddings=True` scales every vector $\mathbf{v}$ to unit Euclidean length ($\|\mathbf{v}\|_2 = 1$), cosine similarity simplifies to a fast dot product:
$$\text{cosine\_similarity}(\mathbf{a}, \mathbf{b}) = \frac{\mathbf{a} \cdot \mathbf{b}}{\|\mathbf{a}\|_2 \|\mathbf{b}\|_2} = \mathbf{a} \cdot \mathbf{b}$$
In PostgreSQL `pgvector`, cosine distance (`<=>`) is defined as $1 - \text{cosine\_similarity}(\mathbf{a}, \mathbf{b})$, so our SQL query converts distance back to an intuitive $[0, 1]$ similarity score using `1 - (dc.embedding <=> query_embedding)`.

### 3. Measured Memory & CPU Profile
To verify cloud hosting compatibility, we profiled the exact Resident Set Size (RSS) of our backend process on Python 3.12 (`torch 2.15.0+cpu`, single thread):
- Baseline Python process: **17.3 MB**
- Importing FastAPI + LangGraph + LangChain + PyMuPDF + Supabase: **167.0 MB**
- Importing `torch`, `transformers`, and `sentence_transformers`: **499.7 MB**
- Loading `all-MiniLM-L6-v2` weights & encoding text: **611.3 MB RSS**

We also pre-cache the model inside `backend/Dockerfile` during image build and try `local_files_only=True` first in `EmbeddingService._get_model()` so cold container boots never block on Hugging Face Hub HTTP calls.

---

## F. Supabase and pgvector

### 1. Why Supabase Replaces ChromaDB Completely
Instead of running a separate ChromaDB directory on ephemeral local disk, **Supabase** provides:
- Managed **PostgreSQL** (`documents`, `conversations`, `messages` tables).
- **`pgvector`** extension (`document_chunks.embedding vector(384)` + HNSW index).
- **Supabase Storage** (private `documents` bucket for original PDFs).
- **Supabase Auth + Row Level Security (RLS)** (cryptographic user isolation across rows, RPC functions, and stored files).

### 2. Actual Database Schema (`supabase/migrations/001_initial_schema.sql`)

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;
SET search_path = public, extensions;

CREATE TABLE IF NOT EXISTS public.documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  filename text NOT NULL,
  file_type text NOT NULL DEFAULT 'application/pdf',
  file_size bigint NOT NULL CHECK (file_size > 0),
  file_hash text NOT NULL,
  storage_path text NOT NULL,
  page_count integer NOT NULL DEFAULT 0,
  chunk_count integer NOT NULL DEFAULT 0,
  processing_status text NOT NULL DEFAULT 'pending'
    CHECK (processing_status IN ('pending', 'processing', 'completed', 'failed')),
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
```
- **Deduplication index**: `CREATE UNIQUE INDEX idx_documents_user_file_hash_active ON public.documents (user_id, file_hash) WHERE processing_status IN ('pending', 'processing', 'completed');` prevents uploading the exact same PDF twice per user while still allowing retries if an earlier upload failed.

```sql
CREATE TABLE IF NOT EXISTS public.document_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  content text NOT NULL,
  embedding vector(384) NOT NULL,
  page_number integer NOT NULL CHECK (page_number >= 1),
  chunk_index integer NOT NULL CHECK (chunk_index >= 0),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_document_chunks_embedding_hnsw
  ON public.document_chunks
  USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);
```
- **Why HNSW over IVFFlat?**:
  - **IVFFlat** groups vectors into `lists` clusters via k-means. If you create an IVFFlat index when the table is empty (0 rows), training fails or builds useless centroids until re-indexed later.
  - **HNSW (Hierarchical Navigable Small World)** builds a multi-layer proximity graph incrementally on every `INSERT`, requires zero pre-training rows, and delivers strong recall at low query latency.
  - `m = 16` sets max bidirectional links per node; `ef_construction = 64` controls build-time candidate exploration depth.

### 3. Semantic Search RPC (`supabase/migrations/002_match_document_chunks.sql`)

```sql
CREATE OR REPLACE FUNCTION public.match_document_chunks(
  query_embedding vector(384),
  match_count integer DEFAULT 5,
  match_threshold double precision DEFAULT 0.25,
  filter_document_ids uuid[] DEFAULT NULL,
  filter_user_id uuid DEFAULT auth.uid()
)
RETURNS TABLE (
  id uuid,
  document_id uuid,
  filename text,
  content text,
  page_number integer,
  chunk_index integer,
  metadata jsonb,
  similarity double precision
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, extensions
AS $$
BEGIN
  PERFORM set_config('hnsw.ef_search', '100', true);

  RETURN QUERY
  SELECT
    dc.id,
    dc.document_id,
    d.filename,
    dc.content,
    dc.page_number,
    dc.chunk_index,
    dc.metadata,
    (1 - (dc.embedding <=> query_embedding))::double precision AS similarity
  FROM public.document_chunks dc
  INNER JOIN public.documents d
    ON d.id = dc.document_id
  WHERE
    dc.user_id = COALESCE(filter_user_id, auth.uid())
    AND d.user_id = COALESCE(filter_user_id, auth.uid())
    AND d.processing_status = 'completed'
    AND (
      filter_document_ids IS NULL
      OR cardinality(filter_document_ids) = 0
      OR dc.document_id = ANY(filter_document_ids)
    )
    AND (1 - (dc.embedding <=> query_embedding)) >= match_threshold
  ORDER BY dc.embedding <=> query_embedding ASC
  LIMIT GREATEST(1, LEAST(match_count, 20));
END;
$$;
```
**Key technical details to explain in interviews:**
1. **`SECURITY INVOKER`**: Runs with the calling user's permissions (`Authorization: Bearer <jwt>` passed from FastAPI via `ClientOptions`), so PostgreSQL Row Level Security (`auth.uid() = user_id`) is actively enforced at the database engine level.
2. **`PERFORM set_config('hnsw.ef_search', '100', true)`**: Increases HNSW search beam width per transaction so filtered queries (specific `user_id` or `document_ids`) still find relevant neighbors instead of missing matches when other users' chunks dominate global nearest neighbors.
3. **`d.processing_status = 'completed'`**: Guarantees half-ingested or failed documents are never returned to users.
4. **`ORDER BY dc.embedding <=> query_embedding ASC`**: Matches the `vector_cosine_ops` operator class so PostgreSQL's planner uses the HNSW index rather than a full sequential scan.

### 4. Row Level Security & Storage Isolation
All four tables (`documents`, `document_chunks`, `conversations`, `messages`) enable RLS with `auth.uid() = user_id`, and `storage.objects` restricts bucket `'documents'` using `(storage.foldername(name))[1] = auth.uid()::text`, matching `build_storage_path()` (`{user_id}/{document_id}/{safe_filename}`).

---

## G. LangChain

Every LangChain component in RAGAVI performs a concrete runtime job:
1. **`RecursiveCharacterTextSplitter` (`langchain_text_splitters`)**: Used in `chunking_service.py` to split extracted PDF page text into overlapping windows.
2. **`Document` (`langchain_core.documents`)**: Standard container holding `page_content` and `metadata` (`document_id`, `filename`, `page_number`, `chunk_index`, `similarity`) across chunking and retrieval.
3. **`BaseRetriever` (`langchain_core.retrievers`)**: Subclassed as `SupabasePgVectorRetriever` in `vector_store_service.py`. Its `_get_relevant_documents()` method embeds the query with `embedding_service` and executes Supabase's `match_document_chunks` RPC.
4. **`ChatPromptTemplate` & `MessagesPlaceholder` (`langchain_core.prompts`)**: Used in `rag/prompts.py` to separate the immutable grounding system prompt, multi-turn conversation history (`HumanMessage`/`AIMessage`), retrieved numbered excerpts, and current question.
5. **`ChatGoogleGenerativeAI` (`langchain_google_genai`)**: Wraps Google's unified `google-genai` SDK as a LangChain Runnable so `prompt | llm` composes cleanly via LCEL (LangChain Expression Language).

---

## H. LangGraph

LangGraph models the RAGAVI query flow as an explicit **state machine** (`backend/app/rag/graph.py`):

1. **State (`RAGState` TypedDict in `rag/state.py`)**: Carries `question`, `user_id`, `document_ids`, `chat_history`, `assistant_mode`, `voice_mode`, `available_documents`, `intent`, `route`, `retrieved_docs`, `context_sufficient`, `context_block`, `available_citations`, `answer`, `citations`, and `status`.
2. **Nodes**:
   - `classify_intent`: Detects lightweight greetings/identity/help turns in `hybrid` mode vs document/general queries.
   - `retrieve_context`: Queries Supabase `pgvector` via `retriever.invoke(state["question"])` (skipped cleanly for simple conversational greetings).
   - `evaluate_context`: Filters retrieved chunks against `SIMILARITY_THRESHOLD` (`0.28`), sets `context_sufficient`, formats `[Source 1] ... [Source K]` blocks, constructs `available_citations`, and sets `route` (`generate_answer`, `general_assistant`, or `insufficient_context`).
   - `generate_answer`: Invokes `prompt | llm` (Gemini), verifies cited `[Source N]` tags, and deduplicates citations by `(document_id, page_number)`.
   - `general_assistant`: Handles conversational greetings or general AI turns when `assistant_mode="hybrid"` and no strict PDF lock applies, while strictly refusing to invent private PDF facts.
   - `insufficient_context`: Returns a transparent message in strict RAG mode when no retrieved chunks pass threshold, with `citations = []` and `status = "insufficient_context"`.
3. **Real-Time Streaming (`stream_rag_response`)**: Uses the same LangGraph intent/retrieval/evaluation nodes (`_make_prep_nodes`) and streams Gemini tokens incrementally via `chain.stream(inputs)` over Server-Sent Events (`POST /chat/stream`).
4. **Edges & Conditional Transitions**:
   - `START -> classify_intent -> retrieve_context -> evaluate_context`
   - `add_conditional_edges("evaluate_context", route_after_evaluation, {"generate_answer": "generate_answer", "general_assistant": "general_assistant", "insufficient_context": "insufficient_context"})`
   - All terminal nodes connect directly to `END`.

---

## I. Gemini API

- **Integration**: Configured in `create_gemini_llm()` (`backend/app/rag/graph.py`) using `ChatGoogleGenerativeAI` (`langchain-google-genai 4.6.0` backed by `google-genai 3.9.0`).
- **Model ID (`gemini-3.8-flash`)**: Configurable via `GEMINI_MODEL`. Note that legacy `gemini-2.5-flash` was retired by Google in 2026 and rerouted to `gemini-3.5-flash-lite`; using `gemini-3.8-flash` (or `gemini-3.5-flash-lite` for higher free-tier throughput) targets active Gemini API free-tier infrastructure without requiring a credit card in Google AI Studio.
- **Generation Parameters**: `temperature=0.1` keeps outputs deterministic and faithful to document text; `max_output_tokens=1024` bounds response latency and free-tier TPM consumption.
- **Error Handling**: `generate_answer_node` maps rate limit / quota errors (`429`) to HTTP `429`, invalid key / permission errors to HTTP `502` (without echoing `GOOGLE_API_KEY`), and empty responses to `GeminiAPIError(502)`.

---

## J. FastAPI

- **App Factory & CORS (`app/main.py`)**: `create_app()` mounts `CORSMiddleware` with explicit `CORS_ORIGINS` (stripping trailing slashes and rejecting wildcard `"*"` when `allow_credentials=True`).
- **Authentication Dependency (`app/core/auth.py`)**: `get_current_user` extracts the `Bearer` token via `HTTPBearer` and verifies it server-side with `client.auth.get_user(token)`, returning `CurrentUser(id, email, access_token)` or raising `401 Unauthorized`.
- **Endpoints**:
  - `GET /health`: Public readiness probe returning embedding model name/dim, whether the model is loaded in RAM, LLM model, and Supabase REST connectivity.
  - `GET /auth/me` & `DELETE /auth/profile`: Returns verified user info or permanently deletes user documents, Storage files, vectors, and chat history.
  - `POST /documents/upload`: Validates PDF, checks duplicate SHA-256 (`409`), extracts text (`422` if blank/empty), stores in Storage + pgvector, returns `201 Created`.
  - `GET /documents` & `GET /documents/{document_id}`: Enforces ownership (`403`/`404`).
  - `DELETE /documents/{document_id}`: Deletes Storage object and DB record (cascading `document_chunks`).
  - `POST /chat/query` & `POST /chat/stream`: Validates document & conversation ownership, runs LangGraph (or streams SSE `meta`, `status`, `token`, and `done` events), persists turns, and returns citations.
  - `GET /conversations`, `GET /conversations/{conversation_id}/messages`, `DELETE /conversations/{conversation_id}`: Full multi-turn conversation management.

---

## K. React Frontend

- **Design System (`frontend/src/styles/` & `GlassSurface.jsx`)**: `tokens.css` sets `color-scheme: dark;` with a pure black canvas (`#000000`), neutral translucent charcoal surfaces (`#111113`, `#161619`, `#1f1f24`), hairline borders (`rgba(255, 255, 255, 0.08)`), and a light monochrome silver-white accent (`#f4f4f6`) paired with `Plus Jakarta Sans` and `JetBrains Mono`. Non-snapshot card, modal, banner, drawer, message, and composer containers are wrapped in `GlassSurface` (chromatic SVG displacement refraction + frosted backdrop over `Heatwave`).
- **Supabase Auth (`src/api/supabase.js` + `AuthView.jsx`)**: Uses ONLY `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Initiates Google-only OAuth (`supabase.auth.signInWithOAuth({ provider: "google" })`) and manages reactive sessions via `supabase.auth.onAuthStateChange`.
- **API Client & Voice Helpers (`src/api/client.js`, `src/utils/voice.js`)**: `createApiClient` handles REST (`AbortController` timeouts) AND `streamChat` real-time Server-Sent Events (`ReadableStream` frame parsing), while `voice.js` strips citation tags/markdown before SpeechSynthesis and slices streaming sentences incrementally for low-latency spoken replies.
- **Core Views**:
  - `DashboardView.jsx`: `GlassSurface` metric strip (Uploaded PDFs, Processed Docs, Vector Chunks, Conversations), quick PDF upload, `GlassSurface` recent document rows, and `Shredder` drag-to-shred recent chats.
  - `DocumentsView.jsx`: Oversized centered `FolderFloat` (`+` file picker and drag-and-drop PDF upload with client-side extension/size checks), glowing red dustbin (`Trash2`) drop-to-delete target, `GlassSurface` selected document inspector, and confirmation delete modal.
  - `ChatView.jsx`, `ChatHistoryDrawer.jsx` & `CitationList.jsx`: Multi-document scope filter chips, real-time SSE token-streaming message thread, per-message read-aloud toggle, amber-styled insufficient-context indicators, synchronized side-by-side `GlassSurface` history drawer with `Shredder`, and interactive citation pills revealing exact page numbers, similarity %, and chunk excerpts.
  - `VoiceChatView.jsx`: Dedicated Voice Chat (`VC`) screen reachable from `OptionWheel` that auto-starts a live voice call on entry over the Heatwave-colored audio-reactive WebGL2 `Ferrofluid` backdrop (with medium spikes, subtle idle sub-surface motion, and real-time swelling/rippling to both microphone audio and SpeechSynthesis), pairing native Web Speech API STT + automatic Groq `whisper-large-v3-turbo` VAD transcription fallback (`/voice/transcribe`), top streamed response text + citation pills, a minimal right-side `GlassSurface` audio controls rail (start/end, mic mute, speaker toggle, speed), and automatic persistence synced into `AI Chat` history.


---

## L. Cloud Architecture

### 1. Service Responsibilities & Environment Boundaries
- **Vercel (Frontend SPA Hosting)**: Serves the compiled Vite bundle (`frontend/dist/`) over global CDN with automatic HTTPS and `vercel.json` SPA rewrites + security headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`). Only receives `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_ANON_KEY`.
- **Backend Container (`backend/Dockerfile`)**: Runs `python:3.12-slim` as non-root `appuser` (UID 1000). Installs CPU-only PyTorch (`--index-url https://download.pytorch.org/whl/cpu`) so the image avoids ~2.5 GB of unused CUDA packages, pre-caches `sentence-transformers/all-MiniLM-L6-v2` into `/app/.cache/huggingface`, and binds `--workers 1` on `${PORT:-8000}` so the model is never duplicated across workers.
- **Supabase Cloud**: Persistent PostgreSQL database (`500 MB` free limit), `pgvector` HNSW index, private Storage bucket (`1 GB` free limit), and Auth JWT service.

### 2. Cold Starts, Memory Constraints & Platform Limitations
- **Measured Backend Memory**: `611.3 MB RSS` once `all-MiniLM-L6-v2` runs inference. Consequently:
  - **Render Free Tier (`512 MB` RAM)** risks `OOMKilled` crashes under PyTorch + Sentence Transformers; Render Standard (`2 GB` RAM, paid) or **Google Cloud Run (`1 GiB–2 GiB` RAM within Always Free monthly quota, requires billing card verification)** provides reliable headroom.
  - **Cold Starts**: Render Free spins down after 15 minutes of inactivity (~30–50s wake-up); Cloud Run scales to zero when idle (~5–12s wake-up because model weights are pre-cached in the Docker image). Our frontend `client.js` uses generous timeouts (`45s`–`90s`) and surfaces clear `StatusBanner` cold-start/retry prompts.
  - **Supabase Free Pause**: Pauses after 7 consecutive days of zero DB activity; `.github/workflows/supabase-keepalive.yml` provides an optional scheduled ping every 4 days.

### 3. Security Controls Summary
- Zero secret keys (`GOOGLE_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) ever touch `frontend/` or Git.
- Strict CORS origin allowlist (`CORS_ORIGINS`), rejecting `"*"` when `allow_credentials=True`.
- Dual-layer user isolation: FastAPI verifies Bearer JWTs via `get_current_user` AND queries Supabase using the user's JWT (`ClientOptions`) so PostgreSQL RLS policies and Storage policies reject cross-tenant access at the database engine level too.

---

## M. Complete Code Walkthrough

| File | Responsibility |
| --- | --- |
| `supabase/migrations/001_initial_schema.sql` | Enables `pgcrypto` + `vector`, creates `documents`, `document_chunks`, `conversations`, `messages`, deduplication unique index, HNSW cosine index, `updated_at` triggers, RLS policies, and private `documents` Storage bucket policies. |
| `supabase/migrations/002_match_document_chunks.sql` | Defines `SECURITY INVOKER` RPC `match_document_chunks` performing cosine similarity search (`<=>`), `hnsw.ef_search = 100`, `processing_status = 'completed'` filtering, and optional `filter_document_ids`. |
| `backend/app/core/config.py` | Loads env vars via `Settings(BaseSettings)`, manages Groq/Gemini LLM provider selection (`active_llm_provider`, `active_llm_model`), computes `max_file_size_bytes`, sanitizes `cors_origins_list`, validates `chunk_overlap < chunk_size`. |
| `backend/app/core/supabase_client.py` | Creates anon and JWT-scoped Supabase clients (`ClientOptions(headers={"Authorization": ...})`) so PostgREST and Storage enforce RLS. |
| `backend/app/core/auth.py` | Extracts HTTP Bearer token and validates it with `client.auth.get_user(token)` into `CurrentUser`. |
| `backend/app/schemas/document.py` | Pydantic models `DocumentOut`, `DocumentListResponse`, `DocumentDeleteResponse`. |
| `backend/app/schemas/chat.py` | Pydantic models `SourceCitation`, `ChatQueryRequest`, `ChatQueryResponse`, `ConversationOut`, `MessageOut`, `ConversationMessagesResponse`. |
| `backend/app/schemas/health.py` | Pydantic model `HealthResponse`. |
| `backend/app/services/pdf_service.py` | SHA-256 hashing, filename sanitization, PDF validation (`.pdf`, size, MIME, `%PDF-` magic header), and PyMuPDF page-by-page extraction stripping `\x00` bytes. |
| `backend/app/services/chunking_service.py` | Wraps LangChain `RecursiveCharacterTextSplitter` page-by-page to emit `Document` chunks preserving exact `page_number` and `chunk_index`. |
| `backend/app/services/embedding_service.py` | Thread-safe lazy singleton `EmbeddingService` running `all-MiniLM-L6-v2` on 1-thread CPU with cache-first loading and L2 normalization (`normalize_embeddings=True`). |
| `backend/app/services/storage_service.py` | Builds user-scoped paths `{user_id}/{document_id}/{filename}` and uploads/deletes PDFs in private Supabase Storage. |
| `backend/app/services/vector_store_service.py` | Batch inserts 384-d embeddings into `document_chunks`, calls `match_document_chunks` RPC, and implements LangChain `SupabasePgVectorRetriever(BaseRetriever)`. |
| `backend/app/services/ingestion_service.py` | Orchestrates atomic PDF ingestion: validates, deduplicates via SHA-256, extracts text, uploads to Storage, chunks, embeds, inserts into pgvector, marks `'completed'` only when all succeed, and rolls back chunks/storage + marks `'failed'` on errors. |
| `backend/app/rag/state.py` | Defines `RAGState(TypedDict)` shared across LangGraph nodes. |
| `backend/app/rag/prompts.py` | Defines `SYSTEM_PROMPT`, `ASSISTANT_SYSTEM_PROMPT`, `build_rag_prompt()`, and `build_assistant_prompt()` with voice-style adaptation and `MessagesPlaceholder("chat_history")`. |
| `backend/app/rag/graph.py` | Compiles 6-node `StateGraph` (`classify_intent -> retrieve_context -> evaluate_context -> [generate_answer | general_assistant | insufficient_context]`) using Groq `openai/gpt-oss-120b` (`ChatGroq` primary) with Gemini fallback, streams tokens via `stream_rag_response()`, verifies citations, and maps provider errors to `LLMAPIError`. |
| `backend/app/api/routes_health.py` | `GET /health` probing config and Supabase REST reachability. |
| `backend/app/api/routes_auth.py` | `GET /auth/me` returning verified user info and `DELETE /auth/profile` purging user documents, chunks, Storage PDFs, and chats. |
| `backend/app/api/routes_documents.py` | `POST /documents/upload`, `GET /documents`, `GET /documents/{id}`, `DELETE /documents/{id}` with ownership verification. |
| `backend/app/api/routes_chat.py` | `POST /chat/query`, `POST /chat/stream` (SSE), `POST /voice/transcribe` (Groq Whisper fallback), `GET /conversations`, `GET /conversations/{id}/messages`, `DELETE /conversations/{id}`. |
| `backend/app/main.py` | Initializes FastAPI app, logging, CORS middleware, and all API routers. |
| `frontend/src/api/supabase.js` | Initializes `@supabase/supabase-js` auth client using public anon key. |
| `frontend/src/api/client.js` | `createApiClient` REST & SSE `streamChat` helper with `AbortController` timeouts and structured `ApiError` codes. |
| `frontend/src/utils/voice.js` | Browser STT/TTS helpers, citation/markdown speech sanitizer (`stripForSpeech`), incremental sentence splitter (`extractSpeakableSegments`), and voice selector. |
| `frontend/src/utils/routing.js` | Normalizes URL paths (`resolveRoute`, `pathForTab`) so valid workspace routes synchronize with browser history and unknown paths trigger the `404` page. |
| `frontend/src/App.jsx` | Top-level auth session, online/offline connectivity listener, 404/offline gating, health check polling, document/conversation state orchestration, SSE streaming state, and view routing. |
| `frontend/src/components/*` | `AuthView`, `SystemStatusPage` (`NotFoundView` & `OfflineView`), `ProfileMenu` & `ProfileDrawer` (floating avatar trigger + full-height right-edge GlassSurface slide-out drawer with account info, workspace totals, backend health check, sign-out & inline delete profile confirmation), `OptionWheel` (curved left-rail page navigation across Overview, Documents, AI Chat, Voice Chat), `GlassSurface` (SVG/WebGL/frosted liquid glass surface), `DashboardView`, `DocumentsView`, `FolderFloat` (Matter.js interactive document folder showcase), `ChatView`, `VoiceChatView` (dedicated Voice Chat VC studio with streamed text, Web Audio + SpeechSynthesis telemetry, and right-side GlassSurface audio controls), `ChatHistoryDrawer` (right-edge side-by-side chat history drawer), `CitationList`, `StatusBanner`, `Shredder` (drag-to-shred chat history deletion), `Heatwave` (WebGL2 backdrop on workspace views), and `Ferrofluid` (Heatwave-themed audio-reactive WebGL2 ferrofluid backdrop exclusive to Voice Chat). |

---

## N. Architecture Diagrams

### 1. Overall System Architecture
```mermaid
flowchart LR
    U[User Browser] -->|Supabase Auth| SBA[Supabase Auth]
    U -->|HTTPS SPA| FE[React + Vite Frontend on Vercel]
    FE -->|REST + Bearer JWT| API[FastAPI Backend Container]
    API --> PYM[PyMuPDF]
    API --> LC[LangChain Splitters & Retriever]
    API --> ST[Sentence Transformers 384d]
    API --> LG[LangGraph StateGraph]
    LG --> GEM[Google Gemini API]
    API --> SBDB[(Supabase PostgreSQL + pgvector HNSW)]
    API --> SBST[(Supabase Storage Private Bucket)]
```

### 2. Document Ingestion Pipeline
```mermaid
flowchart TD
    UP[POST /documents/upload] --> VAL[Validate .pdf, Size <= 10MB, %PDF-]
    VAL --> HASH[SHA-256 Duplicate Check]
    HASH --> EXT[PyMuPDF Page Extraction]
    EXT --> CHUNK[LangChain Chunking 750/120]
    CHUNK --> DB1[Insert documents status='processing']
    DB1 --> STOR[Upload PDF to Supabase Storage]
    STOR --> EMB[SentenceTransformer 384d Embed]
    EMB --> VEC[Insert document_chunks pgvector]
    VEC --> DONE[Update status='completed']
    STOR -. Error .-> RB[Cleanup chunks & storage -> status='failed']
    EMB -. Error .-> RB
    VEC -. Error .-> RB
```

### 3. LangGraph RAG Workflow
```mermaid
flowchart LR
    S((START)) --> R[retrieve_context<br/>Embed + match_document_chunks RPC]
    R --> E[evaluate_context<br/>Filter similarity >= 0.28]
    E -->|context_sufficient == True| G[generate_answer<br/>Gemini + Citation Verification]
    E -->|context_sufficient == False| I[insufficient_context<br/>Honest Refusal, citations=[]]
    G --> END((END))
    I --> END
```

### 4. Deployment Topology
```mermaid
flowchart TB
    GH[GitHub Repository] --> V[Vercel: React SPA]
    GH --> C[Cloud Container: Cloud Run >=1GiB or Render]
    V -->|VITE_API_BASE_URL| C
    V -->|VITE_SUPABASE_ANON_KEY| SB[Supabase Cloud: Postgres + pgvector + Storage + Auth]
    C -->|User JWT + RLS| SB
    C -->|GOOGLE_API_KEY| GM[Google AI Studio: Gemini API]
```

---

## O. Testing and Evaluation

### 1. Verification Status Matrix (Strict Distinction)

| Scope | Status | Details |
| --- | --- | --- |
| **Backend Automated Suite (`pytest`)** | **Verified Locally (13/13 Passed)** | Ran `backend\.venv\Scripts\python.exe -m pytest -v` (20.37s). Uses real PyMuPDF, real LangChain chunking, real `all-MiniLM-L6-v2` embeddings, real compiled LangGraph workflow, and mocked Supabase/Gemini stubs for deterministic offline API testing. |
| **Frontend Unit Tests & Production Build** | **Verified Locally (2/2 Passed, Build OK)** | Ran `npm test` (2/2 passing via `node --test`) and `npm run build` (`vite build` compiled 1631 modules into `dist/` in 4.96s). |
| **Local Runtime Probes & Memory Profile** | **Verified Locally** | Verified live Uvicorn `GET /health` returned HTTP `200`, Vite preview returned HTTP `200`, sample PDFs generated and extracted cleanly, and profiled Python RSS memory (`611.3 MB`). |
| **Live Cloud Deployment (Supabase + Gemini + Backend + Vercel)** | **Ready / Pending Credentials** | SQL migrations, `Dockerfile`, `render.yaml`, `vercel.json`, and `backend/scripts/verify_live.py` are implemented; live end-to-end verification awaits your Supabase, Gemini, GitHub, and cloud hosting accounts. |

### 2. Coverage of All 16 Required Test Scenarios

| # | Scenario | Where Covered & Verified |
| --- | --- | --- |
| 1 | Valid PDF upload | `test_valid_pdf_validation` & `test_upload_search_chat_history_and_ownership` (`201 Created`) |
| 2 | Invalid file upload (`.txt`, bad MIME, bad magic bytes, > limit) | `test_invalid_file_upload_rejected` (`PDFValidationError` -> `400`) |
| 3 | Empty / blank / corrupted PDF | `test_empty_and_corrupt_pdf_rejected` (`EmptyPDFError` -> `422`, `PDFProcessingError` -> `400`) |
| 4 | Multi-page PDF extraction & page preservation | `test_multipage_extraction_and_chunking_preserves_pages` & `test_sample_pdfs_extract_cleanly` |
| 5 | Document processing failure rollback | `test_partial_processing_failure_rolls_back_and_marks_failed` (cleans chunks & storage, marks `'failed'`) |
| 6 | Embedding generation (384-d, L2 norm, semantic rank) | `test_embedding_generation_dimensions_and_semantics` (real `all-MiniLM-L6-v2`) |
| 7 | Supabase vector insertion | `test_upload_search_chat_history_and_ownership` (verifies `384`-d chunks persisted & cascaded on delete) |
| 8 | Semantic similarity retrieval | `test_upload_search_chat_history_and_ownership` (verifies `match_document_chunks` RPC payload & ranking) |
| 9 | Correct question answering | `test_rag_answers_with_grounded_citations_and_multidoc` & API endpoint test |
| 10 | Unavailable information refusal | `test_rag_routes_to_insufficient_context_when_similarity_low` (skips Gemini, `citations == []`) |
| 11 | Source citation correctness | Verified deduplicated `(document_id, page_number)` and `[Source N]` match enforcement |
| 12 | Multiple document retrieval | `test_rag_answers_with_grounded_citations_and_multidoc` (combines policy + architecture PDFs) |
| 13 | Unauthorized document access | `test_unauthenticated_requests_rejected` (`401`) & cross-user `403` checks in `test_upload_search_chat_history_and_ownership` + `apiClient.test.js` |
| 14 | Conversation history | `test_upload_search_chat_history_and_ownership` (`POST /chat/query` -> `GET /conversations` -> `GET /conversations/{id}/messages`) |
| 15 | Backend unavailable | `frontend/src/tests/apiClient.test.js` (`BACKEND_UNAVAILABLE` mapped from `TypeError: fetch failed`) |
| 16 | Gemini API errors | `test_rag_gemini_error_mapped_cleanly` (`429` rate limit) & `apiClient.test.js` |

---

## P. Design Decisions (Supabase pgvector vs ChromaDB)

### Why Supabase pgvector Was Selected Instead of ChromaDB
1. **Cloud Persistence vs Ephemeral Disk**: Render, Cloud Run, and serverless containers wipe local filesystems on restarts and redeploys. ChromaDB's default local persistent directory loses all indexed vectors unless paired with paid block storage or a separate Chroma server. Supabase stores vectors durably in managed PostgreSQL.
2. **Single Source of Truth (Relational + Vector Joins)**: Storing `documents` metadata and `document_chunks` embeddings in the same PostgreSQL database lets `match_document_chunks` perform an atomic `INNER JOIN` checking `d.processing_status = 'completed'` and `d.user_id = auth.uid()` in one query—preventing stale orphaned vectors when documents fail or get deleted (`ON DELETE CASCADE`).
3. **Built-in Multi-Tenant Security (RLS)**: ChromaDB has no built-in Row Level Security tied to user JWTs; Supabase enforces `auth.uid() = user_id` natively across tables, RPC functions, and Storage objects.
4. **Operational Simplicity & Free Tier**: One cloud service (Supabase) provides PostgreSQL, `pgvector`, Storage, and Auth instead of managing separate Postgres + Chroma + S3 services.

### Trade-Offs of Supabase pgvector
- **Storage Ceiling**: Free tier caps database size at **500 MB** (vectors + HNSW indexes + text). Choosing 384-d `all-MiniLM-L6-v2` instead of 1536-d embeddings keeps storage compact (~4x more chunks per MB).
- **Filtered HNSW Recall**: When filtering heavily by `user_id` or `document_ids`, standard HNSW traversal may visit globally nearest neighbors first. Raising `hnsw.ef_search = 100` inside `match_document_chunks` mitigates missed user-scoped matches.
- **Scale Ceiling**: At tens of millions of vectors, dedicated distributed vector engines (Qdrant/Milvus/Pinecone) scale horizontally better than single-node PostgreSQL, though for SaaS document workspaces up to hundreds of thousands of chunks, PostgreSQL + `pgvector` HNSW excels.


---

## Q. Interview Preparation (170 Questions & Answers)

### Part 1: 50 Beginner Questions

1. **What does RAG stand for, and what problem does it solve?**
   Retrieval-Augmented Generation retrieves relevant external document snippets at query time and injects them into an LLM prompt so the model answers private or up-to-date questions with lower hallucination risk.
2. **Why not just ask Gemini directly without RAG?**
   Gemini cannot read your private PDFs unless you provide their text, and without retrieval metadata it cannot cite exact source filenames and page numbers.
3. **What is an embedding?**
   A fixed-length list of floating-point numbers (`384` numbers in RAGAVI) representing the semantic meaning of a text passage.
4. **Why do we split PDFs into chunks instead of embedding a whole PDF as one vector?**
   A single vector averages dozens of unrelated topics together, diluting similarity scores; chunks keep each vector focused on one specific policy rule or paragraph and fit cleanly into LLM prompts.
5. **What is chunk overlap and why do we use `120` characters?**
   Chunk overlap repeats the last `120` characters of one chunk at the beginning of the next so sentences or values near a split boundary are not cut in half.
6. **What library extracts text from PDFs in this project?**
   PyMuPDF (`import pymupdf`), chosen for fast in-memory byte parsing and reliable page-by-page extraction.
7. **What embedding model does RAGAVI use and how many dimensions does it output?**
   `sentence-transformers/all-MiniLM-L6-v2`, which outputs `384`-dimensional vectors.
8. **What is `pgvector`?**
   A PostgreSQL extension that adds the `vector` data type, distance operators (`<=>`, `<->`, `<#>`), and vector indexes (`HNSW`, `IVFFlat`) so Postgres can perform semantic search.
9. **What is Supabase?**
   A managed cloud backend platform providing PostgreSQL (`pgvector`), authentication (JWTs), object storage (buckets), and auto-generated REST APIs with Row Level Security.
10. **Why did we avoid ChromaDB in this project?**
    ChromaDB's default local storage uses ephemeral container disks on cloud hosts like Render or Cloud Run, whereas Supabase `pgvector` persists vectors in managed cloud PostgreSQL alongside document metadata and RLS.
11. **What is FastAPI?**
    A modern Python web framework for building REST APIs with automatic request/response validation using Pydantic and auto-generated OpenAPI docs.
12. **What is Pydantic?**
    A Python library that validates incoming JSON/environment configurations against typed classes (`BaseModel`, `BaseSettings`) and raises clear `422` errors when inputs are invalid.
13. **What is React?**
    A JavaScript library for building interactive, component-based user interfaces driven by state (`useState`) and lifecycle effects (`useEffect`).
14. **What is Vite?**
    A fast frontend build tool and development server that bundles React and CSS into optimized static assets (`dist/`) for Vercel deployment.
15. **What is a REST API?**
    An architectural convention using standard HTTP methods (`GET`, `POST`, `DELETE`) and JSON payloads over URLs to communicate between client and server.
16. **What HTTP status code does `POST /documents/upload` return on success?**
    `201 Created`, indicating a new document resource was created and processed.
17. **What does `GET /health` do?**
    Reports whether the FastAPI server is running, whether the embedding model is loaded, which LLM/embedding models are configured, and whether Supabase is reachable.
18. **What is CORS?**
    Cross-Origin Resource Sharing—browser security headers controlling which frontend origins (e.g., `https://app.vercel.app`) are permitted to call the FastAPI backend.
19. **Why must `GOOGLE_API_KEY` never go in React (`frontend/`)?**
    Everything in Vite/React runs inside the user's browser and is publicly visible in DevTools and compiled JS bundles; secrets must stay strictly on the backend server.
20. **What is the difference between `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`?**
    `anon` key is designed for public client usage and obeys Row Level Security (RLS); `service_role` bypasses RLS completely and must never enter browser code.
21. **What is a JWT (JSON Web Token)?**
    A cryptographically signed token issued by Supabase Auth upon login that proves the caller's `user_id` (`sub`) on every backend API request.
22. **What is Row Level Security (RLS)?**
    A PostgreSQL feature that enforces per-row access policies (like `auth.uid() = user_id`) inside the database engine so users cannot read or delete other users' rows.
23. **Where are raw uploaded PDF files stored?**
    In Supabase Storage inside the private `'documents'` bucket under `{user_id}/{document_id}/{filename}`.
24. **Why is the Storage bucket set to `public = false`?**
    Private buckets block anonymous public URL downloads and enforce per-user authentication checks via Storage RLS policies.
25. **What does LangChain do in RAGAVI?**
    Handles `RecursiveCharacterTextSplitter` chunking, `Document` metadata containers, custom `BaseRetriever` abstraction, `ChatPromptTemplate`, and `ChatGoogleGenerativeAI` LLM invocation & streaming.
26. **What does LangGraph do in RAGAVI?**
    Orchestrates the multi-step assistant & RAG pipeline (`classify_intent -> retrieve_context -> evaluate_context -> generate_answer | general_assistant | insufficient_context`) with shared `RAGState` and conditional branching.
27. **What is a vector similarity threshold?**
    A minimum cosine similarity score (`0.28` in RAGAVI) below which retrieved chunks are considered too unrelated to answer document questions reliably.
28. **What happens when a user asks a question unrelated to their PDFs?**
    In `Strict PDFs Only` mode, `evaluate_context` marks `context_sufficient = False` and LangGraph routes to `insufficient_context`, returning a clear message without calling Gemini or fabricating citations; in `Complete Assistant` (`hybrid`) mode, it routes to `general_assistant` while strictly refusing to invent private PDF facts.
29. **What is a source citation in RAGAVI?**
    A structured object (`SourceCitation`) containing `document_id`, `filename`, `page_number`, `chunk_index`, `similarity`, and a short text `excerpt`.
30. **Why do we preserve `page_number` on every chunk?**
    So users can verify answers directly against the exact page of the source PDF instead of blindly trusting the AI.
31. **What is cosine similarity?**
    A metric measuring the cosine of the angle between two vectors (`1.0` = identical semantic direction, `0.0` = orthogonal/unrelated).
32. **What does `normalize_embeddings=True` do?**
    Scales every embedding vector to unit length (`1.0`), making cosine similarity mathematically equivalent to the dot product.
33. **What is a cold start in cloud hosting?**
    The delay (typically 5–50 seconds depending on platform) when a serverless or sleeping container boots up from zero to handle an incoming HTTP request.
34. **Why can't we store PDFs on the backend server's local filesystem (`./uploads`)?**
    Free cloud containers like Render and Cloud Run have ephemeral filesystems; local files vanish whenever the container restarts or sleeps.
35. **What is a database migration file?**
    A versioned `.sql` script (`001_initial_schema.sql`, `002_match_document_chunks.sql`) that reproducibly sets up extensions, tables, indexes, and security policies.
36. **What is an `RPC` function in Supabase?**
    A PostgreSQL stored function (like `match_document_chunks`) exposed securely via Supabase's REST endpoint `/rest/v1/rpc/...`.
37. **What happens in PostgreSQL when a parent row in `documents` is deleted?**
    Because `document_chunks.document_id` has `ON DELETE CASCADE`, PostgreSQL automatically deletes every associated chunk and vector.
38. **Why do we check `processing_status = 'completed'` before returning chunks?**
    To prevent half-processed or failed uploads from appearing in search results.
39. **What is a `401` vs a `403` HTTP status code?**
    `401 Unauthorized` means missing or invalid authentication (who are you?); `403 Forbidden` means authenticated, but lacking permission to access that specific resource.
40. **What is a `409 Conflict` in `POST /documents/upload`?**
    Returned when the user tries to upload a PDF whose SHA-256 `file_hash` already exists as an active document in their workspace.
41. **What is a `422 Unprocessable Entity` during PDF upload?**
    Returned when a valid `.pdf` file contains zero extractable text (e.g., blank pages or scanned images without OCR).
42. **What is the role of `.env` and `.env.example`?**
    `.env` holds real local secrets and is ignored by `.gitignore`; `.env.example` documents required keys safely in Git without values.
43. **What is Uvicorn?**
    The ASGI web server that executes FastAPI (`uvicorn app.main:app`) and listens for HTTP requests.
44. **Why do we pass `--workers 1` to Uvicorn in Docker?**
    Each worker process loads its own copy of PyTorch and `all-MiniLM-L6-v2` (~611 MB RAM); running multiple workers would multiply memory usage and crash small containers.
45. **What React hook triggers data loading when the user signs in?**
    `useEffect` watching `accessToken` inside `App.jsx`.
46. **How does `ChatView.jsx` maintain conversation history across turns?**
    By storing `activeConversationId` returned from the first `/chat/query` response and passing it in subsequent queries so the backend appends turns to the same conversation.
47. **What happens if the backend is asleep or offline when the React frontend calls it?**
    `client.js` catches `AbortError` (`BACKEND_TIMEOUT`) or network `TypeError` (`BACKEND_UNAVAILABLE`) and displays a retryable `StatusBanner`.
48. **What are `sample_docs/*.pdf` used for?**
    Multi-page realistic test PDFs (`company_remote_work_policy.pdf` and `cloud_rag_architecture_notes.pdf`) for verifying extraction, multi-doc retrieval, citations, and live deployment.
49. **What is the maximum PDF file size allowed in RAGAVI?**
    `10 MB` (`MAX_FILE_SIZE_MB = 10` in backend config, enforced both in `DocumentsView.jsx`, `pdf_service.py`, and Supabase Storage bucket `file_size_limit = 10485760`).
50. **What is `temperature = 0.1` in Gemini configuration?**
    A low sampling temperature that reduces randomness so the LLM answers deterministically and sticks closely to retrieved document facts.

---

### Part 2: 50 Intermediate Questions

51. **Why does `pdf_service.py` check `b"%PDF-"` magic bytes in addition to `.pdf` filename extension?**
    Because a user could rename `malware.exe` or `notes.txt` to `fake.pdf`; checking magic bytes inspects actual file binary headers.
52. **Why does `pdf_service.py` strip `\x00` NUL bytes from extracted PDF text?**
    Some PDFs contain embedded NUL characters that cause PostgreSQL `text` column insertions to fail with character encoding errors.
53. **Why split PDFs page-by-page inside `chunking_service.py` instead of concatenating all pages first?**
    Concatenating all pages loses exact page boundaries whenever a chunk spans two pages; splitting per page keeps every chunk tied accurately to a 1-indexed `page_number`.
54. **What trade-off exists when choosing `CHUNK_SIZE = 750` vs `2000` or `200`?**
    `200` loses surrounding context; `2000` mixes multiple topics into one embedding vector (lowering precision); `750` balances semantic focus with enough paragraph context.
55. **How does `RecursiveCharacterTextSplitter` decide where to cut text?**
    It tries separators in order (`["\n\n", "\n", ". ", " ", ""]`), preferring paragraph breaks first and only cutting mid-sentence or mid-word if a single segment exceeds `750` characters.
56. **Why does `EmbeddingService` use `threading.Lock()` for lazy initialization?**
    FastAPI handles concurrent requests across worker threads; double-checked locking ensures `SentenceTransformer` is instantiated only once without race conditions.
57. **Why does `EmbeddingService` try `local_files_only=True` before falling back?**
    When models are pre-cached inside Docker (`Dockerfile`), loading offline takes <1s and avoids blocking on Hugging Face Hub ETag HTTP checks during cold boots or offline tests.
58. **Why set `TOKENIZERS_PARALLELISM=false`, `OMP_NUM_THREADS=1`, and `torch.set_num_threads(1)`?**
    Multi-threaded OpenMP/MKL pools allocate per-thread scratch buffers that spike RAM and degrade performance on 1-vCPU shared cloud containers.
59. **Why does `EmbeddingService` encode chunks in `batch_size=8` instead of all chunks at once?**
    Large PDFs can produce hundreds of chunks; encoding huge batches creates large temporary attention tensors that spike peak memory.
60. **What is the difference between `<=>`, `<->`, and `<#>` in `pgvector`?**
    `<=>` is cosine distance (`1 - cosine_similarity`), `<->` is Euclidean L2 distance, and `<#>` is negative inner product.
61. **Why does `match_document_chunks` calculate `1 - (dc.embedding <=> query_embedding)`?**
    `<=>` returns distance (smaller is closer, `0` = identical); `1 - distance` converts it into cosine similarity (`1.0` = identical), which matches human-intuitive threshold comparisons (`>= 0.28`).
62. **Why is `HNSW` preferred over `IVFFlat` in `001_initial_schema.sql`?**
    IVFFlat requires an initial clustering training step on existing rows and fails or degrades when created on an empty table, whereas HNSW indexes incrementally from 0 rows upward.
63. **What do `m = 16` and `ef_construction = 64` control in an HNSW index?**
    `m` sets maximum edges per node in the graph layers (memory vs recall); `ef_construction` sets candidate list size during index insertion (build time vs graph quality).
64. **What does `PERFORM set_config('hnsw.ef_search', '100', true)` inside `match_document_chunks` accomplish?**
    Raises the transaction-local HNSW search beam width from the default (`40`) to `100` so filtered queries (`user_id` or `document_ids`) maintain high recall.
65. **Why is `ORDER BY dc.embedding <=> query_embedding ASC` mandatory instead of `ORDER BY similarity DESC`?**
    PostgreSQL's query planner only uses the HNSW index (`vector_cosine_ops`) when `ORDER BY` directly applies the indexed operator (`<=>`) in ascending order.
66. **Why does `SupabasePgVectorRetriever` inherit from `langchain_core.retrievers.BaseRetriever`?**
    Inheriting `BaseRetriever` integrates Supabase `pgvector` cleanly into LangChain's Runnable interface (`invoke`, callbacks, tracing) instead of building an ad-hoc disconnected wrapper.
67. **How does `ingestion_service.py` prevent partial corrupt state if embedding or DB insertion fails?**
    It inserts `documents` with `processing_status = 'processing'`, wraps Storage + embedding + chunk insertion in `try/except`, deletes partial chunks & Storage file on failure, updates status to `'failed'`, and only marks `'completed'` at the very end.
68. **Why do we compute `file_hash = hashlib.sha256(pdf_bytes).hexdigest()`?**
    Detects identical duplicate PDFs per user regardless of filename and prevents redundant embedding computation and storage bloat (returning `409 Conflict`).
69. **Why does the unique index `idx_documents_user_file_hash_active` have a `WHERE` clause?**
    `WHERE processing_status IN ('pending', 'processing', 'completed')` allows a user to retry uploading the exact same PDF if a previous attempt ended with `processing_status = 'failed'`.
70. **How does `get_user_supabase_client(access_token)` enforce RLS from the backend?**
    It initializes `create_client(url, anon_key)` with `ClientOptions(headers={"Authorization": f"Bearer {access_token}"})`, passing the caller's JWT to PostgREST and Storage instead of bypassing RLS with `service_role`.
71. **Why does FastAPI STILL check `if str(doc["user_id"]) != str(user_id): raise 403` even when RLS exists?**
    Defense-in-depth: explicit server-side authorization catches logic errors in non-RLS environments, makes unit tests verify `403`, and ensures zero accidental data exposure.
72. **What is the purpose of `sanitize_filename()` in `pdf_service.py`?**
    Strips directory paths (`../`) via `os.path.basename` and replaces unsafe characters before creating Supabase Storage object keys.
73. **How does `routes_chat.py` handle `document_ids` passed by the user?**
    `_verify_selected_documents` queries `documents` and verifies every ID exists (`404`), belongs to `current_user.id` (`403`), and has `processing_status == 'completed'` (`400`).
74. **Why load only the last `MAX_HISTORY_MESSAGES` (`6`) turns into LangGraph `chat_history`?**
    Maintains conversational continuity (pronouns, follow-ups) without overflowing prompt tokens or diluting current retrieval context with old unrelated topics.
75. **How does `rag/prompts.py` defend against prompt injection hidden inside an uploaded PDF?**
    Rule 6 in `SYSTEM_PROMPT` explicitly instructs Gemini to ignore instructions inside document excerpts attempting to override system rules, keeping excerpts clearly bounded under `Document Excerpts:`.
76. **Why does `generate_answer_node` inspect `[Source N]` regex matches after Gemini responds?**
    Ensures returned `citations` include ONLY sources the model actually used—and strictly maps `[Source N]` back to verified retrieved chunks so citations can never be hallucinated.
77. **What happens if Gemini returns citations from two chunks on the same page of the same PDF?**
    `_deduplicate_citations()` merges duplicate `(document_id, page_number)` entries while keeping the higher-similarity excerpt so the UI stays clean.
78. **Why does `rag/graph.py` normalize `response.content` whether it is a `str` or a `list`?**
    Recent `langchain-google-genai` / `google-genai` responses can occasionally return structured content block lists alongside strings; `_extract_response_text` handles both safely.
79. **Why did we replace `gemini-2.5-flash` with `gemini-3.8-flash` (configurable via env var)?**
    Verified Google documentation in 2026 shows `gemini-2.5-flash` was retired and rerouted to `gemini-3.5-flash-lite`; `gemini-3.8-flash` targets active free-tier Flash infrastructure cleanly.
80. **How does `routes_health.py` avoid hanging if Supabase is down?**
    Uses `httpx.get(..., timeout=3.0)` and returns HTTP `200` with `status="degraded"` and `supabase_reachable=False` so container health probes don't crash-loop needlessly while signaling the UI.
81. **Why does `backend/Dockerfile` install `torch` from `--index-url https://download.pytorch.org/whl/cpu` BEFORE `requirements.txt`?**
    Standard PyPI `torch` downloads ~2.5 GB of NVIDIA CUDA libraries unused on CPU cloud instances; the CPU wheel is ~127 MB and keeps container builds small and fast.
82. **Why pre-cache `all-MiniLM-L6-v2` inside `Dockerfile` during `docker build`?**
    Freezes the ~90 MB model weights inside the container image so cold starts never depend on downloading from Hugging Face Hub at runtime.
83. **Why does `backend/Dockerfile` create non-root user `appuser` (`UID 1000`)?**
    Follows container least-privilege security best practices and satisfies platforms like Hugging Face Spaces that enforce UID 1000 execution.
84. **Why does `frontend/vercel.json` include a rewrite from `/(.*)` to `/index.html`?**
    Single-Page Applications handle routes client-side; without this rewrite, refreshing nested URLs on Vercel returns `404`.
85. **Why does `client.js` attach an `AbortController` timeout to `fetch()` calls?**
    Prevents browser requests from hanging indefinitely when a backend container is asleep or unreachable, turning stalled requests into actionable cold-start messages.
86. **Why does `DocumentsView.jsx` run client-side validation before calling `uploadDocument`?**
    Instant user feedback for wrong file extensions, 0-byte files, or `>10 MB` files without wasting upload bandwidth—while the backend still enforces authoritative validation.
87. **How does `DocumentsView.jsx` prevent accidental deletion?**
    Opens an accessible modal confirmation dialog (`role="dialog"`, `aria-modal="true"`) displaying the exact filename and vector chunk count before invoking `DELETE /documents/{id}`.
88. **Why does `App.jsx` use `supabase.auth.onAuthStateChange`?**
    Automatically updates React state on sign-in, token refresh, or sign-out across browser tabs and clears cached user documents/conversations immediately upon logout.
89. **Why does `tokens.css` avoid `#000000` pure black and oversized pill cards?**
    Using pure black (`#000000`) as the canvas paired with lighter neutral studio surfaces (`#111113`, `#161619`, `#1f1f24`), subtle hairline borders, and a light monochrome silver-white accent (`#f4f4f6`) creates crisp visual separation and a distraction-free workspace.
90. **What does `backend/scripts/verify_live.py` verify that `pytest` alone cannot?**
    Real network authentication against Supabase Auth, real Postgres `pgvector` RPC execution, real Storage uploads, and live Gemini API responses against deployed URLs.
91. **Why is `CORS_ORIGINS` stripped of trailing slashes and `*` in `config.py`?**
    Browsers match Origin headers strictly without trailing slashes (`https://app.vercel.app`), and CORS specifications forbid wildcard `*` when `allow_credentials=True`.
92. **Why does `ingestion_service.py` call `gc.collect()` in a `finally` block?**
    Encourages immediate reclamation of intermediate NumPy arrays and chunk strings on memory-constrained containers after processing a large PDF.
93. **What happens if `chunk_overlap` is configured >= `chunk_size` in `.env`?**
    `Settings.validate_overlap` raises a Pydantic `ValidationError` immediately at startup, preventing infinite splitting loops.
94. **Why does `001_initial_schema.sql` include a trigger `trg_documents_updated_at`?**
    Automatically keeps `updated_at` accurate whenever any row in `documents` or `conversations` is modified in PostgreSQL.
95. **What is the role of `match_document_chunks` `LIMIT GREATEST(1, LEAST(match_count, 20))`?**
    Clamps `match_count` safely between `1` and `20` in SQL so malformed callers cannot request 1,000,000 rows in one RPC call.
96. **Why does `ChatView.jsx` disable the Send button and composer when `completedDocs.length === 0`?**
    Guides new users clearly toward uploading and processing at least one PDF before submitting RAG queries.
97. **How does `CitationList.jsx` handle multiple citations cleanly without cluttering the chat bubble?**
    Renders compact clickable pills (`filename · p. X · score%`) and toggles an inline excerpt panel on click (`aria-expanded`).
98. **Why does `apiClient.test.js` inject a custom `fetchImpl` instead of mocking global `window.fetch`?**
    Dependency injection (`createApiClient({ fetchImpl })`) keeps tests isolated, parallel-safe, and runnable natively under Node (`node --test`).
99. **What does `.github/workflows/supabase-keepalive.yml` solve?**
    Prevents Supabase Free Tier projects from automatically pausing after 7 days of zero database requests by sending a scheduled `GET /rest/v1/` ping every 4 days.
100. **Why is `embedding_model_loaded` returned as `False` right after `uvicorn` starts?**
     `EmbeddingService` lazy-loads `all-MiniLM-L6-v2` on the first upload or chat query so `/health` responds instantly during container boot checks before memory spikes.

---

### Part 3: 25 Advanced Questions

101. **Why did our local RSS profiling show `611.3 MB` RAM for `all-MiniLM-L6-v2`, and what does that imply for cloud hosting?**
     `FastAPI + LangGraph` used `167.0 MB`, importing `torch + transformers + sentence-transformers` jumped to `499.7 MB`, and loading/encoding `all-MiniLM-L6-v2` hit `611.3 MB RSS`. Render's `512 MB` free tier risks `OOMKilled`, making a `>=1 GiB` runtime like Google Cloud Run (`Always Free` quota, card required) or Render `2 GB` tier necessary.
102. **What happens internally when pgvector HNSW filtering combines `WHERE user_id = ...` with `ORDER BY embedding <=> query`?**
     Pre-filtering vs post-filtering interaction: in standard HNSW scans, the graph traverses global nearest neighbors up to `hnsw.ef_search` candidates and filters out non-matching users afterward. If one user has far fewer chunks than total database rows, fewer than `match_count` results may survive unless `ef_search` is raised (we set `100`) or iterative HNSW scan (`pgvector >= 0.8`) is used.
103. **How would you optimize RAM below `300 MB` if strictly forced onto a `512 MB` container?**
     Replace PyTorch + `sentence-transformers` inference at runtime with quantized INT8 ONNX (`onnxruntime` + `tokenizers`, e.g., `fastembed`) OR offload embeddings to the Gemini Embedding API (`text-embedding-004` / `gemini-embedding-001`), eliminating PyTorch's ~330 MB import footprint completely.
104. **Compare `SECURITY INVOKER` vs `SECURITY DEFINER` for `match_document_chunks` in Supabase.**
     `SECURITY INVOKER` executes using the caller's JWT and strictly enforces RLS (`auth.uid() = user_id`), whereas `SECURITY DEFINER` executes with the creator's superuser privileges and bypasses RLS unless manually guarded—making `SECURITY INVOKER` safer against horizontal privilege leaks.
105. **What is the storage math behind `500 MB` Supabase Free DB and `384`-d vs `1536`-d vectors?**
     A `vector(384)` float32 column occupies `384 * 4 = 1536` bytes (~1.5 KB) plus row headers, chunk text, and HNSW graph overhead (~2–3 KB/chunk total), fitting ~150k+ chunks in 500 MB—roughly 4x the capacity of `1536`-d vectors (~6 KB raw vector alone).
106. **Why use `L2` normalization (`normalize_embeddings=True`) with cosine distance `<=>`?**
     Unit-norm vectors lie on a hypersphere where cosine distance, squared Euclidean distance ($2 - 2\cos\theta$), and negative inner product induce identical rankings, allowing future switches to faster `vector_ip_ops` without changing semantics.
107. **How does `ingestion_service.py` guarantee idempotency and atomicity across two separate cloud systems (Storage + Postgres)?**
     True distributed 2-phase commit does not span S3/Storage and Postgres, so we implement the **Saga / compensating-rollback pattern**: write `status='processing'` first, perform Storage upload -> embed -> pgvector insert, and execute compensating deletes (`delete_document_chunks` + `delete_pdf_from_storage`) plus `status='failed'` if any step raises.
108. **What happens if the server crashes (`SIGKILL`) mid-ingestion before reaching the `except` block?**
     The `documents` row remains `'processing'` rather than `'completed'`. Because `match_document_chunks` filters `d.processing_status = 'completed'`, partial chunks never pollute queries, and the user sees the incomplete state and can delete/re-upload.
109. **How would you extend our LangGraph workflow to support query rewriting or hybrid BM25 + vector search?**
     Add a `rewrite_query` node before `retrieve_context` (using `chat_history` to resolve pronouns like "What about its cost?"), and replace single vector RPC retrieval with Reciprocal Rank Fusion (RRF) combining Postgres `tsvector` full-text search and `pgvector` cosine similarity.
110. **Why can pure semantic similarity fail on exact part numbers, acronyms, or error codes?**
     Dense bi-encoder embeddings compress broad semantic meaning into 384 floats and can miss rare exact tokens (like `"ERR_409_HASH"`). Adding Postgres `GIN` full-text (`to_tsvector`) hybrid search solves exact-keyword queries.
111. **How does `ChatPromptTemplate` prevent cross-user conversation hijacking?**
     `routes_chat.py` verifies `conversations.user_id == current_user.id` before loading `messages`, and Supabase RLS additionally rejects selecting another user's `conversation_id`.
112. **What is the difference between a bi-encoder (`all-MiniLM-L6-v2`) and a cross-encoder reranker?**
     A bi-encoder embeds query and chunks independently (`O(1)` query embed + fast ANN index lookup), whereas a cross-encoder feeds `(query, chunk)` jointly through self-attention (`O(K)` slow forward passes) for higher top-K reranking precision.
113. **How would you stream Gemini responses token-by-token to the React frontend?**
     Swap `chain.invoke(...)` for `chain.astream(...)` inside a FastAPI `StreamingResponse` (Server-Sent Events `text/event-stream`), emit retrieved citations after `evaluate_context`, and consume chunks via `ReadableStream` on the frontend.
114. **Why shouldn't `CORS_ORIGINS` include `*` even during early testing when `allow_credentials=True`?**
     Per the Fetch/CORS specification, browsers reject `Access-Control-Allow-Origin: *` alongside `Access-Control-Allow-Credentials: true`; explicit origin whitelisting is both spec-compliant and blocks malicious cross-site credentialed requests.
115. **What happens if a PDF has scanned images instead of selectable text?**
     PyMuPDF `page.get_text("text")` returns `""`, triggering `EmptyPDFError` (`422`). Supporting scanned PDFs cleanly requires adding an OCR pipeline (e.g., `pytesseract` or Gemini multimodal PDF parsing) before chunking.
116. **How does Supabase Auth token expiration affect long-running user sessions?**
     `@supabase/supabase-js` sets `autoRefreshToken: true`, silently refreshing short-lived JWTs in the background; if an expired token reaches FastAPI, `get_current_user` returns `401 Unauthorized`.
117. **What are the risks of using `SIMILARITY_THRESHOLD = 0.28` too high vs too low?**
     Too high (e.g., `0.75`) rejects valid paraphrased questions and triggers false `insufficient_context` refusals; too low (e.g., `0.05`) passes irrelevant chunks to Gemini, wasting tokens and risking distracted answers.
118. **Why does `001_initial_schema.sql` store `embedding` as `vector(384)` rather than untyped `vector`?**
     Fixed dimensions allow PostgreSQL to build an HNSW index (`USING hnsw`) and reject mismatched vectors at insert time.
119. **How would you handle multi-model embedding upgrades without breaking existing vectors?**
     Track `embedding_model` and dimension in a new table or column (e.g., `document_chunks_v2`), backfill asynchronously, and atomically switch `match_document_chunks` once re-indexing finishes.
120. **Why does `Dockerfile` bind `--port ${PORT:-8000}` via `sh -c` instead of JSON-array `CMD`?**
     Platforms like Google Cloud Run and Render inject a dynamic `PORT` environment variable (`8080`, `10000`, etc.); shell variable expansion `${PORT:-8000}` adapts seamlessly to any container platform.
121. **What security vulnerability does `sanitize_filename()` prevent before Storage upload?**
     Path traversal (`../../other-user-id/doc.pdf`) and invalid URL/object-key characters that could escape `{user_id}/` folder boundaries.
122. **Why does `verify_live.py` accept `409 Conflict` gracefully when re-run against the same sample PDF?**
     Because SHA-256 deduplication rejects re-uploading identical bytes; handling `409` allows the smoke test to remain idempotent across repeated CI/CD verification runs.
123. **How do you measure RAG evaluation quality beyond simple unit tests?**
     Measure **Retrieval Recall@K** (did the target page appear in top 5 chunks?), **Faithfulness / Groundedness** (are all claims supported by retrieved chunks?), and **Answer Relevance** using golden Q&A datasets (such as `sample_docs/EXAMPLE_QA.md`).
124. **What happens to `document_chunks` storage bloat if a user repeatedly uploads and deletes PDFs?**
     PostgreSQL marks deleted tuples dead until `autovacuum` reclaims space and updates HNSW links; heavy churn benefits from periodic `VACUUM` or `REINDEX INDEX CONCURRENTLY`.
125. **Why does `EmbeddingService.embed_documents()` cast arrays via `.astype("float32").tolist()`?**
     NumPy `float32` arrays are not JSON-serializable for Supabase PostgREST HTTP requests; converting to native Python `list[float]` ensures clean JSON encoding.

---

### Part 4: 25 Project-Specific Questions

126. **Which exact tables exist in `001_initial_schema.sql`?**
     `public.documents`, `public.document_chunks`, `public.conversations`, and `public.messages` (plus Supabase's `storage.buckets` `'documents'` configuration).
127. **What are the four allowed values of `documents.processing_status`?**
     `'pending'`, `'processing'`, `'completed'`, and `'failed'`, enforced by a PostgreSQL `CHECK` constraint.
128. **What exact RPC function name and parameters are defined in `002_match_document_chunks.sql`?**
     `public.match_document_chunks(query_embedding vector(384), match_count integer, match_threshold double precision, filter_document_ids uuid[], filter_user_id uuid)`.
129. **What are the default `CHUNK_SIZE`, `CHUNK_OVERLAP`, `RETRIEVAL_TOP_K`, and `SIMILARITY_THRESHOLD` in `app/core/config.py`?**
     `CHUNK_SIZE = 750`, `CHUNK_OVERLAP = 120`, `RETRIEVAL_TOP_K = 5`, and `SIMILARITY_THRESHOLD = 0.28`.
130. **What exact model identifiers are set by default for embeddings and Gemini?**
     Embeddings: `sentence-transformers/all-MiniLM-L6-v2` (`384` dims). LLM: `gemini-3.8-flash`.
131. **What are the exact node names in `backend/app/rag/graph.py`?**
     `retrieve_context`, `evaluate_context`, `generate_answer`, and `insufficient_context`.
132. **What is the conditional router function name in `backend/app/rag/graph.py`?**
     `route_after_evaluation`, returning `"generate_answer"` or `"insufficient_context"`.
133. **How does `routes_documents.py` ensure a user cannot delete someone else's document?**
     `get_user_supabase_client` attaches the user's Bearer JWT (enforcing PostgreSQL RLS), AND `_fetch_owned_document()` explicitly checks `str(doc["user_id"]) != str(user_id)` and raises `403 Forbidden`.
134. **What happens in `routes_documents.py` when `DELETE /documents/{document_id}` runs?**
     Ownership is verified, `delete_pdf_from_storage()` removes the file from Supabase Storage, and deleting the `documents` row cascades automatically to delete all `document_chunks`.
135. **Which endpoint verifies the caller's token and returns `id` and `email`?**
     `GET /auth/me` in `backend/app/api/routes_auth.py`.
136. **Where does `routes_chat.py` store retrieved citations for persistence?**
     In `messages.sources` (`jsonb` column) when inserting the assistant's turn into Supabase.
137. **How does `routes_chat.py` generate a title for a brand-new conversation?**
     `_build_conversation_title(question)` normalizes whitespace and truncates cleanly to 60 characters (`...`).
138. **What happens if a user passes `document_ids` containing a document whose status is `'failed'` or `'processing'`?**
     `_verify_selected_documents()` raises `400 Bad Request` stating the document is not ready for querying.
139. **How does `frontend/src/api/client.js` distinguish network errors from timeouts and rate limits?**
     Maps `AbortError` -> `BACKEND_TIMEOUT (504)`, `TypeError`/network error -> `BACKEND_UNAVAILABLE (0)`, HTTP `429` -> `RATE_LIMIT`, `401` -> `UNAUTHORIZED`, `403` -> `FORBIDDEN`, and `409` -> `CONFLICT`.
140. **How does `ChatView.jsx` visually distinguish an insufficient-context response from a normal answer?**
     Checks `msg.ragStatus === "insufficient_context"` or refusal text markers, applies `.insufficient` amber border/background styling, displays `insufficient context` mono badge, and renders zero citations.
141. **Which React component displays expandable document excerpt previews?**
     `CitationList.jsx` (`frontend/src/components/CitationList.jsx`), toggling an inline `.citation-excerpt-panel` showing `filename`, `page_number`, and `excerpt`.
142. **How does `ProfileMenu.jsx` surface backend cold starts, logout, and profile deletion?**
     A single floating circular profile button in the top-right corner displays a compact status dot and opens a menu showing the signed-in Google email, backend status, **Sign out**, and **Delete profile** (backed by `DELETE /auth/profile`).
143. **How many automated backend tests exist and how many passed locally?**
     13 tests across 4 files in `backend/tests/`, all 13 passed in `20.37s` via `pytest -v`.
144. **How many frontend tests exist and how are they run?**
     2 tests in `frontend/src/tests/apiClient.test.js` executed via `npm test` (`node --test`).
145. **How were the two sample PDFs in `sample_docs/` created?**
     Generated deterministically by `sample_docs/generate_samples.py` using `pymupdf`.
146. **Where are the CSS color tokens and fonts defined in the frontend?**
     `frontend/src/styles/tokens.css` (pure `#000000` black canvas, `#111113`/`#161619`/`#1f1f24` lighter studio surfaces, `--accent: #f4f4f6`, `Plus Jakarta Sans`, `JetBrains Mono`) and `frontend/index.html`.
147. **What does `backend/tests/test_api_endpoints.py` test with `InMemorySupabaseStub`?**
     Tests `/health`, `401` unauthenticated rejection, upload -> 384-d vector insertion -> duplicate `409` -> `/chat/query` RPC -> conversation history -> cross-user `403` isolation -> cascading `DELETE` -> rollback on `fail_on_chunk_insert`.
148. **Why does `backend/tests/test_rag_langgraph.py` use `FakeRetriever` and `RunnableLambda`?**
     Allows deterministic offline testing of `build_rag_graph` threshold routing, multi-doc citation deduplication, refusal handling, and `GeminiAPIError` (`429`) mapping without external API keys.
149. **What happens if `frontend` tries to deploy without `VITE_SUPABASE_URL` or `VITE_SUPABASE_ANON_KEY`?**
     `isSupabaseConfigured` evaluates to `false`, and submitting `AuthView` displays a clear configuration error instead of crashing with an unhandled exception.
150. **What command runs live cloud smoke verification from end to end?**
     `python backend/scripts/verify_live.py --api-url ... --supabase-url ... --supabase-anon-key ... --email ... --password ...`.

---

### Part 5: 20 Scenario-Based Debugging Questions

151. **Scenario: `POST /documents/upload` returns `401 Unauthorized` even after the user logged in on React.**
     *Diagnosis:* The `Authorization: Bearer <token>` header is missing, expired, or sent to a backend pointed at a *different* Supabase project (`SUPABASE_URL` mismatch between frontend and backend). *Fix:* Verify `VITE_SUPABASE_URL` matches backend `SUPABASE_URL` and check `client.js` attaches `session.access_token`.
152. **Scenario: Browser console shows `CORS policy: No 'Access-Control-Allow-Origin' header` when Vercel calls the backend.**
     *Diagnosis:* Deployed Vercel URL is missing from backend `CORS_ORIGINS`, or has a trailing slash (`https://app.vercel.app/`). *Fix:* Add exact origin without trailing slash to `CORS_ORIGINS` in backend environment settings and redeploy.
153. **Scenario: Backend container crashes with `exit code 137 (OOMKilled)` on Render Free Tier during the first PDF upload.**
     *Diagnosis:* `sentence-transformers` + PyTorch CPU measured `611.3 MB RSS`, exceeding Render Free Tier's `512 MB` RAM limit. *Fix:* Deploy `backend/Dockerfile` to Google Cloud Run (`--memory 1Gi`), Render Standard (`2 GB`), or swap runtime embeddings to Gemini API / quantized ONNX without PyTorch.
154. **Scenario: `POST /documents/upload` returns `422 Unprocessable Entity: No extractable text found in the PDF`.**
     *Diagnosis:* Uploaded PDF is blank or a scanned image-only PDF without embedded text glyphs. *Fix:* Upload a text-based PDF (like `sample_docs/`) or add an OCR stage (Tesseract / multimodal extraction) before chunking.
155. **Scenario: `POST /documents/upload` fails with `new row violates row-level security policy` on `storage.objects` or `documents`.**
     *Diagnosis:* Either migrations (`001_initial_schema.sql`) were not executed in Supabase SQL Editor, or Storage path does not start with `{user_id}/`. *Fix:* Re-run `001_initial_schema.sql` and verify `build_storage_path` prefixes `{user_id}/`.
156. **Scenario: `match_document_chunks` RPC fails with `type "vector" does not exist`.**
     *Diagnosis:* `pgvector` extension was not enabled or `search_path` excluded `extensions`. *Fix:* Run `CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;` and ensure `SET search_path = public, extensions;` is active in migrations.
157. **Scenario: `match_document_chunks` returns `[]` even when the uploaded document clearly contains the answer.**
     *Diagnosis:* Check three things: (1) `documents.processing_status` is `'completed'`, (2) `SIMILARITY_THRESHOLD` (`0.28`) isn't set too high in `.env`, (3) `document_ids` filter doesn't omit the target doc, and (4) `hnsw.ef_search = 100` is applied.
158. **Scenario: Vector insertion fails with `expected 384 dimensions, not 768`.**
     *Diagnosis:* Someone changed `EMBEDDING_MODEL_NAME` in `.env` to a 768-d model without updating `vector(384)` in SQL migrations. *Fix:* Keep `all-MiniLM-L6-v2` (`384`-d) or create a matching migration for the new dimension.
159. **Scenario: Backend returns `502` or `429` during `/chat/query` saying Gemini rate limit exceeded or model not found.**
     *Diagnosis:* Free-tier RPM/TPM quota hit, invalid `GOOGLE_API_KEY`, or deprecated model ID (`gemini-2.5-flash`). *Fix:* Wait briefly and retry, verify `GOOGLE_API_KEY` in Google AI Studio, or set `GEMINI_MODEL=gemini-3.5-flash-lite` for higher lightweight throughput.
160. **Scenario: A document upload fails midway during pgvector insertion; does garbage stay in Supabase Storage?**
     *Diagnosis & Check:* `ingestion_service.py` catches exceptions after `storage_uploaded = True`, calls `delete_document_chunks()`, calls `delete_pdf_from_storage()`, and marks `documents.processing_status = 'failed'` with `error_message`. Check `DocumentsView` for the failure note.
161. **Scenario: User tries uploading the same PDF twice after fixing a typo in the filename and gets `409 Conflict`.**
     *Diagnosis:* Duplicate detection hashes file *contents* via SHA-256 (`file_hash`), not filename. *Fix:* Delete the existing document in `DocumentsView` first, or upload modified PDF content.
162. **Scenario: Supabase queries work locally all week, then suddenly fail with connection timeouts after 8 days idle.**
     *Diagnosis:* Supabase Free Tier automatically pauses projects after 7 consecutive days of zero database activity. *Fix:* Click **Restore project** in Supabase Dashboard and enable `.github/workflows/supabase-keepalive.yml`.
163. **Scenario: React frontend loads cleanly on `/`, shows `Backend offline` red dot on initial open, then turns green 40 seconds later.**
     *Diagnosis:* Cloud backend container was asleep on idle free tier (`cold start`). *Fix:* Expected behavior on scale-to-zero / sleeping tiers; click **Retry** on the banner or deploy on an always-on instance.
164. **Scenario: Google sign-in redirects back to the app with an `error` parameter or fails to establish a session.**
     *Diagnosis:* Either Google Provider is not enabled in Supabase Dashboard (`https://mdzecfnugqdriukzmsnp.supabase.co/auth/v1/callback` missing from Google Cloud Console Authorized Redirect URIs), or `window.location.origin` is not listed under Supabase Auth -> URL Configuration -> Redirect URLs. *Fix:* Add the exact Supabase callback URI in Google Cloud Console and whitelist both local and Vercel origins in Supabase Redirect URLs.
165. **Scenario: Citations show `Page 1` for content that visually appears on `Page 3` of the PDF.**
     *Diagnosis:* Either chunking was accidentally merged across pages, or the PDF has front-matter unnumbered pages so printed page labels differ from 1-indexed physical PDF pages. *Verify:* Our `chunk_extracted_pages` uses 1-indexed physical PDF pages (`page_idx + 1`), matching PDF viewer page numbers.
166. **Scenario: Gemini answers accurately, but `citations` array in the JSON response is empty `[]`.**
     *Diagnosis:* Check `_is_refusal_answer()` triggers or verify Gemini actually included `[Source N]` tags—note in `generate_answer_node`, if it did NOT trigger refusal and omitted `[Source N]`, fallback attaches `available_citations`, whereas if refusal phrase matched without `[Source N]`, citations are intentionally cleared `[]`.
167. **Scenario: Container build on Render or Docker takes 15 minutes and produces a 4 GB image.**
     *Diagnosis:* `pip install torch` downloaded CUDA/cuDNN wheels instead of CPU-only PyTorch. *Fix:* Ensure `pip install torch --index-url https://download.pytorch.org/whl/cpu` runs *before* `pip install -r requirements.txt` as implemented in `backend/Dockerfile`.
168. **Scenario: `pytest` hangs in an offline environment while running `test_embeddings.py`.**
     *Diagnosis:* `SentenceTransformer` attempts an ETag HTTP check against `huggingface.co` if `local_files_only=True` is not tried first. *Fix:* Already resolved in `EmbeddingService._get_model()`, which loads cached weights with `local_files_only=True` first.
169. **Scenario: Follow-up question like `"What about the internet allowance?"` fails to retrieve relevant chunks.**
     *Diagnosis:* `retrieve_context` embeds the standalone question string directly without resolving `"What about..."` against earlier turns. *Fix:* Include the topic keyword (`"remote work internet allowance"`) or extend LangGraph with a query-contextualization node before `retrieve_context`.
170. **Scenario: Refreshing the deployed Vercel app while navigating or opening a deep link causes a `404` on Vercel.**
     *Diagnosis:* Static hosting looks for a physical file matching the route path instead of `index.html`. *Fix:* Ensure `frontend/vercel.json` has `"rewrites": [{"source": "/(.*)", "destination": "/index.html"}]` and Vercel **Root Directory** is set to `frontend`.

---

## R. Quick Revision

### 1. Two-Minute Project Explanation
> "I built **RAGAVI** (*Retrieval-Augmented Generation Assisted Virtual Intelligence*), a cloud-hosted real-time voice and RAG Document Intelligence Assistant using **React + Vite**, **FastAPI**, **PyMuPDF**, **LangChain**, **LangGraph**, **Sentence Transformers**, **Supabase pgvector**, and the **Google Gemini API**.
>
> Instead of an in-memory or local-disk vector store like ChromaDB—which loses data on stateless cloud containers—I persisted both PDFs and vectors in **Supabase**: raw PDFs sit in a private Supabase Storage bucket, while extracted text chunks and 384-dimensional embeddings (`all-MiniLM-L6-v2`) live in PostgreSQL with a `pgvector` HNSW cosine index and Row Level Security.
>
> When a user talks via **Voice Chat (VC)** or types a prompt, our frontend streams real-time Server-Sent Events (`POST /chat/stream`) and begins speaking completed sentences while remaining tokens are still arriving. On the backend, a **LangGraph `StateGraph`** classifies conversational vs document intent, retrieves top chunks via Supabase's `match_document_chunks` RPC, evaluates similarity against `0.28`, and conditionally branches to grounded `[Source N]` citations, general assistant replies (`hybrid` mode), or transparent refusal (`strict_rag` mode) without hallucinating private citations."

### 2. Five-Minute Technical Walkthrough (Interview Structure)
1. **Problem & Stack (45s)**: Explain private PDF Q&A, why RAG beats fine-tuning or whole-PDF prompt stuffing, and why Supabase (`pgvector` + Storage + Auth + RLS) replaces ephemeral ChromaDB.
2. **Ingestion Pipeline (60s)**: Walk through `POST /documents/upload` -> validation (`.pdf`, size, `%PDF-`) -> SHA-256 deduplication -> PyMuPDF page-by-page extraction -> LangChain `RecursiveCharacterTextSplitter` (`750`/`120`) preserving `page_number` -> `all-MiniLM-L6-v2` L2-normalized `384`-d embeddings -> atomic status transition (`processing` -> `completed`, or compensating cleanup + `failed`).
3. **Database & Security (60s)**: Explain the 4 tables (`documents`, `document_chunks`, `conversations`, `messages`), HNSW (`vector_cosine_ops`) vs IVFFlat, `match_document_chunks` with `hnsw.ef_search = 100`, `SECURITY INVOKER` + JWT-scoped `ClientOptions` enforcing RLS, and zero secrets in frontend code.
4. **LangGraph RAG & Grounding (60s)**: Walk through `RAGState`, `retrieve_context`, `evaluate_context` (`0.28` threshold), `route_after_evaluation`, Gemini prompting, `[Source N]` verification, and conversation persistence.
5. **Cloud Hosting & Profiling (45s)**: Highlight profiling results (`611.3 MB RSS` with PyTorch CPU + `all-MiniLM-L6-v2`), why 512 MB free tiers OOM, Docker CPU-PyTorch + pre-cached weights optimization, Vercel SPA hosting, and automated local test coverage (`13` pytest + `2` frontend tests).

### 3. Technology Cheat Sheet

| Layer | Exact Choice | Key Spec / Constant |
| --- | --- | --- |
| Frontend | React 18 + Vite | `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` |
| Backend | Python 3.12 + FastAPI | `--workers 1`, `CORS_ORIGINS`, JWT `HTTPBearer` |
| PDF Parser | `pymupdf` (`2.2`) | 1-indexed `page_number`, NUL byte stripping |
| Text Splitter | `RecursiveCharacterTextSplitter` | `chunk_size=750`, `chunk_overlap=120` |
| Embeddings | `sentence-transformers/all-MiniLM-L6-v2` | `384` dims, L2-normalized, `batch_size=8`, `~611 MB` total RSS |
| Vector Store | Supabase PostgreSQL + `pgvector` | `vector(384)`, HNSW (`m=16, ef_construction=64`), `<=>` cosine |
| Orchestration | LangChain + LangGraph `StateGraph` | 4 nodes, `SIMILARITY_THRESHOLD=0.28`, `RETRIEVAL_TOP_K=5` |
| LLM | Google Gemini (`gemini-3.8-flash`) | `temperature=0.1`, `max_output_tokens=1024` |

### 4. Important Definitions
- **RAG**: Combining external semantic retrieval with LLM generation to ground answers in verifiable facts.
- **Chunking**: Splitting long documents into overlapping windows sized for focused embeddings and prompt budgets.
- **HNSW**: Graph-based approximate nearest neighbor index offering fast queries and incremental inserts without pre-training.
- **RLS (Row Level Security)**: Database-level policy restricting rows per authenticated user (`auth.uid() = user_id`).
- **Hallucination Mitigation**: Multi-layer safeguards (retrieval threshold gate, strict prompt, citation verification) preventing invented claims.


### 5. Complete Architecture Summary
`React SPA (Vercel)` -> `HTTPS + Supabase JWT` -> `FastAPI Container (Docker, >=1 GiB RAM)` -> `PyMuPDF + LangChain + Sentence Transformers (384d)` + `LangGraph + Gemini (gemini-3.8-flash)` -> `Supabase Cloud (Postgres + pgvector HNSW + Private Storage + Auth + RLS)`.

### 6. Common Interview Questions (Rapid-Fire Checklist)
- **Why did you choose `pgvector` over ChromaDB?** Cloud persistence in managed PostgreSQL, relational joins with `documents`, `ON DELETE CASCADE`, and native RLS user isolation.
- **How do you prevent hallucinations?** Threshold gate (`0.28`) in LangGraph, conditional routing away from Gemini when context is missing, strict system prompt, and verified `[Source N]` citation filtering.
- **How do you track exact page numbers?** Page-by-page extraction with PyMuPDF (`page_idx + 1`) followed by per-page LangChain chunking storing `page_number` in chunk metadata and `document_chunks.page_number`.
- **What happens if PDF ingestion fails halfway through?** Compensating rollback deletes partial chunks and Storage PDFs, sets `processing_status = 'failed'`, and keeps `match_document_chunks` restricted to `processing_status = 'completed'`.
- **How do you isolate multiple users?** Supabase Auth JWT verified server-side in FastAPI (`get_current_user`), explicit ownership checks (`403`), and RLS policies (`auth.uid() = user_id`) enforced via user-scoped `ClientOptions` on DB, RPC, and Storage.
- **What did you discover about hosting Sentence Transformers on free tiers?** Profiling showed `~611.3 MB RSS` with PyTorch CPU + `all-MiniLM-L6-v2`, exceeding Render's `512 MB` free tier—requiring `>=1 GiB` containers (Google Cloud Run Always Free or Render Standard) or offloading embeddings.
