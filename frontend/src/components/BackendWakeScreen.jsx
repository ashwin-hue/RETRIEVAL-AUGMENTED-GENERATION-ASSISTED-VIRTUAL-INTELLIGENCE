import { RefreshCw, ArrowRight } from "lucide-react";
import GlassSurface from "./GlassSurface";
import Heatwave from "./Heatwave";

function formatElapsed(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function resolveWakeCopy(mode, elapsedSeconds) {
  if (mode === "boot") {
    return {
      eyebrow: "SESSION · INITIALIZING",
      title: "Loading workspace",
      description: "Verifying your Google session and workspace state.",
      progress: 16,
    };
  }

  if (mode === "syncing") {
    return {
      eyebrow: "CLOUD ENGINE · READY",
      title: "Syncing your workspace",
      description: "Server is awake. Loading your uploaded PDFs and recent chats...",
      progress: 96,
    };
  }

  if (mode === "timeout") {
    return {
      eyebrow: "CLOUD ENGINE · TAKING LONGER THAN USUAL",
      title: "Server is still waking up",
      description:
        "Render's free instance can occasionally take over a minute to finish booting. You can retry the wake check or enter the workspace in the background.",
      progress: 92,
    };
  }

  if (elapsedSeconds < 5) {
    return {
      eyebrow: "CLOUD ENGINE · CONNECTING",
      title: "Connecting to RAGAVI",
      description: "Checking backend server readiness...",
      progress: Math.max(10, Math.round(92 * (1 - Math.exp(-elapsedSeconds / 24)))),
    };
  }

  if (elapsedSeconds < 22) {
    return {
      eyebrow: "CLOUD ENGINE · COLD START",
      title: "Waking backend server",
      description:
        "The free cloud server spins down when idle and usually takes around 50 seconds to wake back up.",
      progress: Math.round(92 * (1 - Math.exp(-elapsedSeconds / 24))),
    };
  }

  if (elapsedSeconds < 45) {
    return {
      eyebrow: "CLOUD ENGINE · WARMING RUNTIME",
      title: "Starting AI & vector services",
      description:
        "Initializing FastAPI, ONNX 384-d embeddings, and Supabase pgvector retrieval...",
      progress: Math.round(92 * (1 - Math.exp(-elapsedSeconds / 24))),
    };
  }

  return {
    eyebrow: "CLOUD ENGINE · FINALIZING",
    title: "Almost ready",
    description: "Waiting for the server health check to finish booting...",
    progress: Math.min(93, Math.round(92 * (1 - Math.exp(-elapsedSeconds / 24)))),
  };
}

export function BackendWakeScreen({
  mode = "waking",
  elapsedSeconds = 0,
  attempt = 1,
  errorDetail = "",
  onRetry,
  onContinueAnyway,
}) {
  const copy = resolveWakeCopy(mode, elapsedSeconds);
  const showTimeoutActions = mode === "timeout";
  const showContinueEarly = mode === "waking" && elapsedSeconds >= 18;

  return (
    <div className="app-shell">
      <div className="heatwave-backdrop" aria-hidden="true">
        <Heatwave
          backgroundColor="#000000"
          source="bottom"
          speed={0.55}
          heat={0.82}
          fill={0.25}
          haze={0.22}
          grain={0.18}
          fade={0.32}
          opacity={0.44}
        />
      </div>

      <main className="system-status-shell" aria-live="polite" aria-busy={mode !== "timeout"}>
        <GlassSurface
          width="100%"
          height="auto"
          borderRadius={22}
          distortionScale={-140}
          displace={0.5}
          blur={12}
          backgroundOpacity={0.36}
          saturation={1.15}
          className="glass-panel wake-screen-card"
        >
          <div className="wake-card-inner">
            <div className={`wake-orbit ${mode === "timeout" ? "paused" : ""}`} aria-hidden="true">
              <span className="wake-orbit-ring" />
              <span className="wake-orbit-core" />
            </div>

            <span className="system-status-code">{copy.eyebrow}</span>
            <h1 className="wake-title">{copy.title}</h1>
            <p className="system-status-desc">{copy.description}</p>

            <div className="wake-progress-block">
              <div
                className="wake-progress-track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={copy.progress}
              >
                <div
                  className={`wake-progress-fill ${mode === "timeout" ? "timeout" : ""}`}
                  style={{ width: `${copy.progress}%` }}
                />
              </div>

              {mode !== "boot" ? (
                <div className="wake-meta-row mono">
                  <span>Elapsed {formatElapsed(elapsedSeconds)}</span>
                  <span>
                    {mode === "syncing"
                      ? "Connected"
                      : `Attempt ${Math.max(1, attempt)}`}
                  </span>
                </div>
              ) : null}
            </div>

            {showTimeoutActions && errorDetail ? (
              <p className="wake-error-detail">{errorDetail}</p>
            ) : null}

            {showTimeoutActions ? (
              <div className="system-status-actions wake-actions">
                <button type="button" className="btn btn-primary" onClick={onRetry}>
                  <RefreshCw size={15} />
                  Retry connection
                </button>
                {onContinueAnyway ? (
                  <button type="button" className="btn" onClick={onContinueAnyway}>
                    Continue anyway
                    <ArrowRight size={15} />
                  </button>
                ) : null}
              </div>
            ) : showContinueEarly && onContinueAnyway ? (
              <div className="system-status-actions wake-actions">
                <button type="button" className="btn" onClick={onContinueAnyway}>
                  Enter workspace while waiting
                </button>
              </div>
            ) : null}
          </div>
        </GlassSurface>
      </main>
    </div>
  );
}
