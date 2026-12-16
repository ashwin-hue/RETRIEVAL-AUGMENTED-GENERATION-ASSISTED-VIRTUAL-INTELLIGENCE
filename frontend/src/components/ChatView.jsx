import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  FileText,
  History,
  Plus,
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

const DOC_PROMPTS = [
  "Summarize the main requirements and key numbers across my uploaded documents.",
  "What home office stipend and monthly internet allowance are provided?",
  "What are the key takeaways and action items in my uploaded files?",
];

const GENERAL_PROMPTS = [
  "Introduce yourself — what does RAGAVI stand for and how can you assist me?",
  "Explain how Retrieval-Augmented Generation prevents hallucinations.",
  "Help me prepare 3 concise talking points for explaining a RAG pipeline.",
];

export function ChatView({
  documents,
  conversationTitle = "",
  conversationsCount = 0,
  historyOpen = false,
  onToggleHistory,
  selectedDocIds,
  onToggleDocId,
  onClearDocSelection,
  messages,
  loadingMessages,
  sending,
  streamStage = "",
  onSendMessage,
  onStopStreaming,
  onNewChat,
  onSynthesizeSpeech,
}) {
  const [input, setInput] = useState("");
  const [speakingMsgId, setSpeakingMsgId] = useState(null);
  const threadRef = useRef(null);
  const stickToBottomRef = useRef(true);
  const endRef = useRef(null);
  const onSynthesizeSpeechRef = useRef(onSynthesizeSpeech);
  const ttsPlayerRef = useRef(null);

  onSynthesizeSpeechRef.current = onSynthesizeSpeech;

  const completedDocs = documents.filter((d) => d.processing_status === "completed");
  const ttsSupported = isSpeechSynthesisSupported();
  const ttsAvailable = ttsSupported || Boolean(onSynthesizeSpeech) || typeof Audio !== "undefined";
  const activePrompts = completedDocs.length > 0 ? DOC_PROMPTS : GENERAL_PROMPTS;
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
        <div>
          <h1 className="page-title" style={{ fontSize: 20 }}>
            {headerTitle}
          </h1>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className={`btn ${historyOpen ? "btn-primary" : ""}`}
            onClick={onToggleHistory}
            aria-expanded={historyOpen}
          >
            <History size={14} />
            History ({conversationsCount})
          </button>
          <button type="button" className="btn" onClick={onNewChat}>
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
            <h2 style={{ margin: "0 0 6px", fontSize: 17 }}>Ask RAGAVI anything</h2>
            <p style={{ margin: 0, color: "var(--text-secondary)" }}>
              {completedDocs.length === 0
                ? "Chat naturally in real time, or use the Voice Chat screen in the left menu for hands-free calls. Upload PDFs anytime to cite exact pages."
                : "Ask about your uploaded PDFs or chat generally. RAGAVI searches your documents in real time, streams responses live, and cites verified pages."}
            </p>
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
