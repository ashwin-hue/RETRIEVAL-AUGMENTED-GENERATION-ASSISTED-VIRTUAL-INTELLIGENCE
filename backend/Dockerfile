FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    TOKENIZERS_PARALLELISM=false \
    OMP_NUM_THREADS=1 \
    MKL_NUM_THREADS=1 \
    OPENBLAS_NUM_THREADS=1 \
    HF_HOME=/app/.cache/huggingface

WORKDIR /app

# Create non-root user (UID 1000 works across Render, Cloud Run, and HF Spaces)
RUN useradd -m -u 1000 appuser

COPY requirements.txt .

# Install CPU-only PyTorch first to avoid ~2.5 GB of unused CUDA packages
RUN pip install --upgrade pip \
    && pip install torch --index-url https://download.pytorch.org/whl/cpu \
    && pip install -r requirements.txt

# Pre-cache the Sentence Transformers embedding model in the image layer
# so container restarts / cold starts do not re-download weights on startup.
RUN mkdir -p /app/.cache/huggingface \
    && python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('sentence-transformers/all-MiniLM-L6-v2', device='cpu')" \
    && chown -R appuser:appuser /app

COPY --chown=appuser:appuser app ./app

USER appuser

EXPOSE 8000

# Single Uvicorn worker prevents duplicating the embedding model in RAM
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1"]
