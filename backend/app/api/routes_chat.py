from datetime import datetime, timezone
import json
from pathlib import Path
import random
import re
import time
from typing import Dict, List, Tuple
from uuid import UUID, uuid4
import zlib

import edge_tts
from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from groq import Groq

from app.core.auth import CurrentUser, get_current_user
from app.core.config import get_settings
from app.core.supabase_client import get_user_supabase_client
from app.rag.graph import (
    LLMAPIError,
    build_rag_graph,
    create_llm,
    stream_rag_response,
)
from app.schemas.chat import (
    ChatQueryRequest,
    ChatQueryResponse,
    ChatSuggestionsRequest,
    ChatSuggestionsResponse,
    ConversationListResponse,
    ConversationMessagesResponse,
    ConversationOut,
    MessageOut,
    SourceCitation,
    VoiceSpeakRequest,
)
from app.services.vector_store_service import (
    SupabasePgVectorRetriever,
    VectorStoreError,
)

router = APIRouter(tags=["Chat & Conversations"])


_TITLE_LEAD_PATTERNS = (
    r"^(?:hey|hi|hello)\s+(?:ragavi[,!.\s]*)",
    r"^(?:can|could|would|will)\s+you\s+(?:please\s+)?",
    r"^please\s+",
    r"^(?:tell\s+me\s+about|tell\s+me|explain\s+to\s+me|explain|describe|summarize|define)\s+",
    r"^(?:give\s+me\s+(?:an\s+overview\s+of|a\s+summary\s+of)?)\s*",
    r"^(?:what\s+(?:is|are|was|were|does|do)|what's|whats)\s+",
    r"^(?:how\s+(?:does|do|to|is|are)|why\s+(?:is|are|does|do)|where\s+is|when\s+is|who\s+is)\s+",
    r"^(?:how\s+much\s+(?:is|are|does)\s+)",
    r"^(?:the|a|an)\s+",
)
_TITLE_ACRONYMS = {"rag", "ai", "ml", "llm", "pdf", "pdfs", "api", "sql", "ui", "ux", "mbse", "iot", "http", "jwt", "sse", "ragavi"}
_TITLE_SMALL_WORDS = {"of", "in", "on", "to", "for", "and", "or", "the", "a", "an", "with", "vs"}


def _build_conversation_title(question: str) -> str:
    cleaned = " ".join(question.split()).strip(" ?!.,:;")
    if not cleaned:
        return "New Conversation"

    if cleaned.lower() in {"hi", "hello", "hey", "hi ragavi", "hello ragavi", "hey ragavi", "how are you"}:
        return "Quick Conversation"

    topic = cleaned
    for _ in range(4):
        prev = topic
        for pattern in _TITLE_LEAD_PATTERNS:
            topic = re.sub(pattern, "", topic, flags=re.IGNORECASE).strip()
        if topic == prev:
            break

    candidate = topic or cleaned
    words = [w for w in candidate.split() if w]
    selected = words[:6]

    formatted: List[str] = []
    for idx, word in enumerate(selected):
        bare = re.sub(r"[^a-zA-Z0-9-]", "", word).lower()
        if bare in _TITLE_ACRONYMS:
            formatted.append(word.upper())
        elif idx > 0 and bare in _TITLE_SMALL_WORDS:
            formatted.append(bare)
        else:
            formatted.append(word[:1].upper() + word[1:])

    title = " ".join(formatted).strip(" ?!.,:;") or "New Conversation"
    if len(title) <= 52:
        return title
    return title[:49].rstrip() + "..."


def _verify_owned_conversation(client, conversation_id: str, user_id: str) -> dict:
    res = (
        client.table("conversations")
        .select("*")
        .eq("id", conversation_id)
        .limit(1)
        .execute()
    )
    rows = getattr(res, "data", None) or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Conversation not found.",
        )
    conv = rows[0]
    if str(conv.get("user_id")) != str(user_id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to access this conversation.",
        )
    return conv


def _verify_selected_documents(
    client,
    document_ids: List[UUID],
    user_id: str,
) -> List[str]:
    str_ids = [str(doc_id) for doc_id in document_ids]
    res = (
        client.table("documents")
        .select("id, user_id, processing_status")
        .in_("id", str_ids)
        .execute()
    )
    rows = getattr(res, "data", None) or []
    found_map = {str(row["id"]): row for row in rows}

    for doc_id in str_ids:
        row = found_map.get(doc_id)
        if not row:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Selected document '{doc_id}' was not found.",
            )
        if str(row.get("user_id")) != str(user_id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to query one or more selected documents.",
            )
        if row.get("processing_status") != "completed":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Document '{doc_id}' is not ready for querying (status: {row.get('processing_status')}).",
            )
    return str_ids


def _fetch_workspace_documents(client, user_id: str) -> Tuple[List[str], List[dict]]:
    try:
        res = (
            client.table("documents")
            .select("filename, processing_status, page_count, chunk_count, created_at")
            .eq("user_id", user_id)
            .order("created_at", desc=True)
            .limit(30)
            .execute()
        )
        rows = getattr(res, "data", None) or []
        completed_names: List[str] = []
        workspace_docs: List[dict] = []
        for row in rows:
            filename = str(row.get("filename") or "").strip()
            if not filename:
                continue
            status_val = str(row.get("processing_status") or "unknown")
            workspace_docs.append(
                {
                    "filename": filename,
                    "status": status_val,
                    "page_count": int(row.get("page_count") or 0),
                    "chunk_count": int(row.get("chunk_count") or 0),
                }
            )
            if status_val == "completed":
                completed_names.append(filename)
        return completed_names, workspace_docs
    except Exception:
        return [], []


def _resolve_conversation_and_history(
    client,
    payload: ChatQueryRequest,
    user_id: str,
) -> Tuple[str, List[Dict[str, str]], bool]:
    settings = get_settings()
    if payload.conversation_id is not None:
        conv_row = _verify_owned_conversation(
            client, str(payload.conversation_id), user_id
        )
        conversation_id = str(conv_row["id"])
        hist_res = (
            client.table("messages")
            .select("role, content, created_at")
            .eq("conversation_id", conversation_id)
            .order("created_at", desc=True)
            .limit(settings.max_history_messages)
            .execute()
        )
        hist_rows = list(reversed(getattr(hist_res, "data", None) or []))
        chat_history = [
            {"role": row["role"], "content": row["content"]} for row in hist_rows
        ]
        return conversation_id, chat_history, False

    return str(uuid4()), [], True


def _persist_chat_turn(
    client,
    conversation_id: str,
    user_id: str,
    question: str,
    answer_text: str,
    citations: List[SourceCitation],
    doc_id_strings: List[str] | None = None,
    is_new_conversation: bool = False,
) -> str:
    if is_new_conversation:
        client.table("conversations").insert(
            {
                "id": conversation_id,
                "user_id": user_id,
                "title": _build_conversation_title(question),
                "document_ids": doc_id_strings,
            }
        ).execute()

    user_msg_id = str(uuid4())
    assistant_msg_id = str(uuid4())
    client.table("messages").insert(
        [
            {
                "id": user_msg_id,
                "conversation_id": conversation_id,
                "user_id": user_id,
                "role": "user",
                "content": question,
                "sources": [],
            },
            {
                "id": assistant_msg_id,
                "conversation_id": conversation_id,
                "user_id": user_id,
                "role": "assistant",
                "content": answer_text,
                "sources": [c.model_dump() for c in citations],
            },
        ]
    ).execute()

    client.table("conversations").update(
        {"updated_at": datetime.now(timezone.utc).isoformat()}
    ).eq("id", conversation_id).eq("user_id", user_id).execute()

    return assistant_msg_id


def _format_sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


@router.post("/chat/query", response_model=ChatQueryResponse)
def query_documents(
    payload: ChatQueryRequest,
    current_user: CurrentUser = Depends(get_current_user),
) -> ChatQueryResponse:
    """Run the LangGraph RAGAVI workflow over the user's Supabase pgvector documents."""
    settings = get_settings()
    client = get_user_supabase_client(current_user.access_token)

    doc_id_strings: List[str] | None = None
    if payload.document_ids:
        doc_id_strings = _verify_selected_documents(
            client, payload.document_ids, current_user.id
        )

    conversation_id, chat_history, is_new_conversation = _resolve_conversation_and_history(
        client=client,
        payload=payload,
        user_id=current_user.id,
    )
    available_docs, workspace_docs = _fetch_workspace_documents(client, current_user.id)

    retriever = SupabasePgVectorRetriever(
        client=client,
        user_id=current_user.id,
        top_k=settings.retrieval_top_k,
        similarity_threshold=settings.similarity_threshold,
        document_ids=doc_id_strings,
    )

    try:
        llm = create_llm()
        rag_graph = build_rag_graph(retriever=retriever, llm=llm)
        result = rag_graph.invoke(
            {
                "question": payload.question,
                "user_id": current_user.id,
                "document_ids": doc_id_strings,
                "chat_history": chat_history,
                "assistant_mode": payload.assistant_mode,
                "voice_mode": payload.voice_mode,
                "available_documents": available_docs,
                "workspace_documents": workspace_docs,
            }
        )
    except LLMAPIError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except VectorStoreError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    citations_raw = result.get("citations") or []
    citations = [SourceCitation(**item) for item in citations_raw]
    retrieved_count = len(result.get("retrieved_docs") or [])
    answer_text = result["answer"]
    rag_status = result["status"]

    assistant_msg_id = _persist_chat_turn(
        client=client,
        conversation_id=conversation_id,
        user_id=current_user.id,
        question=payload.question,
        answer_text=answer_text,
        citations=citations,
        doc_id_strings=doc_id_strings,
        is_new_conversation=is_new_conversation,
    )

    return ChatQueryResponse(
        conversation_id=UUID(conversation_id),
        message_id=UUID(assistant_msg_id),
        answer=answer_text,
        citations=citations,
        status=rag_status,
        retrieved_chunk_count=retrieved_count,
        model_used=settings.active_llm_model,
    )


@router.post("/chat/stream")
def stream_chat(
    payload: ChatQueryRequest,
    current_user: CurrentUser = Depends(get_current_user),
):
    """Stream real-time RAGAVI status updates, LLM tokens, and final citations via SSE."""
    settings = get_settings()
    client = get_user_supabase_client(current_user.access_token)

    doc_id_strings: List[str] | None = None
    if payload.document_ids:
        doc_id_strings = _verify_selected_documents(
            client, payload.document_ids, current_user.id
        )

    conversation_id, chat_history, is_new_conversation = _resolve_conversation_and_history(
        client=client,
        payload=payload,
        user_id=current_user.id,
    )
    available_docs, workspace_docs = _fetch_workspace_documents(client, current_user.id)

    retriever = SupabasePgVectorRetriever(
        client=client,
        user_id=current_user.id,
        top_k=settings.retrieval_top_k,
        similarity_threshold=settings.similarity_threshold,
        document_ids=doc_id_strings,
    )

    try:
        llm = create_llm()
    except LLMAPIError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    initial_state = {
        "question": payload.question,
        "user_id": current_user.id,
        "document_ids": doc_id_strings,
        "chat_history": chat_history,
        "assistant_mode": payload.assistant_mode,
        "voice_mode": payload.voice_mode,
        "available_documents": available_docs,
        "workspace_documents": workspace_docs,
    }

    def event_stream():
        yield _format_sse(
            "meta",
            {
                "conversation_id": conversation_id,
                "assistant_mode": payload.assistant_mode,
                "voice_mode": payload.voice_mode,
            },
        )
        try:
            for item in stream_rag_response(
                retriever=retriever,
                llm=llm,
                initial_state=initial_state,
            ):
                kind = item["type"]
                if kind == "status":
                    yield _format_sse(
                        "status",
                        {
                            "stage": item["stage"],
                            "retrieved_chunk_count": item["retrieved_chunk_count"],
                        },
                    )
                elif kind == "token":
                    yield _format_sse("token", {"text": item["text"]})
                elif kind == "final":
                    citations = [SourceCitation(**c) for c in (item.get("citations") or [])]
                    assistant_msg_id = _persist_chat_turn(
                        client=client,
                        conversation_id=conversation_id,
                        user_id=current_user.id,
                        question=payload.question,
                        answer_text=item["answer"],
                        citations=citations,
                        doc_id_strings=doc_id_strings,
                        is_new_conversation=is_new_conversation,
                    )
                    yield _format_sse(
                        "done",
                        {
                            "conversation_id": conversation_id,
                            "message_id": assistant_msg_id,
                            "answer": item["answer"],
                            "citations": [c.model_dump() for c in citations],
                            "status": item["status"],
                            "retrieved_chunk_count": item["retrieved_chunk_count"],
                            "model_used": settings.active_llm_model,
                        },
                    )
        except LLMAPIError as exc:
            yield _format_sse(
                "error",
                {"detail": str(exc), "status_code": exc.status_code},
            )
        except VectorStoreError as exc:
            yield _format_sse(
                "error",
                {"detail": str(exc), "status_code": status.HTTP_502_BAD_GATEWAY},
            )
        except Exception as exc:
            yield _format_sse(
                "error",
                {"detail": str(exc), "status_code": status.HTTP_500_INTERNAL_SERVER_ERROR},
            )

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


def _parse_suggestion_list(raw_text: str) -> List[str]:
    text = (raw_text or "").strip()
    if not text:
        return []
    match = re.search(r"\[[\s\S]*\]", text)
    if match:
        try:
            parsed = json.loads(match.group(0))
            if isinstance(parsed, list):
                cleaned: List[str] = []
                for item in parsed:
                    if not isinstance(item, str):
                        continue
                    q = " ".join(item.split()).strip(" \"'-•0123456789.)")
                    if q and q not in cleaned:
                        cleaned.append(q[:120])
                if cleaned:
                    return cleaned[:3]
        except Exception:
            pass

    lines: List[str] = []
    for line in text.splitlines():
        q = re.sub(r"^\s*(?:[-*•]|\d+[.)])\s*", "", line).strip(" \"'")
        if len(q) >= 12 and q not in lines:
            lines.append(q[:120])
    return lines[:3]


def _build_dynamic_fallback_suggestions(
    docs: List[dict],
    chunks: List[dict],
    seed: int,
) -> List[str]:
    rng = random.Random(seed)
    if docs:
        doc_by_id = {str(d.get("id")): d for d in docs}
        templates = [
            "What are the main findings in {filename} around page {page}?",
            "List the key terms or definitions introduced in {filename}.",
            "What concrete decisions or action points appear in {filename}?",
            "Compare the sections covered across {filename} on page {page}.",
            "Which metrics, limits, or rules are highlighted in {filename}?",
            "Give a concise brief of {filename} for a quick review.",
        ]
        results: List[str] = []
        pool = list(chunks) if chunks else [{"document_id": d.get("id"), "page_number": 1} for d in docs]
        rng.shuffle(pool)
        tpl_order = list(range(len(templates)))
        rng.shuffle(tpl_order)
        for offset, tpl_idx in enumerate(tpl_order):
            entry = pool[offset % len(pool)]
            doc = doc_by_id.get(str(entry.get("document_id"))) or docs[offset % len(docs)]
            fname = doc.get("filename") or "this document"
            page = entry.get("page_number") or 1
            candidate = templates[tpl_idx].format(filename=fname, page=page)
            if candidate not in results:
                results.append(candidate)
            if len(results) >= 3:
                break
        return results[:3]

    general_pool = [
        "Compare cosine similarity and dot product for vector search.",
        "Walk me through how RAGAVI indexes and retrieves PDF pages.",
        "Draft a concise study plan for learning FastAPI and LangGraph.",
        "Explain how HNSW indexes speed up pgvector similarity queries.",
        "How should I structure technical notes before uploading a PDF?",
        "Compare hybrid assistant mode with strict document-grounded mode.",
        "Give me 3 focused questions to test understanding of vector embeddings.",
        "Summarize the trade-offs between small chunk sizes and large chunks.",
        "What makes a retrieval prompt resist hallucinations cleanly?",
        "Design a quick checklist for reviewing technical specifications.",
        "How do lexical keyword matching and semantic search complement each other?",
        "Explain token context windows and why chunk overlap matters.",
        "Outline best practices for summarizing multi-chapter research PDFs.",
        "What questions should I ask first when auditing a system architecture doc?",
        "Turn a complex technical concept into a 60-second spoken explanation.",
    ]
    return rng.sample(general_pool, 3)


@router.post("/chat/suggestions", response_model=ChatSuggestionsResponse)
async def get_chat_suggestions(
    payload: ChatSuggestionsRequest,
    current_user: CurrentUser = Depends(get_current_user),
) -> ChatSuggestionsResponse:
    """Generate dynamic, per-account question suggestions from the user's documents."""
    client = get_user_supabase_client(current_user.access_token)
    selected_ids = (
        _verify_selected_documents(client, payload.document_ids, current_user.id)
        if payload.document_ids
        else []
    )

    doc_query = (
        client.table("documents")
        .select("id, filename, page_count, chunk_count")
        .eq("user_id", current_user.id)
        .eq("processing_status", "completed")
    )
    if selected_ids:
        doc_query = doc_query.in_("id", selected_ids)
    doc_res = doc_query.order("created_at", desc=True).limit(5).execute()
    docs = getattr(doc_res, "data", None) or []

    conv_res = (
        client.table("conversations")
        .select("title")
        .eq("user_id", current_user.id)
        .order("updated_at", desc=True)
        .limit(5)
        .execute()
    )
    recent_titles = [
        row.get("title", "")
        for row in (getattr(conv_res, "data", None) or [])
        if row.get("title")
    ]

    user_hash = zlib.crc32(str(current_user.id).encode("utf-8"))
    seed = user_hash + (
        payload.refresh_seed if payload.refresh_seed is not None else int(time.time() // 30)
    )

    chunks: List[dict] = []
    if docs:
        target_ids = [str(d["id"]) for d in docs]
        chunk_res = (
            client.table("document_chunks")
            .select("document_id, page_number, chunk_index, content")
            .in_("document_id", target_ids)
            .order("chunk_index", desc=False)
            .limit(24)
            .execute()
        )
        chunks = getattr(chunk_res, "data", None) or []

    def _generate_with_llm() -> List[str]:
        doc_by_id = {str(d.get("id")): d.get("filename", "document.pdf") for d in docs}
        if docs and chunks:
            sampled: List[str] = []
            step = max(1, len(chunks) // 5)
            offset = seed % len(chunks)
            for idx in range(min(5, len(chunks))):
                row = chunks[(offset + idx * step) % len(chunks)]
                fname = doc_by_id.get(str(row.get("document_id")), "document.pdf")
                excerpt = " ".join((row.get("content") or "").split())[:320]
                sampled.append(f"[{fname} · p.{row.get('page_number', 1)}]: {excerpt}")

            recent_note = (
                f"\nAvoid repeating topics already asked: {', '.join(recent_titles)}."
                if recent_titles
                else ""
            )
            prompt = (
                "Generate exactly 3 distinct, concise, specific user questions grounded directly "
                "in the document excerpts below. Vary angles (concepts, specifics, comparisons/actions). "
                "Each question must be under 95 characters and directly answerable from these files. "
                f"Variation seed: {seed}.{recent_note}\n\n"
                + "\n".join(sampled)
                + '\n\nReturn ONLY a JSON array of 3 strings: ["...", "...", "..."]'
            )
        else:
            lenses = [
                "retrieval-augmented generation and semantic search",
                "system architecture and technical trade-offs",
                "preparing PDFs for research and technical interviews",
                "vector databases, chunking strategies, and prompt grounding",
                "practical AI assistant workflows and voice querying",
            ]
            chosen_lens = lenses[seed % len(lenses)]
            prompt = (
                f"Generate exactly 3 fresh, distinct, concise starter questions for an AI assistant user "
                f"focusing around {chosen_lens}. Keep each under 85 characters. "
                f"Variation seed: {seed}.\n"
                'Return ONLY a JSON array of 3 strings: ["...", "...", "..."]'
            )

        llm = create_llm()
        response = llm.invoke(prompt)
        raw_content = getattr(response, "content", "")
        if isinstance(raw_content, list):
            raw_content = "".join(
                part.get("text", "") if isinstance(part, dict) else str(part)
                for part in raw_content
            )
        return _parse_suggestion_list(str(raw_content))

    suggestions: List[str] = []
    settings = get_settings()
    if settings.llm_configured:
        try:
            suggestions = await run_in_threadpool(_generate_with_llm)
        except Exception:
            suggestions = []

    if len(suggestions) < 3:
        fallback = _build_dynamic_fallback_suggestions(docs, chunks, seed)
        for item in fallback:
            if item not in suggestions:
                suggestions.append(item)
            if len(suggestions) >= 3:
                break

    source = "documents" if docs else "general"
    return ChatSuggestionsResponse(suggestions=suggestions[:3], source=source)


@router.get("/conversations", response_model=ConversationListResponse)
def list_conversations(
    current_user: CurrentUser = Depends(get_current_user),
) -> ConversationListResponse:
    """List recent conversations owned by the authenticated user."""
    client = get_user_supabase_client(current_user.access_token)
    res = (
        client.table("conversations")
        .select("*")
        .eq("user_id", current_user.id)
        .order("updated_at", desc=True)
        .limit(30)
        .execute()
    )
    rows = getattr(res, "data", None) or []
    conversations = [ConversationOut(**row) for row in rows]
    return ConversationListResponse(conversations=conversations)


@router.get(
    "/conversations/{conversation_id}/messages",
    response_model=ConversationMessagesResponse,
)
def get_conversation_messages(
    conversation_id: UUID,
    current_user: CurrentUser = Depends(get_current_user),
) -> ConversationMessagesResponse:
    """Retrieve ordered message history and citations for a user's conversation."""
    client = get_user_supabase_client(current_user.access_token)
    conv_row = _verify_owned_conversation(
        client, str(conversation_id), current_user.id
    )

    msg_res = (
        client.table("messages")
        .select("*")
        .eq("conversation_id", str(conversation_id))
        .order("created_at", desc=False)
        .execute()
    )
    msg_rows = getattr(msg_res, "data", None) or []
    messages = [MessageOut(**row) for row in msg_rows]

    return ConversationMessagesResponse(
        conversation=ConversationOut(**conv_row),
        messages=messages,
    )


@router.delete("/conversations/{conversation_id}")
def delete_conversation(
    conversation_id: UUID,
    current_user: CurrentUser = Depends(get_current_user),
) -> dict:
    """Delete a conversation and all its messages owned by the authenticated user."""
    client = get_user_supabase_client(current_user.access_token)
    _verify_owned_conversation(client, str(conversation_id), current_user.id)
    client.table("conversations").delete().eq("id", str(conversation_id)).eq(
        "user_id", current_user.id
    ).execute()
    return {"id": str(conversation_id), "deleted": True}


@router.post("/voice/transcribe")
async def transcribe_voice_audio(
    file: UploadFile = File(...),
    current_user: CurrentUser = Depends(get_current_user),
) -> dict:
    """Transcribe a microphone clip using Groq Whisper when browser STT is unavailable."""
    _ = current_user
    settings = get_settings()
    if not settings.groq_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="GROQ_API_KEY is not configured for voice transcription.",
        )

    audio_bytes = await file.read()
    if not audio_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Recorded audio clip is empty.",
        )
    if len(audio_bytes) > 10 * 1024 * 1024:
        raise HTTPException(
            status_code=413,
            detail="Audio clip exceeds the 10 MB limit.",
        )

    safe_name = Path(file.filename or "voice.webm").name or "voice.webm"

    def _run_whisper() -> str:
        groq_client = Groq(api_key=settings.groq_api_key)
        res = groq_client.audio.transcriptions.create(
            model="whisper-large-v3-turbo",
            file=(safe_name, audio_bytes),
            language="en",
            response_format="json",
        )
        return (getattr(res, "text", "") or "").strip()

    try:
        text = await run_in_threadpool(_run_whisper)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Voice transcription failed: {exc}",
        ) from exc

    return {"text": text}


def _format_edge_tts_rate(rate: float) -> str:
    pct = round((rate - 1.0) * 100)
    return f"{pct:+d}%"


@router.post("/voice/speak")
async def synthesize_voice_speech(
    payload: VoiceSpeakRequest,
    current_user: CurrentUser = Depends(get_current_user),
) -> Response:
    """Synthesize conversational replies into human neural MP3 audio via Microsoft Edge TTS."""
    _ = current_user
    rate_str = _format_edge_tts_rate(payload.rate)

    try:
        communicator = edge_tts.Communicate(
            payload.text,
            payload.voice,
            rate=rate_str,
        )
        chunks: List[bytes] = []
        async for chunk in communicator.stream():
            if chunk.get("type") == "audio" and chunk.get("data"):
                chunks.append(chunk["data"])
        audio_bytes = b"".join(chunks)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Neural speech synthesis failed: {exc}",
        ) from exc

    if not audio_bytes:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Neural speech synthesis returned empty audio.",
        )

    return Response(
        content=audio_bytes,
        media_type="audio/mpeg",
        headers={"Cache-Control": "no-store"},
    )
