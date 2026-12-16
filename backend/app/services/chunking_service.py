from typing import List

from langchain_core.documents import Document
from langchain_text_splitters import RecursiveCharacterTextSplitter

from app.services.pdf_service import ExtractedPage


def chunk_extracted_pages(
    pages: List[ExtractedPage],
    document_id: str,
    filename: str,
    chunk_size: int = 750,
    chunk_overlap: int = 120,
) -> List[Document]:
    """Split page-level PDF text into overlapping LangChain Document chunks.

    Splitting page-by-page guarantees every chunk preserves an exact
    1-indexed page_number and sequential chunk_index for verifiable citations.
    """
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=chunk_size,
        chunk_overlap=chunk_overlap,
        length_function=len,
        separators=["\n\n", "\n", ". ", " ", ""],
    )

    chunks: List[Document] = []
    running_index = 0

    for page in pages:
        page_splits = splitter.split_text(page.text)
        for text_chunk in page_splits:
            cleaned = text_chunk.strip()
            if not cleaned:
                continue

            chunks.append(
                Document(
                    page_content=cleaned,
                    metadata={
                        "document_id": document_id,
                        "filename": filename,
                        "page_number": page.page_number,
                        "chunk_index": running_index,
                        "char_count": len(cleaned),
                    },
                )
            )
            running_index += 1

    return chunks
