import logging
import os
import threading
import time
from typing import List

from app.core.config import get_settings

logger = logging.getLogger("ragavi.embeddings")

# Keep CPU thread pools tight so low-memory free tiers (e.g., Render 512 MB)
# do not spawn excessive OpenMP/MKL buffers during tokenization or inference.
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("MKL_NUM_THREADS", "1")


class EmbeddingService:
    """Lazy-loaded, thread-safe Sentence Transformers embedding generator.

    Default model: sentence-transformers/all-MiniLM-L6-v2 (384 dimensions).
    Produces L2-normalized dense vectors aligned with pgvector cosine distance.
    """

    def __init__(self) -> None:
        self._model = None
        self._lock = threading.Lock()

    @property
    def is_loaded(self) -> bool:
        return self._model is not None

    def _get_model(self):
        if self._model is not None:
            return self._model

        with self._lock:
            if self._model is None:
                started = time.perf_counter()
                import torch
                from sentence_transformers import SentenceTransformer

                settings = get_settings()
                torch.set_num_threads(1)

                # Prefer local cache first so pre-cached containers and offline tests
                # load instantly without blocking on Hugging Face Hub HTTP checks.
                try:
                    model = SentenceTransformer(
                        settings.embedding_model_name,
                        device="cpu",
                        local_files_only=True,
                    )
                except Exception:
                    model = SentenceTransformer(
                        settings.embedding_model_name,
                        device="cpu",
                    )
                model.max_seq_length = settings.embedding_max_seq_length
                self._model = model
                logger.info(
                    "Loaded embedding model %s in %.2fs",
                    settings.embedding_model_name,
                    time.perf_counter() - started,
                )

        return self._model

    def warm_up(self) -> None:
        """Preload the embedding model so the first upload/query responds quickly."""
        try:
            self._get_model()
        except Exception as exc:
            logger.warning("Background embedding warmup deferred: %s", exc)

    def embed_documents(self, texts: List[str]) -> List[List[float]]:
        """Generate normalized 384-d embeddings for a list of document chunks."""
        if not texts:
            return []

        settings = get_settings()
        model = self._get_model()

        vectors = model.encode(
            texts,
            batch_size=settings.embedding_batch_size,
            show_progress_bar=False,
            normalize_embeddings=True,
            convert_to_numpy=True,
        )
        return [vec.astype("float32").tolist() for vec in vectors]

    def embed_query(self, query: str) -> List[float]:
        """Generate a normalized 384-d embedding vector for a user query."""
        cleaned = query.strip()
        if not cleaned:
            raise ValueError("Cannot embed an empty query.")

        model = self._get_model()
        vector = model.encode(
            cleaned,
            show_progress_bar=False,
            normalize_embeddings=True,
            convert_to_numpy=True,
        )
        return vector.astype("float32").tolist()


embedding_service = EmbeddingService()
