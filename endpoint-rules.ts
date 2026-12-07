/**
 * What a card's Save, and the plugin's command, may do to the Endpoints: the
 * rules an Endpoint must meet and what changing one does to the literal key it
 * holds, and what both say when there is none to list. Pure: it reads the saved Endpoints and answers with the Endpoint to
 * store and what the host entry's key file must do, and names no framework.
 */
import { z } from "zod";
import { endpointSchema, type Endpoint, type EndpointKey } from "./endpoints.ts";
import { baseUrl, modelId } from "./ai-connection.ts";
import { getCopy, type Copy } from "./locale.ts";

export const endpointDraft = z.object({ id: z.string().max(64), url: z.string().max(2048), model: z.string().max(256), key: z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }).strict(),
  z.object({ kind: z.literal("variable"), reference: z.string().max(132) }).strict(),
  z.object({ kind: z.literal("literal"), value: z.string().max(8192).nullable() }).strict(),
]) }).strict();
export const saveResult = z.union([
  z.object({ ok: z.literal(true), endpoints: z.array(endpointSchema) }).strict(),
  z.object({ ok: z.literal(false), fields: z.object({ id: z.string().optional(), url: z.string().optional(), model: z.string().optional(), key: z.string().optional() }).strict() }).strict(),
  z.object({ ok: z.literal(false), problem: z.string() }).strict(),
]);

/** What a card holds for the key: the kind chosen and what was typed. */
export type KeyDraft =
  | { kind: "none" }
  | { kind: "variable"; reference: string }
  /** `value` is the key typed; null when nothing was typed, which keeps the key saved. */
  | { kind: "literal"; value: string | null };

/** What a card holds when Save is pressed. */
export interface Draft {
  id: string;
  url: string;
  model: string;
  key: KeyDraft;
}

export type Field = "id" | "url" | "model" | "key";
export type FieldErrors = Partial<Record<Field, string>>;

/** What the key file must do for the Endpoint to hold the key it is saved with. */
export type KeyFileAction = { do: "keep" } | { do: "put"; key: string } | { do: "remove" };

export type Plan =
  | { ok: true; endpoint: Endpoint; keyFile: KeyFileAction }
  /** A field is refused; `fields` names each with why. */
  | { ok: false; fields: FieldErrors }
  /** Not a field's fault: the Endpoint to edit is gone, or is already there. */
  | { ok: false; problem: string };

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const VARIABLE = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/;
/** bb refuses a service id outside these lengths, and these two ids. */
const ID_LENGTH = { min: 2, max: 64 };
const RESERVED_IDS = ["automatic", "off"];

/**
 * Whether saving `url` for the Endpoint as saved clears its literal key: a key
 * only reaches the server it was typed for, so a changed URL deletes it.
 */
export function clearsLiteralKey(saved: Endpoint | null | undefined, url: string): boolean {
  return holdsLiteralKey(saved) && saved.url !== url.trim();
}

/** Whether the Endpoint as saved holds a literal key. */
export function holdsLiteralKey(saved: Endpoint | null | undefined): saved is Endpoint & { key: { kind: "literal"; set: true } } {
  return saved?.key.kind === "literal" && saved.key.set;
}

/** Whether `key` is a `${NAME}` reference. */
export const isVariableReference = (key: string): boolean => VARIABLE.test(key);

/** Why `id` is not an Endpoint id, or null. */
export function idError(id: string, copy = getCopy("en")): string | null {
  if (!ID_PATTERN.test(id)) return copy.endpointIdFormat;
  if (id.length < ID_LENGTH.min || id.length > ID_LENGTH.max) return copy.endpointIdLength;
  if (id === "subscription" || RESERVED_IDS.includes(id)) return copy.endpointIdReserved;
  return null;
}

/** Why `url` is not an Endpoint url, or null. */
export function urlError(url: string, copy = getCopy("en")): string | null {
  const sample = url.replace(/^\$\{[A-Za-z_][A-Za-z0-9_]*\}/u, "https://example.test")
    .replace(/\$\{[A-Za-z_][A-Za-z0-9_]*\}/gu, "example");
  return baseUrl.safeParse(url.includes("${") ? sample : url).success ? null : copy.endpointUrlFormat;
}

/**
 * Decides what saving `draft` does.
 *
 * A literal key typed is kept. A literal key left empty keeps the saved key,
 * unless the URL changed: a key only reaches the server it was typed for, so a
 * changed URL clears it and the Endpoint is left Literal and not set. Saving
 * None or Variable over a literal key deletes it.
 *
 * Args:
 *   draft: What the card or the command holds.
 *   saved: The Endpoints as saved.
 *   create: Whether the draft is a new Endpoint, which needs an id no Endpoint
 *     has; otherwise it edits the Endpoint with its id.
 */
export function planSave(draft: Draft, saved: readonly Endpoint[], create: boolean, copy: Copy = getCopy("en")): Plan {
  const id = draft.id.trim();
  const existing = saved.find((e) => e.id === id);
  const fields: FieldErrors = {};

  if (create) {
    const why = idError(id, copy);
    if (why !== null) fields.id = why;
    else if (existing !== undefined) fields.id = copy.endpointExists;
  } else if (existing === undefined) {
    return { ok: false, problem: copy.endpointMissing };
  }

  const url = draft.url.trim();
  const urlWhy = url === "" ? copy.endpointUrlRequired : urlError(url, copy);
  if (urlWhy !== null) fields.url = urlWhy;

  const model = draft.model.trim();
  if (!modelId.safeParse(model).success) fields.model = copy.endpointModelRequired;

  const key = draft.key;
  const clearsKey = clearsLiteralKey(existing, url);
  const held = holdsLiteralKey(existing);
  let stored: EndpointKey = { kind: "none" };
  let keyFile: KeyFileAction = held ? { do: "remove" } : { do: "keep" };
  if (key.kind === "variable") {
    const reference = key.reference.trim();
    if (!isVariableReference(reference)) fields.key = copy.endpointVariableFormat;
    stored = { kind: "variable", reference };
  } else if (key.kind === "literal") {
    const typed = key.value?.trim() ?? "";
    if (typed !== "") {
      if (typed.length > 8192 || !/^[\x21-\x7e]+$/u.test(typed)) fields.key = copy.endpointBearerFormat;
      stored = { kind: "literal", set: true };
      keyFile = { do: "put", key: typed };
    } else if (held) {
      stored = { kind: "literal", set: !clearsKey };
      keyFile = clearsKey ? { do: "remove" } : { do: "keep" };
    } else {
      fields.key = copy.endpointKeyRequired;
      stored = { kind: "literal", set: false };
    }
  }

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return { ok: true, endpoint: { id, url, model, key: stored }, keyFile };
}
