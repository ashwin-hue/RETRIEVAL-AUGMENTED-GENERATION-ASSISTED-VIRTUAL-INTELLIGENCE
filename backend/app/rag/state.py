from typing import Any, Dict, List, Literal, Optional, TypedDict

from langchain_core.documents import Document


class _RAGStateOptional(TypedDict, total=False):
    assistant_mode: Literal["hybrid", "strict_rag"]
    voice_mode: bool
    available_documents: List[str]
    workspace_documents: List[Dict[str, Any]]
    intent: Literal["conversational", "workspace_inventory", "document_or_general"]
    route: Literal["generate_answer", "general_assistant", "insufficient_context"]


class RAGState(_RAGStateOptional):
    """Shared state passed across LangGraph nodes during a single RAGAVI query."""

    question: str
    user_id: str
    document_ids: Optional[List[str]]
    chat_history: List[Dict[str, str]]
    retrieved_docs: List[Document]
    context_sufficient: bool
    context_block: str
    available_citations: List[Dict[str, Any]]
    answer: str
    citations: List[Dict[str, Any]]
    status: Literal["answered", "insufficient_context", "general"]
