import assert from "node:assert/strict";
import { test } from "node:test";
import { blankForm, draftOf, formOf, isEdited, showsKeySet, clearsKey } from "./features/endpoints-settings/model.ts";
import { planSave } from "./endpoint-rules.ts";

const endpoint = { id: "my-endpoint", url: "https://example.test/v1", model: "team/model", key: { kind: "literal", set: true } };

test("the transferred form never fills a saved literal key and Replace starts an empty password field", () => {
  const form = formOf(endpoint);
  assert.equal(form.literal, "");
  assert.equal(showsKeySet(form, endpoint), true);
  assert.equal(isEdited(form, endpoint), false);
  assert.deepEqual(draftOf(form).key, { kind: "literal", value: null });
  const replacing = { ...form, replacing: true };
  assert.equal(showsKeySet(replacing, endpoint), false);
  assert.equal(isEdited(replacing, endpoint), true);
  assert.equal(clearsKey({ ...form, url: "https://other.example.test/v1" }, endpoint), true);
});

test("new cards default to None; all modes preserve the original draft syntax", () => {
  const form = { ...blankForm(), id: "new-endpoint", url: endpoint.url, model: endpoint.model };
  assert.equal(form.keyKind, "none");
  assert.deepEqual(draftOf(form).key, { kind: "none" });
  assert.deepEqual(draftOf({ ...form, keyKind: "variable", variable: "${TEST_KEY}" }).key, { kind: "variable", reference: "${TEST_KEY}" });
  assert.deepEqual(draftOf({ ...form, keyKind: "literal", literal: "synthetic-key" }).key, { kind: "literal", value: "synthetic-key" });
  for (const id of ["automatic", "off", "subscription", "UpperCase", "x"]) {
    assert.equal(planSave({ ...draftOf(form), id }, [], true).ok, false);
  }
  assert.equal(planSave({ ...draftOf(form), url: "${TEST_URL}" }, [], true).ok, true);
  assert.equal(planSave({ ...draftOf(form), url: "https://${TEST_HOST}/v1" }, [], true).ok, true);
});
