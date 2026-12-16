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

NOTIFY pgrst, 'reload schema';
