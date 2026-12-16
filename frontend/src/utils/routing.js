const TAB_TO_PATH = {
  dashboard: "/overview",
  documents: "/documents",
  chat: "/chat",
  voice: "/voice",
};

const PATH_TO_TAB = {
  "/": "dashboard",
  "/index.html": "dashboard",
  "/overview": "dashboard",
  "/dashboard": "dashboard",
  "/auth/callback": "dashboard",
  "/documents": "documents",
  "/chat": "chat",
  "/voice": "voice",
};

export function normalizePathname(pathname = "/") {
  if (!pathname || typeof pathname !== "string") return "/";
  const trimmed = pathname.trim();
  if (!trimmed || trimmed === "/") return "/";
  const withoutTrailing = trimmed.replace(/\/+$/, "");
  return withoutTrailing.startsWith("/") ? withoutTrailing : `/${withoutTrailing}`;
}

export function resolveRoute(pathname = "/") {
  const normalized = normalizePathname(pathname);
  const lower = normalized.toLowerCase();
  const tab = PATH_TO_TAB[lower] || null;
  return {
    isKnown: Boolean(tab),
    tab,
    pathname: normalized,
  };
}

export function pathForTab(tabId) {
  return TAB_TO_PATH[tabId] || "/";
}
