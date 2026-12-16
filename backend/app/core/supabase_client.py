from fastapi import HTTPException, status
from supabase import Client, ClientOptions, create_client

from app.core.config import Settings, get_settings


def create_anon_supabase_client(settings: Settings | None = None) -> Client:
    """Create a Supabase client using only the public anon key."""
    cfg = settings or get_settings()
    if not cfg.supabase_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase is not configured on the server. Set SUPABASE_URL and SUPABASE_ANON_KEY.",
        )
    return create_client(
        cfg.supabase_url,
        cfg.supabase_anon_key,
        options=ClientOptions(
            auto_refresh_token=False,
            persist_session=False,
            postgrest_client_timeout=25,
            storage_client_timeout=30,
        ),
    )


def get_user_supabase_client(access_token: str, settings: Settings | None = None) -> Client:
    """Create a Supabase client scoped to the authenticated user's JWT.

    Using the anon key + the caller's Bearer JWT in ClientOptions ensures
    PostgreSQL Row Level Security (RLS) and Storage policies are actively
    enforced for both PostgREST and Storage API calls.
    """
    cfg = settings or get_settings()
    if not cfg.supabase_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase is not configured on the server. Set SUPABASE_URL and SUPABASE_ANON_KEY.",
        )
    return create_client(
        cfg.supabase_url,
        cfg.supabase_anon_key,
        options=ClientOptions(
            headers={"Authorization": f"Bearer {access_token}"},
            auto_refresh_token=False,
            persist_session=False,
            postgrest_client_timeout=25,
            storage_client_timeout=30,
        ),
    )


def get_admin_supabase_client(settings: Settings | None = None) -> Client | None:
    """Optional service-role client for server-side maintenance tasks only."""
    cfg = settings or get_settings()
    if not cfg.supabase_url.strip() or not cfg.supabase_service_role_key.strip():
        return None
    return create_client(cfg.supabase_url, cfg.supabase_service_role_key)
