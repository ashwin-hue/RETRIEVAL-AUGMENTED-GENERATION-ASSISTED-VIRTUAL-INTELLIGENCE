import hashlib
import os
import re
from dataclasses import dataclass
from typing import List

import pymupdf


class PDFValidationError(ValueError):
    """Raised when an uploaded file fails validation checks."""


class EmptyPDFError(ValueError):
    """Raised when a PDF contains zero extractable text across all pages."""


class PDFProcessingError(RuntimeError):
    """Raised when PyMuPDF fails to parse a corrupted or encrypted PDF."""


@dataclass(frozen=True)
class ExtractedPage:
    """Extracted text content for a single 1-indexed PDF page."""

    page_number: int
    text: str


ALLOWED_CONTENT_TYPES = {
    "application/pdf",
    "application/x-pdf",
    "application/octet-stream",
}


def compute_sha256(content: bytes) -> str:
    """Compute a deterministic SHA-256 hex digest for deduplication."""
    return hashlib.sha256(content).hexdigest()


def sanitize_filename(filename: str) -> str:
    """Strip directory paths and unsafe characters while keeping a readable PDF filename."""
    base_name = os.path.basename(filename or "document.pdf").strip()
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", base_name).strip("._")
    if not cleaned:
        cleaned = "document"
    if not cleaned.lower().endswith(".pdf"):
        cleaned = f"{cleaned}.pdf"
    return cleaned[:160]


def validate_pdf_upload(
    filename: str | None,
    content_type: str | None,
    content: bytes,
    max_size_bytes: int,
) -> str:
    """Validate file extension, MIME type, size limit, and PDF magic header."""
    if not filename or not filename.lower().strip().endswith(".pdf"):
        raise PDFValidationError("Only .pdf files are supported.")

    if not content:
        raise PDFValidationError("Uploaded file is empty (0 bytes).")

    if len(content) > max_size_bytes:
        max_mb = max_size_bytes // (1024 * 1024)
        raise PDFValidationError(
            f"File exceeds the maximum allowed size of {max_mb} MB."
        )

    normalized_ct = (content_type or "").split(";")[0].strip().lower()
    if normalized_ct and normalized_ct not in ALLOWED_CONTENT_TYPES:
        raise PDFValidationError(
            f"Unsupported content type '{normalized_ct}'. Expected 'application/pdf'."
        )

    # Verify PDF magic bytes (%PDF-) rather than trusting extension alone.
    if not content.lstrip()[:5].startswith(b"%PDF-"):
        raise PDFValidationError(
            "Invalid PDF signature. The file does not appear to be a valid PDF document."
        )

    return sanitize_filename(filename)


def _clean_page_text(raw_text: str) -> str:
    """Normalize whitespace and strip NUL bytes unsupported by PostgreSQL text."""
    without_nul = raw_text.replace("\x00", "")
    # Collapse excessive blank lines while keeping paragraph breaks intact.
    cleaned = re.sub(r"\n{3,}", "\n\n", without_nul)
    return cleaned.strip()


def extract_pages_from_pdf(pdf_bytes: bytes) -> tuple[list[ExtractedPage], int]:
    """Extract text page-by-page using PyMuPDF while preserving page numbers.

    Returns:
        A tuple of (non_empty_pages, total_page_count).
    """
    try:
        doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    except Exception as exc:
        raise PDFProcessingError(f"Unable to open PDF file: {exc}") from exc

    try:
        if doc.needs_pass:
            raise PDFProcessingError(
                "Encrypted or password-protected PDFs are not supported."
            )

        total_pages = len(doc)
        if total_pages == 0:
            raise EmptyPDFError("The PDF file contains zero pages.")

        extracted_pages: List[ExtractedPage] = []
        for page_idx in range(total_pages):
            page = doc.load_page(page_idx)
            text = _clean_page_text(page.get_text("text") or "")
            if text:
                extracted_pages.append(
                    ExtractedPage(page_number=page_idx + 1, text=text)
                )

        if not extracted_pages:
            raise EmptyPDFError(
                "No extractable text found in the PDF. Blank or scanned image-only PDFs are not supported."
            )

        return extracted_pages, total_pages
    finally:
        doc.close()
