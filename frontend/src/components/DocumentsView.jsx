import { useEffect, useRef, useState } from "react";
import { FileText, MessageSquare, RefreshCw, Trash2 } from "lucide-react";
import FolderFloat from "./FolderFloat";
import GlassSurface from "./GlassSurface";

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
    year: "numeric",
  });
}

export function DocumentsView({
  documents,
  loading,
  uploading,
  shiftedLeft = false,
  onUploadFile,
  onDeleteDocument,
  onRefresh,
  onAskDocument,
  onLocalValidationError,
}) {
  const inputRef = useRef(null);
  const trashRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const [trashHover, setTrashHover] = useState(false);
  const [selectedDocId, setSelectedDocId] = useState(null);
  const [confirmDoc, setConfirmDoc] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth : 1280
  );

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const isNarrowMobile = viewportWidth < 480;
  const isMobile = viewportWidth < 640;
  const isTablet = viewportWidth >= 640 && viewportWidth < 960;
  const folderWidth = isNarrowMobile
    ? Math.max(230, viewportWidth - 64)
    : isMobile
      ? 300
      : isTablet
        ? 380
        : 460;
  const folderHeight = Math.round(folderWidth * 0.71);
  const folderSpread = isNarrowMobile
    ? Math.max(96, Math.floor((viewportWidth - 88) / 2))
    : isMobile
      ? 148
      : isTablet
        ? 210
        : documents.length > 4
          ? 290
          : 245;
  const extraTopPad = documents.length > 2 ? (isMobile ? 128 : 96) : undefined;

  const selectedDoc = documents.find((d) => d.id === selectedDocId) || null;
  const folderItems =
    documents.length > 0
      ? documents.map((doc) => ({ label: doc.filename, value: doc.id }))
      : [{ label: "No documents", value: "__empty__" }];

  const folderSublabel = uploading
    ? "Indexing PDF..."
    : dragging
      ? "Drop PDF here"
      : documents.length === 0
        ? "0 PDFs"
        : `${documents.length} ${documents.length === 1 ? "PDF" : "PDFs"}`;

  function validateAndUpload(file) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      onLocalValidationError("Only .pdf files can be uploaded.");
      return;
    }
    if (file.size === 0) {
      onLocalValidationError("Cannot upload an empty 0-byte file.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      onLocalValidationError("File exceeds the 10 MB maximum upload limit.");
      return;
    }
    onUploadFile(file);
  }

  async function handleDropToTrash(docId) {
    if (!docId || docId === "__empty__") return;
    setTrashHover(false);
    setDeletingId(docId);
    try {
      await onDeleteDocument(docId);
      if (selectedDocId === docId) {
        setSelectedDocId(null);
      }
    } finally {
      setDeletingId(null);
    }
  }
  async function handleConfirmDelete() {
    if (!confirmDoc) return;
    setDeletingId(confirmDoc.id);
    try {
      await onDeleteDocument(confirmDoc.id);
      if (selectedDocId === confirmDoc.id) {
        setSelectedDocId(null);
      }
      setConfirmDoc(null);
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div
      className="documents-open-stage"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
          setDragging(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const droppedFile = e.dataTransfer.files?.[0];
        validateAndUpload(droppedFile);
      }}
    >
      <header className="page-header">
        <div>
          <h1 className="page-title">Documents</h1>
          <p className="page-subtitle">
            Click + inside the folder to choose a PDF, or drag and drop anywhere here.
          </p>
        </div>
        <button type="button" className="btn" onClick={onRefresh} disabled={loading}>
          <RefreshCw size={14} />
          Refresh
        </button>
      </header>

      <input
        ref={inputRef}
        type="file"
        accept=".pdf,application/pdf"
        hidden
        onChange={(e) => {
          const picked = e.target.files?.[0];
          validateAndUpload(picked);
          e.target.value = "";
        }}
      />

      {loading ? (
        <div className="folder-stage-bare">
          <GlassSurface
            width="min(320px, 100%)"
            height="auto"
            borderRadius={16}
            distortionScale={-110}
            displace={0.4}
            blur={11}
            backgroundOpacity={0.32}
            className="glass-panel skeleton-block"
          >
            <div className="skeleton-inner">
              <div className="skeleton-line" style={{ width: "65%" }} />
              <div className="skeleton-line" style={{ width: "45%" }} />
            </div>
          </GlassSurface>
        </div>
      ) : (
        <div
          className={`folder-stage-bare ${dragging ? "dragging" : ""}`}
          style={extraTopPad ? { paddingTop: extraTopPad } : undefined}
        >
          <FolderFloat
            items={folderItems}
            label="Documents"
            sublabel={folderSublabel}
            trigger="hover"
            closeOnSelect
            physics
            drift={0.5}
            isDropActive={dragging}
            dropTargetRef={trashRef}
            canDropItem={(item) => item.value !== "__empty__"}
            onDragOverTargetChange={(isOver) => {
              setTrashHover(Boolean(isOver));
            }}
            onDropToTarget={handleDropToTrash}
            onAddClick={() => {
              if (!uploading) inputRef.current?.click();
            }}
            addAriaLabel="Choose PDF file from device"
            onSelect={(value) => {
              if (value === "__empty__") {
                if (!uploading) inputRef.current?.click();
                return;
              }
              setSelectedDocId(value);
            }}
            folderColor="#303034"
            frontColor="#414145"
            paperColor="#f5f5f5"
            itemColor="#f5f5f5"
            itemTextColor="#18181b"
            labelColor="#f5f5f5"
            width={folderWidth}
            height={folderHeight}
            radius={isMobile ? 18 : 26}
            spread={folderSpread}
            lift={isMobile ? 28 : 34}
            tilt={8}
            flapAngle={34}
            restAngle={16}
            openDuration={360}
            stagger={40}
            bounce={0.3}
          />
          <div className="folder-stage-caption">
            {uploading
              ? "Extracting text and indexing PDF..."
              : dragging
                ? "Release to upload and index PDF"
                : isMobile
                  ? "Tap folder to open · + to upload · Drag a PDF to dustbin"
                  : "Click + to upload · Drag a popped document into the dustbin to delete"}
          </div>
        </div>
      )}

      <button
        ref={trashRef}
        type="button"
        className={`doc-dustbin-target ${shiftedLeft ? "shifted-left" : ""} ${trashHover ? "hot" : ""} ${deletingId ? "busy" : ""}`}
        onClick={() => {
          if (selectedDoc) {
            setConfirmDoc(selectedDoc);
          }
        }}
        title={
          selectedDoc
            ? `Delete ${selectedDoc.filename}`
            : "Drag a document pill here to delete"
        }
        aria-label="Document dustbin"
      >
        <Trash2 size={isMobile ? 38 : 48} strokeWidth={1.75} />
      </button>

      {selectedDoc ? (
        <GlassSurface
          width="100%"
          height="auto"
          borderRadius={16}
          distortionScale={-130}
          displace={0.5}
          blur={11}
          backgroundOpacity={0.36}
          saturation={1.2}
          className="glass-panel selected-doc-inspector"
          style={{ marginTop: 18 }}
        >
          <div className="pill-card pill-card-in-glass">
            <div className="pill-card-left">
              <div className="doc-thumb-tile" aria-hidden="true">
                <FileText size={17} />
                <span className="doc-thumb-tag">PDF</span>
              </div>
              <div className="pill-card-meta">
                <div className="row-primary">{selectedDoc.filename}</div>
                <div className="row-secondary">
                  {selectedDoc.page_count} pages · {selectedDoc.chunk_count} chunks ·{" "}
                  {formatBytes(selectedDoc.file_size)} · Uploaded {formatDate(selectedDoc.created_at)}
                </div>
                {selectedDoc.error_message ? (
                  <div className="doc-error-note">{selectedDoc.error_message}</div>
                ) : null}
              </div>
            </div>

            <div className="pill-card-right">
              <span className={`status-badge ${selectedDoc.processing_status}`}>
                {selectedDoc.processing_status}
              </span>
              {selectedDoc.processing_status === "completed" && onAskDocument ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ padding: "6px 12px", fontSize: 12.5 }}
                  onClick={() => onAskDocument(selectedDoc.id)}
                >
                  <MessageSquare size={13} />
                  Query in chat
                </button>
              ) : null}
              <button
                type="button"
                className="btn btn-danger-ghost"
                onClick={() => setConfirmDoc(selectedDoc)}
                aria-label={`Delete ${selectedDoc.filename}`}
              >
                <Trash2 size={15} />
              </button>
            </div>
          </div>
        </GlassSurface>
      ) : null}

      {confirmDoc ? (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="delete-modal-title">
          <GlassSurface
            width="100%"
            height="auto"
            borderRadius={22}
            distortionScale={-160}
            displace={0.55}
            blur={12}
            backgroundOpacity={0.52}
            saturation={1.2}
            className="glass-panel modal-card"
          >
            <div className="modal-card-body">
              <h3 id="delete-modal-title" style={{ margin: "0 0 8px", fontSize: 16 }}>
                Delete document
              </h3>
              <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13.5, lineHeight: 1.6 }}>
                Are you sure you want to permanently remove{" "}
                <strong style={{ color: "var(--text-primary)" }}>{confirmDoc.filename}</strong>? This
                removes the stored PDF and all {confirmDoc.chunk_count} indexed passages.
              </p>
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn"
                  onClick={() => setConfirmDoc(null)}
                  disabled={Boolean(deletingId)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{
                    backgroundColor: "var(--danger)",
                    borderColor: "var(--danger)",
                    color: "#fff",
                  }}
                  onClick={handleConfirmDelete}
                  disabled={Boolean(deletingId)}
                >
                  {deletingId ? "Deleting..." : "Delete document"}
                </button>
              </div>
            </div>
          </GlassSurface>
        </div>
      ) : null}
    </div>
  );
}
