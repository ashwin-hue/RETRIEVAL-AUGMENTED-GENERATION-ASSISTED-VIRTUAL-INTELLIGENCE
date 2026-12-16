FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    TOKENIZERS_PARALLELISM=false \
    HF_HUB_DISABLE_SYMLINKS_WARNING=1 \
    OMP_NUM_THREADS=1 \
    MKL_NUM_THREADS=1 \
    OPENBLAS_NUM_THREADS=1 \
    HF_HOME=/app/.cache/huggingface

WORKDIR /app

# Create non-root user (UID 1000 works across Render, Cloud Run, and HF Spaces)
RUN useradd -m -u 1000 appuser

COPY requirements.txt .

# Install lightweight ONNX Runtime dependencies (no ~2.5 GB PyTorch needed)
RUN pip install --upgrade pip \
    && pip install -r requirements.txt

# Pre-cache the quantized Sentence Transformers ONNX embedding files in the image layer
# so container restarts / cold starts load cleanly within 512 MB RAM without PyTorch.
RUN mkdir -p /app/.cache/huggingface \
    && python -c "from huggingface_hub import hf_hub_download; hf_hub_download('sentence-transformers/all-MiniLM-L6-v2', 'tokenizer.json'); hf_hub_download('sentence-transformers/all-MiniLM-L6-v2', 'onnx/model_quint8_avx2.onnx')" \
    && chown -R appuser:appuser /app

COPY --chown=appuser:appuser app ./app

USER appuser

EXPOSE 8000

# Single Uvicorn worker keeps total RSS well below Render's 512 MB Free tier limit
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1"]
