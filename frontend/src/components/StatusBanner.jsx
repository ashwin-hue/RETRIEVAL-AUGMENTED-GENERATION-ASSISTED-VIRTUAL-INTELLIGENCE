import { AlertTriangle, RefreshCw, X } from "lucide-react";
import GlassSurface from "./GlassSurface";

export function StatusBanner({ tone = "error", title, message, onRetry, onDismiss }) {
  if (!message) return null;

  return (
    <GlassSurface
      width="100%"
      height="auto"
      borderRadius={16}
      distortionScale={-120}
      displace={0.45}
      blur={11}
      backgroundOpacity={0.36}
      saturation={1.2}
      className={`glass-panel status-banner ${tone}`}
      role="alert"
    >
      <div className="status-banner-inner">
        <div className="status-banner-body">
          <AlertTriangle size={16} style={{ marginTop: 2, flexShrink: 0 }} />
          <div>
            {title ? <strong style={{ display: "block", marginBottom: 2 }}>{title}</strong> : null}
            <span>{message}</span>
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
          {onRetry ? (
            <button type="button" className="btn" onClick={onRetry} style={{ padding: "4px 10px", fontSize: 12 }}>
              <RefreshCw size={13} />
              Retry
            </button>
          ) : null}
          {onDismiss ? (
            <button
              type="button"
              className="btn-icon-ghost"
              onClick={onDismiss}
              aria-label="Dismiss notification"
            >
              <X size={15} />
            </button>
          ) : null}
        </div>
      </div>
    </GlassSurface>
  );
}
