const WAKE_GREETINGS = new Set([
  "hey",
  "hi",
  "ok",
  "okay",
  "yo",
  "hello",
  "wake",
  "awake",
  "listen",
  "start",
  "open",
]);

const EXPLICIT_RAGAVI_PHONETICS = new Set([
  "ragavi",
  "raagavi",
  "ragaavi",
  "raagaavi",
  "raghavi",
  "raaghavi",
  "raghav",
  "ragav",
  "raagav",
  "ragave",
  "ragavy",
  "ragavee",
  "ragawi",
  "ragovi",
  "ragabi",
  "ragbi",
  "ragbee",
  "rugby",
  "rugbee",
  "rugbyy",
  "agabee",
  "agabe",
  "agabi",
  "agaby",
  "agavi",
  "agave",
  "agavee",
  "argavi",
  "aagavi",
  "bagavi",
  "bhagavi",
  "bhargavi",
  "dagavi",
  "gagavi",
  "gargavi",
  "jagavi",
  "kagavi",
  "lagavi",
  "laghavi",
  "magavi",
  "megavi",
  "mugavi",
  "mugabi",
  "nagavi",
  "pagavi",
  "sagavi",
  "tagavi",
  "ugabi",
  "ugavi",
  "vagavi",
  "wagavi",
  "yogavi",
  "roghavi",
  "rogavi",
  "rogbee",
  "rokavi",
  "rakavi",
  "regavi",
  "raghvi",
  "ragvi",
  "rgbi",
  "rgvi",
  "raga",
  "ravi",
  "raavi",
  "aravi",
  "aaravi",
  "kravi",
  "dravi",
  "pravi",
  "rockavi",
  "rockavy",
  "rockavee",
  "rockaby",
  "rockabee",
  "raagaavi",
  "ragavi",
  "ohgaby",
  "agaby",
  "raghu",
  "ragv",
  "ragavv",
  "ragavie",
  "raghavie",
  "rockv",
]);

// Words ending in English/Indian-English phonetic rhymes of "-gavi" / "-ghavi" / "-gaby" / "-gbee" / "-kavi"
const RHYME_SUFFIX_RE =
  /^(?:[a-z]{0,5})?(?:g[h]?|k)(?:a{1,2}|e|i|o|u)?(?:v|b|w|ph)(?:i|ee|y|ey|ie|e)$/i;

// Avoid everyday English dictionary words that happen to satisfy broad consonant patterns
const NON_WAKE_ENGLISH = new Set([
  "every",
  "gravy",
  "heavy",
  "navy",
  "wavy",
  "savvy",
  "cavy",
  "baby",
  "maybe",
  "hobby",
  "lobby",
  "gabby",
  "shabby",
  "tabby",
  "flabby",
  "cabby",
  "crabby",
  "ruby",
  "tubby",
  "hubby",
  "chubby",
  "grubby",
  "shrubby",
  "scrubby",
  "snobby",
  "knobby",
  "webby",
  "pebbly",
  "cove",
  "cave",
  "gave",
  "wave",
  "save",
  "love",
  "above",
  "give",
  "live",
  "have",
  "behave",
  "forgive",
  "archive",
  "receive",
  "believe",
  "achieve",
  "kobe",
  "adobe",
  "maybe",
  "zombie",
  "newbie",
  "freebie",
  "barbie",
  "derby",
  "herby",
  "curvy",
  "nervy",
  "privy",
  "divvy",
  "skivvy",
  "bevy",
  "levy",
  "envy",
  "ivy",
  "kovie",
  "movie",
  "groovy",
  "agame",
  "agrave",
]);

const VOICE_CHAT_COMMAND_RE =
  /\b(?:(?:open|start|launch|wake(?:\s+up)?|awake|activate|enable|switch\s+to|go\s+to|enter)\s+(?:the\s+)?(?:voice\s*chat|voice\s*mode|voice\s*call|voice\s*assistant|vc\s*chat))\b(.*)$/i;

const SHORT_WAKE_RE =
  /\b(?:wake\s*up|awake|start\s*call|resume(?:\s*call)?|start\s*listening|unpause)\b(.*)$/i;

const FILLER_ONLY_RE =
  /^(?:please|now|for\s+me|thanks|thank\s+you|uh|um|hey|ok|okay|hi|yo|and\s+all)+$/i;

function normalizeTranscript(raw = "") {
  return String(raw)
    .replace(/\s+/g, " ")
    .replace(/^[\s"'`.,!?;:-]+|[\s"'`.,!?;:-]+$/g, "")
    .trim();
}

function phoneticSkeleton(token = "") {
  return token
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/(.)\1+/g, "$1")
    .replace(/gh/g, "g")
    .replace(/[bw]/g, "v")
    .replace(/(?:ee|ie|ey|y|e)$/g, "i");
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diag = i - 1;
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const nextDiag = prev[j];
      if (a[i - 1] === b[j - 1]) {
        prev[j] = diag;
      } else {
        prev[j] = 1 + Math.min(prev[j - 1], prev[j], diag);
      }
      diag = nextDiag;
    }
  }
  return prev[b.length];
}

function matchesRagaviRhyme(cleanToken) {
  if (!cleanToken || cleanToken.length < 4 || NON_WAKE_ENGLISH.has(cleanToken)) {
    return false;
  }
  // Exact phonetic rhyme families: *gavi, *ghavi, *gabi, *gaby, *gbee, *gawi, *govi, *kavi, (aa)ravi
  if (
    /(?:g[h]?a{1,2}[vbw]|go[vbw]|gu[vbw]|ka{1,2}[vb])(?:i|ee|y|ey|ie|e)?$/i.test(cleanToken) ||
    /^(?:a{0,2})?ra{1,2}v(?:i|ee|y)$/i.test(cleanToken)
  ) {
    return cleanToken.length >= 4 && cleanToken.length <= 12;
  }
  // Shortened syllables after g/k + v/b + vowel ("rgbi", "agbee", "ugabi", "rogbee", "kagbe")
  if (cleanToken.length >= 5 && RHYME_SUFFIX_RE.test(cleanToken)) {
    const sk = phoneticSkeleton(cleanToken);
    if (levenshtein(sk.slice(-5), "agavi") <= 2 || levenshtein(sk.slice(-5), "ugavi") <= 2) {
      return true;
    }
  }
  return false;
}

function isRagaviPhonetic(token, { standalone = false, strictDist = 2 } = {}) {
  const clean = (token || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!clean || NON_WAKE_ENGLISH.has(clean)) return false;
  if (EXPLICIT_RAGAVI_PHONETICS.has(clean)) return true;
  if (matchesRagaviRhyme(clean)) return true;

  const sk = phoneticSkeleton(clean);
  if (sk.length < 4 || sk.length > 11 || NON_WAKE_ENGLISH.has(sk)) return false;

  const distRagavi = levenshtein(sk, "ragavi");
  const startsLikeRagavi = sk.startsWith("r") || sk.startsWith("ag");

  if (standalone) {
    return startsLikeRagavi && distRagavi <= strictDist;
  }

  // With an explicit greeting ("hey <word>", "wake up <word>"), allow slightly looser match
  if (startsLikeRagavi && distRagavi <= 2) return true;
  if (/^(?:rag|rog|rug|kag|bag|mag|nag|sag)[a-z]{1,6}$/.test(sk)) return true;
  return distRagavi <= 2 && sk.includes("g");
}

function cleanTrailingPrompt(raw = "", { allowShortWake = false } = {}) {
  let cleaned = normalizeTranscript(raw);
  if (!cleaned) return "";

  // Strip repeated wake words if user shouted "ragavi, raagavi" or "hey rugby, agabee"
  for (let pass = 0; pass < 4; pass += 1) {
    const words = cleaned.split(/\s+/);
    const cleanWords = words.map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, ""));
    if (words.length >= 2 && WAKE_GREETINGS.has(cleanWords[0]) && isRagaviPhonetic(cleanWords[1])) {
      cleaned = normalizeTranscript(words.slice(2).join(" "));
      continue;
    }
    if (words.length >= 1 && isRagaviPhonetic(cleanWords[0], { standalone: true })) {
      cleaned = normalizeTranscript(words.slice(1).join(" "));
      continue;
    }
    if (
      words.length >= 2 &&
      isRagaviPhonetic(`${cleanWords[0]}${cleanWords[1]}`, { standalone: true, strictDist: 1 })
    ) {
      cleaned = normalizeTranscript(words.slice(2).join(" "));
      continue;
    }
    if (words.length === 1 && allowShortWake && cleanWords[0] === "awake") {
      return "";
    }
    break;
  }

  if (!cleaned || FILLER_ONLY_RE.test(cleaned)) {
    return "";
  }
  return cleaned;
}

export function parseWakeCommand(transcript = "", { allowShortWake = false } = {}) {
  const normalized = normalizeTranscript(transcript);
  if (!normalized) {
    return { matched: false, wakePhrase: "", trailingPrompt: "" };
  }

  // 1. Explicit "open/start/awake voice chat" anywhere in transcript
  const vcMatch = normalized.match(VOICE_CHAT_COMMAND_RE);
  if (vcMatch) {
    const trailingPrompt = cleanTrailingPrompt(vcMatch[1] || "", { allowShortWake });
    const phrase = vcMatch[0].slice(0, vcMatch[0].length - (vcMatch[1]?.length || 0)).trim();
    return {
      matched: true,
      wakePhrase: normalizeTranscript(phrase) || normalized,
      trailingPrompt,
    };
  }

  // 2. Scan word sequences for greeting + rhyme OR standalone Ragavi rhyme ("ragavi", "agabee", "rugby", "bagavi", etc.)
  const rawWords = normalized.split(" ");
  const cleanWords = rawWords.map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, ""));

  for (let i = 0; i < cleanWords.length; i += 1) {
    const w = cleanWords[i];
    if (!w) continue;

    let greetingLen = 0;
    if (WAKE_GREETINGS.has(w)) {
      greetingLen = 1;
      if (w === "wake" && cleanWords[i + 1] === "up") {
        greetingLen = 2;
      } else if (w === "hey" && cleanWords[i + 1] === "there") {
        greetingLen = 2;
      }
    }

    if (greetingLen > 0) {
      const nameIdx = i + greetingLen;
      const singleName = cleanWords[nameIdx] || "";
      const joinedPair =
        nameIdx + 1 < cleanWords.length ? `${singleName}${cleanWords[nameIdx + 1]}` : "";

      if (joinedPair && isRagaviPhonetic(joinedPair, { strictDist: 1 })) {
        return {
          matched: true,
          wakePhrase: rawWords.slice(i, nameIdx + 2).join(" "),
          trailingPrompt: cleanTrailingPrompt(rawWords.slice(nameIdx + 2).join(" "), {
            allowShortWake,
          }),
        };
      }

      if (isRagaviPhonetic(singleName)) {
        return {
          matched: true,
          wakePhrase: rawWords.slice(i, nameIdx + 1).join(" "),
          trailingPrompt: cleanTrailingPrompt(rawWords.slice(nameIdx + 1).join(" "), {
            allowShortWake,
          }),
        };
      }
    }

    // Standalone 3-word or 2-word split rhyme (e.g. "rock a bee", "rag a vi", "a gaby", "raga v")
    const tripleWord =
      i + 2 < cleanWords.length ? `${w}${cleanWords[i + 1]}${cleanWords[i + 2]}` : "";
    if (
      tripleWord &&
      (EXPLICIT_RAGAVI_PHONETICS.has(tripleWord) || matchesRagaviRhyme(tripleWord))
    ) {
      return {
        matched: true,
        wakePhrase: rawWords.slice(i, i + 3).join(" "),
        trailingPrompt: cleanTrailingPrompt(rawWords.slice(i + 3).join(" "), { allowShortWake }),
      };
    }

    const pairWord = i + 1 < cleanWords.length ? `${w}${cleanWords[i + 1]}` : "";
    if (pairWord && isRagaviPhonetic(pairWord, { standalone: true, strictDist: 1 })) {
      return {
        matched: true,
        wakePhrase: rawWords.slice(i, i + 2).join(" "),
        trailingPrompt: cleanTrailingPrompt(rawWords.slice(i + 2).join(" "), { allowShortWake }),
      };
    }

    if (isRagaviPhonetic(w, { standalone: true })) {
      let endIdx = i + 1;
      if (
        endIdx < cleanWords.length &&
        /^(?:wake|awake|listen|start|open)$/.test(cleanWords[endIdx])
      ) {
        endIdx += cleanWords[endIdx] === "wake" && cleanWords[endIdx + 1] === "up" ? 2 : 1;
      }
      return {
        matched: true,
        wakePhrase: rawWords.slice(i, endIdx).join(" "),
        trailingPrompt: cleanTrailingPrompt(rawWords.slice(endIdx).join(" "), { allowShortWake }),
      };
    }
  }

  // 3. Inside paused Voice Chat, allow short commands like "wake up", "start listening"
  if (allowShortWake) {
    const shortMatch = normalized.match(SHORT_WAKE_RE);
    if (shortMatch) {
      const trailingPrompt = cleanTrailingPrompt(shortMatch[1] || "", { allowShortWake });
      const phrase = shortMatch[0]
        .slice(0, shortMatch[0].length - (shortMatch[1]?.length || 0))
        .trim();
      return {
        matched: true,
        wakePhrase: normalizeTranscript(phrase) || normalized,
        trailingPrompt,
      };
    }
  }

  return { matched: false, wakePhrase: "", trailingPrompt: "" };
}

export function playWakeChime() {
  if (typeof window === "undefined") return;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;

  try {
    const ctx = new Ctx();
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    const notes = [523.25, 783.99];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const startAt = now + idx * 0.085;
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, startAt);
      gain.gain.setValueAtTime(0.0001, startAt);
      gain.gain.exponentialRampToValueAtTime(0.055, startAt + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startAt);
      osc.stop(startAt + 0.17);
    });
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 500);
  } catch {
    // Ignore autoplay/WebAudio restrictions
  }
}
