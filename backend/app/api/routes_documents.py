from uuid import UUID

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.concurrency import run_in_threadpool

from app.core.auth import CurrentUser, get_current_user
from app.core.supabase_client import get_user_supabase_client
from app.schemas.document import (
    DocumentDeleteResponse,
    DocumentListResponse,
    DocumentOut,
)
from app.services.ingestion_service import ingest_pdf_document
from app.services.storage_service import delete_pdf_from_storage

router = APIRouter(prefix="/documents", tags=["Documents"])


def _fetch_owned_document(client, document_id: str, user_id: str) -> dict:
    res = (
        client.table("documents")
        .select("*")
        .eq("id", document_id)
        .limit(1)
        .execute()
    )
    rows = getattr(res, "data", None) or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found.",
        )
    doc = rows[0]
    if str(doc.get("user_id")) != str(user_id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to access this document.",
        )
    return doc


@router.post(
    "/upload",
    response_model=DocumentOut,
    status_code=status.HTTP_201_CREATED,
)
async def upload_document(
    file: UploadFile = File(...),
    current_user: CurrentUser = Depends(get_current_user),
) -> DocumentOut:
    """Upload a PDF, extract text, chunk with LangChain, embed, and store in pgvector."""
    pdf_bytes = await file.read()
    client = get_user_supabase_client(current_user.access_token)

    doc_row = await run_in_threadpool(
        ingest_pdf_document,
        client=client,
        user_id=current_user.id,
        filename=file.filename,
        content_type=file.content_type,
        pdf_bytes=pdf_bytes,
    )
    return DocumentOut(**doc_row)


@router.get("", response_model=DocumentListResponse)
def list_documents(
    current_user: CurrentUser = Depends(get_current_user),
) -> DocumentListResponse:
    """List all documents belonging to the authenticated user."""
    client = get_user_supabase_client(current_user.access_token)
    res = (
        client.table("documents")
        .select("*")
        .eq("user_id", current_user.id)
        .order("created_at", desc=True)
        .execute()
    )
    rows = getattr(res, "data", None) or []
    docs = [DocumentOut(**row) for row in rows]
    processed_count = sum(1 for d in docs if d.processing_status == "completed")
    return DocumentListResponse(
        documents=docs,
        total_count=len(docs),
        processed_count=processed_count,
    )


@router.get("/{document_id}", response_model=DocumentOut)
def get_document(
    document_id: UUID,
    current_user: CurrentUser = Depends(get_current_user),
) -> DocumentOut:
    """Get metadata for a specific document owned by the authenticated user."""
    client = get_user_supabase_client(current_user.access_token)
    doc = _fetch_owned_document(client, str(document_id), current_user.id)
    return DocumentOut(**doc)


@router.delete("/{document_id}", response_model=DocumentDeleteResponse)
def delete_document(
    document_id: UUID,
    current_user: CurrentUser = Depends(get_current_user),
) -> DocumentDeleteResponse:
    """Delete a user's document, its pgvector chunks (cascade), and Storage PDF."""
    client = get_user_supabase_client(current_user.access_token)
    doc = _fetch_owned_document(client, str(document_id), current_user.id)

    storage_path = doc.get("storage_path", "")
    delete_pdf_from_storage(client, storage_path)

    client.table("documents").delete().eq("id", str(document_id)).eq(
        "user_id", current_user.id
    ).execute()

    return DocumentDeleteResponse(
        id=document_id,
        filename=doc["filename"],
        deleted=True,
    )
