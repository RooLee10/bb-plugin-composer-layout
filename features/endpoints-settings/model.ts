// Form state and Save behavior transferred from openai-inference 0.4.1 (MIT).
import type { Endpoint } from "../../endpoints.ts";
import { clearsLiteralKey, holdsLiteralKey } from "../../endpoint-rules.ts";

export type KeyKind = "none" | "variable" | "literal";

/** What a card's fields hold. */
export interface Form {
  id: string;
  url: string;
  model: string;
  keyKind: KeyKind;
  /** The `${NAME}` typed for a Variable key. */
  variable: string;
  /** The literal key typed; never filled from a saved key. */
  literal: string;
  /** Whether Replace was pressed, which empties the field for a saved literal key. */
  replacing: boolean;
}

export const blankForm = (): Form => ({ id: "", url: "", model: "", keyKind: "none", variable: "", literal: "", replacing: false });

/** The form for an Endpoint as saved. */
export function formOf(endpoint: Endpoint): Form {
  const { key } = endpoint;
  return {
    id: endpoint.id,
    url: endpoint.url,
    model: endpoint.model ?? "",
    keyKind: key.kind,
    variable: key.kind === "variable" ? key.reference : "",
    literal: "",
    replacing: false,
  };
}

/** Whether the key field is shown as "set", with Replace, rather than as an empty masked field. */
export const showsKeySet = (form: Form, saved: Endpoint | null): boolean => form.keyKind === "literal" && holdsLiteralKey(saved) && !form.replacing;

/** Whether a Save with this form clears the saved literal key, because the URL changed and no key is typed. */
export function clearsKey(form: Form, saved: Endpoint | null): boolean {
  return form.keyKind === "literal" && form.literal.trim() === "" && clearsLiteralKey(saved, form.url);
}

/** Whether the card differs from the Endpoint as saved, which is when it shows Save and Cancel. */
export function isEdited(form: Form, saved: Endpoint | null): boolean {
  if (saved === null) return true;
  const was = formOf(saved);
  return (
    form.url !== was.url ||
    form.model !== was.model ||
    form.keyKind !== was.keyKind ||
    (form.keyKind === "variable" && form.variable !== was.variable) ||
    (form.keyKind === "literal" && (form.literal !== "" || form.replacing))
  );
}

/** What Save sends for the form. */
export function draftOf(form: Form) {
  const key =
    form.keyKind === "variable"
      ? ({ kind: "variable", reference: form.variable } as const)
      : form.keyKind === "literal"
        ? ({ kind: "literal", value: form.literal === "" ? null : form.literal } as const)
        : ({ kind: "none" } as const);
  return { id: form.id, url: form.url, model: form.model, key };
}
