import logging
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from postgrest.exceptions import APIError as PostgrestAPIError

from app.api.routes_auth import router as auth_router
from app.api.routes_chat import router as chat_router
from app.api.routes_documents import router as documents_router
from app.api.routes_health import router as health_router
from app.core.config import get_settings
from app.services.embedding_service import embedding_service

settings = get_settings()

logging.basicConfig(
    level=getattr(logging, settings.log_level.upper(), logging.INFO),
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)
logger = logging.getLogger("ragavi")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Manage startup and shutdown without blocking health checks on cold boot."""
    logger.info(
        "Starting %s (env=%s, embedding=%s, provider=%s, llm=%s)",
        settings.app_name,
        settings.environment,
        settings.embedding_model_name,
        settings.active_llm_provider,
        settings.active_llm_model,
    )
    if settings.environment != "test":
        threading.Thread(
            target=embedding_service.warm_up,
            name="ragavi-embedding-warmup",
            daemon=True,
        ).start()
    yield
    logger.info("Shutting down %s", settings.app_name)


def create_app() -> FastAPI:
    """Construct and configure the FastAPI application instance."""
    app = FastAPI(
        title=settings.app_name,
        description=(
            "RAGAVI (Retrieval-Augmented Generation Assisted Virtual Intelligence) — "
            "cloud-hosted real-time voice and document AI assistant powered by FastAPI, "
            "PyMuPDF, LangChain, LangGraph, Sentence Transformers, Supabase pgvector, and Groq."
        ),
        version="1.0.0",
        lifespan=lifespan,
    )

    allowed_origins = settings.cors_origins_list
    if allowed_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=allowed_origins,
            allow_credentials=True,
            allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
            allow_headers=["Authorization", "Content-Type"],
        )

    app.include_router(health_router)
    app.include_router(auth_router)
    app.include_router(documents_router)
    app.include_router(chat_router)

    @app.exception_handler(PostgrestAPIError)
    async def handle_postgrest_error(_request: Request, exc: PostgrestAPIError) -> JSONResponse:
        """Convert Supabase PostgREST errors into structured JSON responses with CORS headers."""
        code = getattr(exc, "code", None)
        message = getattr(exc, "message", None) or str(exc)
        if code in ("PGRST205", "42P01", "PGRST202") or "schema cache" in str(message).lower():
            logger.error("Supabase schema not initialized (%s): %s", code, message)
            return JSONResponse(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                content={
                    "detail": (
                        "Supabase database tables are not created yet. Run supabase/setup_all.sql "
                        "in your Supabase SQL Editor to initialize documents, document_chunks, "
                        "conversations, and messages."
                    )
                },
            )
        logger.error("Supabase PostgREST error (%s): %s", code, message)
        return JSONResponse(
            status_code=status.HTTP_502_BAD_GATEWAY,
            content={"detail": f"Supabase database request failed: {message}"},
        )

    return app


app = create_app()
