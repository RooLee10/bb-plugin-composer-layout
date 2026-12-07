import { useSdk, useSettings } from "@get-bb/plugin-sdk/app";
import { useEffect, useId, useRef, useState } from "react";
import { AccentPicker } from "./accent-picker";
import { LayoutPreview, type PreviewKind } from "./layout-preview";
import { getCopy, getLanguage, languageKey, languageOptions, type Copy } from "./locale";
import { useCopy } from "./use-copy";
import {
  getNewThreadComposerPosition,
  newThreadComposerPositionKey,
  newThreadComposerPositions,
  settings,
} from "./settings";
import { SuggestionSettings } from "./suggestion-settings";
import { AIConnectionSettings } from "./ai-settings";

export const panelId = "controls";
const pluginId = "composer-layout";
const itemId = `${pluginId}/${panelId}`;
const orderKey = "sidebar.pluginPanelOrder";
const visibilityKey = "sidebar.visiblePluginPanels";
const tabs = ["general", "threads", "chat", "navigation"] as const;

function LayoutRow({ kind, label, value, pending, change, copy }: {
  kind: PreviewKind;
  label: string;
  value: boolean | undefined;
  pending: boolean;
  change: (value: boolean) => void;
  copy: Copy;
}) {
  return (
    <label className="composer-layout-row">
      <LayoutPreview kind={kind} enabled={value === true} copy={copy} />
      <span>{label}</span>
      <input
        className="composer-layout-switch"
        type="checkbox"
        role="switch"
        checked={value === true}
        disabled={value === undefined}
        aria-disabled={pending || undefined}
        aria-description={kind === "floating-capsule" ? copy.capsuleDescription : undefined}
        onChange={(event) => {
          if (!pending) change(event.currentTarget.checked);
        }}
      />
    </label>
  );
}

export function LayoutPanel() {
  const sdk = useSdk();
  const { values } = useSettings();
  const language = getLanguage(values?.[languageKey]);
  const copy = getCopy(language);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [tab, setTab] = useState(0);
  const tabId = useId();
  const tabButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const composerPosition = getNewThreadComposerPosition(values?.[newThreadComposerPositionKey]);

  async function change(values: Record<string, boolean | string>) {
    setPending(true);
    setError(false);
    try {
      await sdk.plugins.updateSettings({ pluginId, values });
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }

  function feature(key: keyof typeof settings) {
    return (
      <LayoutRow
        key={key}
        kind={key}
        label={copy[key]}
        copy={copy}
        value={values && values[key] === true}
        pending={pending}
        change={(value) => void change({ [key]: value })}
      />
    );
  }

  const panels = [
    <>
      <label className="composer-layout-row composer-layout-language-row">
        <span>{copy.language}</span>
        <select
          value={language}
          disabled={!values || pending}
          onChange={(event) => void change({ [languageKey]: event.currentTarget.value })}
        >
          {Object.entries(languageOptions).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      {tab === 0 && <AccentPicker pluginId={pluginId} values={values} pending={pending} change={change} copy={copy} />}
      {tab === 0 && <AIConnectionSettings />}
    </>,
    <>
      {feature("project-separators")}
      {feature("model-label")}
      {feature("unread-pulse")}
      {feature("unread-stripe")}
    </>,
    <>
      <label className="composer-layout-row">
        <LayoutPreview kind={newThreadComposerPositionKey} position={composerPosition} copy={copy} />
        <span>{copy.composerPosition}</span>
        <select
          value={composerPosition}
          disabled={!values || pending}
          onChange={(event) => void change({ [newThreadComposerPositionKey]: event.currentTarget.value })}
        >
          {newThreadComposerPositions.map(({ value }) => <option key={value} value={value}>{copy[value]}</option>)}
        </select>
      </label>
      {feature("floating-capsule")}
      {feature("model-picker-position")}
      <SuggestionSettings />
    </>,
    <>
      {feature("add-project")}
      <NavigationVisibility preview />
    </>,
  ];

  return (
    <div className="composer-layout-panel">
      <div className="composer-layout-tabs" role="tablist" aria-label={copy.settingsTitle}>
        {tabs.map((key, index) => (
          <button
            key={key}
            id={`${tabId}-tab-${index}`}
            ref={(button) => { tabButtons.current[index] = button; }}
            type="button"
            role="tab"
            aria-selected={tab === index}
            aria-controls={`${tabId}-panel-${index}`}
            tabIndex={tab === index ? 0 : -1}
            onClick={() => setTab(index)}
            onKeyDown={(event) => {
              let next: number;
              switch (event.key) {
                case "ArrowLeft": next = (index + tabs.length - 1) % tabs.length; break;
                case "ArrowRight": next = (index + 1) % tabs.length; break;
                case "Home": next = 0; break;
                case "End": next = tabs.length - 1; break;
                default: return;
              }
              event.preventDefault();
              setTab(next);
              tabButtons.current[next]?.focus();
            }}
          >
            {copy[key]}
          </button>
        ))}
      </div>
      {panels.map((panel, index) => (
        <div
          key={tabs[index]}
          id={`${tabId}-panel-${index}`}
          role="tabpanel"
          aria-labelledby={`${tabId}-tab-${index}`}
          hidden={tab !== index}
        >
          {panel}
        </div>
      ))}
      {error && <p role="alert">{copy.saveSetting}</p>}
    </div>
  );
}

export function NavigationVisibility({ preview = false }: { preview?: boolean }) {
  const copy = useCopy();
  const sdk = useSdk();
  const preferences = sdk.system.uiPreferences;
  const [visible, setVisible] = useState<boolean>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<"loadNavigation" | "saveSetting">();

  useEffect(() => {
    let activeRead: AbortController | undefined;
    const refresh = async () => {
      activeRead?.abort();
      const read = new AbortController();
      activeRead = read;
      try {
        const { preferences: entries } = await preferences.list({ signal: read.signal });
        if (read.signal.aborted) return;
        const keys = entries[visibilityKey].value;
        setVisible(keys === null || keys.includes(itemId) || !entries[orderKey].value.includes(itemId));
        setError(undefined);
      } catch {
        if (!read.signal.aborted) setError("loadNavigation");
      }
    };
    const unsubscribe = sdk.subscribe({
      event: "system:changed",
      callback: ({ changes }) => {
        if (changes.includes("ui-preferences-changed")) void refresh();
      },
    });
    void refresh();
    return () => {
      unsubscribe();
      activeRead?.abort();
    };
  }, [sdk, preferences]);

  async function change(next: boolean) {
    setPending(true);
    setError(undefined);
    try {
      const { preferences: entries } = await preferences.list();
      const order = entries[orderKey];
      const visibility = entries[visibilityKey];
      const keys = visibility.value ?? order.value.filter((key) => key !== "__bb__/search-threads");
      await preferences.set({
        key: visibilityKey,
        expectedRevision: visibility.revision,
        value: next ? [...new Set([...keys, itemId])] : keys.filter((key) => key !== itemId),
      });
      if (!next && !order.value.includes(itemId)) {
        await preferences.set({
          key: orderKey,
          expectedRevision: order.revision,
          value: [...order.value, itemId],
        });
      }
      setVisible(next);
    } catch {
      setError("saveSetting");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      {preview ? (
        <LayoutRow
          kind="navigation"
          label={copy.navigationLabel}
          copy={copy}
          value={visible}
          pending={pending}
          change={(value) => void change(value)}
        />
      ) : (
        <label className="composer-layout-visibility">
          <input
            type="checkbox"
            role="switch"
            checked={visible === true}
            disabled={visible === undefined || pending}
            onChange={(event) => void change(event.currentTarget.checked)}
          />
          {copy.navigationLabel}
        </label>
      )}
      {error && <p role="alert">{copy[error]}</p>}
    </>
  );
}
