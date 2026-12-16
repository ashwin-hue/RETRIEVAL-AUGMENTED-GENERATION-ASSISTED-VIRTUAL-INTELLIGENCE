from fastapi import APIRouter
import httpx

from app.core.config import get_settings
from app.schemas.health import HealthResponse
from app.services.embedding_service import embedding_service

router = APIRouter(tags=["Health"])


@router.get("/health", response_model=HealthResponse)
def health_check() -> HealthResponse:
    """Report backend readiness, model configuration, and Supabase reachability."""
    settings = get_settings()
    supabase_reachable = False

    if settings.supabase_configured:
        try:
            url = f"{settings.supabase_url.rstrip('/')}/rest/v1/"
            headers = {"apikey": settings.supabase_anon_key}
            if settings.supabase_anon_key.startswith("eyJ"):
                headers["Authorization"] = f"Bearer {settings.supabase_anon_key}"
            resp = httpx.get(
                url,
                headers=headers,
                timeout=3.0,
            )
            supabase_reachable = resp.status_code < 500
        except Exception:
            supabase_reachable = False

    overall_status = (
        "ok"
        if (settings.supabase_configured and settings.llm_configured and supabase_reachable)
        else "degraded"
    )

    return HealthResponse(
        status=overall_status,
        environment=settings.environment,
        embedding_model=settings.embedding_model_name,
        embedding_dimension=settings.embedding_dimension,
        embedding_model_loaded=embedding_service.is_loaded,
        llm_model=settings.active_llm_model,
        supabase_configured=settings.supabase_configured,
        gemini_configured=settings.llm_configured,
        supabase_reachable=supabase_reachable,
    )
