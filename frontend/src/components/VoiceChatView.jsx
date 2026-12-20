import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import {
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  SendHorizontal,
  Square,
  Volume2,
  VolumeX,
} from "lucide-react";
import { CitationList } from "./CitationList";
import GlassSurface from "./GlassSurface";
import { formatReadableText } from "../utils/formatText";
import { createSpeechPlayer } from "../utils/speechPlayer";
import {
  DEFAULT_NEURAL_VOICE,
  extractSpeakableSegments,
  getSpeechRecognitionClass,
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
  stripForSpeech,
} from "../utils/voice";

export const VoiceChatView = forwardRef(function VoiceChatView(
  {
    drawerOpen = false,
    isCompactScreen = false,
    wakeEnabled = false,
    wakeSignal = null,
    onCallActiveChange,
    onWakeConsumed,
    audioBridgeRef,
    messages,
    loadingMessages = false,
    sending,
    streamStage = "",
    onSendMessage,
    onStopStreaming,
    onTranscribeAudio,
    onSynthesizeSpeech,
  },
  ref
) {
  const sttSupported = isSpeechRecognitionSupported();
  const ttsSupported = isSpeechSynthesisSupported();
  const ttsAvailable = ttsSupported || Boolean(onSynthesizeSpeech) || typeof Audio !== "undefined";

  const [callActive, setCallActive] = useState(true);
  const [muted, setMuted] = useState(false);
  const [ttsMuted, setTtsMuted] = useState(false);
  const [speechRate, setSpeechRate] = useState(1.05);
  const [vcState, setVcState] = useState("listening");
  const [sttEngine, setSttEngine] = useState(() => (sttSupported ? "native" : "whisper"));
  const [interimText, setInterimText] = useState("");
  const [hearingVoice, setHearingVoice] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [micPermissionNeeded, setMicPermissionNeeded] = useState(false);
  const [audioSuspended, setAudioSuspended] = useState(false);
  const [ttsBlocked, setTtsBlocked] = useState(false);
  const [noMicHardware, setNoMicHardware] = useState(false);
  const [typedFallback, setTypedFallback] = useState("");
  const [voiceError, setVoiceError] = useState("");
  const [captionUi, setCaptionUi] = useState({ stage: "done", text: "" });

  const handledWakeIdRef = useRef(0);
  const captionTimerRef = useRef(0);
  const captionMetaRef = useRef({
    stage: "done", // "buffering" | "speaking" | "done"
    committedText: "",
    activeText: "",
    activeWords: [],
    startAt: 0,
    durationMs: 0,
    charEnd: 0,
  });

  const recognitionRef = useRef(null);
  const restartTimerRef = useRef(0);
  const nativeAbortCountRef = useRef(0);
  const nativeSawSpeechAtRef = useRef(0);
  const nativeHadResultRef = useRef(false);

  const mediaStreamRef = useRef(null);
  const audioCtxRef = useRef(null);
  const analyserRef = useRef(null);
  const animRafRef = useRef(0);

  // MediaRecorder VAD refs for Groq Whisper transcription mode
  const vadRecorderRef = useRef(null);
  const vadChunksRef = useRef([]);
  const vadDiscardRef = useRef(false);
  const vadStartAtRef = useRef(0);
  const vadLastVoiceAtRef = useRef(0);
  const vadSpeechFramesRef = useRef(0);
  const vadPeakRmsRef = useRef(0);

  // Audio telemetry + shared neural speech player refs
  const ttsPlayerRef = useRef(null);
  const speakBurstRef = useRef(0);
  const lastBoundaryAtRef = useRef(0);
  const interimPulseRef = useRef(0);
  const smoothedAmpRef = useRef(0.05);
  const tokenBufferRef = useRef("");
  const hadSpokenThisTurnRef = useRef(false);
  const streamFinishedRef = useRef(true);

  // Stable refs so async callbacks and re-renders never tear down recognition
  const callActiveRef = useRef(callActive);
  const mutedRef = useRef(muted);
  const ttsMutedRef = useRef(ttsMuted);
  const rateRef = useRef(speechRate);
  const sendingRef = useRef(sending);
  const vcStateRef = useRef(vcState);
  const sttEngineRef = useRef(sttEngine);
  const transcribingRef = useRef(transcribing);
  const onSendMessageRef = useRef(onSendMessage);
  const onStopStreamingRef = useRef(onStopStreaming);
  const onTranscribeAudioRef = useRef(onTranscribeAudio);
  const onSynthesizeSpeechRef = useRef(onSynthesizeSpeech);

  callActiveRef.current = callActive;
  mutedRef.current = muted;
  ttsMutedRef.current = ttsMuted;
  rateRef.current = speechRate;
  sendingRef.current = sending;
  vcStateRef.current = vcState;
  sttEngineRef.current = sttEngine;
  transcribingRef.current = transcribing;
  onSendMessageRef.current = onSendMessage;
  onStopStreamingRef.current = onStopStreaming;
  onTranscribeAudioRef.current = onTranscribeAudio;
  onSynthesizeSpeechRef.current = onSynthesizeSpeech;

  const lastUserMsg = [...messages].reverse().find((m) => m.role === "user") || null;
  const lastAssistantMsg = [...messages].reverse().find((m) => m.role === "assistant") || null;

  const unlockBrowserAudio = useCallback(() => {
    if (audioCtxRef.current?.state === "suspended") {
      audioCtxRef.current
        .resume()
        .then(() => setAudioSuspended(false))
        .catch(() => {});
    }
    ttsPlayerRef.current?.unlock();
    if (ttsSupported) {
      try {
        window.speechSynthesis.getVoices();
        if (window.speechSynthesis.paused) {
          window.speechSynthesis.resume();
        }
      } catch {
        // ignore
      }
    }
  }, [ttsSupported]);

  const stopVadRecorder = useCallback((discard = true) => {
    const recorder = vadRecorderRef.current;
    if (!recorder) return;
    vadDiscardRef.current = discard;
    if (recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        vadRecorderRef.current = null;
      }
    } else {
      vadRecorderRef.current = null;
    }
    setHearingVoice(false);
  }, []);

  const releaseMicAnalyser = useCallback(() => {
    stopVadRecorder(true);
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
    setAudioSuspended(false);
  }, [stopVadRecorder]);

  const stopRecognition = useCallback(() => {
    clearTimeout(restartTimerRef.current);
    restartTimerRef.current = 0;
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onstart = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        // ignore if already stopped
      }
    }
  }, []);

  const stopCaptionTicker = useCallback(() => {
    if (captionTimerRef.current) {
      clearInterval(captionTimerRef.current);
      captionTimerRef.current = 0;
    }
  }, []);

  const finishCaptions = useCallback(() => {
    stopCaptionTicker();
    captionMetaRef.current = {
      stage: "done",
      committedText: "",
      activeText: "",
      activeWords: [],
      startAt: 0,
      durationMs: 0,
      charEnd: 0,
    };
    setCaptionUi({ stage: "done", text: "" });
  }, [stopCaptionTicker]);

  const computeCaptionSnapshot = useCallback(() => {
    const meta = captionMetaRef.current;
    if (meta.stage !== "speaking") return meta.committedText;

    let partial = "";
    if (meta.charEnd > 0 && meta.activeText) {
      const idx = Math.min(meta.activeText.length, meta.charEnd);
      const nextSpace = meta.activeText.indexOf(" ", idx);
      partial = (nextSpace === -1 ? meta.activeText : meta.activeText.slice(0, nextSpace)).trim();
    } else if (meta.activeWords.length > 0) {
      const elapsed = Math.max(0, performance.now() - meta.startAt);
      const dur = Math.max(350, meta.durationMs || 1200);
      const progress = Math.min(1, Math.max(0.06, elapsed / dur));
      const wordCount = Math.max(1, Math.ceil(meta.activeWords.length * progress));
      partial = meta.activeWords.slice(0, wordCount).join(" ");
    }

    if (!meta.committedText) return partial;
    if (!partial) return meta.committedText;
    return `${meta.committedText} ${partial}`;
  }, []);

  const startCaptionTicker = useCallback(() => {
    stopCaptionTicker();
    setCaptionUi({ stage: "speaking", text: computeCaptionSnapshot() });
    captionTimerRef.current = setInterval(() => {
      const meta = captionMetaRef.current;
      if (meta.stage !== "speaking") {
        stopCaptionTicker();
        return;
      }
      setCaptionUi({ stage: "speaking", text: computeCaptionSnapshot() });
    }, 36);
  }, [computeCaptionSnapshot, stopCaptionTicker]);

  const stopSpeechQueue = useCallback(() => {
    tokenBufferRef.current = "";
    speakBurstRef.current = 0;
    ttsPlayerRef.current?.stop();
    finishCaptions();
  }, [finishCaptions]);

  const startRecognition = useCallback(() => {
    const speakingNow = ttsPlayerRef.current?.isSpeaking() ?? false;
    if (
      !callActiveRef.current ||
      mutedRef.current ||
      sttEngineRef.current !== "native" ||
      !sttSupported ||
      speakingNow ||
      sendingRef.current ||
      transcribingRef.current
    ) {
      return;
    }
    if (recognitionRef.current) return;

    const RecClass = getSpeechRecognitionClass();
    if (!RecClass) {
      setSttEngine("whisper");
      return;
    }

    const rec = new RecClass();
    rec.lang = "en-US";
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      const speakingNow = ttsPlayerRef.current?.isSpeaking() ?? false;
      if (
        callActiveRef.current &&
        !mutedRef.current &&
        !speakingNow &&
        !sendingRef.current
      ) {
        setMicPermissionNeeded(false);
        setVcState("listening");
        setVoiceError("");
      }
    };

    rec.onresult = (event) => {
      nativeHadResultRef.current = true;
      nativeAbortCountRef.current = 0;
      nativeSawSpeechAtRef.current = 0;

      let interim = "";
      let finalTranscript = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const piece = event.results[i][0]?.transcript || "";
        if (event.results[i].isFinal) {
          finalTranscript += piece;
        } else {
          interim += piece;
        }
      }

      if (interim) {
        setInterimText(interim.trim());
        interimPulseRef.current = 0.72;
      }

      const cleaned = finalTranscript.trim();
      if (cleaned) {
        setInterimText("");
        stopRecognition();
        setVcState("thinking");
        streamFinishedRef.current = false;
        hadSpokenThisTurnRef.current = false;
        tokenBufferRef.current = "";
        onSendMessageRef.current?.(cleaned, { voiceMode: true });
      }
    };

    rec.onerror = (event) => {
      recognitionRef.current = null;
      if (event.error === "not-allowed") {
        setMicPermissionNeeded(true);
        setVoiceError("Allow microphone access so RAGAVI can hear you.");
        setMuted(true);
        setVcState("muted");
        return;
      }
      if (event.error === "aborted") {
        nativeAbortCountRef.current += 1;
        if (nativeAbortCountRef.current >= 2) {
          // Concurrent audio lock or browser abort -> switch seamlessly to Whisper VAD
          setSttEngine("whisper");
          return;
        }
      }
      if (
        event.error === "network" ||
        event.error === "service-not-allowed" ||
        event.error === "language-not-supported" ||
        event.error === "audio-capture"
      ) {
        setVoiceError("");
        setSttEngine("whisper");
        return;
      }
      if (event.error === "no-speech" || event.error === "aborted") {
        const speakingNow = ttsPlayerRef.current?.isSpeaking() ?? false;
        if (
          callActiveRef.current &&
          !mutedRef.current &&
          !sendingRef.current &&
          !speakingNow &&
          sttEngineRef.current === "native"
        ) {
          clearTimeout(restartTimerRef.current);
          restartTimerRef.current = setTimeout(() => startRecognition(), 220);
        }
        return;
      }
      setVoiceError(`Voice input note: ${event.error}`);
    };

    rec.onend = () => {
      recognitionRef.current = null;
      const speakingNow = ttsPlayerRef.current?.isSpeaking() ?? false;
      if (
        callActiveRef.current &&
        !mutedRef.current &&
        !sendingRef.current &&
        !speakingNow &&
        sttEngineRef.current === "native"
      ) {
        clearTimeout(restartTimerRef.current);
        restartTimerRef.current = setTimeout(() => startRecognition(), 180);
      } else if (!callActiveRef.current) {
        setVcState("idle");
      } else if (mutedRef.current) {
        setVcState("muted");
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      recognitionRef.current = null;
    }
  }, [stopRecognition, sttSupported]);

  const resumeListeningAfterTurn = useCallback(() => {
    if (!callActiveRef.current) {
      setVcState("idle");
      return;
    }
    if (mutedRef.current) {
      setVcState("muted");
      return;
    }
    setVcState("listening");
    if (sttEngineRef.current === "native" && sttSupported) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = setTimeout(() => startRecognition(), 180);
    }
  }, [startRecognition, sttSupported]);

  const getTtsPlayer = useCallback(() => {
    if (!ttsPlayerRef.current) {
      const player = createSpeechPlayer({
        getSynthesizeSpeech: () => onSynthesizeSpeechRef.current,
        getRate: () => rateRef.current,
        getVoice: () => DEFAULT_NEURAL_VOICE,
        onBeforePlay: () => {
          stopRecognition();
          stopVadRecorder(true);
        },
        onAudioStart: ({ isWebAudio, text = "", durationMs = 0 }) => {
          lastBoundaryAtRef.current = 0;
          speakBurstRef.current = isWebAudio ? 0.72 : 0.82;
          setTtsBlocked(false);
          setVcState("speaking");

          if (captionMetaRef.current.stage !== "done" && text) {
            const cleaned = text.trim();
            const words = cleaned ? cleaned.split(/\s+/) : [];
            captionMetaRef.current = {
              ...captionMetaRef.current,
              stage: "speaking",
              activeText: cleaned,
              activeWords: words,
              startAt: performance.now(),
              durationMs: Math.max(350, durationMs || 1200),
              charEnd: 0,
            };
            startCaptionTicker();
          }
        },
        onBoundary: (burst, charEnd) => {
          lastBoundaryAtRef.current = performance.now();
          speakBurstRef.current = Math.max(speakBurstRef.current, burst);
          if (typeof charEnd === "number" && captionMetaRef.current.stage === "speaking") {
            captionMetaRef.current.charEnd = Math.max(captionMetaRef.current.charEnd, charEnd);
          }
        },
        onSegmentEnd: ({ text = "" } = {}) => {
          const meta = captionMetaRef.current;
          if (meta.stage !== "speaking") return;
          const completed = (text || meta.activeText || "").trim();
          if (completed) {
            meta.committedText = meta.committedText
              ? `${meta.committedText} ${completed}`
              : completed;
          }
          meta.activeText = "";
          meta.activeWords = [];
          meta.charEnd = 0;
          setCaptionUi({ stage: "speaking", text: meta.committedText });
        },
        onBlocked: () => {
          setTtsBlocked(true);
          finishCaptions();
        },
        onIdle: () => {
          speakBurstRef.current = 0;
          if (streamFinishedRef.current) {
            finishCaptions();
            resumeListeningAfterTurn();
          }
        },
      });
      player.setMuted(ttsMutedRef.current);
      ttsPlayerRef.current = player;
    }
    return ttsPlayerRef.current;
  }, [
    finishCaptions,
    resumeListeningAfterTurn,
    startCaptionTicker,
    stopRecognition,
    stopVadRecorder,
  ]);

  useImperativeHandle(
    ref,
    () => ({
      beginTurn() {
        stopSpeechQueue();
        stopRecognition();
        stopVadRecorder(true);
        streamFinishedRef.current = false;
        hadSpokenThisTurnRef.current = false;
        setVcState("thinking");
        if (!ttsMutedRef.current && ttsAvailable && callActiveRef.current) {
          captionMetaRef.current = {
            stage: "buffering",
            committedText: "",
            activeText: "",
            activeWords: [],
            startAt: 0,
            durationMs: 0,
            charEnd: 0,
          };
          setCaptionUi({ stage: "buffering", text: "" });
        }
      },
      pushToken(delta) {
        if (!callActiveRef.current || !delta) return;
        tokenBufferRef.current += delta;
        const { segments, remainder } = extractSpeakableSegments(
          tokenBufferRef.current,
          false
        );
        tokenBufferRef.current = remainder;
        if (segments.length > 0 && !ttsMutedRef.current) {
          hadSpokenThisTurnRef.current = true;
          const player = getTtsPlayer();
          player.enqueue(segments);
          player.pump();
        }
      },
      endTurn(finalAnswerText = "") {
        streamFinishedRef.current = true;
        const player = getTtsPlayer();
        if (callActiveRef.current && tokenBufferRef.current.trim()) {
          const { segments } = extractSpeakableSegments(tokenBufferRef.current, true);
          tokenBufferRef.current = "";
          if (segments.length > 0 && !ttsMutedRef.current) {
            hadSpokenThisTurnRef.current = true;
            player.enqueue(segments);
          }
        }
        if (
          callActiveRef.current &&
          !ttsMutedRef.current &&
          !hadSpokenThisTurnRef.current &&
          finalAnswerText
        ) {
          const fallbackSpoken = stripForSpeech(finalAnswerText);
          if (fallbackSpoken) {
            const { segments } = extractSpeakableSegments(fallbackSpoken, true);
            if (segments.length > 0) {
              hadSpokenThisTurnRef.current = true;
              player.enqueue(segments);
            }
          }
        }
        player.pump();
      },
    }),
    [getTtsPlayer, stopRecognition, stopSpeechQueue, stopVadRecorder]
  );

  // Hydrate TTS voices and unlock suspended AudioContext/TTS on any user interaction
  useEffect(() => {
    const onUserInteract = () => unlockBrowserAudio();
    window.addEventListener("pointerdown", onUserInteract, { passive: true });
    window.addEventListener("keydown", onUserInteract, { passive: true });

    let onVoicesChanged = null;
    if (ttsSupported) {
      window.speechSynthesis.getVoices();
      onVoicesChanged = () => window.speechSynthesis.getVoices();
      window.speechSynthesis.addEventListener?.("voiceschanged", onVoicesChanged);
    }

    return () => {
      window.removeEventListener("pointerdown", onUserInteract);
      window.removeEventListener("keydown", onUserInteract);
      if (ttsSupported && onVoicesChanged) {
        window.speechSynthesis.removeEventListener?.("voiceschanged", onVoicesChanged);
      }
    };
  }, [ttsSupported, unlockBrowserAudio]);

  // Live microphone audio stream + AnalyserNode (powers Ferrofluid & Whisper VAD)
  const connectMicrophone = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setNoMicHardware(true);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!callActiveRef.current || mutedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      mediaStreamRef.current = stream;
      setMicPermissionNeeded(false);
      setNoMicHardware(false);
      setVoiceError("");

      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) {
        const ctx = new Ctx();
        audioCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        if (ctx.state === "suspended") {
          await ctx.resume().catch(() => {});
        }
        setAudioSuspended(ctx.state === "suspended");
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.64;
        source.connect(analyser);
        analyserRef.current = analyser;
      }
    } catch (err) {
      const name = err?.name || "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setMicPermissionNeeded(true);
        setMuted(true);
        setVcState("muted");
        setVoiceError("Allow microphone access so RAGAVI can hear you.");
      } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        setNoMicHardware(true);
        setVoiceError("No microphone was detected on this device.");
      }
    }
  }, []);

  useEffect(() => {
    if (!callActive || muted) {
      releaseMicAnalyser();
      return undefined;
    }

    let cancelled = false;
    connectMicrophone().then(() => {
      if (cancelled) {
        releaseMicAnalyser();
      }
    });

    return () => {
      cancelled = true;
      releaseMicAnalyser();
    };
  }, [callActive, muted, connectMicrophone, releaseMicAnalyser]);

  const startWhisperClip = useCallback((now) => {
    const stream = mediaStreamRef.current;
    if (!stream || typeof MediaRecorder === "undefined" || vadRecorderRef.current) {
      return;
    }

    const preferredTypes = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg"];
    const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported?.(t)) || "";
    let recorder;
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch {
      return;
    }

    vadChunksRef.current = [];
    vadDiscardRef.current = false;
    vadStartAtRef.current = now;
    vadLastVoiceAtRef.current = now;
    vadSpeechFramesRef.current = 1;
    vadPeakRmsRef.current = 0.02;
    vadRecorderRef.current = recorder;
    setHearingVoice(true);

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        vadChunksRef.current.push(event.data);
      }
    };

    recorder.onstop = async () => {
      vadRecorderRef.current = null;
      setHearingVoice(false);
      const durationMs = performance.now() - vadStartAtRef.current;
      const discarded = vadDiscardRef.current;
      const speechFrames = vadSpeechFramesRef.current;
      const peakRms = vadPeakRmsRef.current;
      const chunks = vadChunksRef.current;
      vadChunksRef.current = [];

      // Require real spoken audio frames so silence/clicks never trigger Whisper hallucinations
      if (
        discarded ||
        durationMs < 400 ||
        speechFrames < 4 ||
        peakRms < 0.017 ||
        chunks.length === 0
      ) {
        return;
      }
      if (!callActiveRef.current || mutedRef.current || !onTranscribeAudioRef.current) {
        return;
      }

      const clipBlob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
      setTranscribing(true);
      setVcState("thinking");
      setInterimText("Transcribing...");

      try {
        const data = await onTranscribeAudioRef.current(clipBlob);
        const transcript = (data?.text || "").trim();
        setInterimText("");
        setTranscribing(false);
        if (transcript && callActiveRef.current && !mutedRef.current) {
          streamFinishedRef.current = false;
          hadSpokenThisTurnRef.current = false;
          tokenBufferRef.current = "";
          onSendMessageRef.current?.(transcript, { voiceMode: true });
        } else if (callActiveRef.current && !mutedRef.current) {
          setVcState("listening");
        }
      } catch (err) {
        setInterimText("");
        setTranscribing(false);
        setVoiceError(err?.message || "Could not transcribe voice audio.");
        if (callActiveRef.current && !mutedRef.current) {
          setVcState("listening");
        }
      }
    };

    try {
      recorder.start(200);
    } catch {
      vadRecorderRef.current = null;
      setHearingVoice(false);
    }
  }, []);

  // Real-time audio analysis loop feeding Ferrofluid reactivity, native fallback detection & Whisper VAD
  useEffect(() => {
    const freqData = new Uint8Array(128);
    const timeData = new Uint8Array(256);

    const sampleAudio = (now) => {
      const t = now / 1000;
      const state = vcStateRef.current;
      interimPulseRef.current *= 0.9;

      let targetAmp = 0.05;
      let userPeakBurst = 0;

      if (state === "listening" && analyserRef.current) {
        if (audioCtxRef.current?.state === "suspended") {
          setAudioSuspended(true);
        }

        analyserRef.current.getByteFrequencyData(freqData);
        analyserRef.current.getByteTimeDomainData(timeData);

        let rmsSum = 0;
        for (let i = 0; i < timeData.length; i += 1) {
          const norm = (timeData[i] - 128) / 128;
          rmsSum += norm * norm;
        }
        const rms = Math.sqrt(rmsSum / timeData.length);

        const bandAvg = (start, end) => {
          let sum = 0;
          for (let i = start; i < end; i += 1) sum += freqData[i];
          return sum / ((end - start) * 255);
        };

        const micVoice = bandAvg(1, 13);
        const micDetail = bandAvg(13, 29);

        const gatedRms = Math.max(0, rms - 0.011);
        const gatedVoice = Math.max(0, micVoice - 0.08);
        const gatedDetail = Math.max(0, micDetail - 0.06);
        const rawActivity = Math.max(
          gatedRms * 5.4,
          gatedVoice * 1.25 + gatedDetail * 0.9
        );
        const compressed = rawActivity > 0 ? Math.min(1, Math.pow(rawActivity, 0.78)) : 0;
        targetAmp = Math.min(
          0.95,
          Math.max(0.05 + compressed * 0.9, interimPulseRef.current * 0.72)
        );
        if (compressed > 0.34) {
          userPeakBurst = Math.min(1, 0.4 + compressed * 0.6);
        }

        const voiceDetected = rms > 0.016 || micVoice > 0.14;

        // If native Web Speech hears nothing while mic PCM detects clear speech for >900ms, switch to Whisper
        const speakingNow = ttsPlayerRef.current?.isSpeaking() ?? false;
        if (
          sttEngineRef.current === "native" &&
          !transcribingRef.current &&
          !sendingRef.current &&
          !speakingNow
        ) {
          if (voiceDetected && !nativeHadResultRef.current) {
            if (!nativeSawSpeechAtRef.current) {
              nativeSawSpeechAtRef.current = now;
            } else if (now - nativeSawSpeechAtRef.current > 950) {
              nativeSawSpeechAtRef.current = 0;
              setSttEngine("whisper");
              startWhisperClip(now);
            }
          } else if (!voiceDetected) {
            nativeSawSpeechAtRef.current = 0;
          }
        }

        // Voice Activity Detection for Groq Whisper transcription
        if (
          sttEngineRef.current === "whisper" &&
          !transcribingRef.current &&
          !sendingRef.current &&
          !speakingNow
        ) {
          if (voiceDetected) {
            vadLastVoiceAtRef.current = now;
            vadSpeechFramesRef.current += 1;
            vadPeakRmsRef.current = Math.max(vadPeakRmsRef.current, rms);
            if (!vadRecorderRef.current) {
              startWhisperClip(now);
            }
          } else if (vadRecorderRef.current) {
            const silentMs = now - vadLastVoiceAtRef.current;
            const totalMs = now - vadStartAtRef.current;
            if (silentMs > 1050 || totalMs > 15000) {
              vadDiscardRef.current = false;
              try {
                vadRecorderRef.current.stop();
              } catch {
                vadRecorderRef.current = null;
                setHearingVoice(false);
              }
            }
          }
        }
      } else if (state === "listening") {
        targetAmp = Math.min(0.85, Math.max(0.06, interimPulseRef.current * 0.78));
        if (interimPulseRef.current > 0.42) userPeakBurst = interimPulseRef.current;
      } else if (state === "speaking") {
        const activeTtsAudio = ttsPlayerRef.current?.getActiveWebAudio();
        if (activeTtsAudio?.isPlaying && activeTtsAudio.analyser) {
          activeTtsAudio.analyser.getByteFrequencyData(freqData);
          activeTtsAudio.analyser.getByteTimeDomainData(timeData);

          let rmsSum = 0;
          for (let i = 0; i < timeData.length; i += 1) {
            const norm = (timeData[i] - 128) / 128;
            rmsSum += norm * norm;
          }
          const rms = Math.sqrt(rmsSum / timeData.length);
          const bandAvg = (start, end) => {
            let sum = 0;
            for (let i = start; i < end; i += 1) sum += freqData[i];
            return sum / ((end - start) * 255);
          };
          const voiceBand = bandAvg(1, 14);
          const detailBand = bandAvg(14, 34);
          const rawActivity = Math.max(
            Math.max(0, rms - 0.008) * 5.6,
            Math.max(0, voiceBand - 0.04) * 1.4 + Math.max(0, detailBand - 0.025) * 0.95
          );
          const compressed = rawActivity > 0 ? Math.min(1, Math.pow(rawActivity, 0.76)) : 0;
          targetAmp = Math.min(0.96, 0.08 + compressed * 0.88);
          if (compressed > 0.3) {
            speakBurstRef.current = Math.max(
              speakBurstRef.current * 0.84,
              Math.min(1, 0.38 + compressed * 0.62)
            );
          } else {
            speakBurstRef.current *= 0.86;
          }
        } else {
          speakBurstRef.current *= 0.88;
          const rate = rateRef.current || 1.0;
          const hasRecentBoundary =
            lastBoundaryAtRef.current > 0 && now - lastBoundaryAtRef.current < 340;
          const syllWave =
            Math.abs(Math.sin(t * 6.4 * rate)) * 0.55 +
            Math.abs(Math.sin(t * 2.9 * rate + 0.8)) * 0.45;
          if (!hasRecentBoundary && syllWave > 0.86) {
            speakBurstRef.current = Math.max(speakBurstRef.current, 0.76);
          }
          const cadence = 0.24 + syllWave * 0.34 + speakBurstRef.current * 0.46;
          targetAmp = Math.min(0.95, 0.14 + cadence);
        }
      } else if (state === "thinking") {
        targetAmp = 0.24 + 0.1 * Math.sin(t * 3.8);
      } else if (state === "muted") {
        targetAmp = 0.03;
      } else {
        targetAmp = 0.05 + 0.025 * Math.sin(t * 1.4);
      }

      const ampLerp = targetAmp > smoothedAmpRef.current ? 0.34 : 0.14;
      smoothedAmpRef.current += (targetAmp - smoothedAmpRef.current) * ampLerp;
      const masterAmp = smoothedAmpRef.current;

      if (audioBridgeRef?.current !== undefined) {
        audioBridgeRef.current = {
          level: Math.min(1, masterAmp),
          burst:
            state === "speaking"
              ? speakBurstRef.current
              : state === "listening"
                ? userPeakBurst
                : 0,
          state,
        };
      }

      animRafRef.current = requestAnimationFrame(sampleAudio);
    };

    animRafRef.current = requestAnimationFrame(sampleAudio);
    return () => {
      cancelAnimationFrame(animRafRef.current);
      if (audioBridgeRef?.current !== undefined) {
        audioBridgeRef.current = { level: 0, burst: 0, state: "idle" };
      }
    };
  }, [audioBridgeRef, startWhisperClip]);

  // Synchronize call lifecycle, mute, and STT engine state
  useEffect(() => {
    if (!callActive) {
      stopRecognition();
      stopSpeechQueue();
      stopVadRecorder(true);
      setVcState("idle");
      return undefined;
    }

    const speakingNow = ttsPlayerRef.current?.isSpeaking() ?? false;
    const queueEmpty = ttsPlayerRef.current?.isQueueEmpty() ?? true;

    if (muted) {
      stopRecognition();
      stopVadRecorder(true);
      if (!speakingNow && !sending && !transcribing) {
        setVcState("muted");
      }
      return undefined;
    }

    if (!sending && !transcribing && !speakingNow && queueEmpty) {
      setVcState("listening");
      if (sttEngine === "native" && sttSupported) {
        startRecognition();
      } else {
        stopRecognition();
      }
    }

    return undefined;
  }, [
    callActive,
    muted,
    sending,
    transcribing,
    sttEngine,
    sttSupported,
    startRecognition,
    stopRecognition,
    stopSpeechQueue,
    stopVadRecorder,
  ]);

  useEffect(() => {
    onCallActiveChange?.(callActive);
  }, [callActive, onCallActiveChange]);

  useEffect(() => {
    if (!wakeSignal?.id || wakeSignal.id === handledWakeIdRef.current) return;
    handledWakeIdRef.current = wakeSignal.id;
    unlockBrowserAudio();
    setVoiceError("");
    setMicPermissionNeeded(false);
    setCallActive(true);
    setMuted(false);

    const prompt = (wakeSignal.prompt || "").trim();
    if (prompt && !sendingRef.current) {
      setVcState("thinking");
      hadSpokenThisTurnRef.current = false;
      streamFinishedRef.current = false;
      tokenBufferRef.current = "";
      onSendMessageRef.current?.(prompt, { voiceMode: true });
    }
    onWakeConsumed?.(wakeSignal.id);
  }, [wakeSignal, unlockBrowserAudio, onWakeConsumed]);

  useEffect(
    () => () => {
      stopCaptionTicker();
      stopRecognition();
      if (ttsPlayerRef.current) {
        ttsPlayerRef.current.destroy();
        ttsPlayerRef.current = null;
      }
      releaseMicAnalyser();
    },
    [releaseMicAnalyser, stopCaptionTicker, stopRecognition]
  );

  function handleStartCall() {
    unlockBrowserAudio();
    setVoiceError("");
    setMicPermissionNeeded(false);
    setCallActive(true);
    setMuted(false);
  }

  function handleAllowMicrophoneClick() {
    unlockBrowserAudio();
    setVoiceError("");
    setMicPermissionNeeded(false);
    setCallActive(true);
    setMuted(false);
    connectMicrophone().then(() => {
      if (sttEngineRef.current === "native" && sttSupported) {
        startRecognition();
      }
    });
  }

  function handleEndCall() {
    setCallActive(false);
    setInterimText("");
    setTranscribing(false);
    stopRecognition();
    stopSpeechQueue();
    releaseMicAnalyser();
    onStopStreamingRef.current?.();
    setVcState("idle");
  }

  function handleInterrupt() {
    stopSpeechQueue();
    onStopStreamingRef.current?.();
    streamFinishedRef.current = true;
    resumeListeningAfterTurn();
  }

  function handleLivePillAction() {
    unlockBrowserAudio();
    if (!callActive) {
      handleStartCall();
      return;
    }
    if (vcState === "speaking" || sending) {
      handleInterrupt();
      return;
    }
    if (sttEngine === "whisper") {
      if (vadRecorderRef.current) {
        // Immediately finish & transcribe current voice clip
        vadDiscardRef.current = false;
        vadSpeechFramesRef.current = Math.max(vadSpeechFramesRef.current, 6);
        vadPeakRmsRef.current = Math.max(vadPeakRmsRef.current, 0.03);
        try {
          vadRecorderRef.current.stop();
        } catch {
          vadRecorderRef.current = null;
        }
      } else {
        startWhisperClip(performance.now());
      }
      return;
    }
    if (muted) {
      setMuted(false);
    } else if (!recognitionRef.current && sttSupported) {
      startRecognition();
    }
  }

  function handleReplayVoiceReply() {
    unlockBrowserAudio();
    if (!lastAssistantMsg?.content || !ttsAvailable || ttsMuted) return;
    stopSpeechQueue();
    streamFinishedRef.current = true;
    const spoken = stripForSpeech(lastAssistantMsg.content);
    if (!spoken) return;
    const { segments } = extractSpeakableSegments(spoken, true);
    if (segments.length > 0) {
      const player = getTtsPlayer();
      player.enqueue(segments);
      player.pump();
    }
  }

  function submitTypedFallback(e) {
    e.preventDefault();
    unlockBrowserAudio();
    const cleaned = typedFallback.trim();
    if (!cleaned || sending) return;
    setTypedFallback("");
    if (!callActive) setCallActive(true);
    setVcState("thinking");
    hadSpokenThisTurnRef.current = false;
    streamFinishedRef.current = false;
    tokenBufferRef.current = "";
    onSendMessageRef.current?.(cleaned, { voiceMode: true });
  }

  const stageStatusText =
    vcState === "idle"
      ? wakeEnabled
        ? 'Call paused — press Start or say "Hey RAGAVI"'
        : "Call paused — press Start to speak"
      : vcState === "speaking"
        ? "RAGAVI is speaking"
        : vcState === "thinking"
          ? transcribing
            ? "Transcribing your voice..."
            : streamStage === "searching_docs"
              ? "Searching your PDFs..."
              : streamStage === "evaluating"
                ? "Verifying context..."
                : "Thinking..."
          : vcState === "muted"
            ? micPermissionNeeded
              ? "Microphone permission needed"
              : "Microphone muted"
            : audioSuspended
              ? "Tap to activate microphone & voice"
              : hearingVoice
                ? "Hearing you — tap to send or pause..."
                : "Listening — speak anytime";

  return (
    <div className="chat-main-column">
      {/* Floating Audio Controls Sidebar (Desktop) / Bottom Dock (Mobile & Tablet) */}
      <aside
        className={`vc-right-rail ${drawerOpen ? "shifted-left" : ""} ${isCompactScreen ? "compact" : ""}`}
        aria-label="Voice controls"
      >
        <GlassSurface
          width={isCompactScreen ? "fit-content" : 56}
          height="auto"
          borderRadius={999}
          distortionScale={-140}
          displace={0.5}
          blur={11}
          backgroundOpacity={0.42}
          saturation={1.2}
          className="glass-panel vc-right-rail-glass"
        >
          <div className="vc-right-rail-inner">
            <span
              className={`vc-live-dot ${vcState}`}
              title={stageStatusText}
              aria-label={stageStatusText}
            />

            {!callActive ? (
              <button
                type="button"
                className="vc-rail-btn primary"
                onClick={handleStartCall}
                title="Start Voice Call"
                aria-label="Start Voice Call"
              >
                <PhoneCall size={16} />
              </button>
            ) : (
              <button
                type="button"
                className="vc-rail-btn end"
                onClick={handleEndCall}
                title="End Voice Call"
                aria-label="End Voice Call"
              >
                <PhoneOff size={16} />
              </button>
            )}

            {vcState === "speaking" || sending ? (
              <button
                type="button"
                className="vc-rail-btn"
                onClick={handleInterrupt}
                title="Interrupt RAGAVI"
                aria-label="Interrupt response"
              >
                <Square size={14} />
              </button>
            ) : null}

            <button
              type="button"
              className={`vc-rail-btn ${muted ? "muted" : ""}`}
              onClick={() => {
                unlockBrowserAudio();
                if (!callActive) {
                  handleStartCall();
                } else if (micPermissionNeeded && muted) {
                  handleAllowMicrophoneClick();
                } else {
                  setMuted((prev) => !prev);
                }
              }}
              disabled={noMicHardware && !sttSupported}
              title={muted ? "Unmute microphone" : "Mute microphone"}
              aria-label={muted ? "Unmute microphone" : "Mute microphone"}
            >
              {muted ? <MicOff size={16} /> : <Mic size={16} />}
            </button>

            <button
              type="button"
              className={`vc-rail-btn ${ttsMuted ? "muted" : ""}`}
              onClick={() => {
                unlockBrowserAudio();
                const next = !ttsMuted;
                setTtsMuted(next);
                getTtsPlayer().setMuted(next);
                if (next && vcStateRef.current === "speaking") {
                  streamFinishedRef.current = true;
                  finishCaptions();
                  resumeListeningAfterTurn();
                } else if (next) {
                  finishCaptions();
                }
              }}
              disabled={!ttsAvailable}
              title={ttsMuted ? "Unmute sound" : "Mute sound"}
              aria-label={ttsMuted ? "Unmute sound" : "Mute sound"}
            >
              {ttsMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </button>

            <button
              type="button"
              className="vc-rail-speed"
              onClick={() =>
                setSpeechRate((prev) =>
                  prev >= 1.35 ? 0.9 : Number((prev + 0.15).toFixed(2))
                )
              }
              title="Adjust RAGAVI speech speed"
              aria-label={`Speech speed ${speechRate.toFixed(2)}x`}
            >
              {speechRate.toFixed(2).replace(/\.00$/, "")}x
            </button>
          </div>
        </GlassSurface>
      </aside>

      <section className="vc-clean-stage" aria-label="Voice assistant display">
        {/* Top / Upper-Center Text Display for User Speech & AI Response */}
        <div className="vc-text-display">
          {voiceError ? (
            <div className="vc-voice-notice">{voiceError}</div>
          ) : null}

          {loadingMessages ? (
            <div className="vc-prompt-headline" style={{ fontSize: 18 }}>
              Loading conversation...
            </div>
          ) : !interimText && !lastUserMsg && !lastAssistantMsg ? (
            <div className="vc-prompt-headline">What can I help you with ?</div>
          ) : (
            <div className="vc-response-flow">
              {interimText ? (
                <div className="vc-user-echo">
                  &ldquo;{interimText}&rdquo;
                </div>
              ) : lastUserMsg ? (
                <div className="vc-user-echo">{lastUserMsg.content}</div>
              ) : null}

              {lastAssistantMsg ? (
                captionUi.stage === "buffering" && !ttsMuted && !ttsBlocked && callActive ? (
                  <div className="vc-ai-response-text vc-caption-waiting">
                    {lastAssistantMsg.streaming && !lastAssistantMsg.content
                      ? stageStatusText
                      : "Generating voice..."}
                    <span className="stream-cursor" aria-hidden="true" />
                  </div>
                ) : captionUi.stage === "speaking" && !ttsMuted && !ttsBlocked ? (
                  <div className="vc-ai-response-text" aria-live="polite">
                    {captionUi.text || "Speaking..."}
                    <span className="stream-cursor" aria-hidden="true" />
                  </div>
                ) : (
                  <div className="vc-ai-response-text">
                    {lastAssistantMsg.streaming && !lastAssistantMsg.content
                      ? stageStatusText
                      : formatReadableText(lastAssistantMsg.content)}
                    {lastAssistantMsg.streaming ? (
                      <span className="stream-cursor" aria-hidden="true" />
                    ) : null}
                  </div>
                )
              ) : null}

              {lastAssistantMsg &&
              !lastAssistantMsg.streaming &&
              captionUi.stage === "done" &&
              lastAssistantMsg.sources?.length > 0 ? (
                <div className="vc-citations-wrap">
                  <CitationList citations={lastAssistantMsg.sources} />
                </div>
              ) : null}
            </div>
          )}

          {micPermissionNeeded ? (
            <button
              type="button"
              className="btn btn-primary vc-mic-unlock-btn"
              onClick={handleAllowMicrophoneClick}
            >
              <Mic size={15} />
              Allow Microphone &amp; Listen
            </button>
          ) : ttsBlocked && lastAssistantMsg?.content ? (
            <button
              type="button"
              className="btn btn-primary vc-mic-unlock-btn"
              onClick={handleReplayVoiceReply}
            >
              <Volume2 size={15} />
              Tap to hear RAGAVI reply
            </button>
          ) : (
            <button
              type="button"
              className={`vc-live-pill ${vcState}`}
              onClick={handleLivePillAction}
              aria-live="polite"
            >
              <span className={`vc-live-dot ${vcState}`} />
              <span>{stageStatusText}</span>
            </button>
          )}
        </div>

        {/* Typed fallback only if no SpeechRecognition AND no microphone device exists */}
        {!sttSupported && noMicHardware ? (
          <form className="vc-fallback-form" onSubmit={submitTypedFallback}>
            <input
              type="text"
              className="vc-fallback-input"
              value={typedFallback}
              onChange={(e) => setTypedFallback(e.target.value)}
              placeholder="No microphone detected — type a prompt to hear RAGAVI respond..."
              disabled={sending}
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={sending || !typedFallback.trim()}
              style={{ padding: "8px 12px" }}
            >
              <SendHorizontal size={14} />
              Speak
            </button>
          </form>
        ) : null}
      </section>
    </div>
  );
});
