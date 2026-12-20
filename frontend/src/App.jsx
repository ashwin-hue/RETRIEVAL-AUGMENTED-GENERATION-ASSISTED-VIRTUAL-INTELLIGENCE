import { useCallback, useEffect, useRef, useState } from "react";
import { apiClient, ApiError } from "./api/client";
import { isSupabaseConfigured, supabase } from "./api/supabase";
import { AuthView } from "./components/AuthView";
import { ChatHistoryDrawer } from "./components/ChatHistoryDrawer";
import { ChatView } from "./components/ChatView";
import { DashboardView } from "./components/DashboardView";
import { DocumentsView } from "./components/DocumentsView";
import Ferrofluid from "./components/Ferrofluid";
import Heatwave from "./components/Heatwave";
import OptionWheel from "./components/OptionWheel";
import { ProfileDrawer } from "./components/ProfileDrawer";
import { ProfileMenu } from "./components/ProfileMenu";
import { StatusBanner } from "./components/StatusBanner";
import { NotFoundView, OfflineView } from "./components/SystemStatusPage";
import { VoiceChatView } from "./components/VoiceChatView";
import { VoiceWakeButton } from "./components/VoiceWakeButton";
import { useVoiceWake } from "./hooks/useVoiceWake";
import { pathForTab, resolveRoute } from "./utils/routing";
import { playWakeChime } from "./utils/voiceWake";

const WAKE_STORAGE_KEY = "ragavi_voice_wake";

const NAV_TABS = [
  { id: "dashboard", label: "Overview" },
  { id: "documents", label: "Documents" },
  { id: "chat", label: "AI Chat" },
  { id: "voice", label: "Voice Chat" },
];

export default function App() {
  const [session, setSession] = useState(null);
  const [authReady, setAuthReady] = useState(!isSupabaseConfigured);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [routeInfo, setRouteInfo] = useState(() =>
    resolveRoute(typeof window !== "undefined" ? window.location.pathname : "/")
  );

  const [activeTab, setActiveTab] = useState(() => routeInfo.tab || "dashboard");
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth : 1280
  );
  const isCompactScreen = viewportWidth <= 900;
  const isMediumDesktop = viewportWidth > 900 && viewportWidth <= 1160;

  const [documents, setDocuments] = useState([]);
  const [docsLoading, setDocsLoading] = useState(false);
  const [uploading, setUploading] = useState(false);

  const [conversations, setConversations] = useState([]);
  const [activeConversationId, setActiveConversationId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [selectedDocIds, setSelectedDocIds] = useState([]);
  const [answerScopeMode, setAnswerScopeMode] = useState("strict_rag");
  const [streamStage, setStreamStage] = useState("");
  const [chatHistoryOpen, setChatHistoryOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [voiceWakeEnabled, setVoiceWakeEnabled] = useState(() => {
    try {
      return window.localStorage.getItem(WAKE_STORAGE_KEY) === "true";
    } catch {
      return false;
    }
  });
  const [voiceCallActive, setVoiceCallActive] = useState(true);
  const [wakeSignal, setWakeSignal] = useState({ id: 0, prompt: "" });

  const streamAbortRef = useRef(null);
  const voiceCallRef = useRef(null);
  const voiceAudioRef = useRef({ level: 0, burst: 0, state: "idle" });

  const [banner, setBanner] = useState({ tone: "error", title: "", message: "" });
  const [healthState, setHealthState] = useState({ status: "checking", detail: "" });

  const accessToken = session?.access_token || null;

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const next = resolveRoute(window.location.pathname);
      setRouteInfo(next);
      if (next.tab) {
        if (next.tab !== "voice") {
          voiceAudioRef.current = { level: 0, burst: 0, state: "idle" };
        }
        setActiveTab(next.tab);
      }
    };

    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      setAuthReady(true);
      return undefined;
    }

    supabase.auth.getSession().then(({ data }) => {
      setSession(data?.session || null);
      setAuthReady(true);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession || null);
      if (!nextSession) {
        streamAbortRef.current?.abort();
        setDocuments([]);
        setConversations([]);
        setMessages([]);
        setActiveConversationId(null);
        setChatHistoryOpen(false);
        setProfileOpen(false);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(WAKE_STORAGE_KEY, voiceWakeEnabled ? "true" : "false");
    } catch {
      // ignore storage quota/privacy mode restrictions
    }
  }, [voiceWakeEnabled]);

  const refreshHealth = useCallback(async () => {
    setHealthState({ status: "checking", detail: "Connecting to FastAPI backend..." });
    try {
      const health = await apiClient.checkHealth();
      setHealthState({
        status: health.status === "ok" ? "ok" : "degraded",
        detail: health.status === "ok" ? "" : "Document assistant is starting up.",
      });
    } catch (err) {
      setHealthState({
        status: "offline",
        detail: err.message,
      });
    }
  }, []);

  useEffect(() => {
    refreshHealth();
  }, [refreshHealth]);

  const loadWorkspaceData = useCallback(async () => {
    if (!accessToken) return;
    setDocsLoading(true);
    try {
      const [docsPayload, convsPayload] = await Promise.all([
        apiClient.listDocuments(accessToken),
        apiClient.listConversations(accessToken),
      ]);
      setDocuments(docsPayload.documents || []);
      setConversations(convsPayload.conversations || []);
      setBanner({ tone: "error", title: "", message: "" });
    } catch (err) {
      const isSchemaError =
        err.status === 503 && /database tables|setup_all\.sql/i.test(err.message);
      setBanner({
        tone: isSchemaError || err.code === "BACKEND_UNAVAILABLE" ? "warning" : "error",
        title: isSchemaError
          ? "Database setup required"
          : err.code === "BACKEND_UNAVAILABLE"
            ? "Backend unreachable"
            : "Failed to load workspace",
        message: err.message,
      });
    } finally {
      setDocsLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    if (!accessToken || !isOnline) return;
    loadWorkspaceData();
  }, [accessToken, isOnline, loadWorkspaceData]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      refreshHealth();
    };
    const handleOffline = () => {
      streamAbortRef.current?.abort();
      setIsOnline(false);
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [refreshHealth]);

  async function handleRetryConnection() {
    const browserOnline = typeof navigator === "undefined" ? true : navigator.onLine;
    if (!browserOnline) {
      setIsOnline(false);
      return false;
    }
    setIsOnline(true);
    refreshHealth();
    if (accessToken) loadWorkspaceData();
    return true;
  }

  async function handleUploadFile(file) {
    if (!accessToken) return;
    setUploading(true);
    setBanner({ tone: "error", title: "", message: "" });
    try {
      const createdDoc = await apiClient.uploadDocument(file, accessToken);
      setDocuments((prev) => [createdDoc, ...prev]);
      handleSelectTab("documents");
    } catch (err) {
      setBanner({
        tone: "error",
        title: "Upload failed",
        message: err instanceof ApiError ? err.message : "Could not process uploaded PDF.",
      });
      loadWorkspaceData();
    } finally {
      setUploading(false);
    }
  }

  async function handleDeleteDocument(documentId) {
    if (!accessToken) return;
    try {
      await apiClient.deleteDocument(documentId, accessToken);
      setDocuments((prev) => prev.filter((d) => d.id !== documentId));
      setSelectedDocIds((prev) => prev.filter((id) => id !== documentId));
    } catch (err) {
      setBanner({
        tone: "error",
        title: "Delete failed",
        message: err.message,
      });
    }
  }

  async function handleOpenConversation(conversationId) {
    if (!accessToken) return;
    handleStopStreaming();
    if (activeTab !== "voice") {
      handleSelectTab("chat");
    }
    setActiveConversationId(conversationId);
    setMessagesLoading(true);
    setBanner({ tone: "error", title: "", message: "" });
    try {
      const data = await apiClient.getConversationMessages(conversationId, accessToken);
      setMessages(data.messages || []);
      setSelectedDocIds(data.conversation?.document_ids || []);
    } catch (err) {
      setBanner({
        tone: "error",
        title: "Could not load conversation",
        message: err.message,
      });
    } finally {
      setMessagesLoading(false);
    }
  }

  function handleStopStreaming() {
    if (streamAbortRef.current) {
      streamAbortRef.current.abort();
      streamAbortRef.current = null;
    }
    setSending(false);
    setStreamStage("");
    setMessages((prev) =>
      prev
        .filter((m) => !(m.streaming && !m.content))
        .map((m) => (m.streaming ? { ...m, streaming: false } : m))
    );
  }

  function handleNewChat() {
    handleStopStreaming();
    setActiveConversationId(null);
    setMessages([]);
    if (activeTab !== "voice") {
      handleSelectTab("chat");
    }
  }

  async function handleDeleteConversation(conversationId) {
    if (!accessToken) return;
    const previousConversations = conversations;
    setConversations((prev) => prev.filter((c) => c.id !== conversationId));
    if (activeConversationId === conversationId) {
      setActiveConversationId(null);
      setMessages([]);
    }
    try {
      await apiClient.deleteConversation(conversationId, accessToken);
    } catch (err) {
      setConversations(previousConversations);
      setBanner({ tone: "error", title: "Delete conversation failed", message: err.message });
    }
  }

  async function handleSendMessage(question, { voiceMode = activeTab === "voice" } = {}) {
    if (!accessToken) return;

    if (streamAbortRef.current) {
      streamAbortRef.current.abort();
    }
    const controller = new AbortController();
    streamAbortRef.current = controller;

    const isVoiceTurn = Boolean(voiceMode) || activeTab === "voice";
    const nowStamp = Date.now();
    const tempUserId = `temp-user-${nowStamp}`;
    const tempStreamId = `temp-stream-${nowStamp}`;
    const effectiveAssistantMode = selectedDocIds.length > 0 ? "strict_rag" : answerScopeMode;

    const optimisticUserMsg = {
      id: tempUserId,
      role: "user",
      content: question,
      sources: [],
    };
    const streamingAssistantMsg = {
      id: tempStreamId,
      role: "assistant",
      content: "",
      sources: [],
      streaming: true,
    };

    setMessages((prev) => [...prev, optimisticUserMsg, streamingAssistantMsg]);
    setSending(true);
    setStreamStage("searching_docs");
    setBanner({ tone: "error", title: "", message: "" });

    if (isVoiceTurn) {
      voiceCallRef.current?.beginTurn();
    }

    let accumulatedText = "";

    try {
      const result = await apiClient.streamChat(
        {
          question,
          conversationId: activeConversationId,
          documentIds: selectedDocIds,
          assistantMode: effectiveAssistantMode,
          voiceMode: isVoiceTurn,
        },
        accessToken,
        {
          signal: controller.signal,
          onStatus: (statusEvt) => {
            if (streamAbortRef.current !== controller) return;
            setStreamStage(statusEvt.stage || "");
          },
          onToken: (delta) => {
            if (streamAbortRef.current !== controller || !delta) return;
            accumulatedText += delta;
            setMessages((prev) =>
              prev.map((m) => (m.id === tempStreamId ? { ...m, content: accumulatedText } : m))
            );
            if (isVoiceTurn) {
              voiceCallRef.current?.pushToken(delta);
            }
          },
        }
      );

      if (streamAbortRef.current !== controller) return;

      if (result) {
        setActiveConversationId(result.conversation_id);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === tempStreamId
              ? {
                  id: result.message_id || tempStreamId,
                  role: "assistant",
                  content: result.answer || accumulatedText,
                  sources: result.citations || [],
                  ragStatus: result.status,
                  streaming: false,
                }
              : m
          )
        );
      }

      if (isVoiceTurn) {
        voiceCallRef.current?.endTurn(result?.answer || accumulatedText);
      }

      if (result) {
        const convsPayload = await apiClient.listConversations(accessToken);
        setConversations(convsPayload.conversations || []);
      }
    } catch (err) {
      if (err && err.name === "AbortError") {
        setMessages((prev) =>
          prev
            .filter((m) => !(m.id === tempStreamId && !m.content))
            .map((m) => (m.id === tempStreamId ? { ...m, streaming: false } : m))
        );
        return;
      }
      setMessages((prev) => prev.filter((m) => m.id !== tempUserId && m.id !== tempStreamId));
      setBanner({
        tone: err.code === "RATE_LIMIT" || err.code === "BACKEND_UNAVAILABLE" ? "warning" : "error",
        title: "RAGAVI query failed",
        message: err.message,
      });
      if (isVoiceTurn) {
        voiceCallRef.current?.endTurn();
      }
    } finally {
      if (streamAbortRef.current === controller) {
        streamAbortRef.current = null;
        setSending(false);
        setStreamStage("");
      }
    }
  }

  async function handleSignOut() {
    if (supabase) {
      await supabase.auth.signOut();
    }
  }

  async function handleDeleteProfile() {
    if (!accessToken) return;
    try {
      await apiClient.deleteProfile(accessToken);
      if (supabase) {
        await supabase.auth.signOut();
      }
    } catch (err) {
      setBanner({
        tone: "error",
        title: "Profile deletion failed",
        message: err.message,
      });
    }
  }

  const isVoiceCallActive = activeTab === "voice" && voiceCallActive;
  const wakePaused =
    !isOnline || !routeInfo.isKnown || !authReady || !session || isVoiceCallActive;

  const handleVoiceWakeTrigger = useCallback(
    ({ trailingPrompt = "" } = {}) => {
      playWakeChime();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        try {
          window.speechSynthesis.getVoices();
          if (window.speechSynthesis.paused) {
            window.speechSynthesis.resume();
          }
        } catch {
          // ignore browser speech priming restrictions
        }
      }

      setProfileOpen(false);
      setChatHistoryOpen(false);
      voiceAudioRef.current = { level: 0, burst: 0, state: "listening" };
      setVoiceCallActive(true);
      setWakeSignal((prev) => ({
        id: prev.id + 1,
        prompt: trailingPrompt || "",
      }));

      const nextPath = pathForTab("voice");
      if (typeof window !== "undefined" && window.location.pathname !== nextPath) {
        window.history.pushState({}, "", nextPath);
      }
      setRouteInfo({ isKnown: true, tab: "voice", pathname: nextPath });
      setActiveTab("voice");
    },
    []
  );

  const handleToggleVoiceWake = useCallback(() => {
    if (typeof window !== "undefined") {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) {
        try {
          const ctx = new Ctx();
          if (ctx.state === "suspended") ctx.resume().catch(() => {});
          setTimeout(() => ctx.close().catch(() => {}), 250);
        } catch {
          // ignore audio unlock error
        }
      }
      if ("speechSynthesis" in window) {
        try {
          window.speechSynthesis.getVoices();
        } catch {
          // ignore
        }
      }
    }
    setVoiceWakeEnabled((prev) => !prev);
  }, []);

  const voiceWake = useVoiceWake({
    enabled: voiceWakeEnabled,
    paused: wakePaused,
    allowShortWake: activeTab === "voice" && !voiceCallActive,
    onWake: handleVoiceWakeTrigger,
    onTranscribeAudio: accessToken
      ? (blob) => apiClient.transcribeVoice(blob, accessToken)
      : null,
    onPermissionDenied: () => setVoiceWakeEnabled(false),
  });

  if (!isOnline) {
    return <OfflineView onRetry={handleRetryConnection} />;
  }

  if (!routeInfo.isKnown) {
    return (
      <NotFoundView
        pathname={routeInfo.pathname}
        isAuthenticated={Boolean(session)}
        onGoHome={() => {
          if (typeof window !== "undefined") {
            window.history.pushState({}, "", "/");
          }
          setRouteInfo({ isKnown: true, tab: "dashboard", pathname: "/" });
          setActiveTab("dashboard");
        }}
        onGoBack={() => {
          if (typeof window !== "undefined" && window.history.length > 1) {
            window.history.back();
            return;
          }
          if (typeof window !== "undefined") {
            window.history.pushState({}, "", "/");
          }
          setRouteInfo({ isKnown: true, tab: "dashboard", pathname: "/" });
          setActiveTab("dashboard");
        }}
      />
    );
  }

  if (!authReady) {
    return (
      <div style={{ minHeight: "100dvh", display: "grid", placeItems: "center", color: "var(--text-secondary)" }}>
        Loading workspace...
      </div>
    );
  }

  if (!session) {
    return <AuthView />;
  }

  const activeNavIndex = Math.max(0, NAV_TABS.findIndex((t) => t.id === activeTab));
  const isConversationalTab = activeTab === "chat" || activeTab === "voice";
  const rightDrawerOpen = profileOpen || (activeTab === "chat" && chatHistoryOpen);
  const processedCount = documents.filter((d) => d.processing_status === "completed").length;
  const activeConversation =
    conversations.find((conv) => conv.id === activeConversationId) || null;

  function handleSelectTab(tabId) {
    if (tabId === "voice") {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        try {
          window.speechSynthesis.getVoices();
          if (window.speechSynthesis.paused) {
            window.speechSynthesis.resume();
          }
        } catch {
          // ignore browser speech priming restrictions
        }
      }
    } else {
      voiceAudioRef.current = { level: 0, burst: 0, state: "idle" };
      setVoiceCallActive(false);
      setWakeSignal((prev) => (prev.prompt ? { ...prev, prompt: "" } : prev));
    }
    if (tabId === "chat" && profileOpen) {
      setChatHistoryOpen(false);
    }
    const nextPath = pathForTab(tabId);
    if (typeof window !== "undefined" && window.location.pathname !== nextPath) {
      window.history.pushState({}, "", nextPath);
    }
    setRouteInfo({ isKnown: true, tab: tabId, pathname: nextPath });
    setActiveTab(tabId);
  }

  function handleToggleProfile() {
    setChatHistoryOpen(false);
    setProfileOpen((prev) => !prev);
  }

  function handleToggleHistory() {
    setProfileOpen(false);
    setChatHistoryOpen((prev) => !prev);
  }

  return (
    <div className="app-shell">
      {activeTab === "voice" ? (
        <div className="ferrofluid-backdrop" aria-hidden="true">
          <Ferrofluid
            audioRef={voiceAudioRef}
            colors={["#8eb2ea", "#6e8c3c", "#4a3a9c"]}
            spikeHeight={0.78}
            sharpness={2.2}
            tilt={48}
            mouseInteraction
            clickPulse
            brightness={1.85}
            scale={1.08}
            turbulence={0.95}
            fluidity={0.58}
            speed={0.5}
            magnetism={0.94}
            variation={0}
            flowDirection="down"
            mouseStrength={1}
            mouseRadius={0.22}
            intro
            lightMode={false}
            opacity={0.82}
          />
        </div>
      ) : (
        <div className="heatwave-backdrop" aria-hidden="true">
          <Heatwave
            backgroundColor="#000000"
            source="bottom"
            speed={0.65}
            heat={0.85}
            fill={0.25}
            haze={0.22}
            grain={0.18}
            fade={0.32}
            opacity={0.46}
          />
        </div>
      )}

      {!isCompactScreen ? (
        <div className={`floating-top-actions ${rightDrawerOpen ? "shifted-left" : ""}`}>
          <VoiceWakeButton
            supported={voiceWake.supported}
            enabled={voiceWakeEnabled}
            status={voiceWake.status}
            error={voiceWake.error}
            onToggle={handleToggleVoiceWake}
          />
          <ProfileMenu
            inline
            userEmail={session.user?.email}
            healthState={healthState}
            open={profileOpen}
            onToggle={handleToggleProfile}
          />
        </div>
      ) : null}

      <div className="workspace-stage">
        {!isCompactScreen ? (
          <nav className="wheel-nav-rail" aria-label="Workspace navigation">
            <div className="wheel-nav-stage">
              <OptionWheel
                items={NAV_TABS.map((t) => t.label)}
                defaultSelected={activeNavIndex}
                textColor="#787882"
                activeColor="#ffffff"
                side="left"
                fontSize={isMediumDesktop ? 1.58 : 1.9}
                spacing={isMediumDesktop ? 1.75 : 1.9}
                curve={1}
                tilt={11}
                blur={1.2}
                fade={0.32}
                minOpacity={0.15}
                smoothing={190}
                inset={isMediumDesktop ? 16 : 22}
                loop={false}
                draggable
                onChange={(idx) => {
                  const next = NAV_TABS[idx];
                  if (next) handleSelectTab(next.id);
                }}
              />
            </div>
            <div className="wheel-nav-hint">
              Scroll, drag, or click to switch
            </div>
          </nav>
        ) : (
          <header className="mobile-top-header">
            <nav className="mobile-nav-tabs" aria-label="Workspace navigation">
              {NAV_TABS.map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    className={`mobile-tab-pill ${isActive ? "active" : ""}`}
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => handleSelectTab(tab.id)}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </nav>
            <div className="mobile-top-actions">
              <VoiceWakeButton
                supported={voiceWake.supported}
                enabled={voiceWakeEnabled}
                status={voiceWake.status}
                error={voiceWake.error}
                onToggle={handleToggleVoiceWake}
              />
              <ProfileMenu
                inline
                userEmail={session.user?.email}
                healthState={healthState}
                open={profileOpen}
                onToggle={handleToggleProfile}
              />
            </div>
          </header>
        )}

        <div className="main-wrapper">
          <main className={`main-content ${isConversationalTab ? "chat-mode" : ""} ${activeTab === "voice" ? "voice-mode" : ""}`}>
            <StatusBanner
              tone={banner.tone}
              title={banner.title}
              message={banner.message}
              onRetry={banner.tone === "warning" ? () => { refreshHealth(); loadWorkspaceData(); } : null}
              onDismiss={() => setBanner({ tone: "error", title: "", message: "" })}
            />

            {activeTab === "dashboard" ? (
              <DashboardView
                documents={documents}
                conversations={conversations}
                uploading={uploading}
                onUploadFile={handleUploadFile}
                onNavigate={handleSelectTab}
                onOpenConversation={handleOpenConversation}
                onDeleteConversation={handleDeleteConversation}
              />
            ) : null}

            {activeTab === "documents" ? (
              <DocumentsView
                documents={documents}
                loading={docsLoading}
                uploading={uploading}
                shiftedLeft={profileOpen && !isCompactScreen}
                onUploadFile={handleUploadFile}
                onDeleteDocument={handleDeleteDocument}
                onRefresh={loadWorkspaceData}
                onAskDocument={(docId) => {
                  setSelectedDocIds([docId]);
                  handleSelectTab("chat");
                }}
                onLocalValidationError={(msg) =>
                  setBanner({ tone: "error", title: "Invalid file", message: msg })
                }
              />
            ) : null}

            {activeTab === "chat" ? (
              <ChatView
                documents={documents}
                userId={session.user?.id || session.user?.email || ""}
                conversationTitle={activeConversation?.title || ""}
                conversationsCount={conversations.length}
                historyOpen={chatHistoryOpen}
                onToggleHistory={handleToggleHistory}
                selectedDocIds={selectedDocIds}
                onToggleDocId={(docId) =>
                  setSelectedDocIds((prev) =>
                    prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
                  )
                }
                onClearDocSelection={() => setSelectedDocIds([])}
                assistantMode={answerScopeMode}
                onToggleAssistantMode={() =>
                  setAnswerScopeMode((prev) => (prev === "strict_rag" ? "hybrid" : "strict_rag"))
                }
                messages={messages}
                loadingMessages={messagesLoading}
                sending={sending}
                streamStage={streamStage}
                onSendMessage={handleSendMessage}
                onStopStreaming={handleStopStreaming}
                onNewChat={handleNewChat}
                onFetchSuggestions={({ documentIds, refreshSeed }) =>
                  apiClient.getChatSuggestions({ documentIds, refreshSeed }, accessToken)
                }
                onSynthesizeSpeech={(opts) => apiClient.synthesizeSpeech(opts, accessToken)}
              />
            ) : null}

            {activeTab === "voice" ? (
              <VoiceChatView
                ref={voiceCallRef}
                drawerOpen={rightDrawerOpen && !isCompactScreen}
                isCompactScreen={isCompactScreen}
                wakeEnabled={voiceWakeEnabled}
                wakeSignal={wakeSignal}
                onCallActiveChange={setVoiceCallActive}
                onWakeConsumed={(consumedId) =>
                  setWakeSignal((prev) =>
                    prev.id === consumedId && prev.prompt ? { ...prev, prompt: "" } : prev
                  )
                }
                audioBridgeRef={voiceAudioRef}
                messages={messages}
                loadingMessages={messagesLoading}
                sending={sending}
                streamStage={streamStage}
                onSendMessage={handleSendMessage}
                onStopStreaming={handleStopStreaming}
                onTranscribeAudio={(blob) => apiClient.transcribeVoice(blob, accessToken)}
                onSynthesizeSpeech={(opts) => apiClient.synthesizeSpeech(opts, accessToken)}
              />
            ) : null}
          </main>
        </div>

        {isCompactScreen && rightDrawerOpen ? (
          <div
            className="mobile-drawer-backdrop"
            aria-hidden="true"
            onClick={() => {
              setProfileOpen(false);
              setChatHistoryOpen(false);
            }}
          />
        ) : null}

        <ProfileDrawer
          open={profileOpen}
          userEmail={session.user?.email}
          healthState={healthState}
          documentsCount={documents.length}
          processedCount={processedCount}
          conversationsCount={conversations.length}
          voiceWakeSupported={voiceWake.supported}
          voiceWakeEnabled={voiceWakeEnabled}
          voiceWakeStatus={voiceWake.status}
          voiceWakeError={voiceWake.error}
          onToggleVoiceWake={handleToggleVoiceWake}
          onRefreshHealth={refreshHealth}
          onSignOut={handleSignOut}
          onDeleteProfile={handleDeleteProfile}
          onClose={() => setProfileOpen(false)}
        />

        {activeTab === "chat" ? (
          <ChatHistoryDrawer
            open={chatHistoryOpen}
            conversations={conversations}
            activeConversationId={activeConversationId}
            onSelectConversation={(id) => {
              handleOpenConversation(id);
              if (isCompactScreen) setChatHistoryOpen(false);
            }}
            onDeleteConversation={handleDeleteConversation}
            onNewChat={() => {
              handleNewChat();
              if (isCompactScreen) setChatHistoryOpen(false);
            }}
            onClose={() => setChatHistoryOpen(false)}
          />
        ) : null}
      </div>
    </div>
  );
}
