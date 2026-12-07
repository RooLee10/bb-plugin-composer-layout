import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { baseUrl, generationConnection, generationRequest, safeErrorDetail, type generationErrorCode } from "./ai-connection.ts";
import { getCopy } from "./locale.ts";
import { expandEndpoint, missingVariables, redactor } from "./endpoints.ts";
import { readKeys } from "./endpoint-keys.ts";
import type { z } from "zod";

const endpoint = "https://chatgpt.com/backend-api/codex/responses";
const instructions = "Follow the user's instructions. Return only the requested text.";
const invalidCodexText = "codexInvalidText";
const generationTimeoutMs = 60_000;
const knownMimeTypes = new Set(["text/event-stream", "text/plain", "text/html", "application/json", "application/octet-stream"]);

class GenerationFailure extends Error {
  readonly code: z.infer<typeof generationErrorCode>;
  readonly detail?: string;
  constructor(code: z.infer<typeof generationErrorCode>, detail?: string) {
    super(getCopy("en")[code] + (detail ? " " + detail : ""));
    this.code = code;
    this.detail = detail;
  }
}
class CodexFailure extends GenerationFailure {}

function object(value: unknown): Record<string, unknown> | undefined {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
}

function nonEmpty(value: unknown) {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function jwtPayload(token: string | undefined) {
  const parts = token?.split(".");
  if (parts?.length !== 3 || !parts[1]) return;
  try {
    return object(JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")));
  } catch {
    return undefined;
  }
}

async function readChatGptAuth() {
  const path = resolve(process.env.CODEX_HOME?.trim() || join(homedir(), ".codex"), "auth.json");
  const raw = await readFile(path, "utf8").catch(() => {
    throw new CodexFailure("codexSignInRead");
  });
  let auth;
  try {
    auth = object(JSON.parse(raw));
  } catch {
    throw new CodexFailure("codexSignInMalformed");
  }
  const mode = nonEmpty(auth?.auth_mode);
  if (mode === "apikey" || mode === "apiKey" || (!mode && nonEmpty(auth?.OPENAI_API_KEY))) {
    throw new CodexFailure("codexSignInApiKey");
  }
  const tokens = object(auth?.tokens);
  const accessToken = nonEmpty(tokens?.access_token);
  const payload = jwtPayload(accessToken);
  const claimPath = "https://api.openai.com/auth";
  const claims = object(payload?.[claimPath]);
  const idToken = nonEmpty(tokens?.id_token);
  const idClaims = idToken ? object(jwtPayload(idToken)?.[claimPath]) : object(tokens?.id_token);
  const accountId = nonEmpty(tokens?.account_id) ?? nonEmpty(claims?.chatgpt_account_id) ??
    nonEmpty(idClaims?.chatgpt_account_id);
  if (!accessToken || !accountId) throw new CodexFailure("codexSignInIncomplete");
  if (typeof payload?.exp === "number" && Date.now() >= payload.exp * 1_000) {
    throw new CodexFailure("codexSignInExpired");
  }
  const isFedramp = claims?.chatgpt_account_is_fedramp === true || idClaims?.chatgpt_account_is_fedramp === true;
  return { accessToken, accountId, isFedramp };
}

function completedText(response: Record<string, unknown> | undefined) {
  if (!Array.isArray(response?.output)) return;
  const parts: string[] = [];
  for (const item of response.output) {
    const content = object(item)?.content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      const value = object(part);
      if (value?.type === "refusal") throw new CodexFailure("codexRefused");
      if (value?.type === "output_text" || value?.type === "text") {
        const text = nonEmpty(value.text) ?? nonEmpty(value.output_text);
        if (text) parts.push(text);
      }
    }
  }
  return parts.length ? parts.join("") : undefined;
}

async function readCodexText(response: Response, firstDelta: () => void) {
  const reader = response.body?.getReader();
  if (!reader) throw new CodexFailure(invalidCodexText);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const separator = /\r?\n\r?\n/u;
  let buffer = "";
  let text = "";
  let gotText = false;
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) throw new CodexFailure("codexStreamEnded");
      bytes += value.byteLength;
      if (bytes > 2 * 1024 * 1024) throw new CodexFailure("codexStreamLimit");
      buffer += decoder.decode(value, { stream: true });
      for (let boundary = separator.exec(buffer); boundary; boundary = separator.exec(buffer)) {
        const data = buffer.slice(0, boundary.index).split(/\r?\n/u)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart()).join("\n").trim();
        buffer = buffer.slice(boundary.index + boundary[0].length);
        if (!data) continue;
        if (data === "[DONE]") return text;
        const event = object(JSON.parse(data));
        if (typeof event?.type !== "string") throw new CodexFailure(invalidCodexText);
        switch (event.type) {
          case "response.output_text.delta": {
            if (typeof event.delta !== "string") throw new CodexFailure(invalidCodexText);
            if (!gotText && event.delta.trim()) {
              gotText = true;
              firstDelta();
            }
            text += event.delta;
            if (text.length > 16_000) throw new CodexFailure("codexTextLimit");
            break;
          }
          case "response.completed":
          case "response.done": {
            const response = object(event.response);
            if (response?.error || response?.status === "failed" || response?.status === "incomplete") {
              throw new CodexFailure("codexStreamError");
            }
            return completedText(response) ?? text;
          }
          case "response.refusal.delta":
          case "response.refusal.done":
            throw new CodexFailure("codexRefused");
          case "response.failed":
          case "response.incomplete":
          case "error":
            throw new CodexFailure("codexStreamError");
        }
      }
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export type SuggestionTimings = { httpMs?: number; httpStatus?: number; httpMime?: string; firstDeltaMs?: number };

async function generateCodexText(
  { model, reasoningEffort }: { model: string; reasoningEffort: string },
  prompt: string,
  signal: AbortSignal,
  timings?: SuggestionTimings,
) {
  const started = performance.now();
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(generationTimeoutMs)]);
  let receivedHeaders = false;
  try {
    deadline.throwIfAborted();
    const { accessToken, accountId, isFedramp } = await readChatGptAuth();
    deadline.throwIfAborted();
    const httpStarted = performance.now();
    const response = await fetch(endpoint, {
      method: "POST",
      redirect: "manual",
      signal: deadline,
      headers: {
        Authorization: "Bearer " + accessToken,
        "chatgpt-account-id": accountId,
        originator: "bb",
        "User-Agent": "bb-host-daemon",
        "OpenAI-Beta": "responses=experimental",
        Accept: "text/event-stream",
        "Content-Type": "application/json",
        ...(isFedramp ? { "X-OpenAI-Fedramp": "true" } : {}),
      },
      body: JSON.stringify({
        model,
        instructions,
        reasoning: { effort: reasoningEffort },
        store: false,
        stream: true,
        input: [{ role: "user", content: [{ type: "input_text", text: prompt }] }],
      }),
    });
    receivedHeaders = true;
    if (timings) {
      const mime = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
      timings.httpMs = Math.round(performance.now() - httpStarted);
      timings.httpStatus = response.status;
      timings.httpMime = mime ? (knownMimeTypes.has(mime) ? mime : "other") : "missing";
    }
    const challenge = response.headers.get("cf-mitigated")?.toLowerCase() === "challenge";
    if (!response.ok || challenge) {
      void response.body?.cancel().catch(() => {});
      const status = "HTTP " + response.status + ".";
      if (challenge) throw new CodexFailure("codexChallenge", status);
      throw new CodexFailure("codexRejected", status);
    }
    const output = await readCodexText(response, () => {
      if (timings) timings.firstDeltaMs = Math.round(performance.now() - started);
    });
    const text = output;
    if (!text.trim() || text.length > 16_000 || text.includes(accessToken) || text.includes(accountId)) {
      throw new CodexFailure(invalidCodexText);
    }
    return text;
  } catch (error) {
    if (signal.aborted) throw new CodexFailure("codexCancelled");
    if (deadline.aborted) throw new CodexFailure("codexTimeout");
    if (error instanceof CodexFailure) throw error;
    throw new CodexFailure(receivedHeaders ? "codexMalformed" : "codexConnectionFailed", safeErrorDetail(error));
  }
}

type OpenAIConnection = Extract<z.infer<typeof generationConnection>, { source: "openai-compatible" }>;

async function resolveEndpoint(connection: OpenAIConnection, dataDir?: string) {
  if (!connection.url.includes("${") && !baseUrl.safeParse(connection.url).success) throw new GenerationFailure("endpointInvalidUrl");
  if (missingVariables(connection, process.env).length) throw new GenerationFailure("endpointMissingVariable");
  let literalKey: string | null = null;
  if (connection.key.kind === "literal") {
    if (!connection.key.set || !dataDir) throw new GenerationFailure("endpointKeyUnset");
    const held = await readKeys(dataDir).then((keys) => keys[connection.id], () => undefined);
    if (!held || held.url !== connection.url) throw new GenerationFailure("endpointKeyUnsaved");
    literalKey = held.key;
  }
  const expanded = expandEndpoint(connection, process.env, literalKey);
  if (!baseUrl.safeParse(expanded.url).success) throw new GenerationFailure("endpointInvalidUrl");
  if (expanded.key !== null && (!expanded.key || expanded.key.length > 8192 || !/^[\x21-\x7e]+$/u.test(expanded.key))) {
    throw new GenerationFailure("endpointInvalidKey");
  }
  return { ...expanded, redact: redactor(connection, process.env, literalKey) };
}

export async function checkConnection(input: unknown, dataDir?: string) {
  const parsed = generationConnection.safeParse(input);
  if (!parsed.success) throw new GenerationFailure("invalidConnection");
  if (parsed.data.source === "codex") await readChatGptAuth();
  else await resolveEndpoint(parsed.data, dataDir);
}

async function generateEndpointText(connection: OpenAIConnection, prompt: string, signal: AbortSignal, dataDir?: string) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(generationTimeoutMs)]);
  let receivedHeaders = false;
  try {
    deadline.throwIfAborted();
    const { url, key, redact } = await resolveEndpoint(connection, dataDir);
    deadline.throwIfAborted();
    const response = await fetch(url + "/chat/completions", {
      method: "POST",
      redirect: "manual",
      signal: deadline,
      headers: { ...(key === null ? {} : { Authorization: "Bearer " + key }), "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ model: connection.model, messages: [{ role: "user", content: prompt }], stream: false, max_tokens: 1024 }),
    });
    receivedHeaders = true;
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw new GenerationFailure("endpointRejected", "HTTP " + response.status + ".");
    }
    const reader = response.body?.getReader();
    if (!reader) throw new GenerationFailure("endpointEmptyResponse");
    let bytes = 0;
    let raw = "";
    const decoder = new TextDecoder("utf-8", { fatal: true });
    try {
      for (;;) {
        deadline.throwIfAborted();
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 2 * 1024 * 1024) throw new GenerationFailure("endpointResponseLimit");
        raw += decoder.decode(value, { stream: true });
      }
      raw += decoder.decode();
    } finally {
      void reader.cancel().catch(() => {});
    }
    deadline.throwIfAborted();
    const result = object(JSON.parse(raw));
    const first = Array.isArray(result?.choices) ? object(result.choices[0]) : undefined;
    const message = object(first?.message);
    const text = message?.content;
    if (result?.error || first?.finish_reason !== "stop" || message?.refusal || typeof text !== "string" ||
        !text.trim() || text.length > 16_000 || redact(text) !== text) {
      throw new GenerationFailure("endpointInvalidText");
    }
    return text;
  } catch (error) {
    if (signal.aborted) throw new GenerationFailure("endpointCancelled");
    if (deadline.aborted) throw new GenerationFailure("endpointTimeout");
    if (error instanceof GenerationFailure) throw error;
    throw new GenerationFailure(receivedHeaders ? "endpointMalformed" : "endpointConnectionFailed", safeErrorDetail(error));
  }
}

export async function generateText(input: unknown, signal: AbortSignal, timings?: SuggestionTimings, dataDir?: string) {
  const parsed = generationRequest.safeParse(input);
  if (!parsed.success) {
    throw new GenerationFailure("invalidConnection");
  }
  const { connection, prompt } = parsed.data;
  return connection.source === "codex"
    ? generateCodexText(connection, prompt, signal, timings)
    : generateEndpointText(connection, prompt, signal, dataDir);
}

export function safeGenerationError(error: unknown) {
  const detail = error instanceof GenerationFailure ? error.detail : safeErrorDetail(error);
  return error instanceof GenerationFailure
    ? { code: error.code, ...(detail ? { detail } : {}) }
    : { code: "generateFailed" as const, ...(detail ? { detail } : {}) };
}
