# RAGAVI — Retrieval-Augmented Generation Assisted Virtual Intelligence: System Architecture & Workflow Diagrams

This document details the implemented cloud-first architecture, ingestion pipeline, hybrid/strict LangGraph RAG workflow, real-time SSE + Voice Chat (VC) flow, and deployment topology.

---

## 1. Overall System Architecture

```mermaid
flowchart LR
    U[User Browser] -->|HTTPS + Supabase JWT| FE[React + Vite Frontend<br/>Vercel Hobby Free Tier]
    U -->|Google OAuth 2.0 + Supabase JWT| SBAUTH[Supabase Auth<br/>JWT Issuance]
    SBAUTH -->|Access Token| FE

    FE -->|REST + SSE Stream + Bearer JWT| API[FastAPI Backend<br/>Docker Container · ≥1 GiB RAM<br/>Cloud Run / Render / HF Spaces]

    subgraph Backend Processing
        API --> VAL[PyMuPDF<br/>Validation & Page Extraction]
        VAL --> SPLIT[LangChain<br/>RecursiveCharacterTextSplitter]
        SPLIT --> EMB[Sentence Transformers<br/>all-MiniLM-L6-v2 · 384d CPU]
        API --> LG[LangGraph StateGraph<br/>Intent -> Retrieve -> Evaluate -> Route]
        LG -->|Context Sufficient / Hybrid| GEM[Google Gemini API<br/>gemini-3.8-flash]
    end

    API -->|Upload / Delete PDF| SBSTOR[(Supabase Storage<br/>Private 'documents' bucket)]
    EMB -->|Insert 384-d Vectors| SBDB[(Supabase PostgreSQL<br/>pgvector HNSW + RLS)]
    LG -->|RPC match_document_chunks| SBDB
    API -->|Save Conversations & Messages| SBDB
```

---

## 2. Document Ingestion Workflow (`POST /documents/upload`)

```mermaid
flowchart TD
    A[Receive Multipart PDF] --> B{Validate PDF<br/>.pdf, size <= 10MB, %PDF-}
    B -->|Invalid| ERR1[400 Bad Request]
    B -->|Valid| C[Compute SHA-256 Hash]
    C --> D{Active Duplicate<br/>for User?}
    D -->|Yes| ERR2[409 Conflict]
    D -->|No| E[PyMuPDF Page-by-Page<br/>Text Extraction]
    E -->|0 Pages or Blank| ERR3[422 Unprocessable Entity]
    E -->|Extracted Pages| F[LangChain Chunking<br/>750 chars / 120 overlap]
    F --> G[Insert documents row<br/>status = 'processing']
    G --> H[Upload PDF to Supabase Storage<br/>user_id/doc_id/filename]
    H --> I[Generate 384-d Embeddings<br/>batch_size=8, L2-normalized]
    I --> J[Batch Insert into<br/>document_chunks pgvector]
    J -->|All Succeeded| K[Update documents row<br/>status = 'completed']
    H -.->|Failure| RB[Rollback: delete chunks,<br/>remove storage PDF,<br/>status = 'failed']
    I -.->|Failure| RB
    J -.->|Failure| RB
```

---

## 3. LangGraph Question-Answering Workflow (`POST /chat/query`)

```mermaid
flowchart TD
    Q[User Question + Optional<br/>conversation_id & document_ids] --> AUTH[Verify Bearer JWT &<br/>Document/Conversation Ownership]
    AUTH --> HIST[Load up to 6 recent<br/>conversation messages]
    HIST --> N1[LangGraph Node 1:<br/>retrieve_context]

    subgraph Supabase pgvector Search
        N1 --> QEMB[Embed Question<br/>all-MiniLM-L6-v2 · 384d]
        QEMB --> RPC[RPC match_document_chunks<br/>Cosine Similarity & HNSW]
    end

    RPC --> N2[LangGraph Node 2:<br/>evaluate_context]
    N2 --> COND{Any chunks with<br/>similarity >= 0.28?}

    COND -->|Yes| N3A[LangGraph Node 3a:<br/>generate_answer via Gemini]
    N3A --> CITE[Verify Cited Source Markers<br/>Deduplicate by Document + Page]
    CITE --> SAVE[Persist User + Assistant<br/>Messages in Supabase]

    COND -->|No| N3B[LangGraph Node 3b:<br/>insufficient_context]
    N3B --> NOCITE[Return Transparent Refusal<br/>citations = empty]
    NOCITE --> SAVE
```

---

## 4. Cloud Deployment Topology

```mermaid
flowchart TB
    DEV[GitHub Repository] -->|Auto Deploy on Push| VERCEL[Vercel<br/>React + Vite SPA<br/>Public HTTPS URL]
    DEV -->|Docker Build + Pre-cached Model| RENDER[Cloud Container Runtime<br/>FastAPI + Uvicorn --workers 1<br/>≥1 GiB RAM Cloud Run / 2 GB Render]

    VERCEL -->|VITE_API_BASE_URL| RENDER
    VERCEL -->|VITE_SUPABASE_ANON_KEY| SUPABASE[Supabase Cloud<br/>PostgreSQL 15+ & pgvector<br/>Storage Bucket + Auth + RLS]
    RENDER -->|User JWT + RLS| SUPABASE
    RENDER -->|GOOGLE_API_KEY| GEMINI[Google AI Studio<br/>Gemini API Free Tier]
```
