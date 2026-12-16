import gc
import logging
import time
from uuid import uuid4

from fastapi import HTTPException, status
from supabase import Client

logger = logging.getLogger("ragavi.ingestion")

from app.core.config import get_settings
from app.services.chunking_service import chunk_extracted_pages
from app.services.embedding_service import embedding_service
from app.services.pdf_service import (
    EmptyPDFError,
    PDFProcessingError,
    PDFValidationError,
    compute_sha256,
    extract_pages_from_pdf,
    validate_pdf_upload,
)
from app.services.storage_service import (
    build_storage_path,
    delete_pdf_from_storage,
    upload_pdf_to_storage,
)
from app.services.vector_store_service import (
    delete_document_chunks,
    insert_document_chunks,
)


def ingest_pdf_document(
    client: Client,
    user_id: str,
    filename: str | None,
    content_type: str | None,
    pdf_bytes: bytes,
) -> dict:
    """Validate, store, extract, chunk, embed, and persist a PDF reliably.

    Guarantees:
    - Rejects invalid, oversized, empty, or duplicate PDFs before creating DB rows.
    - Never marks a document as 'completed' until Storage upload, chunking,
      embedding generation, and pgvector insertion all succeed.
    - Rolls back partial chunks and storage files if any downstream step fails.
    """
    settings = get_settings()

    # 1. File validation (extension, size, content type, magic bytes)
    try:
        safe_filename = validate_pdf_upload(
            filename=filename,
            content_type=content_type,
            content=pdf_bytes,
            max_size_bytes=settings.max_file_size_bytes,
        )
    except PDFValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    # 2. Prevent duplicate processing of identical file content for the same user
    file_hash = compute_sha256(pdf_bytes)
    existing_res = (
        client.table("documents")
        .select("id, filename, processing_status")
        .eq("user_id", user_id)
        .eq("file_hash", file_hash)
        .in_("processing_status", ["pending", "processing", "completed"])
        .limit(1)
        .execute()
    )
    existing_rows = getattr(existing_res, "data", None) or []
    if existing_rows:
        existing_doc = existing_rows[0]
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"This PDF already exists in your workspace as "
                f"'{existing_doc['filename']}' (status: {existing_doc['processing_status']})."
            ),
        )

    # 3. Extract text upfront so blank/corrupt PDFs fail cleanly before storage/DB writes
    try:
        extracted_pages, total_pages = extract_pages_from_pdf(pdf_bytes)
    except EmptyPDFError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    except PDFProcessingError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    # 4. Chunk text with LangChain while preserving exact page numbers
    document_id = str(uuid4())
    storage_path = build_storage_path(user_id, document_id, safe_filename)

    chunks = chunk_extracted_pages(
        pages=extracted_pages,
        document_id=document_id,
        filename=safe_filename,
        chunk_size=settings.chunk_size,
        chunk_overlap=settings.chunk_overlap,
    )
    if not chunks:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="PDF text could not be split into non-empty chunks.",
        )

    # 5. Insert document metadata row in 'processing' state
    insert_payload = {
        "id": document_id,
        "user_id": user_id,
        "filename": safe_filename,
        "file_type": "application/pdf",
        "file_size": len(pdf_bytes),
        "file_hash": file_hash,
        "storage_path": storage_path,
        "page_count": total_pages,
        "chunk_count": 0,
        "processing_status": "processing",
        "error_message": None,
    }
    try:
        client.table("documents").insert(insert_payload).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to create document record: {exc}",
        ) from exc

    storage_uploaded = False
    try:
        t_start = time.perf_counter()
        logger.info("Ingest [%s]: uploading PDF to Supabase Storage", safe_filename)
        # 6. Upload raw PDF to private Supabase Storage
        upload_pdf_to_storage(client, storage_path, pdf_bytes)
        storage_uploaded = True

        # 7. Generate 384-d embeddings with Sentence Transformers
        t_embed = time.perf_counter()
        chunk_texts = [doc.page_content for doc in chunks]
        embeddings = embedding_service.embed_documents(chunk_texts)
        logger.info(
            "Ingest [%s]: embedded %d chunks in %.2fs",
            safe_filename,
            len(chunks),
            time.perf_counter() - t_embed,
        )

        # 8. Insert chunks + embeddings into Supabase pgvector
        t_db = time.perf_counter()
        inserted_count = insert_document_chunks(
            client=client,
            document_id=document_id,
            user_id=user_id,
            chunks=chunks,
            embeddings=embeddings,
        )
        logger.info(
            "Ingest [%s]: inserted %d pgvector rows in %.2fs",
            safe_filename,
            inserted_count,
            time.perf_counter() - t_db,
        )

        # 9. Only mark completed after ALL steps succeed
        update_res = (
            client.table("documents")
            .update(
                {
                    "processing_status": "completed",
                    "chunk_count": inserted_count,
                    "error_message": None,
                }
            )
            .eq("id", document_id)
            .eq("user_id", user_id)
            .execute()
        )
        updated_rows = getattr(update_res, "data", None) or []
        if not updated_rows:
            raise RuntimeError("Document completion update returned no rows.")
        logger.info(
            "Ingest [%s]: completed in %.2fs total",
            safe_filename,
            time.perf_counter() - t_start,
        )
        return updated_rows[0]

    except Exception as exc:
        # Roll back partial chunks and storage artifact so no orphaned data remains
        delete_document_chunks(client, document_id)
        if storage_uploaded:
            delete_pdf_from_storage(client, storage_path)

        error_text = str(exc)[:500]
        try:
            client.table("documents").update(
                {
                    "processing_status": "failed",
                    "chunk_count": 0,
                    "error_message": error_text,
                }
            ).eq("id", document_id).eq("user_id", user_id).execute()
        except Exception:
            pass

        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Document processing failed: {error_text}",
        ) from exc
    finally:
        gc.collect()
