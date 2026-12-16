from supabase import Client

from app.core.config import get_settings


class StorageUploadError(RuntimeError):
    """Raised when uploading or deleting a file in Supabase Storage fails."""


def build_storage_path(user_id: str, document_id: str, safe_filename: str) -> str:
    """Create a user-scoped unique storage path aligned with Storage RLS."""
    return f"{user_id}/{document_id}/{safe_filename}"


def upload_pdf_to_storage(
    client: Client,
    storage_path: str,
    pdf_bytes: bytes,
) -> str:
    """Upload PDF bytes to the private Supabase Storage bucket."""
    settings = get_settings()
    bucket = settings.supabase_storage_bucket

    try:
        client.storage.from_(bucket).upload(
            path=storage_path,
            file=pdf_bytes,
            file_options={
                "content-type": "application/pdf",
                "upsert": "false",
            },
        )
        return storage_path
    except Exception as exc:
        raise StorageUploadError(f"Failed to upload PDF to Supabase Storage: {exc}") from exc


def delete_pdf_from_storage(client: Client, storage_path: str) -> None:
    """Delete a PDF object from Supabase Storage if it exists."""
    if not storage_path:
        return
    settings = get_settings()
    bucket = settings.supabase_storage_bucket
    try:
        client.storage.from_(bucket).remove([storage_path])
    except Exception:
        # Best-effort cleanup so DB deletion or failure rollback is not blocked.
        pass
