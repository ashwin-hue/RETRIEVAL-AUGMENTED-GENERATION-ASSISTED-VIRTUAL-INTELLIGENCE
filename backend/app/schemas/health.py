from typing import Literal

from pydantic import BaseModel


class HealthResponse(BaseModel):
    """Service readiness and dependency metadata."""

    status: Literal["ok", "degraded"]
    environment: str
    embedding_model: str
    embedding_dimension: int
    embedding_model_loaded: bool
    llm_model: str
    supabase_configured: bool
    gemini_configured: bool
    supabase_reachable: bool
