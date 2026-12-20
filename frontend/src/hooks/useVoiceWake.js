import { useCallback, useEffect, useRef, useState } from "react";
import { getSpeechRecognitionClass, isSpeechRecognitionSupported } from "../utils/voice";
import { parseWakeCommand } from "../utils/voiceWake";

export function useVoiceWake({
  enabled = false,
  paused = false,
  allowShortWake = false,
  onWake,
  onTranscribeAudio,
  onPermissionDenied,
}) {
  const sttSupported = isSpeechRecognitionSupported();
  const canUseWhisper = Boolean(onTranscribeAudio);
  const supported = sttSupported || canUseWhisper;

  const [engine, setEngine] = useState(() => (sttSupported ? "native" : "whisper"));
  const [status, setStatus] = useState(() => (supported ? "off" : "unsupported"));
  const [error, setError] = useState("");
  const [lastHeard, setLastHeard] = useState("");
  const [hearingVoice, setHearingVoice] = useState(false);

  const recognitionRef = useRef(null);
  const restartTimerRef = useRef(0);
  const interimTimerRef = useRef(0);
  const heardClearTimerRef = useRef(0);
  const pendingMatchRef = useRef(null);
  const consecutiveErrsRef = useRef(0);
  const nativeAbortCountRef = useRef(0);
  const resultCursorRef = useRef(0);

  // Whisper VAD fallback refs
  const mediaStreamRef = useRef(null);
  const audioCtxRef = useRef(null);
  const analyserRef = useRef(null);
  const vadRafRef = useRef(0);
  const vadRecorderRef = useRef(null);
  const vadChunksRef = useRef([]);
  const vadDiscardRef = useRef(false);
  const vadStartAtRef = useRef(0);
  const vadLastVoiceAtRef = useRef(0);
  const vadSpeechFramesRef = useRef(0);
  const vadPeakRmsRef = useRef(0);
  const transcribingRef = useRef(false);

  const enabledRef = useRef(enabled);
  const pausedRef = useRef(paused);
  const engineRef = useRef(engine);
  const allowShortRef = useRef(allowShortWake);
  const onWakeRef = useRef(onWake);
  const onTranscribeAudioRef = useRef(onTranscribeAudio);
  const onPermissionDeniedRef = useRef(onPermissionDenied);

  enabledRef.current = enabled;
  pausedRef.current = paused;
  engineRef.current = engine;
  allowShortRef.current = allowShortWake;
  onWakeRef.current = onWake;
  onTranscribeAudioRef.current = onTranscribeAudio;
  onPermissionDeniedRef.current = onPermissionDenied;

  const showHeardPreview = useCallback((text) => {
    const cleaned = (text || "").trim();
    if (!cleaned) return;
    setLastHeard(cleaned);
    clearTimeout(heardClearTimerRef.current);
    heardClearTimerRef.current = setTimeout(() => {
      setLastHeard("");
    }, 3600);
  }, []);

  const stopNative = useCallback(() => {
    clearTimeout(restartTimerRef.current);
    clearTimeout(interimTimerRef.current);
    restartTimerRef.current = 0;
    interimTimerRef.current = 0;
    pendingMatchRef.current = null;
    resultCursorRef.current = 0;

    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onstart = null;
      rec.onspeechstart = null;
      rec.onspeechend = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        // Ignore if already stopped
      }
    }
    setHearingVoice(false);
  }, []);

  const stopWhisper = useCallback(() => {
    cancelAnimationFrame(vadRafRef.current);
    vadRafRef.current = 0;

    const recorder = vadRecorderRef.current;
    if (recorder) {
      vadDiscardRef.current = true;
      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          vadRecorderRef.current = null;
        }
      } else {
        vadRecorderRef.current = null;
      }
    }

    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
    transcribingRef.current = false;
    setHearingVoice(false);
  }, []);

  const stopAll = useCallback(() => {
    stopNative();
    stopWhisper();
  }, [stopNative, stopWhisper]);

  const triggerWake = useCallback(
    (parsed) => {
      if (!parsed?.matched) return;
      stopAll();
      consecutiveErrsRef.current = 0;
      nativeAbortCountRef.current = 0;
      clearTimeout(heardClearTimerRef.current);
      setLastHeard("");
      setStatus("triggered");
      onWakeRef.current?.(parsed);
    },
    [stopAll]
  );

  const startNative = useCallback(() => {
    if (!sttSupported) {
      if (onTranscribeAudioRef.current) {
        setEngine("whisper");
      } else {
        setStatus("unsupported");
      }
      return;
    }
    if (!enabledRef.current) {
      setStatus("off");
      return;
    }
    if (pausedRef.current || (typeof document !== "undefined" && document.hidden)) {
      setStatus("paused");
      return;
    }
    if (recognitionRef.current) return;

    const RecClass = getSpeechRecognitionClass();
    if (!RecClass) {
      if (onTranscribeAudioRef.current) setEngine("whisper");
      else setStatus("unsupported");
      return;
    }

    const rec = new RecClass();
    rec.lang =
      typeof navigator !== "undefined" && navigator.language?.startsWith("en")
        ? navigator.language
        : "en-US";
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 5;
    resultCursorRef.current = 0;

    const scheduleRestart = (delayMs = 300) => {
      clearTimeout(restartTimerRef.current);
      if (
        !enabledRef.current ||
        pausedRef.current ||
        engineRef.current !== "native" ||
        (typeof document !== "undefined" && document.hidden)
      ) {
        return;
      }
      restartTimerRef.current = setTimeout(() => {
        startNative();
      }, delayMs);
    };

    rec.onstart = () => {
      consecutiveErrsRef.current = 0;
      if (enabledRef.current && !pausedRef.current) {
        setError("");
        setStatus("listening");
      }
    };

    rec.onspeechstart = () => {
      if (enabledRef.current && !pausedRef.current) {
        setHearingVoice(true);
      }
    };

    rec.onspeechend = () => {
      setHearingVoice(false);
    };

    rec.onresult = (event) => {
      consecutiveErrsRef.current = 0;
      nativeAbortCountRef.current = 0;

      let finalMatch = null;
      let interimMatch = null;
      let latestTranscript = "";

      const startIdx = Math.max(resultCursorRef.current, event.resultIndex || 0);
      for (let i = startIdx; i < event.results.length; i += 1) {
        const result = event.results[i];
        const primary = (result[0]?.transcript || "").trim();
        if (primary) latestTranscript = primary;

        const altCount = Math.min(result.length || 1, 5);
        for (let a = 0; a < altCount; a += 1) {
          const text = result[a]?.transcript || "";
          const parsed = parseWakeCommand(text, {
            allowShortWake: allowShortRef.current,
          });
          if (parsed.matched) {
            if (result.isFinal) {
              if (!finalMatch || parsed.trailingPrompt.length > finalMatch.trailingPrompt.length) {
                finalMatch = parsed;
              }
            } else if (
              !interimMatch ||
              parsed.trailingPrompt.length > interimMatch.trailingPrompt.length
            ) {
              interimMatch = parsed;
            }
          }
        }
        if (result.isFinal) {
          resultCursorRef.current = i + 1;
        }
      }

      if (latestTranscript) {
        showHeardPreview(latestTranscript);
      }

      if (finalMatch) {
        triggerWake(finalMatch);
        return;
      }

      if (interimMatch) {
        pendingMatchRef.current = interimMatch;
        clearTimeout(interimTimerRef.current);
        // Trigger fast (~220ms) on bare wake phrase; wait slightly longer if user is adding a question
        const settleMs = interimMatch.trailingPrompt ? 650 : 220;
        interimTimerRef.current = setTimeout(() => {
          const pending = pendingMatchRef.current;
          pendingMatchRef.current = null;
          if (pending && enabledRef.current && !pausedRef.current) {
            triggerWake(pending);
          }
        }, settleMs);
        return;
      }

      // Reset long continuous session periodically to avoid Chrome stalling after many results
      if (event.results.length >= 16) {
        stopNative();
        scheduleRestart(120);
      }
    };

    rec.onerror = (event) => {
      recognitionRef.current = null;
      clearTimeout(interimTimerRef.current);
      setHearingVoice(false);

      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        if (event.error === "service-not-allowed" && onTranscribeAudioRef.current) {
          setError("");
          setEngine("whisper");
          return;
        }
        setStatus("blocked");
        setError("Allow microphone access in your browser to use voice wake.");
        onPermissionDeniedRef.current?.();
        return;
      }

      if (event.error === "aborted") {
        nativeAbortCountRef.current += 1;
        if (nativeAbortCountRef.current >= 2 && onTranscribeAudioRef.current) {
          setError("");
          setEngine("whisper");
          return;
        }
        scheduleRestart(350);
        return;
      }

      if (
        event.error === "network" ||
        event.error === "language-not-supported" ||
        event.error === "audio-capture"
      ) {
        if (onTranscribeAudioRef.current) {
          setError("");
          setEngine("whisper");
          return;
        }
        consecutiveErrsRef.current += 1;
        if (consecutiveErrsRef.current >= 4) {
          setStatus("paused");
          setError("Browser speech service unavailable.");
          return;
        }
        scheduleRestart(1500 * consecutiveErrsRef.current);
        return;
      }

      if (event.error === "no-speech") {
        scheduleRestart(240);
        return;
      }

      scheduleRestart(900);
    };

    rec.onend = () => {
      recognitionRef.current = null;
      setHearingVoice(false);
      const pending = pendingMatchRef.current;
      if (pending && enabledRef.current && !pausedRef.current) {
        clearTimeout(interimTimerRef.current);
        pendingMatchRef.current = null;
        triggerWake(pending);
        return;
      }
      if (!enabledRef.current) {
        setStatus("off");
      } else if (pausedRef.current || (typeof document !== "undefined" && document.hidden)) {
        setStatus("paused");
      } else if (engineRef.current === "native") {
        scheduleRestart(220);
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      recognitionRef.current = null;
      scheduleRestart(500);
    }
  }, [showHeardPreview, stopNative, sttSupported, triggerWake]);

  const startWhisperClip = useCallback(
    (now) => {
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
      vadPeakRmsRef.current = 0.024;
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

        if (
          discarded ||
          durationMs < 380 ||
          speechFrames < 4 ||
          peakRms < 0.02 ||
          chunks.length === 0
        ) {
          return;
        }
        if (
          !enabledRef.current ||
          pausedRef.current ||
          engineRef.current !== "whisper" ||
          !onTranscribeAudioRef.current
        ) {
          return;
        }

        const clipBlob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        transcribingRef.current = true;
        try {
          const data = await onTranscribeAudioRef.current(clipBlob);
          const transcript = (data?.text || "").trim();
          transcribingRef.current = false;
          if (!transcript) return;

          showHeardPreview(transcript);
          const parsed = parseWakeCommand(transcript, {
            allowShortWake: allowShortRef.current,
          });
          if (parsed.matched && enabledRef.current && !pausedRef.current) {
            triggerWake(parsed);
          }
        } catch (err) {
          transcribingRef.current = false;
          if (err?.code === "BACKEND_UNAVAILABLE" || err?.status === 0) {
            setError("Backend offline — start server or switch to Chrome for local wake.");
          }
        }
      };

      recorder.start(120);
    },
    [showHeardPreview, triggerWake]
  );

  const startWhisper = useCallback(async () => {
    if (!onTranscribeAudioRef.current) {
      setStatus("unsupported");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus("unsupported");
      setError("Microphone API is unavailable in this browser.");
      return;
    }
    if (mediaStreamRef.current) return;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!enabledRef.current || pausedRef.current || engineRef.current !== "whisper") {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      mediaStreamRef.current = stream;
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) {
        const ctx = new Ctx();
        audioCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        if (ctx.state === "suspended") {
          await ctx.resume().catch(() => {});
        }
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.65;
        source.connect(analyser);
        analyserRef.current = analyser;
      }

      setError("");
      setStatus("listening");

      const dataArray = analyserRef.current
        ? new Uint8Array(analyserRef.current.frequencyBinCount)
        : null;

      const loop = (now) => {
        if (!enabledRef.current || pausedRef.current || engineRef.current !== "whisper") {
          return;
        }
        const analyser = analyserRef.current;
        if (analyser && dataArray) {
          analyser.getByteTimeDomainData(dataArray);
          let sumSq = 0;
          for (let i = 0; i < dataArray.length; i += 1) {
            const v = (dataArray[i] - 128) / 128;
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / dataArray.length);
          if (!transcribingRef.current) {
            if (!vadRecorderRef.current) {
              if (rms > 0.026) {
                startWhisperClip(now);
              }
            } else {
              if (rms > 0.02) {
                vadLastVoiceAtRef.current = now;
                vadSpeechFramesRef.current += 1;
                if (rms > vadPeakRmsRef.current) vadPeakRmsRef.current = rms;
              }
              const elapsed = now - vadStartAtRef.current;
              const silenceMs = now - vadLastVoiceAtRef.current;
              if (silenceMs > 780 || elapsed > 4200) {
                try {
                  vadRecorderRef.current.stop();
                } catch {
                  vadRecorderRef.current = null;
                }
              }
            }
          }
        }
        vadRafRef.current = requestAnimationFrame(loop);
      };

      vadRafRef.current = requestAnimationFrame(loop);
    } catch (err) {
      if (err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError") {
        setStatus("blocked");
        setError("Allow microphone access in your browser to use voice wake.");
        onPermissionDeniedRef.current?.();
      } else {
        setStatus("paused");
        setError("Unable to access microphone for voice wake.");
      }
    }
  }, [startWhisperClip]);

  useEffect(() => {
    if (!supported) {
      setStatus("unsupported");
      return undefined;
    }

    if (!enabled) {
      stopAll();
      setError("");
      setLastHeard("");
      setStatus("off");
      return undefined;
    }

    if (paused) {
      stopAll();
      setStatus("paused");
      return undefined;
    }

    stopAll();
    const delayMs = allowShortWake ? 320 : 80;
    const bootTimer = setTimeout(() => {
      if (engine === "native" && sttSupported) {
        startNative();
      } else {
        startWhisper();
      }
    }, delayMs);

    return () => {
      clearTimeout(bootTimer);
      stopAll();
    };
  }, [supported, enabled, paused, engine, allowShortWake, sttSupported, startNative, startWhisper, stopAll]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (!supported || !enabledRef.current) return;
      if (document.hidden) {
        stopAll();
        setStatus("paused");
      } else if (!pausedRef.current) {
        setTimeout(() => {
          if (engineRef.current === "native" && sttSupported) {
            startNative();
          } else {
            startWhisper();
          }
        }, 250);
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [supported, sttSupported, startNative, startWhisper, stopAll]);

  useEffect(
    () => () => {
      clearTimeout(heardClearTimerRef.current);
      stopAll();
    },
    [stopAll]
  );

  return {
    supported,
    engine,
    status,
    error,
    lastHeard,
    hearingVoice,
  };
}
