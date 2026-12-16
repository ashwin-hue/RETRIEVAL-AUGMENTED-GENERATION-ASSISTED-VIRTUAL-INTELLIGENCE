import { useEffect } from "react";
import { GripVertical, MessageSquare, Plus, X } from "lucide-react";
import GlassSurface from "./GlassSurface";
import Shredder from "./Shredder";

export function ChatHistoryDrawer({
  open,
  conversations = [],
  activeConversationId,
  onSelectConversation,
  onDeleteConversation,
  onNewChat,
  onClose,
}) {
  const visibleConvs = conversations.slice(0, 8);
  const shredFall = 96;
  const shredSlit = 4;
  const shredHeight = Math.max(176, visibleConvs.length * 48 + shredFall + shredSlit + 8);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  return (
    <aside
      className={`chat-history-drawer ${open ? "open" : ""}`}
      aria-label="Conversation history"
      aria-hidden={!open}
    >
      <div className="chat-history-drawer-inner">
        <GlassSurface
          width="100%"
          height="100%"
          borderRadius={22}
          distortionScale={-150}
          displace={0.55}
          blur={11}
          backgroundOpacity={0.42}
          saturation={1.2}
          className="glass-panel chat-history-drawer-surface"
        >
          <div className="chat-history-drawer-content">
            <div className="chat-history-drawer-header">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <MessageSquare size={15} />
                <span style={{ fontWeight: 600, fontSize: 14 }}>History</span>
                <span className="nav-badge">{conversations.length}</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <button
                  type="button"
                  className="btn-icon-ghost"
                  onClick={onNewChat}
                  title="New chat"
                  aria-label="Start new chat"
                  tabIndex={open ? 0 : -1}
                >
                  <Plus size={15} />
                </button>
                <button
                  type="button"
                  className="btn-icon-ghost"
                  onClick={onClose}
                  aria-label="Close history"
                  tabIndex={open ? 0 : -1}
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            <div className="chat-history-drawer-body">
              {visibleConvs.length === 0 ? (
                <div className="chat-history-empty">
                  <MessageSquare size={22} style={{ color: "var(--text-muted)", marginBottom: 8 }} />
                  <div style={{ fontWeight: 500, color: "var(--text-primary)", marginBottom: 4 }}>
                    No saved conversations yet
                  </div>
                  <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
                    Ask a question about your PDFs and your threads will appear here.
                  </div>
                </div>
              ) : (
                <>
                  <div className="shredder-hint">
                    Click to open · Drag into slit to shred
                  </div>
                  <Shredder
                    items={visibleConvs}
                    width={284}
                    height={shredHeight}
                    inset={0}
                    gap={8}
                    slitHeight={shredSlit}
                    fallHeight={shredFall}
                    feedSpeed={180}
                    bite={14}
                    stripWidth={8}
                    curl={1}
                    autoFeed
                    dragTilt={5}
                    lift={1.02}
                    slitColor="#3f3f46"
                    color="#f5f5f5"
                    disabled={!open}
                    onSelect={(conv) => onSelectConversation(conv.id)}
                    onShred={(conv) => onDeleteConversation(conv.id)}
                    renderItem={(conv) => {
                      const isActive = activeConversationId === conv.id;
                      return (
                        <div
                          className={`shred-chat-pill ${isActive ? "active" : ""}`}
                          title={`${conv.title} — Drag down to shred`}
                        >
                          <span className="shred-chat-title">{conv.title}</span>
                          <GripVertical size={13} className="shred-grip-icon" aria-hidden="true" />
                        </div>
                      );
                    }}
                  />
                </>
              )}
            </div>
          </div>
        </GlassSurface>
      </div>
    </aside>
  );
}
