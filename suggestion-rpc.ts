import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { languages } from "./locale.ts";
import { choice, seconds, modelId, connectionChange, connectionSnapshot, connectionSummary, connectionStatus, connectionTag, suggestionPreferences } from "./ai-connection.ts";
import { endpointDraft, saveResult } from "./endpoint-rules.ts";

export { choice, seconds, suggestionPreferences };
export const suggestionSettings = suggestionPreferences.extend({ connection: connectionSummary });
export const settingChange = suggestionPreferences.partial().refine((change) => Object.keys(change).length > 0);
const model = z.object({ id: choice, label: z.string().min(1) });
export const suggestionResult = z.object({ model: modelId, revision: z.string().uuid(), text: z.string().min(1).max(180) });
export const suggestionTestResult = suggestionResult.extend({ language: z.enum(languages) });
export const suggestionIssue = z.enum(["suggestionsDisabled", "connectHost", "signIn", "catalogUnavailable", "selectionUnavailable", "generateFailed", "connectionChanged", "invalidConnection", "inferenceDisabled", "languageChanged"]);
export const settingsTag = "suggestion-settings";

export const suggestionRpc = defineRpcContract({
  suggestionSettings: {
    input: z.null(),
    output: suggestionSettings,
    tags: () => [settingsTag, connectionTag],
  },
  connectionSettings: { input: z.null(), output: connectionSnapshot, tags: () => [connectionTag] },
  setConnectionSettings: { input: connectionChange, output: connectionSnapshot },
  saveEndpoint: { input: z.object({ draft: endpointDraft, create: z.boolean() }).strict(), output: saveResult },
  removeEndpoint: { input: z.object({ id: z.string().min(2).max(64) }).strict(), output: saveResult },
  connectionStatus: { input: z.null(), output: connectionStatus, tags: () => [connectionTag] },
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
    output: z.union([suggestionTestResult, z.object({ error: z.string(), issue: suggestionIssue, language: z.enum(languages), revision: z.string().uuid() })]),
  },
  suggestFollowUp: {
    input: z.object({
      threadId: z.string().min(1).max(128),
      sequence: z.number().int().positive(),
      revision: z.string().uuid(),
    }).strict(),
    output: suggestionResult.nullable(),
  },
});
