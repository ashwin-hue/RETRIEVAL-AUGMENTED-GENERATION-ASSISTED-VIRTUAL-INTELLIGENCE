import {
  DEFAULT_NEURAL_VOICE,
  isSpeechSynthesisSupported,
  pickPreferredVoice,
} from "./voice.js";

/**
 * Shared human neural speech player with parallel sentence pre-fetching,
 * WebAudio AnalyserNode playback (for voice-reactive UIs), HTML5 Audio fallback,
 * and browser SpeechSynthesis fallback (with OS-default retry on cloud voice failure).
 */
function estimateSpeechDurationMs(text = "", rate = 1.05) {
  const safeRate = Math.max(0.5, Number(rate) || 1);
  const charsPerSec = 14.5 * safeRate;
  return Math.max(600, Math.round((text.length / charsPerSec) * 1000));
}

export function createSpeechPlayer({
  getSynthesizeSpeech,
  getRate = () => 1.05,
  getVoice = () => DEFAULT_NEURAL_VOICE,
  onBeforePlay,
  onAudioStart,
  onBoundary,
  onSegmentEnd,
  onBlocked,
  onIdle,
} = {}) {
  let audioCtx = null;
  let analyser = null;
  let activeSource = null;
  let activeAudioEl = null;
  let activeAudioUrl = "";
  let activeUtterance = null;
  let watchdogTimer = 0;

  let speechGen = 0;
  let speaking = false;
  let muted = false;
  const queue = [];
  const abortControllers = new Set();

  function clearWatchdog() {
    if (watchdogTimer) {
      clearInterval(watchdogTimer);
      watchdogTimer = 0;
    }
  }

  function ensureAudioGraph() {
    if (typeof window === "undefined") return null;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx || audioCtx.state === "closed") {
      audioCtx = new Ctx();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.68;
      analyser.connect(audioCtx.destination);
    }
    return { ctx: audioCtx, analyser };
  }

  function cleanupActivePlayback() {
    clearWatchdog();
    if (activeSource) {
      try {
        activeSource.onended = null;
        activeSource.stop();
        activeSource.disconnect();
      } catch {
        // ignore stopped WebAudio source
      }
      activeSource = null;
    }

    if (activeAudioEl) {
      try {
        activeAudioEl.onended = null;
        activeAudioEl.onerror = null;
        activeAudioEl.pause();
      } catch {
        // ignore HTMLAudioElement cleanup failures
      }
      activeAudioEl = null;
    }

    if (activeAudioUrl && typeof URL !== "undefined") {
      URL.revokeObjectURL(activeAudioUrl);
      activeAudioUrl = "";
    }

    activeUtterance = null;
  }

  function unlock() {
    const graph = ensureAudioGraph();
    if (graph?.ctx?.state === "suspended") {
      graph.ctx.resume().catch(() => {});
    }
    if (isSpeechSynthesisSupported()) {
      try {
        window.speechSynthesis.getVoices();
        if (window.speechSynthesis.paused) {
          window.speechSynthesis.resume();
        }
      } catch {
        // ignore
      }
    }
  }

  function stop() {
    speechGen += 1;
    abortControllers.forEach((ctrl) => {
      try {
        ctrl.abort();
      } catch {
        // ignore
      }
    });
    abortControllers.clear();
    cleanupActivePlayback();
    queue.length = 0;
    speaking = false;

    if (isSpeechSynthesisSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }

  function speakBrowserFallback(text, gen, onDone, useDefaultVoice = false) {
    if (!isSpeechSynthesisSupported() || muted || speechGen !== gen) {
      onDone?.();
      return;
    }

    clearWatchdog();
    const rate = getRate();
    onAudioStart?.({
      isWebAudio: false,
      text,
      durationMs: estimateSpeechDurationMs(text, rate),
    });

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-US";
    utterance.volume = 1.0;
    utterance.rate = rate;
    utterance.pitch = 1.0;

    if (!useDefaultVoice) {
      const preferred = pickPreferredVoice(window.speechSynthesis.getVoices());
      if (preferred) utterance.voice = preferred;
    }

    // Pin utterance so Chromium does not GC it before onend fires
    activeUtterance = utterance;

    utterance.onboundary = (event) => {
      if (speechGen !== gen) return;
      const charLen = Math.min(Math.max(event.charLength || 5, 3), 12);
      const charEnd =
        typeof event.charIndex === "number"
          ? event.charIndex + (event.charLength || 0)
          : undefined;
      onBoundary?.(Math.min(1.0, 0.62 + charLen * 0.04), charEnd);
    };

    let settled = false;
    const finishUtterance = () => {
      if (settled || speechGen !== gen) return;
      settled = true;
      clearWatchdog();
      activeUtterance = null;
      onDone?.();
    };

    utterance.onend = finishUtterance;
    utterance.onerror = (event) => {
      if (settled || speechGen !== gen) return;
      const errCode = event?.error || "";
      if (errCode === "not-allowed") {
        queue.length = 0;
        onBlocked?.();
        finishUtterance();
        return;
      }
      // Retry with OS default voice if a cloud browser voice fails
      if (!useDefaultVoice && utterance.voice) {
        settled = true;
        clearWatchdog();
        activeUtterance = null;
        speakBrowserFallback(text, gen, onDone, true);
        return;
      }
      finishUtterance();
    };

    try {
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
      window.speechSynthesis.speak(utterance);
    } catch {
      finishUtterance();
      return;
    }

    const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    watchdogTimer = setInterval(() => {
      if (speechGen !== gen) {
        clearWatchdog();
        return;
      }
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      if (now - startedAt < 900) return;
      if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
        finishUtterance();
      }
    }, 450);
  }

  async function playItem(item) {
    if (!item || speechGen !== item.gen || muted) return;

    onBeforePlay?.();
    clearWatchdog();
    speaking = true;

    const gen = item.gen;
    let finished = false;
    const advance = () => {
      if (finished || speechGen !== gen) return;
      finished = true;
      onSegmentEnd?.({ text: item.text });
      cleanupActivePlayback();
      speaking = false;
      pump();
    };

    if (item.audioPromise) {
      const audioBytes = await item.audioPromise;
      if (finished || speechGen !== gen || muted) return;

      if (audioBytes && audioBytes.byteLength > 0) {
        // Path A: Decode into WebAudio AnalyserNode so real human voice wave powers reactive UI
        try {
          const graph = ensureAudioGraph();
          if (graph?.ctx) {
            if (graph.ctx.state === "suspended") {
              await graph.ctx.resume().catch(() => {});
            }
            if (graph.ctx.state === "running") {
              const decoded = await graph.ctx.decodeAudioData(audioBytes.slice(0));
              if (finished || speechGen !== gen || muted) return;
              const source = graph.ctx.createBufferSource();
              source.buffer = decoded;
              source.connect(graph.analyser);
              activeSource = source;
              onAudioStart?.({
                isWebAudio: true,
                text: item.text,
                durationMs: Math.max(300, Math.round(decoded.duration * 1000)),
              });
              source.onended = advance;
              source.start(0);
              return;
            }
          }
        } catch {
          // Fall through to HTML5 Audio element if WebAudio decode fails
        }

        // Path B: HTML5 Audio element fallback
        if (typeof Audio !== "undefined" && typeof URL !== "undefined" && typeof Blob !== "undefined") {
          try {
            const blobUrl = URL.createObjectURL(new Blob([audioBytes], { type: "audio/mpeg" }));
            const audioEl = new Audio(blobUrl);
            audioEl.preload = "auto";
            activeAudioUrl = blobUrl;
            activeAudioEl = audioEl;
            audioEl.onended = advance;
            audioEl.onerror = () => {
              if (finished || speechGen !== gen) return;
              speakBrowserFallback(item.text, gen, advance, false);
            };
            await audioEl.play();
            const durationMs =
              Number.isFinite(audioEl.duration) && audioEl.duration > 0
                ? Math.round(audioEl.duration * 1000)
                : estimateSpeechDurationMs(item.text, getRate());
            onAudioStart?.({
              isWebAudio: false,
              text: item.text,
              durationMs,
            });
            return;
          } catch (playErr) {
            if (activeAudioEl) {
              activeAudioEl.onended = null;
              activeAudioEl.onerror = null;
              activeAudioEl = null;
            }
            if (activeAudioUrl && typeof URL !== "undefined") {
              URL.revokeObjectURL(activeAudioUrl);
              activeAudioUrl = "";
            }
            if (playErr?.name === "NotAllowedError") {
              queue.length = 0;
              onBlocked?.();
              advance();
              return;
            }
          }
        }
      }
    }

    // Fallback when neural backend TTS is unavailable
    if (isSpeechSynthesisSupported()) {
      speakBrowserFallback(item.text, gen, advance, false);
    } else {
      advance();
    }
  }

  function pump() {
    if (muted) {
      queue.length = 0;
      speaking = false;
      onIdle?.();
      return;
    }

    if (speaking) return;

    while (queue.length > 0 && queue[0].gen !== speechGen) {
      queue.shift();
    }

    const nextItem = queue.shift();
    if (!nextItem) {
      onIdle?.();
      return;
    }

    playItem(nextItem);
  }

  function enqueue(segments = []) {
    if (!Array.isArray(segments) || segments.length === 0 || muted) return;

    const synth = getSynthesizeSpeech?.();
    const rate = getRate();
    const voice = getVoice();
    const gen = speechGen;

    for (const seg of segments) {
      const cleaned = (seg || "").trim();
      if (!cleaned) continue;

      if (synth) {
        const controller = new AbortController();
        abortControllers.add(controller);
        const audioPromise = Promise.resolve(
          synth({
            text: cleaned,
            voice,
            rate,
            signal: controller.signal,
          })
        )
          .catch(() => null)
          .finally(() => {
            abortControllers.delete(controller);
          });

        queue.push({
          text: cleaned,
          gen,
          controller,
          audioPromise,
        });
      } else {
        queue.push({
          text: cleaned,
          gen,
          controller: null,
          audioPromise: null,
        });
      }
    }
  }

  function setMuted(nextMuted) {
    muted = Boolean(nextMuted);
    if (muted) {
      stop();
    }
  }

  function destroy() {
    stop();
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    analyser = null;
  }

  return {
    unlock,
    enqueue,
    pump,
    stop,
    setMuted,
    destroy,
    isSpeaking: () => speaking,
    isQueueEmpty: () => queue.length === 0,
    isAvailable: () =>
      Boolean(getSynthesizeSpeech?.() || isSpeechSynthesisSupported() || typeof Audio !== "undefined"),
    getActiveWebAudio: () => ({
      ctx: audioCtx,
      analyser,
      isPlaying: Boolean(activeSource && analyser && audioCtx?.state === "running"),
    }),
  };
}
