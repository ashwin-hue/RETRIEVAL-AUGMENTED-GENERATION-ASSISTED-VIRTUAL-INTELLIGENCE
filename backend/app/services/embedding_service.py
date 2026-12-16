import logging
import os
import threading
import time
from typing import List, Tuple

import numpy as np

from app.core.config import get_settings

logger = logging.getLogger("ragavi.embeddings")

# Keep CPU thread pools tight so 512 MB free tiers (e.g., Render Free)
# do not spawn excessive OpenMP/MKL/ONNX arena buffers.
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("MKL_NUM_THREADS", "1")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")


def _load_hf_asset(repo_id: str, filename: str) -> str:
    """Resolve a Hugging Face Hub file from local cache first, downloading if absent."""
    from huggingface_hub import hf_hub_download

    try:
        return hf_hub_download(repo_id=repo_id, filename=filename, local_files_only=True)
    except Exception:
        return hf_hub_download(repo_id=repo_id, filename=filename)


class EmbeddingService:
    """Lazy-loaded, low-memory ONNX Runtime embedding generator.

    Default model: sentence-transformers/all-MiniLM-L6-v2 (384 dimensions).
    Runs quantized ONNX weights (~250 MB total app RSS vs ~611 MB with PyTorch)
    so the backend fits comfortably inside Render's 512 MB Free tier while
    producing L2-normalized 384-d vectors aligned with pgvector cosine distance.
    """

    def __init__(self) -> None:
        self._session = None
        self._tokenizer = None
        self._input_names: set[str] = set()
        self._lock = threading.Lock()

    @property
    def is_loaded(self) -> bool:
        return self._session is not None and self._tokenizer is not None

    def _get_runtime(self) -> Tuple[object, object, set[str]]:
        if self._session is not None and self._tokenizer is not None:
            return self._session, self._tokenizer, self._input_names

        with self._lock:
            if self._session is None or self._tokenizer is None:
                started = time.perf_counter()
                import onnxruntime as ort
                from tokenizers import Tokenizer

                settings = get_settings()
                repo_id = settings.embedding_model_name

                tok_path = _load_hf_asset(repo_id, "tokenizer.json")
                tokenizer = Tokenizer.from_file(tok_path)
                # tokenizers 0.x exposes enable_truncation/enable_padding; 1.0+ replaced them
                # with property setters and compiled defaults (128 tokens unless cleared).
                if hasattr(tokenizer, "enable_truncation") and hasattr(tokenizer, "enable_padding"):
                    tokenizer.enable_truncation(max_length=settings.embedding_max_seq_length)
                    tokenizer.enable_padding(pad_id=0, pad_token="[PAD]")
                else:
                    tokenizer.truncation = None
                    tokenizer.padding = None

                opts = ort.SessionOptions()
                opts.intra_op_num_threads = 1
                opts.inter_op_num_threads = 1
                # Disable large preallocated CPU arenas to minimize peak RSS on 512 MB instances
                opts.enable_mem_pattern = False
                opts.enable_cpu_mem_arena = False

                session = None
                loaded_variant = ""
                for candidate in ("onnx/model_quint8_avx2.onnx", "onnx/model.onnx"):
                    try:
                        model_path = _load_hf_asset(repo_id, candidate)
                        session = ort.InferenceSession(
                            model_path,
                            sess_options=opts,
                            providers=["CPUExecutionProvider"],
                        )
                        loaded_variant = candidate
                        break
                    except Exception as exc:
                        logger.warning("ONNX variant %s unavailable (%s); trying fallback", candidate, exc)

                if session is None:
                    raise RuntimeError(
                        f"Failed to load any ONNX embedding model for {repo_id}."
                    )

                self._input_names = {inp.name for inp in session.get_inputs()}
                self._tokenizer = tokenizer
                self._session = session
                logger.info(
                    "Loaded ONNX embedding model %s (%s) in %.2fs",
                    repo_id,
                    loaded_variant,
                    time.perf_counter() - started,
                )

        return self._session, self._tokenizer, self._input_names

    @staticmethod
    def _truncate_and_pad(
        sequences: List[List[int]], max_length: int, pad_value: int = 0
    ) -> np.ndarray:
        """Truncate sequences (preserving trailing [SEP]) and right-pad to batch max."""
        truncated: List[List[int]] = []
        for seq in sequences:
            if len(seq) > max_length:
                truncated.append(
                    list(seq[: max_length - 1]) + [seq[-1]] if max_length >= 2 else list(seq[:max_length])
                )
            else:
                truncated.append(list(seq))
        batch_len = max((len(seq) for seq in truncated), default=1)
        return np.array(
            [seq + [pad_value] * (batch_len - len(seq)) for seq in truncated],
            dtype=np.int64,
        )

    def _encode_batch(self, texts: List[str]) -> np.ndarray:
        session, tokenizer, input_names = self._get_runtime()
        max_len = get_settings().embedding_max_seq_length
        encodings = tokenizer.encode_batch(texts)

        input_ids = self._truncate_and_pad([enc.ids for enc in encodings], max_len, pad_value=0)
        attention_mask = self._truncate_and_pad(
            [enc.attention_mask for enc in encodings], max_len, pad_value=0
        )
        feeds = {
            "input_ids": input_ids,
            "attention_mask": attention_mask,
        }
        if "token_type_ids" in input_names:
            feeds["token_type_ids"] = self._truncate_and_pad(
                [enc.type_ids for enc in encodings], max_len, pad_value=0
            )

        token_embeddings = session.run(None, feeds)[0]
        mask_expanded = np.expand_dims(attention_mask, axis=-1).astype(np.float32)
        summed = np.sum(token_embeddings * mask_expanded, axis=1)
        counts = np.clip(mask_expanded.sum(axis=1), a_min=1e-9, a_max=None)
        pooled = summed / counts

        norms = np.linalg.norm(pooled, axis=1, keepdims=True)
        normalized = pooled / np.clip(norms, a_min=1e-12, a_max=None)
        return normalized.astype(np.float32)

    def warm_up(self) -> None:
        """Preload the ONNX embedding runtime so the first upload/query responds quickly."""
        try:
            self._get_runtime()
        except Exception as exc:
            logger.warning("Background embedding warmup deferred: %s", exc)

    def embed_documents(self, texts: List[str]) -> List[List[float]]:
        """Generate normalized 384-d embeddings in small batches to keep memory bounded."""
        if not texts:
            return []

        settings = get_settings()
        batch_size = max(1, settings.embedding_batch_size)
        all_vectors: List[List[float]] = []

        for start in range(0, len(texts), batch_size):
            batch = texts[start : start + batch_size]
            vecs = self._encode_batch(batch)
            all_vectors.extend(vec.tolist() for vec in vecs)

        return all_vectors

    def embed_query(self, query: str) -> List[float]:
        """Generate a normalized 384-d embedding vector for a user query."""
        cleaned = query.strip()
        if not cleaned:
            raise ValueError("Cannot embed an empty query.")

        vec = self._encode_batch([cleaned])[0]
        return vec.tolist()


embedding_service = EmbeddingService()
