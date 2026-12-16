import { useState } from "react";
import { ArrowLeft, Compass, Home, RefreshCw, WifiOff } from "lucide-react";
import GlassSurface from "./GlassSurface";
import Heatwave from "./Heatwave";

function SystemStatusPage({
  code,
  title,
  description,
  icon,
  pathname = "",
  statusNote = "",
  primaryAction,
  secondaryAction = null,
}) {
  return (
    <div className="app-shell">
      <div className="heatwave-backdrop" aria-hidden="true">
        <Heatwave
          backgroundColor="#000000"
          source="bottom"
          speed={0.55}
          heat={0.8}
          fill={0.25}
          haze={0.22}
          grain={0.18}
          fade={0.32}
          opacity={0.44}
        />
      </div>

      <main className="system-status-shell">
        <GlassSurface
          width="100%"
          height="auto"
          borderRadius={22}
          distortionScale={-140}
          displace={0.5}
          blur={12}
          backgroundOpacity={0.34}
          saturation={1.15}
          className="glass-panel system-status-card"
        >
          <div className="system-status-inner">
            <div className="system-status-icon" aria-hidden="true">
              {icon}
            </div>

            <span className="system-status-code">{code}</span>
            <h1 className="system-status-title">{title}</h1>

            {pathname ? <code className="system-status-path">{pathname}</code> : null}

            <p className="system-status-desc">{description}</p>

            {statusNote ? (
              <p className="system-status-note" role="status">
                {statusNote}
              </p>
            ) : null}

            <div className="system-status-actions">
              {primaryAction}
              {secondaryAction}
            </div>
          </div>
        </GlassSurface>
      </main>
    </div>
  );
}

export function NotFoundView({ pathname, isAuthenticated, onGoHome, onGoBack }) {
  return (
    <SystemStatusPage
      code="404 · PAGE NOT FOUND"
      title="Page not found"
      pathname={pathname}
      description="The route you requested does not exist in RAGAVI. Return to the workspace or go back to the previous page."
      icon={<Compass size={24} />}
      primaryAction={
        <button type="button" className="btn btn-primary" onClick={onGoHome}>
          <Home size={15} />
          {isAuthenticated ? "Back to Overview" : "Back to Home"}
        </button>
      }
      secondaryAction={
        <button type="button" className="btn btn-ghost" onClick={onGoBack}>
          <ArrowLeft size={15} />
          Go back
        </button>
      }
    />
  );
}

export function OfflineView({ onRetry }) {
  const [checking, setChecking] = useState(false);
  const [retryFeedback, setRetryFeedback] = useState("");

  async function handleRetry() {
    setChecking(true);
    setRetryFeedback("");
    const recovered = await onRetry?.();
    if (!recovered) {
      setRetryFeedback("Still offline — check your Wi-Fi or mobile connection and try again.");
    }
    setChecking(false);
  }

  return (
    <SystemStatusPage
      code="OFFLINE · NO INTERNET"
      title="No internet connection"
      description="RAGAVI requires an active internet connection to sign in with Google, access your documents, and stream answers."
      statusNote={retryFeedback}
      icon={<WifiOff size={24} />}
      primaryAction={
        <button
          type="button"
          className="btn btn-primary"
          onClick={handleRetry}
          disabled={checking}
        >
          <RefreshCw size={15} className={checking ? "spin" : ""} />
          {checking ? "Checking connection..." : "Retry connection"}
        </button>
      }
    />
  );
}
