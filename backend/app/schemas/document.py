from datetime import datetime
from typing import List, Literal, Optional
from uuid import UUID

from pydantic import BaseModel

ProcessingStatus = Literal["pending", "processing", "completed", "failed"]


class DocumentOut(BaseModel):
    """Metadata representation of an uploaded PDF document."""

    id: UUID
    user_id: UUID
    filename: str
    file_type: str
    file_size: int
    storage_path: str
    page_count: int
    chunk_count: int
    processing_status: ProcessingStatus
    error_message: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class DocumentListResponse(BaseModel):
    """Response payload for listing user documents."""

    documents: List[DocumentOut]
    total_count: int
    processed_count: int


class DocumentDeleteResponse(BaseModel):
    """Response payload confirming document deletion."""

    id: UUID
    filename: str
    deleted: bool
