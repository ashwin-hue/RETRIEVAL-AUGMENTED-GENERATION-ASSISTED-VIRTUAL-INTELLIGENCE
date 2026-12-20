import re
from typing import Any, Dict, Iterator, List, Literal

from langchain_core.documents import Document
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage
from langgraph.graph import END, START, StateGraph

from app.core.config import get_settings
from app.rag.prompts import build_assistant_prompt, build_rag_prompt
from app.rag.state import RAGState

_CONVERSATIONAL_PHRASES = {
    "hi",
    "hello",
    "hey",
    "hey ragavi",
    "hi ragavi",
    "hello ragavi",
    "good morning",
    "good afternoon",
    "good evening",
    "how are you",
    "who are you",
    "what are you",
    "what is ragavi",
    "what does ragavi stand for",
    "introduce yourself",
    "what can you do",
    "help",
    "help me",
    "thanks",
    "thank you",
    "thank you ragavi",
    "bye",
    "goodbye",
    "can you hear me",
    "do you hear me",
    "are you listening",
    "are you there",
    "can you hear",
    "testing",
    "test",
    "mic test",
    "is this working",
    "are you working",
}

_VOICE_CHECK_PATTERNS = (
    re.compile(r"^(?:hey|hi|hello)?\s*(?:ragavi\s+)?(?:can|do)\s+you\s+hear(?:\s+me)?\b", re.I),
    re.compile(r"^(?:hey|hi|hello)?\s*(?:ragavi\s+)?are\s+you\s+(?:listening|there|awake|online|working)\b", re.I),
    re.compile(r"^(?:can|could)\s+you\s+(?:speak|talk)\b", re.I),
)

_WORKSPACE_INVENTORY_PATTERNS = (
    re.compile(
        r"\bhow\s+many\s+(?:documents?|docs?|pdfs?|files?)\b.*\b(?:upload(?:ed)?|have|had|stored|saved|indexed|database|workspace|library|account)\b",
        re.I,
    ),
    re.compile(
        r"\bhow\s+many\s+(?:documents?|docs?|pdfs?|files?)\s*(?:\?|$)",
        re.I,
    ),
    re.compile(
        r"\b(?:do\s+(?:i|we)|are\s+there)\s+(?:have\s+)?any\s+(?:uploaded\s+)?(?:documents?|docs?|pdfs?|files?)\b(?:\s+in\s+(?:the|my|our)\s+(?:database|workspace|library|storage|system))?\b",
        re.I,
    ),
    re.compile(
        r"\b(?:what|which|list|show|name)\b.*\b(?:documents?|docs?|pdfs?|files?)\b.*\b(?:i|we|my|our|uploaded|database|workspace|library)\b",
        re.I,
    ),
)


class LLMAPIError(RuntimeError):
    """Raised when the configured LLM provider fails, times out, or hits rate limits."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


GeminiAPIError = LLMAPIError


def create_llm():
    """Instantiate the configured LangChain chat model (Groq primary, Gemini fallback)."""
    settings = get_settings()
    if settings.active_llm_provider == "groq":
        if not settings.groq_configured:
            raise LLMAPIError(
                "GROQ_API_KEY is not configured on the server.",
                status_code=503,
            )
        from langchain_groq import ChatGroq

        return ChatGroq(
            model_name=settings.groq_model,
            groq_api_key=settings.groq_api_key,
            temperature=settings.groq_temperature,
            max_tokens=settings.groq_max_tokens,
        )

    if not settings.gemini_configured:
        raise LLMAPIError(
            "GOOGLE_API_KEY is not configured on the server.",
            status_code=503,
        )
    from langchain_google_genai import ChatGoogleGenerativeAI

    return ChatGoogleGenerativeAI(
        model=settings.gemini_model,
        google_api_key=settings.google_api_key,
        temperature=settings.gemini_temperature,
        max_output_tokens=settings.gemini_max_output_tokens,
    )


create_gemini_llm = create_llm


def _map_llm_error(exc: Exception) -> LLMAPIError:
    err_msg = str(exc)
    lowered = err_msg.lower()
    provider_label = (
        "Groq" if get_settings().active_llm_provider == "groq" else "Gemini"
    )
    if "429" in lowered or "quota" in lowered or "rate limit" in lowered or "rate_limit" in lowered:
        return LLMAPIError(
            f"{provider_label} API rate limit or quota exceeded. Please wait a moment and try again.",
            status_code=429,
        )
    if "free tier" in lowered or "billing" in lowered:
        return LLMAPIError(
            "Gemini API access denied: the free tier is not available for this Google AI Studio project. Enable billing at https://aistudio.google.com/billing or create a key in an eligible AI Studio project.",
            status_code=502,
        )
    if (
        "api key" in lowered
        or "invalid_api_key" in lowered
        or "authentication" in lowered
        or "permission" in lowered
        or "401" in lowered
        or "403" in lowered
    ):
        return LLMAPIError(
            f"{provider_label} API authentication failed. Verify the configured API key on the server.",
            status_code=502,
        )
    return LLMAPIError(f"{provider_label} generation failed: {err_msg}", status_code=502)


def _format_chat_history(history: List[Dict[str, str]]) -> List[BaseMessage]:
    messages: List[BaseMessage] = []
    for item in history:
        role = item.get("role", "")
        content = (item.get("content") or "").strip()
        if not content:
            continue
        if role == "user":
            messages.append(HumanMessage(content=content))
        elif role == "assistant":
            messages.append(AIMessage(content=content))
    return messages


def _extract_response_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: List[str] = []
        for item in content:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict) and "text" in item:
                parts.append(str(item["text"]))
        return "".join(parts)
    return str(content or "")


def _make_excerpt(text: str, max_len: int = 240) -> str:
    normalized = " ".join(text.split())
    if len(normalized) <= max_len:
        return normalized
    return normalized[: max_len - 3].rstrip() + "..."


def _deduplicate_citations(citations: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Keep unique (document_id, page_number) entries preserving highest similarity."""
    seen: Dict[tuple[str, int], Dict[str, Any]] = {}
    for item in citations:
        key = (str(item["document_id"]), int(item["page_number"]))
        if key not in seen or item["similarity"] > seen[key]["similarity"]:
            seen[key] = item
    return list(seen.values())


def _is_refusal_answer(answer_text: str) -> bool:
    lowered = answer_text.lower()
    refusal_markers = (
        "do not contain enough information",
        "does not contain enough information",
        "not mentioned in the provided",
        "not mentioned in the uploaded",
        "not found in the uploaded",
        "not covered in the provided",
        "do not mention",
        "does not mention",
        "no relevant information in the uploaded documents",
        "cannot find any information",
    )
    return any(marker in lowered for marker in refusal_markers)


def _is_conversational_intent(question: str) -> bool:
    normalized = re.sub(r"[^\w\s]", "", question.lower()).strip()
    normalized = " ".join(normalized.split())
    if not normalized or len(normalized.split()) > 10:
        return False
    if normalized in _CONVERSATIONAL_PHRASES:
        return True
    return any(pattern.search(normalized) for pattern in _VOICE_CHECK_PATTERNS)


def _is_workspace_inventory_intent(question: str) -> bool:
    cleaned = " ".join(question.split()).strip()
    if not cleaned:
        return False
    return any(pattern.search(cleaned) for pattern in _WORKSPACE_INVENTORY_PATTERNS)


def _effective_mode(state: RAGState) -> Literal["hybrid", "strict_rag"]:
    if state.get("document_ids"):
        return "strict_rag"
    mode = state.get("assistant_mode")
    if mode == "hybrid":
        return "hybrid"
    return "strict_rag"


def _build_insufficient_answer(state: RAGState) -> str:
    if not state.get("document_ids") and not (state.get("available_documents") or []):
        return (
            "No uploaded PDF documents are available to search yet. "
            "Upload a PDF or switch to General AI mode to ask general questions."
        )
    scope_note = (
        "the selected PDF documents"
        if state.get("document_ids")
        else "your uploaded PDF documents"
    )
    return (
        f"I could not find relevant information in {scope_note} to answer your question. "
        "Try rephrasing your question, removing document filters, or uploading a PDF that covers this topic."
    )


def _finalize_rag_answer(
    answer_text: str,
    available: List[Dict[str, Any]],
) -> Dict[str, Any]:
    cleaned = answer_text.strip()
    if not cleaned:
        raise LLMAPIError("LLM returned an empty response.", status_code=502)

    cited_indices = {
        int(match)
        for match in re.findall(r"[\[【]\s*Source\s+(\d+)\s*[\]】]", cleaned)
    }
    matched_citations = [
        {k: v for k, v in c.items() if k != "source_index"}
        for c in available
        if c["source_index"] in cited_indices
    ]

    if _is_refusal_answer(cleaned) and not matched_citations:
        return {
            "answer": cleaned,
            "citations": [],
            "status": "insufficient_context",
        }

    if not matched_citations:
        matched_citations = [
            {k: v for k, v in c.items() if k != "source_index"}
            for c in available
        ]

    return {
        "answer": cleaned,
        "citations": _deduplicate_citations(matched_citations),
        "status": "answered",
    }


def _make_prep_nodes(retriever: Any, settings: Any):
    """Build reusable intent, retrieval, and evaluation LangGraph nodes."""

    def classify_intent_node(state: RAGState) -> Dict[str, Any]:
        question = state["question"]
        if _is_workspace_inventory_intent(question):
            return {"intent": "workspace_inventory"}
        intent: Literal["conversational", "workspace_inventory", "document_or_general"] = (
            "conversational"
            if _is_conversational_intent(question)
            else "document_or_general"
        )
        return {"intent": intent}

    def retrieve_node(state: RAGState) -> Dict[str, Any]:
        if state.get("intent") in ("conversational", "workspace_inventory"):
            return {"retrieved_docs": []}
        docs = retriever.invoke(state["question"])
        return {"retrieved_docs": docs}

    def evaluate_context_node(state: RAGState) -> Dict[str, Any]:
        mode = _effective_mode(state)
        if state.get("intent") in ("conversational", "workspace_inventory"):
            return {
                "context_sufficient": False,
                "context_block": "",
                "available_citations": [],
                "route": "general_assistant",
            }

        docs = state.get("retrieved_docs") or []
        threshold = settings.similarity_threshold
        qualified_docs: List[Document] = [
            doc
            for doc in docs
            if float(doc.metadata.get("similarity", 0.0)) >= threshold
            and doc.page_content.strip()
        ]

        if not qualified_docs:
            next_route: Literal["general_assistant", "insufficient_context"] = (
                "general_assistant" if mode == "hybrid" else "insufficient_context"
            )
            return {
                "context_sufficient": False,
                "context_block": "",
                "available_citations": [],
                "route": next_route,
            }

        context_sections: List[str] = []
        available_citations: List[Dict[str, Any]] = []
        for idx, doc in enumerate(qualified_docs, start=1):
            meta = doc.metadata
            filename = str(meta.get("filename", "Unknown PDF"))
            page_number = int(meta.get("page_number", 1))
            chunk_index = int(meta.get("chunk_index", 0))
            similarity = round(float(meta.get("similarity", 0.0)), 4)
            document_id = str(meta.get("document_id", ""))

            context_sections.append(
                f"[Source {idx}] (Document: {filename}, Page {page_number}, "
                f"Similarity: {similarity:.2f})\n{doc.page_content.strip()}"
            )
            available_citations.append(
                {
                    "source_index": idx,
                    "document_id": document_id,
                    "filename": filename,
                    "page_number": page_number,
                    "chunk_index": chunk_index,
                    "similarity": similarity,
                    "excerpt": _make_excerpt(doc.page_content),
                }
            )

        return {
            "context_sufficient": True,
            "context_block": "\n\n---\n\n".join(context_sections),
            "available_citations": available_citations,
            "route": "generate_answer",
        }

    return classify_intent_node, retrieve_node, evaluate_context_node


def _prepare_chain_and_inputs(state: RAGState, route: str, llm: Any):
    formatted_history = _format_chat_history(state.get("chat_history") or [])
    voice_mode = bool(state.get("voice_mode", False))

    if route == "generate_answer":
        prompt = build_rag_prompt(voice_mode=voice_mode)
        return prompt | llm, {
            "chat_history": formatted_history,
            "context": state["context_block"],
            "question": state["question"],
        }

    available_docs = state.get("available_documents") or []
    workspace_docs = state.get("workspace_documents") or []
    prompt = build_assistant_prompt(
        voice_mode=voice_mode,
        available_documents=available_docs,
        had_uploaded_docs=bool(available_docs or workspace_docs),
        workspace_documents=workspace_docs,
    )
    return prompt | llm, {
        "chat_history": formatted_history,
        "question": state["question"],
    }


def build_rag_graph(retriever: Any, llm: Any):
    """Compile the full LangGraph StateGraph for RAGAVI retrieval, routing, and generation."""
    settings = get_settings()
    classify_intent_node, retrieve_node, evaluate_context_node = _make_prep_nodes(
        retriever, settings
    )

    def route_after_evaluation(
        state: RAGState,
    ) -> Literal["generate_answer", "general_assistant", "insufficient_context"]:
        return state.get("route") or "insufficient_context"

    def generate_answer_node(state: RAGState) -> Dict[str, Any]:
        chain, inputs = _prepare_chain_and_inputs(state, "generate_answer", llm)
        try:
            response = chain.invoke(inputs)
        except Exception as exc:
            raise _map_llm_error(exc) from exc

        answer_text = _extract_response_text(getattr(response, "content", response))
        return _finalize_rag_answer(
            answer_text,
            state.get("available_citations") or [],
        )

    def general_assistant_node(state: RAGState) -> Dict[str, Any]:
        chain, inputs = _prepare_chain_and_inputs(state, "general_assistant", llm)
        try:
            response = chain.invoke(inputs)
        except Exception as exc:
            raise _map_llm_error(exc) from exc

        answer_text = _extract_response_text(getattr(response, "content", response)).strip()
        if not answer_text:
            raise LLMAPIError("LLM returned an empty response.", status_code=502)

        return {
            "answer": answer_text,
            "citations": [],
            "status": "general",
        }

    def insufficient_context_node(state: RAGState) -> Dict[str, Any]:
        return {
            "answer": _build_insufficient_answer(state),
            "citations": [],
            "status": "insufficient_context",
        }

    graph_builder = StateGraph(RAGState)
    graph_builder.add_node("classify_intent", classify_intent_node)
    graph_builder.add_node("retrieve_context", retrieve_node)
    graph_builder.add_node("evaluate_context", evaluate_context_node)
    graph_builder.add_node("generate_answer", generate_answer_node)
    graph_builder.add_node("general_assistant", general_assistant_node)
    graph_builder.add_node("insufficient_context", insufficient_context_node)

    graph_builder.add_edge(START, "classify_intent")
    graph_builder.add_edge("classify_intent", "retrieve_context")
    graph_builder.add_edge("retrieve_context", "evaluate_context")
    graph_builder.add_conditional_edges(
        "evaluate_context",
        route_after_evaluation,
        {
            "generate_answer": "generate_answer",
            "general_assistant": "general_assistant",
            "insufficient_context": "insufficient_context",
        },
    )
    graph_builder.add_edge("generate_answer", END)
    graph_builder.add_edge("general_assistant", END)
    graph_builder.add_edge("insufficient_context", END)

    return graph_builder.compile()


def stream_rag_response(
    retriever: Any,
    llm: Any,
    initial_state: RAGState,
) -> Iterator[Dict[str, Any]]:
    """Run LangGraph context preparation and stream Gemini tokens in real time."""
    settings = get_settings()
    classify_intent_node, retrieve_node, evaluate_context_node = _make_prep_nodes(
        retriever, settings
    )

    state: RAGState = dict(initial_state)  # type: ignore[assignment]
    state.update(classify_intent_node(state))

    if state.get("intent") != "conversational":
        yield {"type": "status", "stage": "searching_docs", "retrieved_chunk_count": 0}

    state.update(retrieve_node(state))
    retrieved_count = len(state.get("retrieved_docs") or [])

    yield {
        "type": "status",
        "stage": "evaluating",
        "retrieved_chunk_count": retrieved_count,
    }
    state.update(evaluate_context_node(state))

    route = state.get("route") or "insufficient_context"
    if route == "insufficient_context":
        answer_text = _build_insufficient_answer(state)
        yield {"type": "token", "text": answer_text}
        yield {
            "type": "final",
            "answer": answer_text,
            "citations": [],
            "status": "insufficient_context",
            "retrieved_chunk_count": retrieved_count,
        }
        return

    yield {
        "type": "status",
        "stage": "generating",
        "retrieved_chunk_count": retrieved_count,
    }

    chain, inputs = _prepare_chain_and_inputs(state, route, llm)
    parts: List[str] = []
    try:
        for chunk in chain.stream(inputs):
            delta = _extract_response_text(getattr(chunk, "content", chunk))
            if delta:
                parts.append(delta)
                yield {"type": "token", "text": delta}
    except Exception as exc:
        raise _map_llm_error(exc) from exc

    raw_answer = "".join(parts).strip()
    if route == "generate_answer":
        final = _finalize_rag_answer(
            raw_answer,
            state.get("available_citations") or [],
        )
    else:
        if not raw_answer:
            raise LLMAPIError("LLM returned an empty response.", status_code=502)
        final = {
            "answer": raw_answer,
            "citations": [],
            "status": "general",
        }

    yield {
        "type": "final",
        "answer": final["answer"],
        "citations": final["citations"],
        "status": final["status"],
        "retrieved_chunk_count": retrieved_count,
    }
