from fastapi import APIRouter, Depends, HTTPException, status

from app.core.auth import CurrentUser, get_current_user
from app.core.supabase_client import (
    get_admin_supabase_client,
    get_user_supabase_client,
)
from app.services.storage_service import delete_pdf_from_storage

router = APIRouter(prefix="/auth", tags=["Authentication"])


@router.get("/me")
def get_me(current_user: CurrentUser = Depends(get_current_user)) -> dict:
    """Return the authenticated user's ID and email derived from their Bearer JWT."""
    return {
        "id": current_user.id,
        "email": current_user.email,
    }


@router.delete("/profile")
def delete_profile(current_user: CurrentUser = Depends(get_current_user)) -> dict:
    """Delete all user documents, storage PDFs, vectors, chats, and auth account if admin key exists."""
    client = get_user_supabase_client(current_user.access_token)

    try:
        docs_res = (
            client.table("documents")
            .select("id, storage_path")
            .eq("user_id", current_user.id)
            .execute()
        )
        for doc in getattr(docs_res, "data", None) or []:
            delete_pdf_from_storage(client, doc.get("storage_path", ""))

        client.table("conversations").delete().eq("user_id", current_user.id).execute()
        client.table("documents").delete().eq("user_id", current_user.id).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to delete user workspace data: {exc}",
        ) from exc

    auth_account_deleted = False
    admin_client = get_admin_supabase_client()
    if admin_client is not None:
        try:
            admin_client.auth.admin.delete_user(current_user.id)
            auth_account_deleted = True
        except Exception:
            auth_account_deleted = False

    return {
        "deleted": True,
        "user_id": current_user.id,
        "auth_account_deleted": auth_account_deleted,
    }
