export class ApiError extends Error {
  constructor(message, { status = 0, code = "UNKNOWN_ERROR", detail = null } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

export function getApiBaseUrl(overrideBaseUrl) {
  const envUrl =
    typeof import.meta !== "undefined" && import.meta.env
      ? import.meta.env.VITE_API_BASE_URL
      : "";
  const raw = overrideBaseUrl || envUrl || "https://ragavibackend.onrender.com";
  return raw.trim().replace(/\/+$/, "");
}

function mapStatusToError(status, detail) {
  let code = "API_ERROR";
  if (status === 401) code = "UNAUTHORIZED";
  else if (status === 403) code = "FORBIDDEN";
  else if (status === 409) code = "CONFLICT";
  else if (status === 429) code = "RATE_LIMIT";
  else if (status >= 502 && status <= 504) code = "BACKEND_UNAVAILABLE";

  return new ApiError(detail, { status, code, detail });
}

function parseSseFrames(chunkText) {
  const normalized = chunkText.replace(/\r\n/g, "\n");
  const blocks = normalized.split("\n\n");
  const rest = blocks.pop() || "";
  const events = [];

  for (const block of blocks) {
    if (!block.trim()) continue;
    let eventName = "message";
    const dataLines = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) continue;
    const rawData = dataLines.join("\n");
    try {
      events.push({ event: eventName, data: JSON.parse(rawData) });
    } catch {
      events.push({ event: eventName, data: { raw: rawData } });
    }
  }

  return { events, rest };
}

export function createApiClient({ baseUrl, fetchImpl } = {}) {
  const resolvedBaseUrl = getApiBaseUrl(baseUrl);
  const fetcher = fetchImpl || fetch;

  async function request(
    path,
    { method = "GET", token = null, body = null, isFormData = false, timeoutMs = 45000 } = {}
  ) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const headers = {};
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (body && !isFormData) {
      headers["Content-Type"] = "application/json";
    }

    let response;
    try {
      response = await fetcher(`${resolvedBaseUrl}${path}`, {
        method,
        headers,
        body: body ? (isFormData ? body : JSON.stringify(body)) : undefined,
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      if (err && err.name === "AbortError") {
        throw new ApiError(
          "The request timed out before the server finished responding. Check the backend terminal logs or retry in a few seconds.",
          { status: 504, code: "BACKEND_TIMEOUT" }
        );
      }
      throw new ApiError(
        "Unable to reach the backend API server. Verify it is running or waking up from cloud sleep.",
        { status: 0, code: "BACKEND_UNAVAILABLE" }
      );
    }

    clearTimeout(timer);

    let data = null;
    const contentType = response.headers?.get("content-type") || "";
    if (contentType.includes("application/json")) {
      try {
        data = await response.json();
      } catch {
        data = null;
      }
    }

    if (!response.ok) {
      const detail = data?.detail || response.statusText || "Request failed";
      throw mapStatusToError(response.status, detail);
    }

    return data;
  }

  async function streamChat(
    {
      question,
      conversationId = null,
      documentIds = null,
      assistantMode = "strict_rag",
      voiceMode = false,
    },
    token,
    { onMeta, onStatus, onToken, signal } = {}
  ) {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 90000);

    const onExternalAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        const abortErr = new Error("Aborted");
        abortErr.name = "AbortError";
        throw abortErr;
      }
      signal.addEventListener("abort", onExternalAbort, { once: true });
    }

    const headers = { "Content-Type": "application/json" };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    let response;
    try {
      response = await fetcher(`${resolvedBaseUrl}/chat/stream`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          question,
          conversation_id: conversationId,
          document_ids: documentIds && documentIds.length > 0 ? documentIds : null,
          assistant_mode: assistantMode,
          voice_mode: voiceMode,
        }),
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onExternalAbort);
      if (err && err.name === "AbortError") {
        if (timedOut) {
          throw new ApiError(
            "RAGAVI took too long to stream a response. Please retry in a few seconds.",
            { status: 504, code: "BACKEND_TIMEOUT" }
          );
        }
        throw err;
      }
      throw new ApiError(
        "Unable to reach the backend API server. Verify it is running or waking up from cloud sleep.",
        { status: 0, code: "BACKEND_UNAVAILABLE" }
      );
    }

    if (!response.ok) {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onExternalAbort);
      let detail = response.statusText || "Request failed";
      try {
        const errJson = await response.json();
        if (errJson?.detail) detail = errJson.detail;
      } catch {
        // ignore JSON parse failure on non-JSON error bodies
      }
      throw mapStatusToError(response.status, detail);
    }

    if (!response.body || typeof response.body.getReader !== "function") {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onExternalAbort);
      const rawText = await response.text();
      const { events } = parseSseFrames(`${rawText}\n\n`);
      let finalPayload = null;
      for (const evt of events) {
        if (evt.event === "meta") onMeta?.(evt.data);
        else if (evt.event === "status") onStatus?.(evt.data);
        else if (evt.event === "token") onToken?.(evt.data.text || "");
        else if (evt.event === "error") {
          throw mapStatusToError(evt.data.status_code || 502, evt.data.detail || "Streaming error");
        } else if (evt.event === "done") finalPayload = evt.data;
      }
      return finalPayload;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let finalPayload = null;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const { events, rest } = parseSseFrames(buffer);
        buffer = rest;

        for (const evt of events) {
          if (evt.event === "meta") {
            onMeta?.(evt.data);
          } else if (evt.event === "status") {
            onStatus?.(evt.data);
          } else if (evt.event === "token") {
            onToken?.(evt.data.text || "");
          } else if (evt.event === "error") {
            throw mapStatusToError(
              evt.data.status_code || 502,
              evt.data.detail || "Streaming failed"
            );
          } else if (evt.event === "done") {
            finalPayload = evt.data;
          }
        }
      }

      if (buffer.trim()) {
        const { events } = parseSseFrames(`${buffer}\n\n`);
        for (const evt of events) {
          if (evt.event === "token") onToken?.(evt.data.text || "");
          else if (evt.event === "error") {
            throw mapStatusToError(
              evt.data.status_code || 502,
              evt.data.detail || "Streaming failed"
            );
          } else if (evt.event === "done") finalPayload = evt.data;
        }
      }
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onExternalAbort);
    }

    return finalPayload;
  }

  return {
    baseUrl: resolvedBaseUrl,

    checkHealth() {
      return request("/health", { timeoutMs: 12000 });
    },

    listDocuments(token) {
      return request("/documents", { token });
    },

    uploadDocument(file, token) {
      const formData = new FormData();
      formData.append("file", file);
      return request("/documents/upload", {
        method: "POST",
        token,
        body: formData,
        isFormData: true,
        timeoutMs: 150000,
      });
    },

    deleteDocument(documentId, token) {
      return request(`/documents/${documentId}`, {
        method: "DELETE",
        token,
      });
    },

    queryChat(
      {
        question,
        conversationId = null,
        documentIds = null,
        assistantMode = "strict_rag",
        voiceMode = false,
      },
      token
    ) {
      return request("/chat/query", {
        method: "POST",
        token,
        body: {
          question,
          conversation_id: conversationId,
          document_ids: documentIds && documentIds.length > 0 ? documentIds : null,
          assistant_mode: assistantMode,
          voice_mode: voiceMode,
        },
        timeoutMs: 60000,
      });
    },

    streamChat,

    getChatSuggestions({ documentIds = null, refreshSeed = null } = {}, token) {
      return request("/chat/suggestions", {
        method: "POST",
        token,
        body: {
          document_ids: documentIds && documentIds.length > 0 ? documentIds : null,
          refresh_seed: refreshSeed,
        },
        timeoutMs: 12000,
      });
    },

    transcribeVoice(audioBlob, token) {
      const formData = new FormData();
      formData.append("file", audioBlob, "voice.webm");
      return request("/voice/transcribe", {
        method: "POST",
        token,
        body: formData,
        isFormData: true,
        timeoutMs: 30000,
      });
    },

    async synthesizeSpeech(
      { text, voice = "en-US-EmmaNeural", rate = 1.05, signal } = {},
      token
    ) {
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 20000);

      const onExternalAbort = () => controller.abort();
      if (signal) {
        if (signal.aborted) {
          clearTimeout(timer);
          const abortErr = new Error("Aborted");
          abortErr.name = "AbortError";
          throw abortErr;
        }
        signal.addEventListener("abort", onExternalAbort, { once: true });
      }

      const headers = { "Content-Type": "application/json" };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      let response;
      try {
        response = await fetcher(`${resolvedBaseUrl}/voice/speak`, {
          method: "POST",
          headers,
          body: JSON.stringify({ text, voice, rate }),
          signal: controller.signal,
        });
      } catch (err) {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onExternalAbort);
        if (err && err.name === "AbortError") {
          if (timedOut) {
            throw new ApiError("Voice synthesis timed out.", {
              status: 504,
              code: "BACKEND_TIMEOUT",
            });
          }
          throw err;
        }
        throw new ApiError(
          "Unable to reach the backend API server for neural voice synthesis.",
          { status: 0, code: "BACKEND_UNAVAILABLE" }
        );
      }

      try {
        if (!response.ok) {
          let detail = response.statusText || "Speech synthesis failed";
          try {
            const errJson = await response.json();
            if (errJson?.detail) detail = errJson.detail;
          } catch {
            // ignore non-JSON error payloads
          }
          throw mapStatusToError(response.status, detail);
        }
        return await response.arrayBuffer();
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onExternalAbort);
      }
    },

    listConversations(token) {
      return request("/conversations", { token });
    },

    getConversationMessages(conversationId, token) {
      return request(`/conversations/${conversationId}/messages`, { token });
    },

    deleteConversation(conversationId, token) {
      return request(`/conversations/${conversationId}`, {
        method: "DELETE",
        token,
      });
    },

    deleteProfile(token) {
      return request("/auth/profile", {
        method: "DELETE",
        token,
      });
    },
  };
}

export const apiClient = createApiClient();
