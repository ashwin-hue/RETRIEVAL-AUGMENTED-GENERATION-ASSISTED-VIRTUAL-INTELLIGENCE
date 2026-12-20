from datetime import datetime
from typing import List, Literal, Optional
from uuid import UUID

from pydantic import BaseModel, Field, field_validator


class SourceCitation(BaseModel):
    """Verifiable citation pointing back to a retrieved document chunk."""

    document_id: str
    filename: str
    page_number: int
    chunk_index: int
    similarity: float
    excerpt: str


class ChatQueryRequest(BaseModel):
    """User question payload submitted to the RAGAVI assistant pipeline."""

    question: str = Field(..., min_length=1, max_length=2000)
    conversation_id: Optional[UUID] = None
    document_ids: Optional[List[UUID]] = None
    assistant_mode: Literal["hybrid", "strict_rag"] = "strict_rag"
    voice_mode: bool = False

    @field_validator("question")
    @classmethod
    def clean_question(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("Question cannot be blank or whitespace only.")
        return stripped


class ChatSuggestionsRequest(BaseModel):
    """Request payload for dynamic per-user question suggestions."""

    document_ids: Optional[List[UUID]] = None
    refresh_seed: Optional[int] = Field(default=None, ge=0)


class ChatSuggestionsResponse(BaseModel):
    """Dynamic question suggestions tailored to the user's documents or workspace."""

    suggestions: List[str] = Field(default_factory=list)
    source: Literal["documents", "workspace", "general"] = "general"


class ChatQueryResponse(BaseModel):
    """AI response returned with verifiable source citations when document-grounded."""

    conversation_id: UUID
    message_id: UUID
    answer: str
    citations: List[SourceCitation]
    status: Literal["answered", "insufficient_context", "general"]
    retrieved_chunk_count: int
    model_used: str


class ConversationOut(BaseModel):
    """Conversation metadata item."""

    id: UUID
    title: str
    document_ids: Optional[List[UUID]] = None
    created_at: datetime
    updated_at: datetime


class ConversationListResponse(BaseModel):
    """List of conversations owned by the current user."""

    conversations: List[ConversationOut]


class MessageOut(BaseModel):
    """Single conversation turn (user prompt or assistant response)."""

    id: UUID
    conversation_id: UUID
    role: Literal["user", "assistant"]
    content: str
    sources: List[SourceCitation] = Field(default_factory=list)
    created_at: datetime


class ConversationMessagesResponse(BaseModel):
    """Full ordered message history for a conversation."""

    conversation: ConversationOut
    messages: List[MessageOut]


ALLOWED_NEURAL_VOICES = (
    "en-US-EmmaNeural",
    "en-US-AvaNeural",
    "en-US-AvaMultilingualNeural",
    "en-US-EmmaMultilingualNeural",
    "en-US-AriaNeural",
    "en-US-JennyNeural",
    "en-US-AndrewNeural",
    "en-US-AndrewMultilingualNeural",
)


class VoiceSpeakRequest(BaseModel):
    """Text-to-speech payload synthesized into human-sounding neural audio."""

    text: str = Field(..., min_length=1, max_length=2500)
    voice: str = Field(default="en-US-EmmaNeural")
    rate: float = Field(default=1.05, ge=0.75, le=1.6)

    @field_validator("text")
    @classmethod
    def clean_spoken_text(cls, value: str) -> str:
        stripped = " ".join(value.split()).strip()
        if not stripped:
            raise ValueError("Spoken text cannot be blank.")
        return stripped

    @field_validator("voice")
    @classmethod
    def validate_voice(cls, value: str) -> str:
        cleaned = value.strip()
        if cleaned not in ALLOWED_NEURAL_VOICES:
            return "en-US-EmmaNeural"
        return cleaned
