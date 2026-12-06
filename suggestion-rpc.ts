import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { languages } from "./locale";

export const choice = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/);
export const seconds = z.number().int().min(0).max(2147483);
export const suggestionSettings = z.object({
  enabled: z.boolean(),
  model: choice.refine((model) => model !== "off"),
  delay: seconds,
}).strict();
export const settingChange = suggestionSettings.partial().refine((change) => Object.keys(change).length > 0);
const model = z.object({ id: choice, label: z.string().min(1) });
export const suggestionResult = z.object({ model: choice, text: z.string().min(1).max(180) });
export const suggestionTestResult = suggestionResult.extend({ language: z.enum(languages) });
export const suggestionIssue = z.enum(["suggestionsDisabled", "connectHost", "signIn", "catalogUnavailable", "selectionUnavailable", "generateFailed"]);
export const settingsTag = "suggestion-settings";

export const suggestionRpc = defineRpcContract({
  suggestionSettings: {
    input: z.null(),
    output: suggestionSettings,
    tags: () => [settingsTag],
  },
  suggestionModels: {
    input: z.null(),
    output: z.object({ models: z.array(model), automatic: model.nullable() }),
  },
  setSuggestionSettings: {
    input: settingChange,
    output: suggestionSettings,
  },
  testSuggestion: {
    input: z.null(),
    output: z.union([suggestionTestResult, z.object({ error: z.string(), issue: suggestionIssue })]),
  },
  suggestFollowUp: {
    input: z.object({
      threadId: z.string().min(1).max(128),
      sequence: z.number().int().positive(),
      model: choice,
    }).strict(),
    output: suggestionResult.nullable(),
  },
});
