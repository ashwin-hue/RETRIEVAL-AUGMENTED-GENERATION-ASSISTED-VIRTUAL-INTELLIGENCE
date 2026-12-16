from typing import Any, List, Optional

from langchain_core.callbacks import CallbackManagerForRetrieverRun
from langchain_core.documents import Document
from langchain_core.retrievers import BaseRetriever
from pydantic import ConfigDict, Field
from supabase import Client

from app.services.embedding_service import embedding_service


class VectorStoreError(RuntimeError):
    """Raised when pgvector insertion or similarity search fails."""


def insert_document_chunks(
    client: Client,
    document_id: str,
    user_id: str,
    chunks: List[Document],
    embeddings: List[List[float]],
    batch_size: int = 50,
) -> int:
    """Persist chunk text, 384-d embeddings, and page metadata into Supabase pgvector."""
    if len(chunks) != len(embeddings):
        raise ValueError("Chunks and embeddings count mismatch.")

    rows = []
    for chunk, vector in zip(chunks, embeddings):
        rows.append(
            {
                "document_id": document_id,
                "user_id": user_id,
                "content": chunk.page_content,
                "embedding": vector,
                "page_number": int(chunk.metadata["page_number"]),
                "chunk_index": int(chunk.metadata["chunk_index"]),
                "metadata": chunk.metadata,
            }
        )

    try:
        for start in range(0, len(rows), batch_size):
            batch = rows[start : start + batch_size]
            client.table("document_chunks").insert(batch).execute()
        return len(rows)
    except Exception as exc:
        raise VectorStoreError(f"Failed to insert chunks into Supabase pgvector: {exc}") from exc


def delete_document_chunks(client: Client, document_id: str) -> None:
    """Remove chunks for a document (used during failure cleanup)."""
    try:
        client.table("document_chunks").delete().eq("document_id", document_id).execute()
    except Exception:
        pass


def search_similar_chunks(
    client: Client,
    query_embedding: List[float],
    user_id: str,
    top_k: int = 5,
    similarity_threshold: float = 0.28,
    document_ids: Optional[List[str]] = None,
) -> List[Document]:
    """Query Supabase pgvector via the match_document_chunks RPC function."""
    payload: dict[str, Any] = {
        "query_embedding": query_embedding,
        "match_count": top_k,
        "match_threshold": similarity_threshold,
        "filter_document_ids": document_ids if document_ids else None,
        "filter_user_id": user_id,
    }

    try:
        response = client.rpc("match_document_chunks", payload).execute()
    except Exception as exc:
        raise VectorStoreError(f"pgvector similarity search failed: {exc}") from exc

    rows = getattr(response, "data", None) or []
    documents: List[Document] = []
    for row in rows:
        metadata = dict(row.get("metadata") or {})
        metadata.update(
            {
                "chunk_id": str(row.get("id", "")),
                "document_id": str(row.get("document_id", "")),
                "filename": row.get("filename") or metadata.get("filename", "Unknown PDF"),
                "page_number": int(row.get("page_number", 1)),
                "chunk_index": int(row.get("chunk_index", 0)),
                "similarity": float(row.get("similarity", 0.0)),
            }
        )
        documents.append(
            Document(
                page_content=row.get("content", ""),
                metadata=metadata,
            )
        )
    return documents


class SupabasePgVectorRetriever(BaseRetriever):
    """LangChain BaseRetriever backed by Supabase PostgreSQL + pgvector."""

    model_config = ConfigDict(arbitrary_types_allowed=True)

    client: Any = Field(...)
    user_id: str = Field(...)
    top_k: int = Field(default=5)
    similarity_threshold: float = Field(default=0.28)
    document_ids: Optional[List[str]] = Field(default=None)

    def _get_relevant_documents(
        self,
        query: str,
        *,
        run_manager: CallbackManagerForRetrieverRun,
    ) -> List[Document]:
        query_vector = embedding_service.embed_query(query)
        return search_similar_chunks(
            client=self.client,
            query_embedding=query_vector,
            user_id=self.user_id,
            top_k=self.top_k,
            similarity_threshold=self.similarity_threshold,
            document_ids=self.document_ids,
        )
