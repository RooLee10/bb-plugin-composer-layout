import {
  definePluginApp,
  experimental_Icon,
  experimental_useRpcKeyedQuery,
  experimental_useSidebarThreads,
  useSettings,
  type PluginContentScriptContext,
} from "@get-bb/plugin-sdk/app";
import { createElement, useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { modelRpc } from "./model-rpc";
import { applyComposerLanguage, getLanguage, languageKey } from "./locale";
import { getAccentColor, getNewThreadComposerPosition, newThreadComposerPositionKey, settings } from "./settings";
import { AddProjectDialog, mountAddProjectButton } from "./add-project";
import { LayoutPanel, NavigationVisibility, panelId } from "./layout-panel";
import { FloatingCapsuleSubmission, mountFloatingCapsule } from "./floating-capsule";
import { SuggestionEditor } from "./suggestion-editor";
import { SuggestionSettings } from "./suggestion-settings";
import { AIConnectionSettings } from "./ai-settings";
import "./app.css";

const rowSelector = "[data-sidebar-rename-row]";
const threadLinkSelector = "a[data-sidebar-thread-id]";
const labelSelector = "[data-composer-layout-model]";
const stripeAttribute = "data-composer-layout-stripe";
const newThreadComposerPositionAttribute = `data-composer-layout-${newThreadComposerPositionKey}`;
const featureAttributes = Object.keys(settings).map(
  (key) => [key, `data-composer-layout-${key}`] as const,
);
const changes = new EventTarget();
let rowIds: readonly string[] = [];
let models: Readonly<Partial<Record<string, string | null>>> | undefined;
let unreadIds = new Set<string>();

function subscribeToRows(listener: () => void) {
  changes.addEventListener("rows", listener);
  return () => changes.removeEventListener("rows", listener);
}

function readRowIds() {
  return rowIds;
}

function updateRowIds(ids: Set<string>) {
  if (ids.size === rowIds.length && rowIds.every((id) => ids.has(id))) return;
  rowIds = [...ids];
  changes.dispatchEvent(new Event("rows"));
}

function ComposerLayoutData() {
  const { values } = useSettings();
  const language = getLanguage(values?.[languageKey]);
  const { threads } = experimental_useSidebarThreads();
  const keys = useSyncExternalStore(subscribeToRows, readRowIds);
  const { data } = experimental_useRpcKeyedQuery({
    contract: modelRpc,
    method: "models",
    keys,
    enabled: values?.["model-label"] === true && keys.length > 0,
  });
  useLayoutEffect(() => applyComposerLanguage(document.documentElement, language), [language]);
  useEffect(() => {
    const root = document.documentElement;
    const { fill } = getAccentColor(values);
    if (fill !== null) {
      root.setAttribute("data-composer-layout-accent", "");
      root.style.setProperty("--composer-layout-accent", fill);
      root.style.setProperty("--composer-layout-accent-glyph", "#FFFFFF");
    } else {
      root.removeAttribute("data-composer-layout-accent");
      root.style.removeProperty("--composer-layout-accent");
      root.style.removeProperty("--composer-layout-accent-glyph");
    }
    for (const [key, attribute] of featureAttributes) {
      root.toggleAttribute(attribute, values?.[key] === true);
    }
    root.setAttribute(newThreadComposerPositionAttribute, getNewThreadComposerPosition(values?.[newThreadComposerPositionKey]));
    changes.dispatchEvent(new Event("decorate"));
  }, [values]);
  useEffect(() => {
    const root = document.documentElement;
    return () => {
      root.removeAttribute("data-composer-layout-accent");
      root.style.removeProperty("--composer-layout-accent");
      root.style.removeProperty("--composer-layout-accent-glyph");
      for (const [, attribute] of featureAttributes) {
        root.removeAttribute(attribute);
      }
      root.removeAttribute(newThreadComposerPositionAttribute);
    };
  }, []);
  useEffect(() => {
    unreadIds = new Set(threads.filter((thread) => thread.isUnread).map((thread) => thread.id));
    changes.dispatchEvent(new Event("decorate"));
  }, [threads]);
  useEffect(() => {
    models = data;
    changes.dispatchEvent(new Event("decorate"));
  }, [data]);
  return values?.["floating-capsule"] === true
    ? createElement("span", { hidden: true, "data-composer-layout-plus-icon": "" }, createElement(experimental_Icon, { name: "Plus" }))
    : null;
}

function mountRows({ signal }: PluginContentScriptContext) {
  function decorateRows() {
    const ids = new Set<string>();
    const staleStripes = new Set(document.querySelectorAll(`[${stripeAttribute}]`));
    const showModels = document.documentElement.hasAttribute("data-composer-layout-model-label");
    for (const link of document.querySelectorAll<HTMLAnchorElement>(threadLinkSelector)) {
      const id = link.dataset.sidebarThreadId;
      if (!id) continue;
      if (showModels) ids.add(id);
      const row = link.closest(rowSelector);
      if (row && unreadIds.has(id)) {
        const stripe = row.querySelector(`:scope > [${stripeAttribute}]`);
        if (stripe) {
          staleStripes.delete(stripe);
        } else {
          const element = document.createElement("span");
          element.setAttribute(stripeAttribute, "");
          element.setAttribute("aria-hidden", "true");
          row.append(element);
        }
      }

      const container = link.parentElement;
      const title = container?.querySelector(".bb-thread-title[title]");
      const existing = container?.querySelector(labelSelector);
      const model = showModels ? models?.[id] : undefined;
      if (!title || !model) {
        existing?.remove();
        continue;
      }

      const label = existing ?? document.createElement("span");
      const text = `· ${model}`;
      if (label.textContent !== text) label.textContent = text;
      if (!existing) label.setAttribute("data-composer-layout-model", "");
      if (label !== title.lastElementChild) title.append(label);
    }
    for (const stripe of staleStripes) stripe.remove();
    observer.takeRecords();
    updateRowIds(ids);
  }

  const observer = new MutationObserver((records) => {
    const rowsChanged = records.some(
      ({ target, addedNodes, removedNodes }) =>
        (target instanceof Element && target.closest(rowSelector)) ||
        [...addedNodes, ...removedNodes].some(
          (node) => node instanceof Element &&
            (node.matches(threadLinkSelector) || node.querySelector(threadLinkSelector)),
        ),
    );
    if (rowsChanged) decorateRows();
  });
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributeFilter: ["data-sidebar-thread-id"],
  });
  changes.addEventListener("decorate", decorateRows, { signal });
  decorateRows();

  return () => {
    observer.disconnect();
    document.querySelectorAll(labelSelector).forEach((label) => label.remove());
    document.querySelectorAll(`[${stripeAttribute}]`).forEach((stripe) => stripe.remove());
    models = undefined;
    unreadIds.clear();
    updateRowIds(new Set());
  };
}

export default definePluginApp((app) => {
  app.contentScripts.register({
    id: "composer-layout",
    mount: mountRows,
  });
  app.contentScripts.register({
    id: "add-project",
    mount: mountAddProjectButton,
  });
  app.contentScripts.register({
    id: "floating-capsule",
    mount: mountFloatingCapsule,
  });
  app.composer.customize({
    id: "floating-capsule",
    scopes: ["thread", "new-thread"],
    banners: [{ id: "submission", chrome: "bare", component: FloatingCapsuleSubmission }],
  });
  app.slots.experimental_appOverlay({
    id: "thread-model-data",
    component: ComposerLayoutData,
  });
  app.slots.experimental_appOverlay({
    id: "add-project",
    component: AddProjectDialog,
  });
  app.slots.experimental_appOverlay({
    id: "follow-up-suggestion",
    component: SuggestionEditor,
  });
  app.slots.navPanel({
    id: panelId,
    title: "Composer Layout",
    path: "controls",
    icon: "SlidersHorizontal",
    component: LayoutPanel,
  });
  app.slots.settingsSection({
    id: "navigation",
    component: NavigationVisibility,
  });
  app.slots.settingsSection({
    id: "follow-up-suggestion",
    component: SuggestionSettings,
  });
  app.slots.settingsSection({ id: "ai-connection", component: AIConnectionSettings });
});
