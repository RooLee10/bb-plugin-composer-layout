import { experimental_useRpcMutation, experimental_useRpcQuery } from "@get-bb/plugin-sdk/app";
import { useId, useState } from "react";
import { type z } from "zod";
import { seconds, suggestionRpc, type settingChange, type suggestionSettings, type suggestionTestResult } from "./suggestion-rpc";
import { getCopy, testSuggestionText, type Copy, type Language } from "./locale";
import { useLanguage } from "./use-copy";

export function SuggestionSettings() {
  const language = useLanguage();
  const copy = getCopy(language);
  const title = useId();
  const { data: settings, error: settingsError } = experimental_useRpcQuery({
    contract: suggestionRpc, method: "suggestionSettings", input: null,
  });
  const save = experimental_useRpcMutation({ contract: suggestionRpc, method: "setSuggestionSettings" });
  const [error, setError] = useState(false);

  async function change(input: z.infer<typeof settingChange>) {
    setError(false);
    try {
      await save.mutate(input);
    } catch {
      setError(true);
    }
  }

  const message = error ? copy.saveSetting : settingsError ? copy.loadSuggestions : null;
  return (
    <section className="composer-layout-suggestion-settings" aria-labelledby={title}>
      <label className="composer-layout-suggestion-heading">
        <strong id={title}>{copy.suggestions}</strong>
        <input className="composer-layout-switch" type="checkbox" role="switch" checked={settings?.enabled === true}
          disabled={!settings} aria-disabled={save.isPending || undefined}
          onChange={(event) => {
            if (!save.isPending) void change({ enabled: event.currentTarget.checked });
          }} />
      </label>
      {settings?.enabled && <SuggestionControls key={`${settings.connection.revision}:${language}`} settings={settings} saving={save.isPending} change={change} copy={copy} language={language} />}
      {message && <p className="composer-layout-suggestion-error" role="alert">{message}</p>}
    </section>
  );
}

function SuggestionControls({ settings, saving, change, copy, language }: {
  settings: z.infer<typeof suggestionSettings>;
  saving: boolean;
  change: (input: z.infer<typeof settingChange>) => Promise<void>;
  copy: Copy;
  language: Language;
}) {
  const test = experimental_useRpcMutation({ contract: suggestionRpc, method: "testSuggestion" });
  const select = experimental_useRpcMutation({ contract: suggestionRpc, method: "setConnectionSettings" });
  const [result, setResult] = useState<z.infer<typeof suggestionTestResult>>();
  const [error, setError] = useState<string>();
  const [delay, setDelay] = useState<string>();
  const { connection } = settings;
  const testResult = testSuggestionText(result, language, connection.revision);
  const preview = test.isPending ? copy.testing : testResult ?? copy.example;
  const formError = error;

  function saveDelay() {
    if (delay === undefined) return;
    setDelay(undefined);
    const parsed = seconds.safeParse(delay.trim() === "" ? NaN : Number(delay));
    if (!parsed.success) {
      setError(copy.invalidDelay);
    } else {
      setError(undefined);
      if (parsed.data !== settings.delay) void change({ delay: parsed.data });
    }
  }

  async function tryExample() {
    setError(undefined);
    setResult(undefined);
    try {
      const output = await test.mutate();
      if ("error" in output) {
        if (output.language === language && output.revision === connection.revision) setError(output.error);
      }
      else setResult(output);
    } catch {
      setError(copy.generateFailed);
    }
  }

  return (
    <div className="composer-layout-suggestion-content">
      <div className="composer-layout-suggestion-example">
        <span className="composer-layout-suggestion-line" aria-hidden="true" />
        <span className="composer-layout-suggestion-line" aria-hidden="true" />
        <div className="composer-layout-suggestion-ghost">
          <span role="status">{preview}</span>
          <kbd>Tab</kbd>
        </div>
      </div>
      <div className="composer-layout-suggestion-controls">
        {connection.enabled && (connection.endpoints.length > 1 || !connection.endpoints.includes(connection.endpoint ?? "")) ? <label>
          {copy.chooseEndpoint}
          <select value={connection.endpoints.includes(connection.endpoint ?? "") ? connection.endpoint! : ""}
            disabled={saving || test.isPending || select.isPending}
            onChange={(event) => {
              setError(undefined);
              void select.mutate({ suggestionEndpoint: event.currentTarget.value || null }).catch(() => setError(copy.saveSetting));
            }}>
            <option value="">{copy.chooseEndpoint}</option>
            {connection.endpoints.map((id) => <option key={id} value={id}>{id}</option>)}
          </select>
        </label> : connection.enabled && connection.endpoint ? <p>{connection.endpoint}</p> : null}
        <div className="composer-layout-suggestion-actions">
          <label>
            {copy.delay}
            <span>
              <input type="number" aria-label={copy.delaySeconds} min={0} max={2147483} step={1}
                value={delay ?? settings.delay} disabled={saving || test.isPending}
                onChange={(event) => setDelay(event.currentTarget.value)}
                onBlur={saveDelay}
                onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />
              <span aria-hidden="true">{copy.secondUnit}</span>
            </span>
          </label>
          <button type="button" disabled={saving || test.isPending} onClick={() => void tryExample()}>{copy.test}</button>
        </div>
        {formError && <p className="composer-layout-suggestion-error" role="alert">{formError}</p>}
      </div>
    </div>
  );
}
