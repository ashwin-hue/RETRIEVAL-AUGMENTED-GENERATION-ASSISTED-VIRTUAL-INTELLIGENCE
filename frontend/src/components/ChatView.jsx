import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  FileText,
  History,
  Plus,
  RefreshCw,
  SendHorizontal,
  Square,
  Volume2,
  VolumeX,
} from "lucide-react";
import { CitationList } from "./CitationList";
import GlassSurface from "./GlassSurface";
import { deriveConversationTitle, formatReadableText } from "../utils/formatText";
import { createSpeechPlayer } from "../utils/speechPlayer";
import {
  DEFAULT_NEURAL_VOICE,
  isSpeechSynthesisSupported,
  splitForNeuralSpeech,
} from "../utils/voice";

function hashUserSeed(value = "") {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function makeSeededRng(seed) {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickSeeded(items, count, rng) {
  const pool = [...items];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

function buildLocalDynamicSuggestions({ docs = [], userId = "", seed = 0 }) {
  const rng = makeSeededRng((hashUserSeed(userId) + seed * 2654435761) >>> 0);
  if (docs.length > 0) {
    const templates = [
      (doc) => `Summarize the core ideas in ${doc.filename}.`,
      (doc) => `What key specifications or rules appear in ${doc.filename}?`,
      (doc) => `Extract the main action points across ${doc.filename}.`,
      (doc) =>
        doc.page_count > 1
          ? `What topics span pages 1 to ${doc.page_count} in ${doc.filename}?`
          : `Break down the main takeaways in ${doc.filename}.`,
      (doc) => `Highlight important definitions or metrics inside ${doc.filename}.`,
      (doc) => `Compare the major sections covered in ${doc.filename}.`,
    ];

    const shuffledDocs = pickSeeded(docs, docs.length, rng);
    const shuffledTemplates = pickSeeded(templates, templates.length, rng);
    const results = [];
    for (let i = 0; i < shuffledTemplates.length; i += 1) {
      const doc = shuffledDocs[i % shuffledDocs.length];
      const q = shuffledTemplates[i](doc);
      if (!results.includes(q)) results.push(q);
      if (results.length >= 3) break;
    }
    return results;
  }

  const starterPool = [
    "Compare cosine similarity and dot product for vector search.",
    "How does HNSW indexing speed up pgvector similarity queries?",
    "Walk me through how RAG grounds responses in retrieved pages.",
    "Compare hybrid assistant mode with strict document-only retrieval.",
    "Give me a crisp study outline on chunk size vs chunk overlap.",
    "What makes an AI system prompt resist hallucinations reliably?",
    "Explain why L2-normalized embeddings simplify similarity ranking.",
    "How should I structure technical notes before indexing a PDF?",
    "Design 3 interview questions on building a cloud RAG assistant.",
    "Outline best practices for summarizing multi-chapter technical PDFs.",
    "How do lexical keyword search and vector embeddings complement each other?",
    "Turn a complex system architecture topic into a 60-second briefing.",
  ];
  return pickSeeded(starterPool, 3, rng);
}

export function ChatView({
  documents,
  userId = "",
  conversationTitle = "",
  conversationsCount = 0,
  historyOpen = false,
  onToggleHistory,
  selectedDocIds,
  onToggleDocId,
  onClearDocSelection,
  assistantMode = "strict_rag",
  onToggleAssistantMode,
  messages,
  loadingMessages,
  sending,
  streamStage = "",
  onSendMessage,
  onStopStreaming,
  onNewChat,
  onFetchSuggestions,
  onSynthesizeSpeech,
}) {
  const [input, setInput] = useState("");
  const [speakingMsgId, setSpeakingMsgId] = useState(null);
  const [suggestionSeed, setSuggestionSeed] = useState(() =>
    Math.floor((Date.now() / 1000) % 10000)
  );
  const [remoteSuggestions, setRemoteSuggestions] = useState(null);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);

  const threadRef = useRef(null);
  const stickToBottomRef = useRef(true);
  const endRef = useRef(null);
  const onSynthesizeSpeechRef = useRef(onSynthesizeSpeech);
  const onFetchSuggestionsRef = useRef(onFetchSuggestions);
  const ttsPlayerRef = useRef(null);

  onSynthesizeSpeechRef.current = onSynthesizeSpeech;
  onFetchSuggestionsRef.current = onFetchSuggestions;

  const completedDocs = useMemo(
    () => documents.filter((d) => d.processing_status === "completed"),
    [documents]
  );
  const scopedDocs = useMemo(() => {
    if (selectedDocIds.length === 0) return completedDocs;
    const filtered = completedDocs.filter((d) => selectedDocIds.includes(d.id));
    return filtered.length > 0 ? filtered : completedDocs;
  }, [completedDocs, selectedDocIds]);

  const fallbackSuggestions = useMemo(
    () => buildLocalDynamicSuggestions({ docs: scopedDocs, userId, seed: suggestionSeed }),
    [scopedDocs, userId, suggestionSeed]
  );
  const activePrompts =
    remoteSuggestions && remoteSuggestions.length > 0 ? remoteSuggestions : fallbackSuggestions;

  const selectedScopeKey = selectedDocIds.join(",");
  const completedDocIdsKey = completedDocs.map((d) => d.id).join(",");

  useEffect(() => {
    if (messages.length > 0 || loadingMessages || !onFetchSuggestionsRef.current) {
      return undefined;
    }
    let cancelled = false;
    setLoadingSuggestions(true);
    Promise.resolve(
      onFetchSuggestionsRef.current({
        documentIds: selectedDocIds,
        refreshSeed: suggestionSeed,
      })
    )
      .then((res) => {
        if (cancelled) return;
        const list = Array.isArray(res?.suggestions)
          ? res.suggestions.filter((item) => typeof item === "string" && item.trim())
          : [];
        setRemoteSuggestions(list.length > 0 ? list.slice(0, 3) : null);
      })
      .catch(() => {
        if (!cancelled) setRemoteSuggestions(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingSuggestions(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length, loadingMessages, selectedScopeKey, completedDocIdsKey, suggestionSeed]);

  const ttsSupported = isSpeechSynthesisSupported();
  const ttsAvailable = ttsSupported || Boolean(onSynthesizeSpeech) || typeof Audio !== "undefined";
  const firstUserMessage = messages.find((m) => m.role === "user")?.content || "";
  const headerTitle = conversationTitle
    ? deriveConversationTitle(conversationTitle)
    : firstUserMessage
      ? deriveConversationTitle(firstUserMessage)
      : "New Conversation";

  useEffect(() => {
    if (!stickToBottomRef.current) return;
    endRef.current?.scrollIntoView({ behavior: sending ? "auto" : "smooth" });
  }, [messages, sending]);

  function handleThreadScroll() {
    const el = threadRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distanceFromBottom < 80;
  }

  const getTtsPlayer = useCallback(() => {
    if (!ttsPlayerRef.current) {
      ttsPlayerRef.current = createSpeechPlayer({
        getSynthesizeSpeech: () => onSynthesizeSpeechRef.current,
        getRate: () => 1.05,
        getVoice: () => DEFAULT_NEURAL_VOICE,
        onBlocked: () => setSpeakingMsgId(null),
        onIdle: () => setSpeakingMsgId(null),
      });
    }
    return ttsPlayerRef.current;
  }, []);

  useEffect(
    () => () => {
      if (ttsPlayerRef.current) {
        ttsPlayerRef.current.destroy();
        ttsPlayerRef.current = null;
      }
    },
    []
  );

  useEffect(() => {
    if (speakingMsgId && !messages.some((m) => m.id === speakingMsgId)) {
      ttsPlayerRef.current?.stop();
      setSpeakingMsgId(null);
    }
  }, [messages, speakingMsgId]);

  function stopReadAloud() {
    ttsPlayerRef.current?.stop();
    setSpeakingMsgId(null);
  }

  function toggleReadMessage(msg) {
    if (!ttsAvailable) return;
    const player = getTtsPlayer();
    player.unlock();
    if (speakingMsgId === msg.id) {
      stopReadAloud();
      return;
    }
    const chunks = splitForNeuralSpeech(msg.content);
    if (chunks.length === 0) return;
    player.stop();
    setSpeakingMsgId(msg.id);
    player.enqueue(chunks);
    player.pump();
  }

  function submitCurrentQuestion() {
    const trimmed = input.trim();
    if (!trimmed || sending) return;
    stickToBottomRef.current = true;
    setInput("");
    onSendMessage(trimmed, { voiceMode: false });
  }

  const stageLabel =
    streamStage === "searching_docs"
      ? "Searching your documents..."
      : streamStage === "evaluating"
        ? "Checking relevant passages..."
        : "RAGAVI is responding in real time...";

  return (
    <div className="chat-main-column">
      <header className="chat-header-bar">
        <div className="chat-header-title-wrap">
          <h1 className="page-title">
            {headerTitle}
          </h1>
        </div>
        <div className="chat-header-actions">
          <button
            type="button"
            className={`btn ${selectedDocIds.length > 0 || assistantMode === "strict_rag" ? "btn-primary" : ""}`}
            onClick={onToggleAssistantMode}
            disabled={selectedDocIds.length > 0 || !onToggleAssistantMode}
            title={
              selectedDocIds.length > 0
                ? "Specific PDFs selected — strictly answering from selected documents"
                : assistantMode === "strict_rag"
                  ? "Docs Only: refuses questions not found in your uploaded PDFs (click to allow General AI)"
                  : "General AI: falls back to general knowledge when no PDF passage matches (click for Docs Only)"
            }
          >
            {selectedDocIds.length > 0 || assistantMode === "strict_rag" ? "Docs Only" : "General AI"}
          </button>
          <button
            type="button"
            className={`btn ${historyOpen ? "btn-primary" : ""}`}
            onClick={onToggleHistory}
            aria-expanded={historyOpen}
          >
            <History size={14} />
            History ({conversationsCount})
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setSuggestionSeed((prev) => prev + 1);
              onNewChat();
            }}
          >
            <Plus size={14} />
            New chat
          </button>
        </div>
      </header>

      {completedDocs.length > 0 ? (
        <div className="doc-filter-strip" aria-label="Filter documents for retrieval">
          <span style={{ fontSize: 12, color: "var(--text-muted)", marginRight: 4 }}>Scope:</span>
          <button
            type="button"
            className={`doc-chip ${selectedDocIds.length === 0 ? "selected" : ""}`}
            onClick={onClearDocSelection}
          >
            All PDFs ({completedDocs.length})
          </button>
          {completedDocs.map((doc) => {
            const isSelected = selectedDocIds.includes(doc.id);
            return (
              <button
                key={doc.id}
                type="button"
                className={`doc-chip ${isSelected ? "selected" : ""}`}
                onClick={() => onToggleDocId(doc.id)}
              >
                {isSelected ? <Check size={12} /> : <FileText size={12} />}
                <span>{doc.filename}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      <div ref={threadRef} className="chat-thread" onScroll={handleThreadScroll}>
        {loadingMessages ? (
          <GlassSurface
            width="100%"
            height="auto"
            borderRadius={16}
            distortionScale={-110}
            displace={0.45}
            blur={11}
            backgroundOpacity={0.32}
            className="glass-panel skeleton-block"
          >
            <div className="skeleton-inner">
              <div className="skeleton-line" style={{ width: "80%" }} />
              <div className="skeleton-line" style={{ width: "60%" }} />
              <div className="skeleton-line" style={{ width: "70%" }} />
            </div>
          </GlassSurface>
        ) : messages.length === 0 ? (
          <div className="chat-empty">
            <div className="suggestions-header-row">
              <span className="suggestions-header-label">
                {selectedDocIds.length > 0
                  ? "Suggested for selected PDFs"
                  : completedDocs.length > 0
                    ? "Suggested from your PDFs"
                    : "Suggested prompts"}
              </span>
              <button
                type="button"
                className="btn-icon-ghost"
                onClick={() => setSuggestionSeed((prev) => prev + 1)}
                disabled={loadingSuggestions}
                title="Generate new question suggestions"
                aria-label="Generate new question suggestions"
              >
                <RefreshCw size={13} className={loadingSuggestions ? "spin" : ""} />
              </button>
            </div>
            <div className="prompt-suggestions">
              {activePrompts.map((prompt) => (
                <GlassSurface
                  key={prompt}
                  width="100%"
                  height="auto"
                  borderRadius={16}
                  distortionScale={-110}
                  displace={0.45}
                  blur={11}
                  backgroundOpacity={0.3}
                  saturation={1.15}
                  className="glass-panel suggestion-glass"
                >
                  <button
                    type="button"
                    className="suggestion-btn suggestion-btn-in-glass"
                    onClick={() => onSendMessage(prompt, { voiceMode: false })}
                  >
                    {prompt}
                  </button>
                </GlassSurface>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isInsufficient =
              msg.role === "assistant" &&
              !msg.streaming &&
              (msg.ragStatus === "insufficient_context" ||
                msg.content.toLowerCase().includes("could not find relevant information") ||
                msg.content.toLowerCase().includes("do not contain enough information"));

            const isGeneral =
              msg.role === "assistant" && !msg.streaming && msg.ragStatus === "general";

            const isReading = speakingMsgId === msg.id;

            return (
              <div
                key={msg.id}
                className={`message-item ${msg.role} ${isInsufficient ? "insufficient" : ""}`}
              >
                <div className="message-meta">
                  <span>{msg.role === "user" ? "You" : "RAGAVI"}</span>
                  {msg.streaming ? (
                    <span className="mono" style={{ color: "var(--text-secondary)" }}>
                      live
                    </span>
                  ) : isInsufficient ? (
                    <span className="mono" style={{ color: "var(--warning)" }}>
                      insufficient context
                    </span>
                  ) : msg.role === "assistant" && msg.sources?.length > 0 ? (
                    <span className="mono" style={{ color: "var(--text-muted)" }}>
                      pdf grounded
                    </span>
                  ) : isGeneral ? (
                    <span className="mono" style={{ color: "var(--text-muted)" }}>
                      assistant
                    </span>
                  ) : null}

                  {msg.role === "assistant" && !msg.streaming && ttsAvailable && msg.content ? (
                    <button
                      type="button"
                      className={`msg-speak-btn ${isReading ? "active" : ""}`}
                      onClick={() => toggleReadMessage(msg)}
                      title={isReading ? "Stop speaking" : "Read response aloud"}
                      aria-label={isReading ? "Stop reading aloud" : "Read message aloud"}
                    >
                      {isReading ? <VolumeX size={13} /> : <Volume2 size={13} />}
                    </button>
                  ) : null}
                </div>

                <GlassSurface
                  width="fit-content"
                  height="auto"
                  borderRadius={18}
                  distortionScale={-120}
                  displace={0.45}
                  blur={11}
                  backgroundOpacity={msg.role === "user" ? 0.38 : 0.3}
                  saturation={1.2}
                  className={`glass-panel message-bubble ${msg.role === "user" ? "user-bubble" : ""} ${isInsufficient ? "insufficient-bubble" : ""}`}
                  style={{ maxWidth: "100%" }}
                >
                  <div className="message-bubble-inner">
                    {msg.streaming && !msg.content ? (
                      <div className="stream-waiting-inline" aria-live="polite">
                        <span>{stageLabel}</span>
                      </div>
                    ) : (
                      <>
                        {msg.role === "assistant" ? formatReadableText(msg.content) : msg.content}
                        {msg.streaming ? <span className="stream-cursor" aria-hidden="true" /> : null}
                      </>
                    )}
                  </div>
                </GlassSurface>

                {msg.role === "assistant" && msg.sources && msg.sources.length > 0 ? (
                  <CitationList citations={msg.sources} />
                ) : null}
              </div>
            );
          })
        )}

        <div ref={endRef} />
      </div>

      <form
        className="chat-composer"
        onSubmit={(e) => {
          e.preventDefault();
          submitCurrentQuestion();
        }}
      >
        <GlassSurface
          width="100%"
          height="auto"
          borderRadius={22}
          distortionScale={-140}
          displace={0.5}
          blur={11}
          backgroundOpacity={0.38}
          saturation={1.2}
          className="glass-panel composer-glass"
        >
          <div className="composer-box">
            <textarea
              className="composer-textarea"
              rows={1}
              placeholder={
                completedDocs.length === 0
                  ? "Ask RAGAVI a question... (Enter to send)"
                  : "Ask RAGAVI about your PDFs or anything else... (Enter to send, Shift+Enter for new line)"
              }
              value={input}
              disabled={sending}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submitCurrentQuestion();
                }
              }}
            />

            {sending ? (
              <button
                type="button"
                className="btn"
                onClick={onStopStreaming}
                aria-label="Stop response"
                style={{ padding: "8px 12px" }}
              >
                <Square size={14} />
                Stop
              </button>
            ) : (
              <button
                type="submit"
                className="btn btn-primary"
                disabled={!input.trim()}
                aria-label="Send message"
                style={{ padding: "8px 12px" }}
              >
                <SendHorizontal size={15} />
                Send
              </button>
            )}
          </div>
        </GlassSurface>
      </form>
    </div>
  );
}
