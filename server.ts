import { experimental_BbHttpError, type BbPluginApi } from "@get-bb/plugin-sdk";
import { modelRpc } from "./model-rpc";
import { languageKey } from "./locale";
import {
  accentColorKey,
  accentSettings,
  customAccentColorKey,
  getAccentColor,
  languageSetting,
  newThreadComposerPositionKey,
  newThreadComposerPositionSetting,
  settings,
} from "./settings";
import { registerSuggestions } from "./suggestion-server";

export default async function composerLayout(bb: BbPluginApi): Promise<void> {
  const preferences = bb.settings.define({
    [languageKey]: languageSetting,
    ...settings,
    [newThreadComposerPositionKey]: newThreadComposerPositionSetting,
    ...accentSettings,
  });
  const { legacyFill } = getAccentColor(await preferences.get());
  if (legacyFill !== null) {
    await preferences.experimental_set({ [accentColorKey]: "custom", [customAccentColorKey]: legacyFill });
  }
  const changeLanguage = await registerSuggestions(bb, async () => (await preferences.get())[languageKey]);
  preferences.onChange((next) => changeLanguage(next[languageKey]));

  bb.rpc.register(modelRpc, {
    async models({ keys }) {
      const entries = await Promise.all(
        keys.map(async (threadId): Promise<[string, string | null]> => {
          try {
            const options = await bb.sdk.threads.defaultExecutionOptions({ threadId });
            return [threadId, options?.model ?? null];
          } catch (error) {
            if (error instanceof experimental_BbHttpError && error.status === 404) {
              return [threadId, null];
            }
            throw error;
          }
        }),
      );
      return Object.fromEntries(entries);
    },
  });

  bb.onDispose(bb.sdk.subscribe({
    event: "thread:changed",
    callback({ id, metadata, changes }) {
      if (id && (
        metadata?.eventTypes?.includes("client/turn/requested") ||
        changes.includes("history-rewritten") ||
        changes.includes("environment-changed")
      )) {
        bb.rpc.experimental_invalidate([id]);
      }
    },
  }));
}
