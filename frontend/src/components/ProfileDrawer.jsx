import { useEffect, useState } from "react";
import { AudioLines, LogOut, RefreshCw, ShieldCheck, Trash2, User, X } from "lucide-react";
import GlassSurface from "./GlassSurface";

export function ProfileDrawer({
  open,
  userEmail,
  healthState,
  documentsCount = 0,
  processedCount = 0,
  conversationsCount = 0,
  voiceWakeSupported = true,
  voiceWakeEnabled = false,
  voiceWakeStatus = "off",
  voiceWakeError = "",
  onToggleVoiceWake,
  onRefreshHealth,
  onSignOut,
  onDeleteProfile,
  onClose,
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const displayEmail = userEmail || "Google account";
  const initial = displayEmail.trim().charAt(0).toUpperCase();
  const dotClass =
    healthState.status === "ok"
      ? "ok"
      : healthState.status === "degraded"
        ? "degraded"
        : "offline";
  const healthLabel =
    healthState.status === "ok"
      ? "Backend online"
      : healthState.status === "checking"
        ? "Waking backend..."
        : healthState.status === "degraded"
          ? "Backend degraded"
          : "Backend offline";

  useEffect(() => {
    if (!open) {
      setConfirmDelete(false);
      return undefined;
    }
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        if (confirmDelete) {
          setConfirmDelete(false);
        } else {
          onClose();
        }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, confirmDelete, onClose]);

  async function handleConfirmDelete() {
    setDeleting(true);
    try {
      await onDeleteProfile();
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <aside
      className={`chat-history-drawer profile-drawer ${open ? "open" : ""}`}
      aria-label="Account profile"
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
                <User size={15} />
                <span style={{ fontWeight: 600, fontSize: 14 }}>Profile</span>
                <span
                  className="nav-badge"
                  style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
                >
                  <span className={`status-dot ${dotClass}`} />
                  {healthState.status === "ok" ? "online" : healthState.status}
                </span>
              </div>
              <button
                type="button"
                className="btn-icon-ghost"
                onClick={onClose}
                aria-label="Close profile"
                tabIndex={open ? 0 : -1}
              >
                <X size={15} />
              </button>
            </div>

            <div className="chat-history-drawer-body profile-drawer-body">
              <div className="profile-identity-card">
                <div className="profile-identity-avatar">{initial}</div>
                <div className="profile-identity-meta">
                  <div className="profile-identity-email" title={displayEmail}>
                    {displayEmail}
                  </div>
                  <div className="profile-identity-provider">
                    <ShieldCheck size={12} />
                    <span>Signed in with Google</span>
                  </div>
                </div>
              </div>

              <div className="profile-stats-row">
                <div className="profile-stat-card">
                  <div className="profile-stat-label">Documents</div>
                  <div className="profile-stat-value">{documentsCount}</div>
                  <div className="profile-stat-sub">{processedCount} indexed</div>
                </div>
                <div className="profile-stat-card">
                  <div className="profile-stat-label">Chats</div>
                  <div className="profile-stat-value">{conversationsCount}</div>
                  <div className="profile-stat-sub">Persisted</div>
                </div>
              </div>

              <div className="profile-status-card">
                <div className="profile-status-top">
                  <div className="profile-status-heading">
                    <span className={`status-dot ${dotClass}`} />
                    <span>{healthLabel}</span>
                  </div>
                  {onRefreshHealth ? (
                    <button
                      type="button"
                      className="btn-icon-ghost"
                      onClick={onRefreshHealth}
                      title="Refresh backend status"
                      aria-label="Refresh backend status"
                      tabIndex={open ? 0 : -1}
                    >
                      <RefreshCw size={13} />
                    </button>
                  ) : null}
                </div>
                {healthState.detail ? (
                  <div className="profile-status-detail">{healthState.detail}</div>
                ) : null}
              </div>

              <div className="profile-status-card">
                <div className="profile-status-top">
                  <div className="profile-status-heading">
                    <AudioLines size={14} style={{ color: "var(--text-secondary)" }} />
                    <span>Voice wake (&ldquo;Hey RAGAVI&rdquo;)</span>
                  </div>
                  <button
                    type="button"
                    className={`wake-drawer-toggle ${voiceWakeEnabled ? "active" : ""}`}
                    onClick={onToggleVoiceWake}
                    disabled={!voiceWakeSupported}
                    aria-pressed={voiceWakeEnabled}
                    tabIndex={open ? 0 : -1}
                  >
                    {voiceWakeEnabled ? "On" : "Off"}
                  </button>
                </div>
                <div className="profile-status-detail" style={{ fontFamily: "var(--font-sans)" }}>
                  {!voiceWakeSupported
                    ? "Speech recognition is unavailable in this browser (use Chrome, Edge, or Safari)."
                    : voiceWakeError
                      ? voiceWakeError
                      : voiceWakeEnabled
                        ? voiceWakeStatus === "paused"
                          ? "Standby while Voice Chat call is active."
                          : 'Listening — say "Hey RAGAVI" or "Open voice chat" from any tab.'
                        : 'Enable hands-free wake to launch Voice Chat with "Hey RAGAVI".'}
                </div>
              </div>

              <div className="profile-actions-footer">
                {!confirmDelete ? (
                  <>
                    <button
                      type="button"
                      className="profile-drawer-action"
                      onClick={onSignOut}
                      tabIndex={open ? 0 : -1}
                    >
                      <LogOut size={15} />
                      <span>Sign out</span>
                    </button>

                    <button
                      type="button"
                      className="profile-drawer-action danger"
                      onClick={() => setConfirmDelete(true)}
                      tabIndex={open ? 0 : -1}
                    >
                      <Trash2 size={15} />
                      <span>Delete profile</span>
                    </button>
                  </>
                ) : (
                  <div
                    className="profile-confirm-box"
                    role="alertdialog"
                    aria-labelledby="delete-profile-title"
                  >
                    <div id="delete-profile-title" className="profile-confirm-title">
                      Delete profile permanently?
                    </div>
                    <p className="profile-confirm-copy">
                      Removes all uploaded PDFs, indexed data, and chat threads for{" "}
                      <strong>{displayEmail}</strong>.
                    </p>
                    <div className="profile-confirm-actions">
                      <button
                        type="button"
                        className="btn"
                        style={{ flex: 1, padding: "7px 10px", fontSize: 12.5 }}
                        onClick={() => setConfirmDelete(false)}
                        disabled={deleting}
                        tabIndex={open ? 0 : -1}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="btn"
                        style={{
                          flex: 1,
                          padding: "7px 10px",
                          fontSize: 12.5,
                          backgroundColor: "var(--danger)",
                          borderColor: "var(--danger)",
                          color: "#fff",
                        }}
                        onClick={handleConfirmDelete}
                        disabled={deleting}
                        tabIndex={open ? 0 : -1}
                      >
                        {deleting ? "Deleting..." : "Confirm"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </GlassSurface>
      </div>
    </aside>
  );
}
