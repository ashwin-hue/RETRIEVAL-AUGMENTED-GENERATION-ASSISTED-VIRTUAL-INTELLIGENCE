export const DEFAULT_NEURAL_VOICE = "en-US-EmmaNeural";

export function isSpeechRecognitionSupported() {
  if (typeof window === "undefined") return false;
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

export function getSpeechRecognitionClass() {
  if (typeof window === "undefined") return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

export function isSpeechSynthesisSupported() {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof SpeechSynthesisUtterance !== "undefined"
  );
}

export function stripForSpeech(text = "") {
  if (!text) return "";
  return text
    .replace(/[\[【]\s*Sources?\s+[\d,\s]+[\]】]/gi, "")
    .replace(/```[\s\S]*?```/g, " code block omitted. ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    .replace(/[*_~>#]+/g, " ")
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/\s+([.,!?;:])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractSpeakableSegments(buffer = "", flushAll = false) {
  if (!buffer) return { segments: [], remainder: "" };

  const segments = [];
  let cursor = 0;

  for (let i = 0; i < buffer.length; i += 1) {
    const ch = buffer[i];
    const next = buffer[i + 1] || "";

    const isLineBreak = ch === "\n";
    const isSentenceEnd =
      (ch === "." || ch === "!" || ch === "?") &&
      (next === " " || next === "\n" || next === "\t" || next === "");

    if (!isLineBreak && !isSentenceEnd) continue;

    // Avoid breaking inside short abbreviations or page markers like "p. 2"
    const candidate = buffer.slice(cursor, i + 1);
    const trimmed = candidate.trim();
    const isShortFragment = trimmed.length < 18 && !isLineBreak;
    const endsWithAbbrev = /\b(?:p|pp|e\.g|i\.e|vs|mr|ms|dr)\.\s*$/i.test(trimmed);

    if (isSentenceEnd && next === "" && !flushAll) continue;
    if (isSentenceEnd && (isShortFragment || endsWithAbbrev) && !flushAll) continue;

    if (trimmed) {
      const spoken = stripForSpeech(trimmed);
      if (spoken) segments.push(spoken);
    }
    cursor = i + 1;
  }

  let remainder = buffer.slice(cursor).replace(/^\s+/, "");
  if (flushAll && remainder) {
    const spoken = stripForSpeech(remainder);
    if (spoken) segments.push(spoken);
    remainder = "";
  }

  return { segments, remainder };
}

function splitLongPiece(text, maxLen) {
  if (text.length <= maxLen) return [text];
  const parts = [];
  let remaining = text;
  while (remaining.length > maxLen) {
    let splitAt = remaining.lastIndexOf(" ", maxLen);
    if (splitAt < Math.floor(maxLen * 0.4)) {
      splitAt = maxLen;
    }
    const slice = remaining.slice(0, splitAt).trim();
    if (slice) parts.push(slice);
    remaining = remaining.slice(splitAt).trim();
  }
  if (remaining) parts.push(remaining);
  return parts;
}

export function splitForNeuralSpeech(text = "", maxChunkLen = 360) {
  const cleaned = stripForSpeech(text);
  if (!cleaned) return [];

  const { segments } = extractSpeakableSegments(cleaned, true);
  const rawPieces = segments.length > 0 ? segments : [cleaned];

  const expanded = [];
  for (const piece of rawPieces) {
    expanded.push(...splitLongPiece(piece, maxChunkLen));
  }

  if (expanded.length <= 1) return expanded;

  // Keep the first spoken sentence crisp for quick time-to-first-audio,
  // then group subsequent short sentences up to maxChunkLen for fluid pacing.
  const chunks = [expanded[0]];
  let current = "";

  for (let i = 1; i < expanded.length; i += 1) {
    const next = expanded[i];
    if (!current) {
      current = next;
    } else if (current.length + 1 + next.length <= maxChunkLen) {
      current = `${current} ${next}`;
    } else {
      chunks.push(current);
      current = next;
    }
  }
  if (current) chunks.push(current);

  return chunks;
}

export function pickPreferredVoice(voices = []) {
  if (!Array.isArray(voices) || voices.length === 0) return null;

  const englishVoices = voices.filter((v) => /^en(-|_|$)/i.test(v.lang || ""));
  const pool = englishVoices.length > 0 ? englishVoices : voices;

  const priorityKeywords = [
    "natural",
    "neural",
    "online",
    "emma",
    "ava",
    "aria",
    "jenny",
    "google us english",
    "google uk english",
    "samantha",
    "daniel",
    "karen",
    "mark",
    "zira",
    "david",
  ];

  let best = pool[0];
  let bestScore = -1;

  for (const voice of pool) {
    const name = (voice.name || "").toLowerCase();
    let score = voice.default ? 2 : 0;
    // Slight tie-breaker only; never let robotic SAPI5 local voices beat neural/natural voices
    if (voice.localService) score += 1;
    for (let i = 0; i < priorityKeywords.length; i += 1) {
      if (name.includes(priorityKeywords[i])) {
        score += (priorityKeywords.length - i) * 4;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = voice;
    }
  }

  return best;
}
