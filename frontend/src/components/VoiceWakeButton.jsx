import { AudioLines, MicOff } from "lucide-react";
import GlassSurface from "./GlassSurface";

export function VoiceWakeButton({
  supported = true,
  enabled = false,
  status = "off",
  error = "",
  onToggle,
}) {
  if (!supported) {
    return null;
  }

  const isListening = enabled && status === "listening";
  const isPaused = enabled && status === "paused";
  const isTriggered = status === "triggered";
  const isBlocked = status === "blocked";

  const title = isBlocked
    ? error || "Microphone permission needed for voice wake"
    : !enabled
      ? 'Enable hands-free wake ("Hey RAGAVI")'
      : isListening
        ? 'Listening for "Hey RAGAVI" — click to turn off'
        : isPaused
          ? 'Voice wake standby during active call — click to turn off'
          : 'Voice wake ("Hey RAGAVI")';

  const dotClass = isListening || isTriggered ? "ok" : isPaused ? "degraded" : "offline";

  return (
    <button
      type="button"
      className={`profile-trigger-btn wake-trigger-btn ${enabled ? "active" : ""} ${isListening ? "listening" : ""} ${isTriggered ? "triggered" : ""}`}
      onClick={onToggle}
      aria-pressed={enabled}
      aria-label={title}
      title={title}
    >
      <GlassSurface
        width={40}
        height={40}
        borderRadius={20}
        distortionScale={-140}
        displace={0.5}
        blur={11}
        backgroundOpacity={enabled ? 0.45 : 0.34}
        saturation={1.2}
        className="profile-trigger-glass"
      >
        <span className="wake-trigger-icon">
          {isBlocked ? <MicOff size={15} /> : <AudioLines size={16} />}
        </span>
      </GlassSurface>
      {enabled || isBlocked ? (
        <span
          className={`status-dot profile-trigger-dot ${dotClass} ${isListening ? "pulse" : ""}`}
          aria-hidden="true"
        />
      ) : null}
    </button>
  );
}
