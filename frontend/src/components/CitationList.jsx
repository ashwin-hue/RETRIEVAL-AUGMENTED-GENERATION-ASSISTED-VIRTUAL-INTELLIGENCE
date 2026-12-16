import { useState } from "react";
import { BookOpen, ChevronDown, ChevronUp } from "lucide-react";
import GlassSurface from "./GlassSurface";

export function CitationList({ citations }) {
  const [activeIdx, setActiveIdx] = useState(null);

  if (!citations || citations.length === 0) {
    return null;
  }

  const activeCitation = activeIdx !== null ? citations[activeIdx] : null;

  return (
    <div className="citations-box">
      <div className="citations-header">Sources referenced</div>
      <div className="citations-pills">
        {citations.map((cite, idx) => {
          const isActive = activeIdx === idx;
          return (
            <button
              key={`${cite.document_id}-${cite.page_number}-${idx}`}
              type="button"
              className={`citation-pill ${isActive ? "active" : ""}`}
              onClick={() => setActiveIdx(isActive ? null : idx)}
              aria-expanded={isActive}
            >
              <BookOpen size={13} style={{ color: "var(--text-secondary)" }} />
              <span>{cite.filename}</span>
              <span className="mono" style={{ color: "var(--text-primary)" }}>
                p. {cite.page_number}
              </span>
              <span className="mono" style={{ color: "var(--text-muted)" }}>
                {Math.round((cite.similarity || 0) * 100)}%
              </span>
              {isActive ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
          );
        })}
      </div>
      {activeCitation ? (
        <GlassSurface
          width="100%"
          height="auto"
          borderRadius={14}
          distortionScale={-110}
          displace={0.4}
          blur={11}
          backgroundOpacity={0.32}
          saturation={1.15}
          className="glass-panel citation-excerpt-panel"
        >
          <div className="citation-excerpt-inner">
            <div style={{ marginBottom: 4, color: "var(--text-primary)", fontWeight: 500 }}>
              {activeCitation.filename} — Page {activeCitation.page_number}
            </div>
            <div>&ldquo;{activeCitation.excerpt}&rdquo;</div>
          </div>
        </GlassSurface>
      ) : null}
    </div>
  );
}
