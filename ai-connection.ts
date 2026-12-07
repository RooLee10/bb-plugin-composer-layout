import { z } from "zod";
import { endpointSchema, type Endpoint } from "./endpoints.ts";

export const connectionTag = "ai-connection";
export const serviceId = "subscription";
export type Source = "codex" | "openai-compatible";
export const choice = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/);
export const modelId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,255}$/);
export const baseUrl = z.string().min(1).max(2048).refine((value) => {
  try {
    const url = new URL(value);
    return value === value.trim() && /^https?:\/\//u.test(value) &&
      ["http:", "https:"].includes(url.protocol) && !!url.hostname &&
      !url.username && !url.password && !url.search && !url.hash &&
      !/[\s\\?#]/u.test(value) && !url.pathname.replace(/\/+$/u, "").endsWith("/chat/completions");
  } catch {
    return false;
  }
});
export const keyVariable = z.string().regex(/^(?:[A-Za-z_][A-Za-z0-9_]{0,127}|\$\{[A-Za-z_][A-Za-z0-9_]{0,127}\})$/)
  .transform((value) => value.startsWith("${") ? value.slice(2, -1) : value);
const codexModel = choice.refine((value) => value !== "off");
export const connectionSettings = z.object({
  enabled: z.boolean(),
  codex: z.object({ model: codexModel }).strict(),
  endpoints: z.array(endpointSchema).max(64).refine((items) => new Set(items.map(({ id }) => id)).size === items.length),
  suggestionEndpoint: z.string().min(2).max(64).nullable(),
}).strict();
export type ConnectionSettings = z.infer<typeof connectionSettings>;
export const connectionSnapshot = connectionSettings.extend({ revision: z.string().uuid() });
export type ConnectionSnapshot = z.infer<typeof connectionSnapshot>;
export function connectionValues({ enabled, codex, endpoints, suggestionEndpoint }: ConnectionSnapshot) {
  return connectionSettings.parse({ enabled, codex, endpoints, suggestionEndpoint });
}
export const connectionChange = z.object({ enabled: z.boolean().optional(), suggestionEndpoint: z.string().min(2).max(64).nullable().optional() })
  .strict().refine((value) => Object.keys(value).length > 0);
export const connectionSummary = z.object({ enabled: z.boolean(), endpoint: z.string().nullable(), endpoints: z.array(z.string()), revision: z.string().uuid() }).strict();
export const generationConnection = z.discriminatedUnion("source", [
  z.object({ source: z.literal("codex"), model: choice.refine((value) => value !== "auto" && value !== "off"), reasoningEffort: choice }).strict(),
  endpointSchema.extend({ source: z.literal("openai-compatible"), model: modelId }).strict(),
]);
export const textPrompt = z.string().min(1).max(64_000).refine((value) => !!value.trim());
export const generatedText = z.string().min(1).max(16_000);
export const generationRequest = z.object({ connection: generationConnection, prompt: textPrompt }).strict();
export const generationErrorCode = z.enum([
  "generateFailed", "invalidConnection", "codexSignInRead", "codexSignInMalformed", "codexSignInApiKey",
  "codexSignInIncomplete", "codexSignInExpired", "codexInvalidText", "codexRefused", "codexStreamEnded",
  "codexStreamLimit", "codexTextLimit", "codexStreamError", "codexChallenge", "codexRejected",
  "codexCancelled", "codexTimeout", "codexMalformed", "codexConnectionFailed", "endpointInvalidUrl",
  "endpointMissingVariable", "endpointKeyUnset", "endpointKeyUnsaved", "endpointInvalidKey", "endpointRejected",
  "endpointEmptyResponse", "endpointResponseLimit", "endpointInvalidText", "endpointCancelled", "endpointTimeout",
  "endpointMalformed", "endpointConnectionFailed",
]);
export const generationError = z.object({ code: generationErrorCode, detail: z.string().max(128).optional() }).strict();
export const generationResult = z.union([
  z.object({ ok: z.literal(true), text: generatedText }).strict(),
  generationError.extend({ ok: z.literal(false) }).strict(),
]);
export const hostConnectionStatus = z.union([
  z.object({ ready: z.literal(true) }).strict(),
  generationError.extend({ ready: z.literal(false) }).strict(),
]);
export function safeErrorDetail(error: unknown): string | undefined {
  // Error messages may contain credentials; only known machine codes and standard error types cross the boundary.
  const value = error as { code?: unknown; cause?: { code?: unknown } } | null;
  const code = value?.cause?.code ?? value?.code;
  if (typeof code === "string" && ["ECONNREFUSED", "ECONNRESET", "ECONNABORTED", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN",
    "EHOSTUNREACH", "ENETUNREACH", "EPIPE", "ENOENT", "EACCES", "EPERM", "UND_ERR_CONNECT_TIMEOUT",
    "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET", "UND_ERR_ABORTED"].includes(code)) return code;
  if (error instanceof SyntaxError) return "SyntaxError";
  if (error instanceof TypeError) return "TypeError";
}
export const connectionStatus = z.union([
  z.object({ ready: z.literal(true) }).strict(),
  z.object({ ready: z.literal(false), message: z.string().min(1).max(256) }).strict(),
]);

export function summarizeConnection(settings: ConnectionSnapshot) {
  return { enabled: settings.enabled, endpoint: settings.enabled ? settings.suggestionEndpoint : null,
    endpoints: settings.enabled ? settings.endpoints.map(({ id }) => id) : [], revision: settings.revision };
}

export const seconds = z.number().int().min(0).max(2147483);
export const suggestionPreferences = z.object({ enabled: z.boolean(), delay: seconds }).strict();

export function migratePreferences(saved: unknown, legacyModel: unknown, legacyDelay: unknown) {
  const previous = saved === undefined
    ? { enabled: legacyModel != null && legacyModel !== "off", model: legacyModel === "off" || legacyModel == null ? "auto" : legacyModel, delay: legacyDelay ?? 3 }
    : z.object({ enabled: z.boolean(), model: codexModel.optional(), delay: seconds }).parse(saved);
  return {
    preferences: suggestionPreferences.parse({ enabled: previous.enabled, delay: previous.delay }),
    connection: connectionSettings.parse({ enabled: false, codex: { model: previous.model ?? "auto" }, endpoints: [], suggestionEndpoint: null }),
  };
}

const legacyConnection = z.object({
  source: z.enum(["codex", "litellm"]), codex: z.object({ model: codexModel }).strict(),
  litellm: z.object({ url: z.string().max(2048), model: z.string().max(256), keyVariable: z.string().max(132) }).strict(),
  revision: z.string().uuid(),
}).strict();

export function migrateConnection(saved: unknown, initial: ConnectionSettings, revision: string): ConnectionSnapshot {
  if (saved === undefined) return connectionSnapshot.parse({ ...initial, revision });
  if (connectionSnapshot.safeParse(saved).success) return connectionSnapshot.parse(saved);
  const old = legacyConnection.parse(saved);
  const endpoints: Endpoint[] = old.litellm.url || old.litellm.model || old.litellm.keyVariable ? [{
    id: "endpoint", url: baseUrl.parse(old.litellm.url), model: modelId.parse(old.litellm.model),
    key: { kind: "variable", reference: "${" + keyVariable.parse(old.litellm.keyVariable) + "}" },
  }] : [];
  return connectionSnapshot.parse({ enabled: old.source === "litellm", codex: old.codex, endpoints,
    suggestionEndpoint: endpoints[0]?.id ?? null, revision });
}
