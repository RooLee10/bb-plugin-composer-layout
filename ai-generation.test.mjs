import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { experimental_createHostEntryHarness } from "@get-bb/plugin-sdk/testing/host";
import hostEntry from "./suggestion-host.ts";
import { generateText, safeGenerationError } from "./suggestion-generator.ts";
import { baseUrl, keyVariable } from "./ai-connection.ts";

const variable = "COMPOSER_LAYOUT_TEST_KEY";
const secret = "synthetic-test-secret-9e1d-never-live";
const lite = { source: "openai-compatible", id: "test-endpoint", url: "https://example.test/v1/", model: "team/model-v1", key: { kind: "variable", reference: "${" + variable + "}" } };
const codex = { source: "codex", model: "gpt-6-luna", reasoningEffort: "low" };
const request = (connection = lite, prompt = "Write a title.") => ({ connection, prompt });
const signal = () => new AbortController().signal;
const reply = (content, extra = {}) => Response.json({ choices: [{ finish_reason: "stop", message: { content }, ...extra }] });

function key(t, value = secret) {
  const previous = process.env[variable];
  if (value == null) delete process.env[variable];
  else process.env[variable] = value;
  t.after(() => { if (previous === undefined) delete process.env[variable]; else process.env[variable] = previous; });
}

async function auth(t, saved = {}) {
  const root = await mkdtemp(join(tmpdir(), "composer-layout-auth-"));
  const previous = process.env.CODEX_HOME;
  process.env.CODEX_HOME = root;
  const accessToken = "test." + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url") + ".test";
  await writeFile(join(root, "auth.json"), typeof saved === "string" ? saved : JSON.stringify({ auth_mode: "chatgpt", tokens: { access_token: accessToken, account_id: "synthetic-account-id" }, ...saved }));
  t.after(async () => {
    if (previous === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = previous;
    assert.ok(resolve(root).startsWith(join(resolve(tmpdir()), "composer-layout-auth-")));
    await rm(root, { recursive: true });
  });
  return accessToken;
}

test("an endpoint makes one agreed POST; host returns raw text without credentials", async (t) => {
  key(t);
  const calls = [];
  const text = "Long title or commit body\n" + "x".repeat(220);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, options });
    return reply(text);
  });
  const harness = experimental_createHostEntryHarness(hostEntry);
  t.after(() => harness.experimental_dispose());
  const output = await harness.experimental_call("generate", request());
  assert.deepEqual(output, { ok: true, text });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://example.test/v1/chat/completions");
  assert.equal(calls[0].options.method, "POST");
  assert.equal(calls[0].options.redirect, "manual");
  assert.equal(calls[0].options.headers.Authorization, "Bearer " + secret);
  assert.ok(calls[0].options.signal instanceof AbortSignal);
  assert.deepEqual(JSON.parse(calls[0].options.body), { model: lite.model, messages: [{ role: "user", content: "Write a title." }], stream: false, max_tokens: 1024 });
  assert.ok(!JSON.stringify(output).includes(secret));
  assert.deepEqual(await harness.experimental_call("status", lite), { ready: true });
  assert.equal(calls.length, 1);
});

test("invalid boundary input and missing key never send a request", async (t) => {
  key(t, null);
  const fetch = t.mock.method(globalThis, "fetch", async () => assert.fail("unexpected HTTP"));
  for (const url of ["ftp://example.test/v1", "https://user:pass@example.test/v1", "https://example.test/v1?key=x", "https://example.test/#x", "https://example.test/v1/chat/completions", "https://example.test\\evil", " https://example.test/v1"]) {
    assert.equal(baseUrl.safeParse(url).success, false, url);
    await assert.rejects(generateText(request({ ...lite, url }), signal()), /invalid/);
  }
  for (const invalid of [request(lite, ""), request(lite, " "), request(lite, "x".repeat(64001)), request({ ...lite, model: "bad model" }), request({ ...lite, key: { kind: "variable", reference: "literal-key" } }), request({ ...lite, key: secret })]) {
    await assert.rejects(generateText(invalid, signal()), (error) => safeGenerationError(error).code === "invalidConnection");
  }
  assert.equal(keyVariable.parse("${COMPOSER_LAYOUT_TEST_KEY}"), variable);
  await assert.rejects(generateText(request(), signal()), /variable is missing/);
  assert.equal(fetch.mock.callCount(), 0);
});

test("HTTP errors, redirects and network errors never retry or expose response/error text", async (t) => {
  key(t);
  for (const status of [301, 400, 401, 403, 404, 422, 500]) {
    const fetch = t.mock.method(globalThis, "fetch", async () => new Response(secret, { status }));
    await assert.rejects(generateText(request(), signal()), (error) => {
      assert.deepEqual(safeGenerationError(error), { code: "endpointRejected", detail: "HTTP " + status + "." });
      return true;
    });
    assert.equal(fetch.mock.callCount(), 1);
    fetch.mock.restore();
  }
  t.mock.method(globalThis, "fetch", async () => { throw new Error(secret); });
  await assert.rejects(generateText(request(), signal()), /endpoint connection failed before the HTTP headers arrived/);
  assert.deepEqual(safeGenerationError(new Error(secret)), { code: "generateFailed" });
  assert.deepEqual(safeGenerationError(new Error(secret, { cause: { code: "ECONNREFUSED", message: secret } })), { code: "generateFailed", detail: "ECONNREFUSED" });
});

test("an endpoint rejects malformed, truncated, oversized and secret-bearing replies", async (t) => {
  key(t);
  const harness = experimental_createHostEntryHarness(hostEntry);
  t.after(() => harness.experimental_dispose());
  const responses = [
    () => new Response(secret), () => reply(""), () => reply("x".repeat(16001)),
    () => reply(secret), () => reply("partial", { finish_reason: "length" }),
    () => Response.json({ choices: [{ finish_reason: "stop", message: { content: "text", refusal: secret } }] }),
    () => Response.json({ choices: [{ finish_reason: "stop", message: { content: [{ text: "unsupported" }] } }] }),
    () => new Response("x".repeat(2 * 1024 * 1024 + 1)),
  ];
  for (const response of responses) {
    const fetch = t.mock.method(globalThis, "fetch", async () => response());
    const output = await harness.experimental_call("generate", request());
    assert.equal(output.ok, false);
    assert.match(output.code, /endpoint/);
    assert.ok(!JSON.stringify(output).includes(secret));
    assert.equal(fetch.mock.callCount(), 1);
    fetch.mock.restore();
  }
});

test("cancellation and deadline reach fetch with one request and safe source-specific errors", async (t) => {
  key(t);
  for (const timeout of [false, true]) {
    const caller = new AbortController();
    const deadline = new AbortController();
    const timeoutMock = t.mock.method(AbortSignal, "timeout", () => deadline.signal);
    let seenSignal;
    let entered;
    const started = new Promise((resolve) => { entered = resolve; });
    const fetch = t.mock.method(globalThis, "fetch", (_, options) => new Promise((_, reject) => {
      seenSignal = options.signal;
      options.signal.addEventListener("abort", () => reject(new Error(secret)), { once: true });
      entered();
    }));
    const pending = generateText(request(), caller.signal);
    await started;
    (timeout ? deadline : caller).abort();
    await assert.rejects(pending, timeout ? /endpoint request timed out/ : /endpoint request was cancelled/);
    assert.equal(seenSignal.aborted, true);
    assert.equal(fetch.mock.callCount(), 1);
    fetch.mock.restore();
    timeoutMock.mock.restore();
  }
  const already = new AbortController();
  already.abort();
  const fetch = t.mock.method(globalThis, "fetch", async () => assert.fail("unexpected HTTP"));
  await assert.rejects(generateText(request(), already.signal), /cancelled/);
  assert.equal(fetch.mock.callCount(), 0);
});

test("Codex reuses ChatGPT auth and SSE, accepts arbitrary prompts and text over 180 characters", async (t) => {
  const accessToken = await auth(t);
  const text = "Заголовок\n" + "я".repeat(220);
  const calls = [];
  const sse = 'data: {"type":"response.output_text.delta","delta":"Заг"}\r\n\r\n' +
    "data: " + JSON.stringify({ type: "response.completed", response: { status: "completed", output: [{ content: [{ type: "output_text", text: text.slice(0, 5) }, { type: "output_text", text: text.slice(5) }] }] } }) + "\n\n";
  const bytes = new TextEncoder().encode(sse);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, options });
    return new Response(new ReadableStream({ start(controller) {
      for (let index = 0; index < bytes.length; index += 7) controller.enqueue(bytes.slice(index, index + 7));
      controller.close();
    } }), { headers: { "content-type": "text/event-stream" } });
  });
  assert.equal(await generateText(request(codex, "Arbitrary commit prompt"), signal()), text);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://chatgpt.com/backend-api/codex/responses");
  assert.equal(calls[0].options.headers.Authorization, "Bearer " + accessToken);
  const body = JSON.parse(calls[0].options.body);
  assert.equal(body.input[0].content[0].text, "Arbitrary commit prompt");
  assert.equal(body.store, false);
  assert.equal(body.stream, true);
  assert.deepEqual(body.reasoning, { effort: "low" });
  assert.ok(!body.instructions.includes("180"));
});

test("both sources stop body reads on cancellation and timeout without exposing transport errors", async (t) => {
  key(t);
  await auth(t);
  for (const connection of [lite, codex]) {
    for (const timeout of [false, true]) {
      const caller = new AbortController();
      const deadline = new AbortController();
      const timeoutMock = t.mock.method(AbortSignal, "timeout", () => deadline.signal);
      let entered;
      const fetching = new Promise((resolve) => { entered = resolve; });
      const fetch = t.mock.method(globalThis, "fetch", async (_, options) => {
        const response = new Response(new ReadableStream({ start(controller) {
          options.signal.addEventListener("abort", () => controller.error(new Error(secret)), { once: true });
        } }));
        entered();
        return response;
      });
      const pending = generateText(request(connection), caller.signal);
      await fetching;
      (timeout ? deadline : caller).abort();
      await assert.rejects(pending, (error) => {
        assert.match(error.message, timeout ? /timed out/ : /cancelled/);
        assert.match(error.message, connection.source === "codex" ? /Codex/ : /endpoint/);
        assert.ok(!error.message.includes(secret));
        return true;
      });
      assert.equal(fetch.mock.callCount(), 1);
      fetch.mock.restore();
      timeoutMock.mock.restore();
    }
  }
});

test("host harness delivers caller cancellation to fetch", async (t) => {
  key(t);
  const harness = experimental_createHostEntryHarness(hostEntry);
  t.after(() => harness.experimental_dispose());
  const caller = new AbortController();
  let entered, receivedSignal;
  const fetching = new Promise((resolve) => { entered = resolve; });
  t.mock.method(globalThis, "fetch", (_, options) => new Promise((_, reject) => {
    receivedSignal = options.signal;
    options.signal.addEventListener("abort", () => reject(new Error(secret)), { once: true });
    entered();
  }));
  const pending = harness.experimental_call("generate", request(), { signal: caller.signal });
  await fetching;
  caller.abort();
  const output = await pending;
  assert.equal(receivedSignal.aborted, true);
  assert.equal(output.ok, false);
  assert.equal(output.code, "endpointCancelled");
  assert.ok(!JSON.stringify(output).includes(secret));
});

test("None sends no Authorization; URL and Variable references expand only on the host", async (t) => {
  key(t, null);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => { calls.push({ url, options }); return reply("Title"); });
  assert.equal(await generateText(request({ ...lite, key: { kind: "none" } }), signal()), "Title");
  assert.equal(Object.hasOwn(calls[0].options.headers, "Authorization"), false);
  process.env[variable] = "https://example.test/v1";
  assert.equal(await generateText(request({ ...lite, url: "${" + variable + "}", key: { kind: "none" } }), signal()), "Title");
  assert.equal(calls[1].url, "https://example.test/v1/chat/completions");
  process.env[variable] = "https://user:pass@example.test/v1";
  await assert.rejects(generateText(request({ ...lite, url: "${" + variable + "}", key: { kind: "none" } }), signal()), /URL is invalid/);
  assert.equal(calls.length, 2);
});

test("literal keys stay in the host dataDir, bind to ID and URL, replace and remove safely", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "composer-layout-keys-"));
  t.after(async () => {
    assert.ok(resolve(root).startsWith(join(resolve(tmpdir()), "composer-layout-keys-")));
    await rm(root, { recursive: true });
  });
  const harness = experimental_createHostEntryHarness(hostEntry, { experimental_paths: { dataDir: root, tempDir: root } });
  t.after(() => harness.experimental_dispose());
  const literal = { ...lite, key: { kind: "literal", set: true } };
  const calls = [];
  t.mock.method(globalThis, "fetch", async (_, options) => { calls.push(options); return reply("Safe title"); });
  assert.equal(await harness.experimental_call("putKey", { id: lite.id, url: lite.url, key: secret }), null);
  assert.deepEqual(await harness.experimental_call("status", literal), { ready: true });
  assert.deepEqual(await harness.experimental_call("generate", request(literal)), { ok: true, text: "Safe title" });
  assert.equal(calls[0].headers.Authorization, "Bearer " + secret);
  for (const changed of [{ ...literal, id: "other-endpoint" }, { ...literal, url: "https://other.example.test/v1" }]) {
    const result = await harness.experimental_call("generate", request(changed));
    assert.equal(result.ok, false);
    assert.ok(!JSON.stringify(result).includes(secret));
  }
  assert.equal(calls.length, 1);
  const replacement = "synthetic-replacement-key";
  await harness.experimental_call("putKey", { id: lite.id, url: lite.url, key: replacement });
  await harness.experimental_call("generate", request(literal));
  assert.equal(calls.at(-1).headers.Authorization, "Bearer " + replacement);
  await harness.experimental_call("removeKey", { id: lite.id });
  assert.equal((await harness.experimental_call("status", literal)).ready, false);
  await writeFile(join(root, "keys.json"), "not-json");
  await assert.rejects(harness.experimental_call("putKey", { id: lite.id, url: lite.url, key: secret }), (error) => !error.message.includes(secret));
  const { readFile } = await import("node:fs/promises");
  assert.equal(await readFile(join(root, "keys.json"), "utf8"), "not-json");
});

test("Codex refuses invalid/expired/API-key auth without HTTP", async (t) => {
  await auth(t);
  const fetch = t.mock.method(globalThis, "fetch", async () => assert.fail("unexpected HTTP"));
  const path = join(process.env.CODEX_HOME, "auth.json");
  const expired = "test." + Buffer.from(JSON.stringify({ exp: 1 })).toString("base64url") + ".test";
  for (const value of ["{", JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: secret }), JSON.stringify({ tokens: {} }), JSON.stringify({ tokens: { access_token: expired, account_id: "synthetic-account-id" } })]) {
    await writeFile(path, value);
    await assert.rejects(generateText(request(codex), signal()), (error) => {
      assert.match(error.message, /Codex sign-in/);
      assert.ok(!error.message.includes(secret));
      return true;
    });
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("missing synthetic Codex sign-in crosses host RPC as a known code, without HTTP or file details", async (t) => {
  await auth(t);
  process.env.CODEX_HOME = join(process.env.CODEX_HOME, "missing");
  const fetch = t.mock.method(globalThis, "fetch", async () => assert.fail("unexpected HTTP"));
  const harness = experimental_createHostEntryHarness(hostEntry);
  t.after(() => harness.experimental_dispose());
  assert.deepEqual(await harness.experimental_call("generate", request(codex)), { ok: false, code: "codexSignInRead" });
  assert.deepEqual(await harness.experimental_call("status", codex), { ready: false, code: "codexSignInRead" });
  assert.equal(fetch.mock.callCount(), 0);
});

test("Codex rejects incomplete/malformed/refused/secret-bearing SSE with one request", async (t) => {
  const token = await auth(t);
  const streams = [
    "data: nope\n\n", 'data: {"type":"response.output_text.delta","delta":"partial"}\n\n',
    'data: {"type":"response.refusal.done"}\n\n', 'data: {"type":"response.failed"}\n\n',
    "data: " + JSON.stringify({ type: "response.output_text.delta", delta: token }) + "\n\ndata: [DONE]\n\n",
    "data: " + JSON.stringify({ type: "response.output_text.delta", delta: "synthetic-account-id" }) + "\n\ndata: [DONE]\n\n",
  ];
  for (const stream of streams) {
    const fetch = t.mock.method(globalThis, "fetch", async () => new Response(stream));
    await assert.rejects(generateText(request(codex), signal()), (error) => {
      assert.match(error.message, /Codex/);
      assert.ok(!error.message.includes(token));
      return true;
    });
    assert.equal(fetch.mock.callCount(), 1);
    fetch.mock.restore();
  }
});
