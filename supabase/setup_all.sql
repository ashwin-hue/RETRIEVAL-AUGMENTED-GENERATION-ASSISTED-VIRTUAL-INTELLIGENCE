-- ============================================================================
-- Migration 001: Initial Schema, pgvector, Indexes, RLS, and Storage Bucket
-- Project: DocLens AI (Cloud-Based RAG Intelligent Document Assistant)
-- Embedding Model: sentence-transformers/all-MiniLM-L6-v2 (384 dimensions)
-- ============================================================================

-- 1. Enable required extensions
-- pgcrypto provides gen_random_uuid(); vector enables pgvector data types & operators
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;

-- Ensure both public and extensions schemas are visible in this session
SET search_path = public, extensions;

-- 2. Helper function to automatically maintain updated_at timestamps
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- 3. Documents table: stores metadata, ownership, storage location, and pipeline state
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

-- Prevent duplicate processing of the exact same PDF file by the same user
-- unless a previous failed upload was cleaned up
CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_user_file_hash_active
  ON public.documents (user_id, file_hash)
  WHERE processing_status IN ('pending', 'processing', 'completed');

CREATE INDEX IF NOT EXISTS idx_documents_user_created
  ON public.documents (user_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_documents_updated_at ON public.documents;
CREATE TRIGGER trg_documents_updated_at
  BEFORE UPDATE ON public.documents
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 4. Document chunks table: stores extracted text chunks + 384-d pgvector embeddings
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

CREATE INDEX IF NOT EXISTS idx_document_chunks_doc_id
  ON public.document_chunks (document_id);

CREATE INDEX IF NOT EXISTS idx_document_chunks_user_id
  ON public.document_chunks (user_id);

-- HNSW index using Cosine Distance (<=> / vector_cosine_ops)
-- Chosen over IVFFlat because HNSW requires no pre-populated training rows
-- and maintains high recall even as individual users upload documents incrementally.
CREATE INDEX IF NOT EXISTS idx_document_chunks_embedding_hnsw
  ON public.document_chunks
  USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- 5. Conversations table: groups chat turns per user
CREATE TABLE IF NOT EXISTS public.conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT 'New Conversation',
  document_ids uuid[] DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_conversations_user_updated
  ON public.conversations (user_id, updated_at DESC);

DROP TRIGGER IF EXISTS trg_conversations_updated_at ON public.conversations;
CREATE TRIGGER trg_conversations_updated_at
  BEFORE UPDATE ON public.conversations
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 6. Messages table: stores user prompts, grounded AI responses, and citations
CREATE TABLE IF NOT EXISTS public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL,
  sources jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation_created
  ON public.messages (conversation_id, created_at ASC);

-- 7. Row Level Security (RLS): strict user isolation on every table
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

-- Documents policies
DROP POLICY IF EXISTS "documents_select_own" ON public.documents;
CREATE POLICY "documents_select_own"
  ON public.documents FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "documents_insert_own" ON public.documents;
CREATE POLICY "documents_insert_own"
  ON public.documents FOR INSERT
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "documents_update_own" ON public.documents;
CREATE POLICY "documents_update_own"
  ON public.documents FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "documents_delete_own" ON public.documents;
CREATE POLICY "documents_delete_own"
  ON public.documents FOR DELETE
  USING (auth.uid() = user_id);

-- Document chunks policies
DROP POLICY IF EXISTS "chunks_select_own" ON public.document_chunks;
CREATE POLICY "chunks_select_own"
  ON public.document_chunks FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "chunks_insert_own" ON public.document_chunks;
CREATE POLICY "chunks_insert_own"
  ON public.document_chunks FOR INSERT
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "chunks_delete_own" ON public.document_chunks;
CREATE POLICY "chunks_delete_own"
  ON public.document_chunks FOR DELETE
  USING (auth.uid() = user_id);

-- Conversations policies
DROP POLICY IF EXISTS "conversations_select_own" ON public.conversations;
CREATE POLICY "conversations_select_own"
  ON public.conversations FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "conversations_insert_own" ON public.conversations;
CREATE POLICY "conversations_insert_own"
  ON public.conversations FOR INSERT
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "conversations_update_own" ON public.conversations;
CREATE POLICY "conversations_update_own"
  ON public.conversations FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "conversations_delete_own" ON public.conversations;
CREATE POLICY "conversations_delete_own"
  ON public.conversations FOR DELETE
  USING (auth.uid() = user_id);

-- Messages policies
DROP POLICY IF EXISTS "messages_select_own" ON public.messages;
CREATE POLICY "messages_select_own"
  ON public.messages FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "messages_insert_own" ON public.messages;
CREATE POLICY "messages_insert_own"
  ON public.messages FOR INSERT
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "messages_delete_own" ON public.messages;
CREATE POLICY "messages_delete_own"
  ON public.messages FOR DELETE
  USING (auth.uid() = user_id);

-- 8. Private Supabase Storage bucket for uploaded PDFs
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'documents',
  'documents',
  false,
  10485760, -- 10 MB per PDF
  ARRAY['application/pdf']::text[]
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Storage RLS policies: each user may only access objects inside their own {user_id}/ folder
DROP POLICY IF EXISTS "storage_documents_select_own" ON storage.objects;
CREATE POLICY "storage_documents_select_own"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'documents'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "storage_documents_insert_own" ON storage.objects;
CREATE POLICY "storage_documents_insert_own"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'documents'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "storage_documents_delete_own" ON storage.objects;
CREATE POLICY "storage_documents_delete_own"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'documents'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
-- ============================================================================
-- Migration 002: pgvector Semantic Similarity Search RPC Function
-- Function: public.match_document_chunks
-- ============================================================================

SET search_path = public, extensions;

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
  -- Raise ef_search slightly in this transaction so filtered HNSW scans
  -- still find relevant chunks for single-user / single-document scopes.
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

GRANT EXECUTE ON FUNCTION public.match_document_chunks(
  vector(384),
  integer,
  double precision,
  uuid[],
  uuid
) TO authenticated;

-- Immediately refresh PostgREST schema cache so API requests detect new tables/functions
NOTIFY pgrst, 'reload schema';
