import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { getCopy, getLanguage } from "./locale";
import { hostContract } from "./suggestion-host-rpc";
import {
  choice,
  seconds,
  settingChange,
  settingsTag,
  suggestionIssue,
  suggestionResult,
  suggestionRpc,
  suggestionSettings,
} from "./suggestion-rpc";

type Issue = z.infer<typeof suggestionIssue>;

class SuggestionFailure extends Error {
  constructor(readonly issue: Issue, message: string) {
    super(message);
  }
}

export function registerSuggestions(bb: BbPluginApi, readLanguage: () => Promise<unknown>) {
  const kv = bb.storage.kv;
  const host = bb.hosts.experimental_client({ contract: hostContract });
  const lifecycle = new AbortController();
  bb.onDispose(() => { lifecycle.abort(); });
  const database = bb.storage.database();
  bb.storage.migrate(database, [
    "CREATE TABLE suggestion_attempts (event_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL)",
    "CREATE INDEX suggestion_attempts_thread ON suggestion_attempts (thread_id)",
  ]);
  const claim = database.prepare("INSERT OR IGNORE INTO suggestion_attempts VALUES (?, ?)");
  const removeThread = database.prepare("DELETE FROM suggestion_attempts WHERE thread_id = ?");
  const pending = new Map<string, Promise<z.infer<typeof suggestionResult> | null>>();
  let updates = Promise.resolve();

  bb.events.on("thread.deleted", ({ thread }) => { removeThread.run(thread.id); });

  async function preferences() {
    const saved = await kv.get(settingsTag);
    if (saved !== undefined) return suggestionSettings.parse(saved);
    const [legacyModel, delay] = await Promise.all([kv.get("suggestion-model"), kv.get("suggestion-delay")]);
    const enabled = legacyModel != null && legacyModel !== "off";
    return suggestionSettings.parse({ enabled, model: enabled ? legacyModel : "auto", delay: delay ?? 3 });
  }

  async function enabledSelection(model: string) {
    const current = await preferences();
    return current.enabled && current.model === model;
  }

  async function generationHost() {
    const { primaryHostId } = await bb.sdk.system.config();
    if (primaryHostId === null) throw await failure("connectHost");
    return primaryHostId;
  }

  async function failure(issue: Issue) {
    return new SuggestionFailure(issue, getCopy(await readLanguage())[issue]);
  }

  async function catalog() {
    const hostId = await generationHost();
    const { models: available, modelLoadError } = await bb.sdk.providers.models({
      providerId: "codex", hostId, preferCached: true, signal: lifecycle.signal,
    });
    if (modelLoadError) {
      throw await failure(modelLoadError.code === "auth_required" ? "signIn" : "catalogUnavailable");
    }
    const models = available
      .filter(({ model, displayName, defaultReasoningEffort }) =>
        model !== "off" && model !== "auto" && displayName.length > 0 &&
        choice.safeParse(model).success && choice.safeParse(defaultReasoningEffort).success)
      .map(({ model, displayName, defaultReasoningEffort }) =>
        ({ id: model, label: displayName, reasoningEffort: defaultReasoningEffort }));
    const automatic = ["gpt-6-luna", "gpt-5.6-luna", "gpt-5.4-mini", "gpt-5.1-codex-mini"]
      .map((id) => models.find((model) => model.id === id))
      .find((model) => model !== undefined) ?? null;
    return { hostId, models, automatic };
  }

  async function suggestionModels() {
    const { hostId, models, automatic } = await catalog();
    return { hostId, ...suggestionRpc.suggestionModels.output.parse({ models, automatic }) };
  }

  async function selectedModel(selection: string) {
    const { hostId, automatic, models } = await catalog();
    const model = selection === "auto" ? automatic : models.find(({ id }) => id === selection);
    return model ? { hostId, id: model.id, reasoningEffort: model.reasoningEffort } : null;
  }

  function update(change: z.infer<typeof settingChange>) {
    const write = updates.then(async () => {
      if (change.model !== undefined && change.model !== "auto" && !await selectedModel(change.model)) {
        throw new Error(getCopy(await readLanguage()).modelMissing);
      }
      const next = suggestionSettings.parse({ ...(await preferences()), ...change });
      await kv.set(settingsTag, next);
      bb.rpc.experimental_invalidate([settingsTag]);
      return next;
    });
    updates = write.then(() => undefined, () => undefined);
    return write;
  }

  async function run({ hostId, id: model, reasoningEffort }: { hostId: string; id: string; reasoningEffort: string }, prompt: string, answer: string) {
    const text = await host.call("generate", { model, reasoningEffort, prompt, answer }, { hostId, signal: lifecycle.signal, timeoutMs: 65000 });
    return suggestionResult.parse({ model, text });
  }

  async function test() {
    const { enabled, model } = await preferences();
    const language = getLanguage(await readLanguage());
    const copy = getCopy(language);
    try {
      if (!enabled) throw await failure("suggestionsDisabled");
      const selected = await selectedModel(model);
      if (!selected) throw await failure("selectionUnavailable");
      if (!(await preferences()).enabled) throw await failure("suggestionsDisabled");
      return { ...(await run(selected, copy.samplePrompt, copy.sampleAnswer)), language };
    } catch (error) {
      const issue = error instanceof SuggestionFailure ? error.issue : "generateFailed";
      return { issue, error: getCopy(await readLanguage())[issue] };
    }
  }

  async function latestActivity(threadId: string) {
    return bb.sdk.threads.events.list({
      threadId,
      order: "desc",
      limit: "1",
      types: ["turn/completed", "turn/started", "client/turn/requested"],
    }).then(([event]) => event);
  }

  bb.rpc.register(suggestionRpc, {
    suggestionSettings: preferences,
    suggestionModels,
    setSuggestionSettings: update,
    testSuggestion: test,
    async suggestFollowUp({ threadId, sequence, model }) {
      if (!await enabledSelection(model)) return null;
      const completion = await latestActivity(threadId);
      if (completion?.type !== "turn/completed" || completion.data.status !== "completed" ||
          completion.seq > sequence || completion.scope.kind !== "turn") return null;
      const shared = pending.get(completion.id);
      if (shared) return shared;
      if (!claim.run(completion.id, threadId).changes) return null;
      const promise = (async () => {
        try {
          const [thread, requests, { output }, selected] = await Promise.all([
            bb.sdk.threads.get({ threadId }),
            bb.sdk.threads.events.list({ threadId, beforeSeq: String(completion.seq), order: "desc", limit: "1", types: ["client/turn/requested"] }),
            bb.sdk.threads.output({ threadId }),
            selectedModel(model),
          ]);
          const request = requests[0];
          if (thread.status !== "idle" || request?.type !== "client/turn/requested" ||
              request.data.initiator !== "user" || !output?.trim() || !selected) return null;
          const prompt = request.data.input.flatMap((part) => part.type === "text" ? [part.text] : []).join("\n").slice(0, 1800);
          if (!prompt.trim() || (await latestActivity(threadId))?.id !== completion.id ||
              !await enabledSelection(model)) return null;
          return await run(selected, prompt, output.slice(0, 2400));
        } catch {
          return null;
        }
      })();
      pending.set(completion.id, promise);
      try {
        return await promise;
      } finally {
        pending.delete(completion.id);
      }
    },
  }, { experimental_discoverable: true, experimental_description: "Composer Layout follow-up suggestions" });

  bb.cli.register({
    name: "composer-layout",
    summary: "Configure Composer Layout follow-up suggestions",
    commands: [
      { name: "get", usage: "get", summary: "Show whether suggestions are enabled, the model and delay" },
      { name: "models", usage: "models", summary: "List available Codex models and the automatic choice" },
      { name: "enable", usage: "enable", summary: "Enable suggestions using the saved model and delay" },
      { name: "disable", usage: "disable", summary: "Disable suggestions and keep the saved model and delay" },
      { name: "model", usage: "model <off|auto|model-id>", summary: "Select a model and enable suggestions, or disable with off" },
      { name: "delay", usage: "delay <seconds>", summary: "Save the delay in seconds" },
      { name: "test", usage: "test", summary: "Generate a synthetic example" },
    ],
    async run([command, value, ...extra]) {
      try {
        if (extra.length) throw new Error("Expected one command and at most one value.");
        if (command === "model" && value !== undefined) {
          const change = value === "off" ? { enabled: false } : { enabled: true, model: choice.parse(value) };
          return { exitCode: 0, stdout: JSON.stringify(await update(change)) };
        }
        if (command === "delay" && value !== undefined) return { exitCode: 0, stdout: JSON.stringify(await update({ delay: seconds.parse(value.trim() ? Number(value) : NaN) })) };
        if (value === undefined && (command === "enable" || command === "disable")) {
          return { exitCode: 0, stdout: JSON.stringify(await update({ enabled: command === "enable" })) };
        }
        if (value === undefined && command === "get") return { exitCode: 0, stdout: JSON.stringify(await preferences()) };
        if (value === undefined && command === "models") return { exitCode: 0, stdout: JSON.stringify(await suggestionModels()) };
        if (value === undefined && command === "test") {
          const result = await test();
          if ("error" in result) return { exitCode: 1, stderr: result.error };
          const { model, text } = result;
          return { exitCode: 0, stdout: JSON.stringify({ model, text }) };
        }
        return { exitCode: 2, stderr: "Expected get, models, enable, disable, model <off|auto|model-id>, delay <seconds> or test." };
      } catch {
        return { exitCode: 1, stderr: "Unable to apply the Composer Layout suggestion command." };
      }
    },
  });
}
