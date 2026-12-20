from functools import lru_cache
from typing import List

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables and backend/.env."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "RAGAVI API"
    environment: str = "development"
    log_level: str = "INFO"

    # Supabase
    supabase_url: str = Field(default="", alias="SUPABASE_URL")
    supabase_anon_key: str = Field(default="", alias="SUPABASE_ANON_KEY")
    supabase_service_role_key: str = Field(default="", alias="SUPABASE_SERVICE_ROLE_KEY")
    supabase_storage_bucket: str = Field(default="documents", alias="SUPABASE_STORAGE_BUCKET")

    # LLM Provider & Groq (Primary)
    llm_provider: str = Field(default="groq", alias="LLM_PROVIDER")
    groq_api_key: str = Field(default="", alias="GROQ_API_KEY")
    groq_model: str = Field(default="openai/gpt-oss-120b", alias="GROQ_MODEL")
    groq_temperature: float = Field(default=0.1, alias="GROQ_TEMPERATURE")
    groq_max_tokens: int = Field(default=2048, alias="GROQ_MAX_TOKENS")

    # Google Gemini (Fallback)
    google_api_key: str = Field(default="", alias="GOOGLE_API_KEY")
    gemini_model: str = Field(default="gemini-3.8-flash", alias="GEMINI_MODEL")
    gemini_temperature: float = Field(default=0.1, alias="GEMINI_TEMPERATURE")
    gemini_max_output_tokens: int = Field(default=1024, alias="GEMINI_MAX_OUTPUT_TOKENS")

    # Embeddings (Sentence Transformers)
    embedding_model_name: str = Field(
        default="sentence-transformers/all-MiniLM-L6-v2",
        alias="EMBEDDING_MODEL_NAME",
    )
    embedding_dimension: int = Field(default=384, alias="EMBEDDING_DIMENSION")
    embedding_batch_size: int = Field(default=8, alias="EMBEDDING_BATCH_SIZE")
    embedding_max_seq_length: int = Field(default=256, alias="EMBEDDING_MAX_SEQ_LENGTH")

    # PDF & Chunking
    max_file_size_mb: int = Field(default=10, alias="MAX_FILE_SIZE_MB")
    chunk_size: int = Field(default=750, alias="CHUNK_SIZE")
    chunk_overlap: int = Field(default=120, alias="CHUNK_OVERLAP")

    # RAG Retrieval
    retrieval_top_k: int = Field(default=5, alias="RETRIEVAL_TOP_K")
    similarity_threshold: float = Field(default=0.36, alias="SIMILARITY_THRESHOLD")
    max_history_messages: int = Field(default=6, alias="MAX_HISTORY_MESSAGES")

    # CORS
    cors_origins: str = Field(
        default="https://projectragavi.netlify.app,http://localhost:5173,http://127.0.0.1:5173",
        alias="CORS_ORIGINS",
    )

    @field_validator("chunk_overlap")
    @classmethod
    def validate_overlap(cls, value: int, info) -> int:
        chunk_size = info.data.get("chunk_size", 750)
        if value < 0 or value >= chunk_size:
            raise ValueError("CHUNK_OVERLAP must be >= 0 and smaller than CHUNK_SIZE")
        return value

    @property
    def max_file_size_bytes(self) -> int:
        return self.max_file_size_mb * 1024 * 1024

    @property
    def cors_origins_list(self) -> List[str]:
        origins: List[str] = []
        for raw in self.cors_origins.split(","):
            cleaned = raw.strip().rstrip("/")
            if cleaned and cleaned != "*" and cleaned not in origins:
                origins.append(cleaned)
        if self.environment != "test":
            for prod_origin in ("https://projectragavi.netlify.app",):
                if prod_origin not in origins:
                    origins.append(prod_origin)
        return origins

    @property
    def supabase_configured(self) -> bool:
        return bool(self.supabase_url.strip() and self.supabase_anon_key.strip())

    @property
    def groq_configured(self) -> bool:
        return bool(self.groq_api_key.strip())

    @property
    def gemini_configured(self) -> bool:
        return bool(self.google_api_key.strip())

    @property
    def active_llm_provider(self) -> str:
        provider = self.llm_provider.strip().lower()
        if provider == "gemini" and self.gemini_configured:
            return "gemini"
        if provider == "groq" or self.groq_configured:
            return "groq"
        return "gemini"

    @property
    def active_llm_model(self) -> str:
        return self.groq_model if self.active_llm_provider == "groq" else self.gemini_model

    @property
    def llm_configured(self) -> bool:
        return (
            self.groq_configured
            if self.active_llm_provider == "groq"
            else self.gemini_configured
        )


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
