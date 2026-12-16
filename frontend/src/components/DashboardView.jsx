import { useRef } from "react";
import { ArrowRight, FileText, GripVertical, MessageSquare, Upload } from "lucide-react";
import GlassSurface from "./GlassSurface";
import Shredder from "./Shredder";

function formatBytes(bytes) {
  if (!bytes) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(dateString) {
  if (!dateString) return "";
  return new Date(dateString).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

export function DashboardView({
  documents,
  conversations,
  uploading,
  onUploadFile,
  onNavigate,
  onOpenConversation,
  onDeleteConversation,
}) {
  const fileInputRef = useRef(null);

  const processedDocs = documents.filter((d) => d.processing_status === "completed");

  const recentConvs = conversations.slice(0, 5);
  const shredFall = 116;
  const shredSlit = 4;
  const shredHeight = Math.max(210, recentConvs.length * 80 + shredFall + shredSlit + 12);

  return (
    <div>
      <header className="page-header">
        <div>
          <h1 className="page-title">Workspace Overview</h1>
          <p className="page-subtitle">
            Monitor uploaded PDFs and recent assistant sessions.
          </p>
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,application/pdf"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onUploadFile(file);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            className="btn btn-primary"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={15} />
            {uploading ? "Indexing PDF..." : "Upload PDF"}
          </button>
          <button type="button" className="btn" onClick={() => onNavigate("chat")}>
            <MessageSquare size={15} />
            Ask Assistant
          </button>
        </div>
      </header>

      <section className="metrics-strip" aria-label="Workspace statistics">
        <GlassSurface
          width="100%"
          height="100%"
          borderRadius={16}
          distortionScale={-120}
          displace={0.5}
          blur={11}
          backgroundOpacity={0.32}
          saturation={1.25}
          className="glass-panel metric-cell"
        >
          <div className="metric-cell-inner">
            <div className="metric-label">Uploaded PDFs</div>
            <div className="metric-value">{documents.length}</div>
            <div className="metric-note">Saved in your library</div>
          </div>
        </GlassSurface>
        <GlassSurface
          width="100%"
          height="100%"
          borderRadius={16}
          distortionScale={-120}
          displace={0.5}
          blur={11}
          backgroundOpacity={0.32}
          saturation={1.25}
          className="glass-panel metric-cell"
        >
          <div className="metric-cell-inner">
            <div className="metric-label">Processed Documents</div>
            <div className="metric-value">{processedDocs.length}</div>
            <div className="metric-note">Ready for semantic search</div>
          </div>
        </GlassSurface>
        <GlassSurface
          width="100%"
          height="100%"
          borderRadius={16}
          distortionScale={-120}
          displace={0.5}
          blur={11}
          backgroundOpacity={0.32}
          saturation={1.25}
          className="glass-panel metric-cell"
        >
          <div className="metric-cell-inner">
            <div className="metric-label">Conversations</div>
            <div className="metric-value">{conversations.length}</div>
            <div className="metric-note">Persisted chat threads</div>
          </div>
        </GlassSurface>
      </section>

      <div className="dashboard-split">
        <section className="section-block">
          <div className="section-header-row">
            <h2 className="panel-title">Recent Documents</h2>
            <button
              type="button"
              className="btn-icon-ghost"
              onClick={() => onNavigate("documents")}
              style={{ fontSize: 12.5, gap: 4, padding: "4px 8px" }}
            >
              Manage all <ArrowRight size={13} />
            </button>
          </div>
          {documents.length === 0 ? (
            <GlassSurface
              width="100%"
              height="auto"
              borderRadius={16}
              distortionScale={-120}
              displace={0.45}
              blur={11}
              backgroundOpacity={0.28}
              saturation={1.15}
              className="glass-panel empty-panel-card"
            >
              <div className="empty-panel-inner">
                <FileText size={22} style={{ color: "var(--text-muted)" }} />
                <div className="empty-state-title">No documents uploaded</div>
                <div>Upload a PDF to extract text and make it searchable.</div>
              </div>
            </GlassSurface>
          ) : (
            <>
              <div className="pill-stack">
                {documents.slice(0, 5).map((doc) => (
                  <GlassSurface
                    key={doc.id}
                    width="100%"
                    height="auto"
                    borderRadius={16}
                    distortionScale={-120}
                    displace={0.45}
                    blur={11}
                    backgroundOpacity={0.32}
                    saturation={1.2}
                    className="glass-panel pill-card-glass"
                  >
                    <button
                      type="button"
                      className="pill-card pill-card-interactive pill-card-in-glass"
                      onClick={() => onNavigate("documents")}
                    >
                      <div className="pill-card-left">
                        <div className="doc-thumb-tile" aria-hidden="true">
                          <FileText size={16} />
                          <span className="doc-thumb-tag">PDF</span>
                        </div>
                        <div className="pill-card-meta">
                          <div className="row-primary">{doc.filename}</div>
                          <div className="row-secondary">
                            {doc.page_count} pages · {doc.chunk_count} chunks · Added{" "}
                            {formatDate(doc.created_at)}
                          </div>
                        </div>
                      </div>
                      <div className="pill-card-right">
                        <span className="size-label">{formatBytes(doc.file_size)}</span>
                        <span className={`status-badge ${doc.processing_status}`}>
                          {doc.processing_status}
                        </span>
                      </div>
                    </button>
                  </GlassSurface>
                ))}
              </div>
              <div className="stack-bottom-rule" aria-hidden="true" />
            </>
          )}
        </section>

        <section className="section-block">
          <div className="section-header-row">
            <div>
              <h2 className="panel-title">Recent Conversations</h2>
              {recentConvs.length > 0 ? (
                <div className="shredder-hint" style={{ marginTop: 3 }}>
                  Click to resume · Drag down into slit to shred
                </div>
              ) : null}
            </div>
            <button
              type="button"
              className="btn-icon-ghost"
              onClick={() => onNavigate("chat")}
              style={{ fontSize: 12.5, gap: 4, padding: "4px 8px" }}
            >
              Open chat <ArrowRight size={13} />
            </button>
          </div>
          {recentConvs.length === 0 ? (
            <GlassSurface
              width="100%"
              height="auto"
              borderRadius={16}
              distortionScale={-120}
              displace={0.45}
              blur={11}
              backgroundOpacity={0.28}
              saturation={1.15}
              className="glass-panel empty-panel-card"
            >
              <div className="empty-panel-inner">
                <MessageSquare size={22} style={{ color: "var(--text-muted)" }} />
                <div className="empty-state-title">No conversations yet</div>
                <div>Select processed PDFs in AI Chat to start asking questions.</div>
              </div>
            </GlassSurface>
          ) : (
            <div className="dashboard-shredder-wrap">
              <Shredder
                items={recentConvs}
                width={480}
                height={shredHeight}
                inset={0}
                gap={10}
                slitHeight={shredSlit}
                fallHeight={shredFall}
                feedSpeed={180}
                bite={18}
                stripWidth={10}
                curl={1}
                autoFeed
                dragTilt={6}
                lift={1.02}
                slitColor="#3f3f46"
                color="#f5f5f5"
                onSelect={(conv) => onOpenConversation(conv.id)}
                onShred={(conv) => onDeleteConversation(conv.id)}
                renderItem={(conv) => (
                  <div className="pill-card pill-card-shred">
                    <div className="pill-card-left">
                      <div className="doc-thumb-tile" aria-hidden="true">
                        <MessageSquare size={16} />
                      </div>
                      <div className="pill-card-meta">
                        <div className="row-primary">{conv.title}</div>
                        <div className="row-secondary">
                          Updated {formatDate(conv.updated_at)}
                        </div>
                      </div>
                    </div>
                    <div className="pill-card-right">
                      <GripVertical size={16} className="shred-grip-icon" aria-hidden="true" />
                    </div>
                  </div>
                )}
              />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
