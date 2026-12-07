import { experimental_defineHostEntry } from "@get-bb/plugin-sdk";
import { generateText, checkConnection, safeGenerationError } from "./suggestion-generator.ts";
import { hostContract } from "./suggestion-host-rpc.ts";
import { readKeys, writeKeys, type Keys } from "./endpoint-keys.ts";

let keying: Promise<unknown> = Promise.resolve();
function changeKeys(dataDir: string, change: (keys: Keys) => void): Promise<null> {
  const done = keying.then(async () => {
    const keys = await readKeys(dataDir);
    change(keys);
    await writeKeys(dataDir, keys);
  });
  keying = done.catch(() => undefined);
  return done.then(() => null, () => { throw new Error("The endpoint key file could not be updated. No configuration was saved."); });
}

export default experimental_defineHostEntry({
  contract: hostContract,
  handlers: {
    async generate(input, { signal, experimental_paths }) {
      try {
        return { ok: true as const, text: await generateText(input, signal, undefined, experimental_paths.dataDir) };
      } catch (error) {
        return { ok: false as const, ...safeGenerationError(error) };
      }
    },
    async status(input, { experimental_paths }) {
      try {
        await checkConnection(input, experimental_paths.dataDir);
        return { ready: true as const };
      } catch (error) {
        return { ready: false as const, ...safeGenerationError(error) };
      }
    },
    putKey: ({ id, url, key }, { experimental_paths }) => changeKeys(experimental_paths.dataDir, (keys) => { keys[id] = { url, key }; }),
    removeKey: ({ id }, { experimental_paths }) => changeKeys(experimental_paths.dataDir, (keys) => { delete keys[id]; }),
  },
});
