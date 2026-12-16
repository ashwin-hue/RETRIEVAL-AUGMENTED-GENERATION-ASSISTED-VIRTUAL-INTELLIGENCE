function cleanTableRow(line) {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return line;

  // Strip Markdown pipe-table separator rows such as |---|---|
  const strippedPipes = trimmed.replace(/^\|/, "").replace(/\|$/, "");
  const cells = strippedPipes.split("|").map((cell) => cell.trim());
  const isSeparator = cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c) || c === "");
  if (isSeparator) return null;

  return cells.filter(Boolean).join(" — ");
}

export function formatReadableText(rawText = "") {
  if (!rawText) return "";

  const normalized = String(rawText).replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const cleanedLines = [];

  for (const rawLine of lines) {
    // Drop standalone horizontal rules (---, ***, ___)
    if (/^\s*([-*_])\1{2,}\s*$/.test(rawLine)) {
      continue;
    }

    // Drop fenced code delimiters like ```python or ```
    if (/^\s*```/.test(rawLine)) {
      continue;
    }

    let line = rawLine;

    // Convert Markdown table rows into crisp plain-text lines
    if (/^\s*\|.*\|\s*$/.test(line) || (line.includes("|") && /^\s*\|/.test(line))) {
      const converted = cleanTableRow(line);
      if (converted === null) continue;
      line = converted;
    }

    // Strip heading hashtags (### Title -> Title)
    line = line.replace(/^\s{0,3}#{1,6}\s+/, "");

    // Strip blockquote markers (> text -> text)
    line = line.replace(/^\s{0,3}>\s?/, "");

    // Strip unordered list bullets (- Item / * Item / + Item -> Item)
    line = line.replace(/^\s*[-*+]\s+/, "");

    // Strip inline Markdown emphasis, links, and code backticks
    line = line
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
      .replace(/`([^`\n]+)`/g, "$1")
      .replace(/\*\*([^*\n]*?)\*\*/g, "$1")
      .replace(/__([^_\n]*?)__/g, "$1")
      .replace(/~~([^~\n]*?)~~/g, "$1")
      .replace(/(^|[\s(])\*([^*\s][^*\n]*?)\*(?=$|[\s.,!?;:)])/g, "$1$2")
      .replace(/(^|[\s(])_([^_\s][^_\n]*?)_(?=$|[\s.,!?;:)])/g, "$1$2")
      .replace(/\*\*/g, "");

    cleanedLines.push(line);
  }

  return cleanedLines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const TITLE_LEAD_PATTERNS = [
  /^(?:hey|hi|hello)\s+(?:ragavi[,!.\s]*)/i,
  /^(?:can|could|would|will)\s+you\s+(?:please\s+)?/i,
  /^please\s+/i,
  /^(?:tell\s+me\s+about|tell\s+me|explain\s+to\s+me|explain|describe|summarize|define)\s+/i,
  /^(?:give\s+me\s+(?:an\s+overview\s+of|a\s+summary\s+of)?)\s*/i,
  /^(?:what\s+(?:is|are|was|were|does|do)|what's|whats)\s+/i,
  /^(?:how\s+(?:does|do|to|is|are)|why\s+(?:is|are|does|do)|where\s+is|when\s+is|who\s+is)\s+/i,
  /^(?:how\s+much\s+(?:is|are|does)\s+)/i,
  /^(?:the|a|an)\s+/i,
];

const TITLE_ACRONYMS = new Set([
  "rag",
  "ai",
  "ml",
  "llm",
  "pdf",
  "pdfs",
  "api",
  "sql",
  "ui",
  "ux",
  "mbse",
  "iot",
  "http",
  "jwt",
  "sse",
  "ragavi",
]);

const TITLE_SMALL_WORDS = new Set(["of", "in", "on", "to", "for", "and", "or", "the", "a", "an", "with", "vs"]);

export function deriveConversationTitle(rawText = "") {
  const cleaned = String(rawText || "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[?!.,:;\s]+|[?!.,:;\s]+$/g, "");

  if (!cleaned) return "New Conversation";

  if (["hi", "hello", "hey", "hi ragavi", "hello ragavi", "hey ragavi", "how are you"].includes(cleaned.toLowerCase())) {
    return "Quick Conversation";
  }

  let topic = cleaned;
  for (let pass = 0; pass < 4; pass += 1) {
    const prev = topic;
    for (const pattern of TITLE_LEAD_PATTERNS) {
      topic = topic.replace(pattern, "").trim();
    }
    if (topic === prev) break;
  }

  const candidate = topic || cleaned;
  const words = candidate.split(" ").filter(Boolean).slice(0, 6);
  const formatted = words.map((word, idx) => {
    const bare = word.replace(/[^a-zA-Z0-9-]/g, "").toLowerCase();
    if (TITLE_ACRONYMS.has(bare)) return word.toUpperCase();
    if (idx > 0 && TITLE_SMALL_WORDS.has(bare)) return bare;
    return word.charAt(0).toUpperCase() + word.slice(1);
  });

  const title = formatted.join(" ").replace(/[?!.,:;\s]+$/g, "").trim() || "New Conversation";
  return title.length <= 52 ? title : `${title.slice(0, 49).trimEnd()}...`;
}
