import GlassSurface from "./GlassSurface";

export function ProfileMenu({
  userEmail,
  healthState,
  open = false,
  shiftedLeft = false,
  inline = false,
  onToggle,
}) {
  const displayEmail = userEmail || "Google account";
  const initial = displayEmail.trim().charAt(0).toUpperCase();
  const dotClass =
    healthState.status === "ok"
      ? "ok"
      : healthState.status === "degraded"
        ? "degraded"
        : "offline";

  return (
    <div
      className={
        inline
          ? "inline-profile-anchor"
          : `floating-profile-anchor ${shiftedLeft ? "shifted-left" : ""}`
      }
    >
      <button
        type="button"
        className={`profile-trigger-btn ${open ? "active" : ""}`}
        onClick={onToggle}
        aria-expanded={open}
        aria-label={open ? "Close profile panel" : "Open profile panel"}
        title={displayEmail}
      >
        <GlassSurface
          width={40}
          height={40}
          borderRadius={20}
          distortionScale={-140}
          displace={0.5}
          blur={11}
          backgroundOpacity={open ? 0.45 : 0.34}
          saturation={1.2}
          className="profile-trigger-glass"
        >
          <span className="profile-trigger-avatar">{initial}</span>
        </GlassSurface>
        <span className={`status-dot profile-trigger-dot ${dotClass}`} aria-hidden="true" />
      </button>
    </div>
  );
}
