import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { registerSuggestions } from "./suggestion-server.ts";
import { hostContract } from "./suggestion-host-rpc.ts";
import { connectionTag, migratePreferences } from "./ai-connection.ts";
import { getCopy } from "./locale.ts";

const lite = { id: "test-endpoint", url: "https://example.test/v1", model: "team/model-v1", key: { kind: "variable", reference: "${COMPOSER_LAYOUT_TEST_KEY}" } };
const completed = { id: "event-1", type: "turn/completed", seq: 10, scope: { kind: "turn" }, data: { status: "completed" } };
const requested = { type: "client/turn/requested", data: { initiator: "user", input: [{ type: "text", text: "User question" }] } };
const context = (signal = new AbortController().signal) => ({ experimental_signal: signal, experimental_caller: { kind: "client" } });
const signal = () => new AbortController().signal;

const composerSelection = { mode: "service", pluginId: "composer-layout", serviceId: "subscription" };
const foreignSelection = { ...composerSelection, pluginId: "another-plugin" };
const selectionCases = [
  [composerSelection, composerSelection, ["thread-title", "commit-message"]],
  [{ ...composerSelection, serviceId: "old-endpoint" }, { ...composerSelection, serviceId: "connection" }, ["thread-title", "commit-message"]],
  [foreignSelection, composerSelection, ["commit-message"]],
  [composerSelection, foreignSelection, ["thread-title"]],
  [{ mode: "off" }, composerSelection, ["commit-message"]],
  [composerSelection, { mode: "off" }, ["thread-title"]],
  [{ mode: "automatic" }, composerSelection, ["commit-message"]],
  [composerSelection, { mode: "automatic" }, ["thread-title"]],
  [foreignSelection, { mode: "off" }, []],
  [{ mode: "off" }, { mode: "automatic" }, []],
];

async function setup(t, seed = {}, options = {}) {
  const kv = new Map(Object.entries(seed));
  const database = new DatabaseSync(":memory:");
  const disposers = [];
  const events = new Map();
  const services = new Map();
  const calls = [];
  const invalidations = [];
  const state = {
    latest: completed, request: requested, thread: { status: "idle" }, output: "Assistant answer", providerCalls: 0, activityRead: undefined,
    selectionReads: 0, selectionWrites: [], ...options,
    selections: { "thread-title": { mode: "automatic" }, "commit-message": { mode: "automatic" }, voice: { mode: "automatic" }, ...options.selections },
  };
  let contract, handlers, cli;
  let hostDriver = async (method) => method === "status" ? { ready: true } : method === "generate" ? { ok: true, text: "  Следующий\n  вопрос?  " } : null;
  const bb = {
    storage: {
      kv: { get: async (name) => structuredClone(kv.get(name)), set: async (name, value) => {
        if (name === connectionTag && state.connectionWriteError) throw state.connectionWriteError;
        kv.set(name, structuredClone(value));
      } },
      database: () => database,
      migrate: (_, statements) => { for (const sql of statements) database.exec(sql); },
    },
    onDispose: (fn) => disposers.push(fn),
    events: { on: (name, fn) => events.set(name, fn) },
    hosts: { experimental_client: () => ({ call: async (method, input, options) => {
      const parsed = hostContract[method].input.parse(input);
      calls.push({ method, input: parsed, options });
      return hostContract[method].output.parse(await hostDriver(method, parsed, options));
    } }) },
    sdk: {
      system: {
        config: async () => ({ primaryHostId: "primary-test" }),
        aiServices: async () => {
          state.selectionReads++;
          if (state.selectionReadError) throw state.selectionReadError;
          return { selections: structuredClone(state.selections), services: [] };
        },
        setAiServiceSelection: async (input) => {
          assert.ok(services.has("subscription") || !kv.get(connectionTag).enabled, "reset must precede unregister");
          state.selectionWrites.push(input);
          if (state.selectionWriteError && (!state.selectionErrorTask || state.selectionErrorTask === input.task)) throw state.selectionWriteError;
          state.selections[input.task] = structuredClone(input.selection);
          if (state.selectionResponseError && (!state.selectionErrorTask || state.selectionErrorTask === input.task)) throw state.selectionResponseError;
          return { selections: structuredClone(state.selections), services: [] };
        },
      },
      providers: { models: async () => {
        state.providerCalls++;
        return { models: [
          { model: "gpt-6-luna", displayName: "GPT-6 Luna", defaultReasoningEffort: "low" },
          { model: "gpt-6.1-terra", displayName: "GPT-6.1 Terra", defaultReasoningEffort: "medium" },
        ], modelLoadError: state.catalogError };
      } },
      threads: {
        get: async () => state.thread,
        output: async () => ({ output: state.output }),
        events: { list: async (input) => input.types.length === 1 ? [state.request] : state.activityRead ? state.activityRead() : [state.latest] },
      },
    },
    rpc: { register: (schema, methods) => { contract = schema; handlers = methods; }, experimental_invalidate: (tags) => invalidations.push(tags) },
    cli: { register: (declaration) => { cli = declaration; } },
    experimental_aiServices: { register: (declaration) => {
      assert.ok(!services.has(declaration.id), "duplicate AI service");
      services.set(declaration.id, declaration);
      return { dispose: () => services.delete(declaration.id) };
    } },
  };
  t.after(() => { for (const dispose of disposers.reverse()) dispose(); database.close(); });
  const changeLanguage = await registerSuggestions(bb, async () => "ru");
  const rpc = async (method, input = null, ctx = context()) => contract[method].output.parse(await handlers[method](contract[method].input.parse(input), ctx));
  return {
    rpc, cli, services, kv, calls, state, events, invalidations, changeLanguage,
    get service() { return services.get("subscription"); },
    drive: (fn) => { hostDriver = fn; },
    useLite: async () => {
      if (!(await rpc("connectionSettings")).endpoints.some(({ id }) => id === lite.id)) {
        assert.equal((await rpc("saveEndpoint", { draft: lite, create: true })).ok, true);
      }
      return rpc("setConnectionSettings", { enabled: true, suggestionEndpoint: lite.id });
    },
  };
}

test("fresh migration is OFF and keeps subscription model, suggestion enabled and delay", async (t) => {
  assert.deepEqual(migratePreferences(undefined, undefined, undefined).preferences, { enabled: false, delay: 3 });
  for (const [model, enabled] of [["off", false], ["auto", true], ["gpt-6.1-terra", true]]) {
    const migrated = migratePreferences(undefined, model, 9);
    assert.deepEqual(migrated.preferences, { enabled, delay: 9 });
    assert.equal(migrated.connection.enabled, false);
    assert.equal(migrated.connection.codex.model, model === "off" ? "auto" : model);
  }
  const h = await setup(t, { "suggestion-settings": { enabled: true, model: "gpt-6.1-terra", delay: 12 } });
  const settings = await h.rpc("suggestionSettings");
  assert.deepEqual({ enabled: settings.enabled, delay: settings.delay }, { enabled: true, delay: 12 });
  assert.equal(settings.connection.endpoint, null);
  assert.equal(h.kv.get(connectionTag).codex.model, "gpt-6.1-terra");
  assert.equal(h.calls.length, 0);
  assert.equal(h.services.size, 0);
});

test("single-connection migration preserves explicit source, URL, model, key reference and Codex model", async (t) => {
  for (const source of ["codex", "litellm"]) {
    const h = await setup(t, { [connectionTag]: {
      source, codex: { model: "gpt-6.1-terra" },
      litellm: { url: lite.url, model: "gpt-6.1-terra", keyVariable: "${COMPOSER_LAYOUT_TEST_KEY}" },
      revision: "11111111-1111-4111-8111-111111111111",
    }, "suggestion-settings": { enabled: true, delay: 7 } });
    const saved = await h.rpc("connectionSettings");
    assert.equal(saved.enabled, source === "litellm");
    assert.equal(saved.suggestionEndpoint, "endpoint");
    assert.deepEqual(saved.endpoints, [{ ...lite, id: "endpoint", model: "gpt-6.1-terra" }]);
    assert.equal(saved.codex.model, "gpt-6.1-terra");
    assert.equal((await h.rpc("suggestionSettings")).delay, 7);
    const restarted = await setup(t, Object.fromEntries(h.kv));
    assert.deepEqual(await restarted.rpc("connectionSettings"), saved);
    assert.equal(h.calls.length, 0);
  }
});

test("source toggles preserve settings and change revision even on OFF → ON → OFF", async (t) => {
  const h = await setup(t, { "suggestion-model": "gpt-6.1-terra" });
  const original = await h.rpc("connectionSettings");
  const configured = await h.useLite();
  const back = await h.rpc("setConnectionSettings", { enabled: false });
  assert.equal(back.codex.model, original.codex.model);
  assert.deepEqual(back.endpoints, [lite]);
  assert.equal(back.suggestionEndpoint, lite.id);
  assert.notEqual(back.revision, original.revision);
  assert.notEqual(back.revision, configured.revision);
  assert.deepEqual(await h.rpc("setConnectionSettings", { enabled: false }), back);
  assert.ok(h.invalidations.some((tags) => tags.includes(connectionTag)));
  const off = (await h.rpc("suggestionSettings")).connection;
  assert.deepEqual(off, { enabled: false, endpoint: null, endpoints: [], revision: back.revision });
  await h.rpc("setConnectionSettings", { enabled: true });
  const on = (await h.rpc("suggestionSettings")).connection;
  assert.equal(on.endpoint, lite.id);
  assert.ok(!JSON.stringify(on).includes(lite.model));
  assert.ok(!/Codex|LiteLLM|OpenAI/.test(JSON.stringify(on)));
});

test("ON without an explicit valid endpoint fails without Codex or a different endpoint", async (t) => {
  const h = await setup(t, { "suggestion-model": "auto" });
  await h.rpc("setConnectionSettings", { enabled: true });
  assert.equal((await h.rpc("testSuggestion")).issue, "invalidConnection");
  assert.equal((await h.service.status()).ready, false);
  await assert.rejects(h.service.complete("Title", { signal: signal() }));
  await assert.rejects(h.rpc("setConnectionSettings", { suggestionEndpoint: "missing-endpoint" }));
  await assert.rejects(h.rpc("setConnectionSettings", { endpoints: [{ ...lite, key: { kind: "literal", set: true } }] }));
  assert.equal(h.calls.length, 0);
  assert.equal(h.state.providerCalls, 0);
  await h.useLite();
  await h.rpc("saveEndpoint", { draft: { ...lite, id: "second-endpoint" }, create: true });
  await h.rpc("removeEndpoint", { id: lite.id });
  assert.equal((await h.rpc("testSuggestion")).issue, "invalidConnection");
  assert.equal(h.calls.length, 0);
  assert.equal(h.state.providerCalls, 0);
});

test("test, CLI, ordinary follow-up and AI service use the shared generator", async (t) => {
  const h = await setup(t);
  const saved = await h.useLite();
  await h.rpc("setSuggestionSettings", { enabled: true });
  const example = await h.rpc("testSuggestion");
  assert.equal(example.text, "Следующий вопрос?");
  assert.equal(example.revision, saved.revision);
  assert.equal(example.language, "ru");
  const command = await h.cli.run(["test"]);
  assert.equal(command.exitCode, 0);
  assert.equal(JSON.parse(command.stdout).text, example.text);
  const next = await h.rpc("suggestFollowUp", { threadId: "thread-1", sequence: 10, revision: saved.revision });
  assert.equal(next.text, example.text);
  assert.equal(h.calls.filter(({ method }) => method === "generate").length, 3);
  assert.equal(h.state.providerCalls, 0);
  assert.equal(h.calls[0].input.connection.source, "openai-compatible");
  assert.match(h.calls[0].input.prompt, /Казани/);
  assert.match(h.calls[2].input.prompt, /User question/);
  await h.rpc("setSuggestionSettings", { enabled: false });
  const raw = "Commit subject\n\n" + "Detailed body. ".repeat(30);
  h.drive(async () => ({ ok: true, text: raw }));
  assert.equal(h.service.id, "subscription");
  assert.equal(await h.service.complete("Arbitrary title or commit prompt", { signal: signal() }), raw);
  assert.equal(h.calls.at(-1).input.prompt, "Arbitrary title or commit prompt");
  assert.ok(!h.calls.at(-1).input.prompt.includes("180"));
});

test("OFF unregisters; ON registers only Composer Layout and retained callbacks never become hidden services", async (t) => {
  const h = await setup(t, { "suggestion-model": "gpt-6.1-terra" });
  await h.useLite();
  const other = { ...lite, id: "other-endpoint", model: "other/model" };
  await h.rpc("saveEndpoint", { draft: other, create: true });
  assert.deepEqual([...h.services.keys()], ["subscription"]);
  assert.equal(h.service.displayName, "Composer Layout");
  const retained = h.service;
  assert.deepEqual(await retained.status(), { ready: true });
  await retained.complete("Title", { signal: signal() });
  assert.equal(h.calls.at(-1).input.connection.id, lite.id);
  await h.rpc("setConnectionSettings", { enabled: false });
  assert.equal(h.services.size, 0);
  const count = h.calls.length;
  assert.deepEqual(await retained.status(), { ready: false, message: getCopy("ru").inferenceDisabled });
  await assert.rejects(retained.complete("Title", { signal: signal() }), /выключен/);
  assert.equal(h.calls.length, count);
  assert.equal(h.state.providerCalls, 0);
  await h.rpc("testSuggestion");
  assert.equal(h.calls.at(-1).input.connection.source, "codex");
  await h.rpc("setConnectionSettings", { enabled: true, suggestionEndpoint: other.id });
  assert.deepEqual([...h.services.keys()], ["subscription"]);
  await assert.rejects(retained.complete("Title", { signal: signal() }), /изменилось/);
  await h.service.complete("Title", { signal: signal() });
  assert.equal(h.calls.at(-1).input.connection.id, other.id);
});

test("ON and repeated ON preserve saved task selections, including on startup", async (t) => {
  for (const selected of [composerSelection, { mode: "automatic" }, { mode: "off" }, foreignSelection]) {
    const h = await setup(t);
    h.state.selections = { "thread-title": selected, "commit-message": selected, voice: composerSelection };
    const before = structuredClone(h.state.selections);
    const reads = h.state.selectionReads;
    await h.useLite();
    await h.rpc("setConnectionSettings", { enabled: true });
    assert.deepEqual(h.state.selections, before);
    assert.equal(h.state.selectionReads, reads);
    assert.deepEqual(h.state.selectionWrites, []);
    const restarted = await setup(t, Object.fromEntries(h.kv), { selections: before });
    assert.deepEqual(restarted.state.selections, before);
    assert.equal(restarted.state.selectionReads, 0);
    assert.deepEqual(restarted.state.selectionWrites, []);
    assert.equal(restarted.services.size, 1);
  }
});

test("OFF resets Composer titles and commits independently through RPC and both CLI paths, preserving voice", async (t) => {
  for (const route of ["rpc", "off", "codex"]) {
    for (const [title, commit, resetTasks] of selectionCases) {
      const h = await setup(t);
      await h.useLite();
      h.state.selections = { "thread-title": title, "commit-message": commit, voice: composerSelection };
      const reads = h.state.selectionReads;
      if (route === "rpc") await h.rpc("setConnectionSettings", { enabled: false });
      else assert.equal((await h.cli.run(route === "off" ? ["connection", "off"] : ["connection", "codex", "auto"])).exitCode, 0);
      const expected = {
        "thread-title": resetTasks.includes("thread-title") ? { mode: "automatic" } : title,
        "commit-message": resetTasks.includes("commit-message") ? { mode: "automatic" } : commit, voice: composerSelection,
      };
      assert.deepEqual(h.state.selections, expected);
      assert.equal(h.state.selectionReads, reads + 1);
      assert.deepEqual(h.state.selectionWrites, resetTasks.map((task) => ({ task, selection: { mode: "automatic" } })));
      assert.equal(h.services.size, 0);
      assert.equal(h.kv.get(connectionTag).enabled, false);
      await h.rpc("setConnectionSettings", { enabled: true });
      assert.deepEqual(h.state.selections, expected);
    }
  }
});

test("startup OFF clears stale Composer titles and commits independently, preserving voice", async (t) => {
  for (const [title, commit, resetTasks] of selectionCases) {
    const h = await setup(t, {}, { selections: { "thread-title": title, "commit-message": commit, voice: composerSelection } });
    assert.deepEqual(h.state.selections, {
      "thread-title": resetTasks.includes("thread-title") ? { mode: "automatic" } : title,
      "commit-message": resetTasks.includes("commit-message") ? { mode: "automatic" } : commit, voice: composerSelection,
    });
    assert.deepEqual(h.state.selectionWrites, resetTasks.map((task) => ({ task, selection: { mode: "automatic" } })));
    assert.equal(h.services.size, 0);
  }
});

test("selection failures reject OFF before config/unregister, report EN/RU and allow a later retry", async (t) => {
  for (const language of ["ru", "en"]) {
    for (const phase of ["selectionReadError", "selectionWriteError", "selectionResponseError"]) {
      const h = await setup(t);
      const before = await h.useLite();
      const retained = h.service;
      h.changeLanguage(language);
      h.state.selections = { "thread-title": composerSelection, "commit-message": composerSelection, voice: composerSelection };
      h.state[phase] = new Error("synthetic-secret-never-return");
      await assert.rejects(h.rpc("setConnectionSettings", { enabled: false }), { message: getCopy(language).selectionsResetFailed });
      assert.deepEqual(await h.rpc("connectionSettings"), before);
      assert.deepEqual(h.kv.get(connectionTag), before);
      assert.equal(h.services.size, 1);
      assert.deepEqual(h.state.selections["thread-title"], phase === "selectionResponseError" ? { mode: "automatic" } : composerSelection);
      h.state.selections["thread-title"] = composerSelection;
      assert.equal((await h.cli.run(["connection", "off"])).stderr, getCopy(language).selectionsResetFailed);
      h.state[phase] = undefined;
      await h.rpc("setConnectionSettings", { enabled: false });
      assert.deepEqual(h.state.selections["thread-title"], { mode: "automatic" });
      assert.deepEqual(h.state.selections["commit-message"], { mode: "automatic" });
      assert.equal(h.services.size, 0);
      await assert.rejects(retained.complete("Title", { signal: signal() }));
    }
  }
});

test("a config failure after selections reset reports partial success without hiding it or rolling back selections", async (t) => {
  for (const language of ["ru", "en"]) {
    const h = await setup(t);
    const before = await h.useLite();
    h.changeLanguage(language);
    h.state.selections = { "thread-title": composerSelection, "commit-message": composerSelection, voice: composerSelection };
    h.state.connectionWriteError = new Error("synthetic-secret-never-return");
    await assert.rejects(h.rpc("setConnectionSettings", { enabled: false }), { message: getCopy(language).connectionSaveAfterSelectionsResetFailed });
    assert.deepEqual(h.state.selections["thread-title"], { mode: "automatic" });
    assert.deepEqual(h.state.selections["commit-message"], { mode: "automatic" });
    assert.deepEqual(h.kv.get(connectionTag), before);
    assert.deepEqual(await h.rpc("connectionSettings"), before);
    assert.equal(h.services.size, 1);
    h.state.selections["thread-title"] = composerSelection;
    assert.equal((await h.cli.run(["connection", "codex", "auto"])).stderr, getCopy(language).connectionSaveAfterSelectionsResetFailed);
    h.state.connectionWriteError = undefined;
    await h.rpc("setConnectionSettings", { enabled: false });
    assert.equal(h.services.size, 0);
  }
});

test("startup OFF propagates a stale commit reset failure", async (t) => {
  await assert.rejects(setup(t, {}, {
    selections: { "commit-message": composerSelection }, selectionWriteError: new Error("synthetic-secret-never-return"),
  }), { message: getCopy("ru").selectionsResetFailed });
});

test("a commit reset failure preserves a completed title reset and exposes the error without rollback", async (t) => {
  for (const language of ["ru", "en"]) {
    for (const phase of ["selectionWriteError", "selectionResponseError"]) {
      const h = await setup(t);
      const before = await h.useLite();
      h.changeLanguage(language);
      h.state.selections = { "thread-title": composerSelection, "commit-message": composerSelection, voice: composerSelection };
      h.state.selectionErrorTask = "commit-message";
      h.state[phase] = new Error("synthetic-secret-never-return");
      assert.deepEqual(await h.cli.run(["connection", "off"]), { exitCode: 1, stderr: getCopy(language).selectionsResetFailed });
      assert.deepEqual(h.state.selectionWrites.map(({ task }) => task), ["thread-title", "commit-message"]);
      assert.deepEqual(h.state.selections, {
        "thread-title": { mode: "automatic" },
        "commit-message": phase === "selectionResponseError" ? { mode: "automatic" } : composerSelection, voice: composerSelection,
      });
      assert.deepEqual(h.kv.get(connectionTag), before);
      assert.deepEqual(await h.rpc("connectionSettings"), before);
      assert.equal(h.services.size, 1);
      h.state[phase] = undefined;
      await h.rpc("setConnectionSettings", { enabled: false });
      assert.deepEqual(h.state.selections["commit-message"], { mode: "automatic" });
      assert.equal(h.services.size, 0);
    }
  }
});

test("OFF suggestions retain subscription selection and authorization without an AI service", async (t) => {
  const h = await setup(t, { "suggestion-settings": { enabled: false, model: "gpt-6.1-terra", delay: 3 } });
  assert.equal(h.service, undefined);
  assert.deepEqual(await h.rpc("connectionStatus"), { ready: true });
  assert.equal(h.calls[0].method, "status");
  assert.equal(h.calls[0].input.model, "gpt-6.1-terra");
  await h.rpc("setSuggestionSettings", { enabled: true });
  assert.ok((await h.rpc("testSuggestion")).text);
  assert.equal(h.calls.at(-1).input.connection.reasoningEffort, "medium");
  h.state.catalogError = { code: "auth_required" };
  assert.equal((await h.rpc("connectionStatus")).ready, false);
  const count = h.calls.length;
  assert.equal((await h.rpc("testSuggestion")).error, getCopy("ru").signIn);
  assert.equal(h.calls.length, count);
});

test("endpoint identity, all key modes and URL-bound literal actions never expose a saved key", async (t) => {
  const h = await setup(t);
  const secret = "synthetic-test-secret-never-live";
  const draft = { ...lite, key: { kind: "literal", value: secret } };
  const saved = await h.rpc("saveEndpoint", { draft, create: true });
  assert.equal(saved.ok, true);
  assert.deepEqual(saved.endpoints[0].key, { kind: "literal", set: true });
  assert.equal(h.calls[0].method, "putKey");
  assert.equal(h.calls[0].options.hostId, "primary-test");
  for (const output of [saved, await h.rpc("connectionSettings"), await h.cli.run(["connection"]), Object.fromEntries(h.kv)]) {
    assert.ok(!JSON.stringify(output).includes(secret));
  }
  const duplicate = await h.rpc("saveEndpoint", { draft, create: true });
  assert.equal(duplicate.ok, false);
  assert.ok(duplicate.fields.id);
  const changedUrl = await h.rpc("saveEndpoint", { draft: { ...draft, url: "https://other.example.test/v1", key: { kind: "literal", value: null } }, create: false });
  assert.deepEqual(changedUrl.endpoints[0].key, { kind: "literal", set: false });
  assert.equal(h.calls.at(-1).method, "removeKey");
  const count = h.calls.length;
  assert.equal((await h.rpc("saveEndpoint", { draft: { ...draft, id: "renamed" }, create: false })).ok, false);
  assert.equal(h.calls.length, count);
  await h.rpc("saveEndpoint", { draft, create: false });
  await h.rpc("saveEndpoint", { draft: { ...lite, key: { kind: "none" } }, create: false });
  assert.equal(h.calls.at(-1).method, "removeKey");
  const variable = await h.rpc("saveEndpoint", { draft: lite, create: false });
  assert.deepEqual(variable.endpoints[0].key, lite.key);
  await h.rpc("saveEndpoint", { draft, create: false });
  await h.rpc("removeEndpoint", { id: lite.id });
  assert.equal(h.calls.at(-1).method, "removeKey");
});

test("a follow-up attempt is deduplicated and invalid turn states never generate", async (t) => {
  const h = await setup(t, { "suggestion-model": "auto" });
  const settings = await h.rpc("suggestionSettings");
  const input = { threadId: "thread-1", sequence: 10, revision: settings.connection.revision };
  const results = await Promise.all([h.rpc("suggestFollowUp", input), h.rpc("suggestFollowUp", input)]);
  assert.ok(results.some((result) => result?.text));
  assert.equal(h.calls.length, 1);
  assert.equal(await h.rpc("suggestFollowUp", input), null);
  await h.events.get("thread.deleted")({ thread: { id: input.threadId } });
  for (const status of ["failed", "cancelled"]) {
    h.state.latest = { ...completed, data: { status } };
    assert.equal(await h.rpc("suggestFollowUp", input), null);
  }
  h.state.latest = { ...completed, id: "event-new" };
  h.state.request = { ...requested, data: { ...requested.data, initiator: "agent" } };
  assert.equal(await h.rpc("suggestFollowUp", input), null);
  assert.equal(h.calls.length, 1);
});

test("changing connection aborts work, rejects stale test and suppresses stale ordinary suggestion", async (t) => {
  const h = await setup(t, { "suggestion-model": "auto" });
  let release, entered;
  let started = new Promise((resolve) => { entered = resolve; });
  h.drive((method) => method === "status" ? { ready: true } : new Promise((resolve) => { release = resolve; entered(); }));
  const old = await h.rpc("connectionSettings");
  const example = h.rpc("testSuggestion");
  await started;
  const active = h.calls.at(-1).options.signal;
  const saved = await h.useLite();
  assert.equal(active.aborted, true);
  release({ ok: true, text: "Old result" });
  assert.equal((await example).issue, "connectionChanged");
  assert.equal(await h.rpc("suggestFollowUp", { threadId: "thread-1", sequence: 10, revision: old.revision }), null);
  started = new Promise((resolve) => { entered = resolve; });
  const ordinary = h.rpc("suggestFollowUp", { threadId: "thread-1", sequence: 10, revision: saved.revision });
  await started;
  await h.rpc("saveEndpoint", { draft: { ...lite, model: "other-model" }, create: false });
  release({ ok: true, text: "Old result" });
  assert.equal(await ordinary, null);
});

test("disabled suggestions, long output and unsafe host errors are handled", async (t) => {
  const h = await setup(t);
  await h.useLite();
  assert.equal((await h.rpc("testSuggestion")).issue, "suggestionsDisabled");
  assert.equal(h.calls.length, 0);
  await h.rpc("setSuggestionSettings", { enabled: true });
  h.drive(async () => ({ ok: true, text: "x".repeat(181) }));
  assert.equal((await h.rpc("testSuggestion")).issue, "generateFailed");
  h.drive(async () => { throw new Error("synthetic-secret-never-return"); });
  const result = await h.rpc("testSuggestion");
  assert.ok(!JSON.stringify(result).includes("synthetic-secret-never-return"));
  assert.ok(!/Codex|LiteLLM/.test(JSON.stringify(result)));
  const aborted = new AbortController();
  aborted.abort();
  const count = h.calls.length;
  await h.rpc("testSuggestion", null, context(aborted.signal));
  assert.equal(h.calls.length, count);
});

test("CLI saves only variable references and preserves the subscription model independently", async (t) => {
  const h = await setup(t);
  assert.equal((await h.cli.run(["endpoint", lite.id, lite.url, lite.model, lite.key.reference])).exitCode, 0);
  assert.equal((await h.cli.run(["connection", "endpoint", lite.id])).exitCode, 0);
  assert.equal((await h.cli.run(["model", "gpt-6.1-terra"])).exitCode, 0);
  const saved = await h.rpc("connectionSettings");
  assert.equal(saved.enabled, true);
  assert.equal(saved.codex.model, "gpt-6.1-terra");
  assert.deepEqual(saved.endpoints, [lite]);
  assert.equal((await h.cli.run(["endpoint", "bad-key", lite.url, lite.model, "synthetic-literal-key"])).exitCode, 1);
  assert.equal((await h.cli.run(["connection", "codex", "auto"])).exitCode, 0);
  assert.deepEqual((await h.rpc("connectionSettings")).endpoints, [lite]);
  assert.equal((await h.cli.run(["model", "off"])).exitCode, 0);
  assert.equal((await h.rpc("suggestionSettings")).enabled, false);
  assert.equal(h.calls.length, 0);
});

test("CLI failures use Composer EN/RU for endpoint errors, literal URL guard, arguments and schema catch", async (t) => {
  const h = await setup(t);
  await h.rpc("saveEndpoint", { draft: { ...lite, key: { kind: "literal", value: "synthetic-key" } }, create: true });
  assert.notEqual(getCopy("ru").commandFailed, getCopy("en").commandFailed);
  for (const language of ["ru", "en"]) {
    h.changeLanguage(language);
    const copy = getCopy(language);
    const cases = [
      [["endpoint", "INVALID", lite.url, lite.model], 1, copy.endpointIdFormat],
      [["endpoint", "invalid-key", lite.url, lite.model, "synthetic-literal-key"], 1, copy.endpointVariableFormat],
      [["remove-endpoint", "missing-id"], 1, copy.endpointMissing],
      [["endpoint", lite.id, "https://changed.example.test/v1", lite.model], 1, copy.endpointLiteralUrlChange],
      [["get", "extra", "argument"], 1, copy.commandFailed],
      [["delay", "-1"], 1, copy.commandFailed],
      [["unknown"], 2, copy.commandArguments],
      [["connection", "unknown"], 2, copy.connectionArguments],
    ];
    for (const [args, exitCode, stderr] of cases) assert.deepEqual(await h.cli.run(args), { exitCode, stderr });
  }
});

test("shared service propagates cancellation and rejects input before host generation", async (t) => {
  const h = await setup(t);
  await h.useLite();
  const caller = new AbortController();
  let entered;
  const started = new Promise((resolve) => { entered = resolve; });
  h.drive((_, __, options) => new Promise((_, reject) => {
    options.signal.addEventListener("abort", () => reject(new Error("synthetic-secret")), { once: true });
    entered();
  }));
  const pending = h.service.complete("Title prompt", { signal: caller.signal });
  await started;
  caller.abort();
  await assert.rejects(pending, (error) => !error.message.includes("synthetic-secret"));
  assert.equal(h.calls.at(-1).options.signal.aborted, true);
  const count = h.calls.length;
  await assert.rejects(h.service.complete(" ", { signal: signal() }));
  await assert.rejects(h.service.complete("x".repeat(64_001), { signal: signal() }));
  assert.equal(h.calls.length, count);
});

test("connection change during the final activity read suppresses an already generated suggestion", async (t) => {
  const h = await setup(t, { "suggestion-model": "auto" });
  const saved = await h.rpc("connectionSettings");
  let release, entered, reads = 0;
  const blocked = new Promise((resolve) => { entered = resolve; });
  h.state.activityRead = async () => {
    if (++reads !== 3) return [h.state.latest];
    entered();
    return new Promise((resolve) => { release = resolve; });
  };
  const pending = h.rpc("suggestFollowUp", { threadId: "thread-1", sequence: 10, revision: saved.revision });
  await blocked;
  assert.equal(h.calls.filter(({ method }) => method === "generate").length, 1);
  await h.useLite();
  release([completed]);
  assert.equal(await pending, null);
});

test("known host errors use Composer EN/RU for Test, CLI, status and complete; language refresh replaces registry callbacks", async (t) => {
  const h = await setup(t, { "suggestion-model": "auto" });
  h.drive(async (method) => method === "status" ? { ready: false, code: "codexSignInRead" } : { ok: false, code: "codexSignInRead" });
  for (const language of ["ru", "en", "ru"]) {
    h.changeLanguage(language);
    const expected = getCopy(language).codexSignInRead;
    const example = await h.rpc("testSuggestion");
    assert.equal(example.error, expected);
    assert.equal(example.language, language);
    assert.equal((await h.cli.run(["test"])).stderr, expected);
    assert.deepEqual(await h.rpc("connectionStatus"), { ready: false, message: expected });
  }
  await h.useLite();
  const before = h.service;
  assert.equal((await before.status()).message, getCopy("ru").codexSignInRead);
  h.changeLanguage("en");
  assert.notEqual(h.service, before);
  assert.deepEqual([...h.services.keys()], ["subscription"]);
  assert.equal((await h.service.status()).message, getCopy("en").codexSignInRead);
  await assert.rejects(h.service.complete("Title", { signal: signal() }), { message: getCopy("en").codexSignInRead });
  h.drive(async () => ({ ok: false, code: "endpointRejected", detail: "HTTP 401." }));
  await assert.rejects(h.service.complete("Title", { signal: signal() }), { message: getCopy("en").endpointRejected + " HTTP 401." });
});

test("ON→OFF and endpoint/language changes during status or completion never return stale work", async (t) => {
  for (const method of ["status", "complete", "test"]) {
    for (const change of ["off", "endpoint", "language"]) {
      const h = await setup(t, { "suggestion-model": "auto" });
      await h.useLite();
      let entered, release;
      const started = new Promise((resolve) => { entered = resolve; });
      h.drive(() => new Promise((resolve) => { release = resolve; entered(); }));
      const retained = h.service;
      const pending = method === "status" ? retained.status() : method === "complete"
        ? retained.complete("Title", { signal: signal() }) : h.rpc("testSuggestion");
      await started;
      const active = h.calls.at(-1).options.signal;
      if (change === "off") await h.rpc("setConnectionSettings", { enabled: false });
      else if (change === "endpoint") await h.rpc("saveEndpoint", { draft: { ...lite, model: "changed/model" }, create: false });
      else h.changeLanguage("en");
      assert.equal(active.aborted, true);
      release(method === "status" ? { ready: false, code: "codexSignInRead" } : { ok: true, text: "Stale result" });
      if (method === "complete") await assert.rejects(pending);
      else {
        const result = await pending;
        if (method === "status") assert.equal(result.ready, false);
        else assert.equal(result.issue, change === "language" ? "languageChanged" : "connectionChanged");
        assert.ok(!JSON.stringify(result).includes("Stale result"));
        if (change === "language") assert.ok(!JSON.stringify(result).includes(getCopy("ru").codexSignInRead));
      }
      assert.equal(h.services.size, change === "off" ? 0 : 1);
      assert.equal(h.state.providerCalls, 0);
    }
  }
});

test("endpoint form known validation and key errors use Composer language", async (t) => {
  const h = await setup(t);
  for (const language of ["ru", "en"]) {
    h.changeLanguage(language);
    const invalid = await h.rpc("saveEndpoint", { draft: { ...lite, id: "INVALID" }, create: true });
    assert.equal(invalid.fields.id, getCopy(language).endpointIdFormat);
    h.drive(async () => { throw new Error("synthetic-secret"); });
    const failed = await h.rpc("saveEndpoint", { draft: { ...lite, key: { kind: "literal", value: "synthetic-key" } }, create: true });
    assert.equal(failed.problem, getCopy(language).endpointKeySaveFailed);
  }
});
