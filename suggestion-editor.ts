import { experimental_useRpcMutation, experimental_useRpcQuery, useComposer, useSdk } from "@get-bb/plugin-sdk/app";
import { useLayoutEffect, useRef } from "react";
import { suggestionRpc } from "./suggestion-rpc";
import { useCopy } from "./use-copy";

const formSelector = '[data-app-composer-role="primary"] [data-follow-up-composer-anchor] [data-promptbox]';
const editorSelector = "[data-promptbox-editor-content] .ProseMirror[contenteditable=true]";
const attachmentSelector = '[data-promptbox-attachments], [data-promptbox-main] > [data-promptbox-expanded-only]:not(:empty)';
const busySelector = `${attachmentSelector}, [data-promptbox-editor-scroll][aria-busy=true]`;
const overlaySelector = '[data-promptbox-typeahead-menu], [aria-haspopup][aria-expanded=true], [role=dialog][data-state=open]';

export function SuggestionEditor() {
  const sdk = useSdk();
  const { insert: insertLabel } = useCopy();
  const composer = useComposer();
  const threadId = composer.scope.kind === "thread" ? composer.scope.threadId : null;
  const { data } = experimental_useRpcQuery({ contract: suggestionRpc, method: "suggestionSettings", input: null });
  const { mutate } = experimental_useRpcMutation({ contract: suggestionRpc, method: "suggestFollowUp" });
  const enabled = data?.enabled;
  const revision = data?.connection.revision;
  const delay = data?.delay;
  const current = useRef({ composer, mutate, insertLabel });
  const insertButton = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    current.current = { composer, mutate, insertLabel };
  });
  useLayoutEffect(() => {
    if (insertButton.current) insertButton.current.textContent = insertLabel;
  }, [insertLabel]);

  useLayoutEffect(() => {
    if (!threadId || !enabled || !revision || delay === undefined) return;
    const targetThread = threadId;
    const selectedRevision = revision;
    const listeners = new AbortController();
    let active: { sequence: number; form: HTMLElement } | undefined;
    let lastSequence = 0;
    let timer: number | undefined;
    let preview: HTMLElement | undefined;
    let suggestion: string | undefined;

    function clear() {
      window.clearTimeout(timer);
      active = undefined;
      preview?.remove();
      preview = undefined;
      insertButton.current = null;
      suggestion = undefined;
    }

    function empty(form: HTMLElement) {
      const draft = current.current.composer;
      const editor = form.querySelector(editorSelector);
      return form.isConnected && form.getClientRects().length > 0 &&
        draft.scope.kind === "thread" && draft.scope.threadId === threadId &&
        draft.isEmpty && !draft.text && !draft.isSubmitting &&
        editor?.matches(":has(> .is-editor-empty:only-child)") &&
        !form.hasAttribute("data-promptbox-voice-active") && !form.querySelector(busySelector);
    }

    function insert() {
      const text = suggestion;
      const request = active;
      if (!text || !request || !empty(request.form)) return;
      clear();
      const draft = current.current.composer;
      draft.replace({ text, mentions: [] });
      draft.focus();
    }

    async function fetchSuggestion(request: NonNullable<typeof active>) {
      if (active !== request || !empty(request.form)) return;
      try {
        const result = await current.current.mutate({ threadId: targetThread, sequence: request.sequence, revision: selectedRevision });
        if (!result || result.revision !== selectedRevision || active !== request || !empty(request.form) || current.current.composer.isRunning) return;
        const content = request.form.querySelector(editorSelector)?.parentElement;
        if (!content) return;
        const text = document.createElement("span");
        text.setAttribute("data-composer-layout-suggestion-text", "");
        text.textContent = result.text;
        const button = document.createElement("button");
        button.type = "button";
        button.setAttribute("aria-keyshortcuts", "Tab");
        button.textContent = current.current.insertLabel;
        insertButton.current = button;
        button.addEventListener("pointerdown", (event) => event.preventDefault());
        button.addEventListener("click", insert);
        suggestion = result.text;
        preview = document.createElement("div");
        preview.setAttribute("data-composer-layout-suggestion", "");
        preview.append(text, button);
        content.append(preview);
      } catch {
        if (active === request) clear();
      }
    }

    const unsubscribe = sdk.subscribe({
      event: "thread:changed",
      callback({ id, metadata, changes }) {
        if (id !== threadId) return;
        const events = metadata?.eventTypes;
        const sequence = metadata?.timelineSequence;
        if (changes.includes("history-rewritten")) clear();
        const completed = events?.includes("turn/completed");
        const started = events?.includes("client/turn/requested") || events?.includes("turn/started");
        if ((!completed && !started) || !sequence || sequence <= lastSequence) return;
        lastSequence = sequence;
        clear();
        if (!completed) return;
        const form = document.querySelector<HTMLElement>(formSelector);
        if (!form || !empty(form)) return;
        const request = active = { sequence, form };
        if (delay === 0) void fetchSuggestion(request);
        else timer = window.setTimeout(() => void fetchSuggestion(request), delay * 1000);
      },
    });

    const observer = new MutationObserver(() => {
      if (active && !empty(active.form)) clear();
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributeFilter: ["aria-busy", "class", "data-promptbox-voice-active"],
    });
    const options = { capture: true, signal: listeners.signal };
    function onEdit(event: Event) {
      if (active && event.target instanceof Node && active.form.contains(event.target)) clear();
    }
    document.addEventListener("beforeinput", onEdit, options);
    document.addEventListener("input", onEdit, options);
    document.addEventListener("drop", onEdit, options);
    document.addEventListener("change", (event) => {
      if (event.target instanceof HTMLInputElement && event.target.type === "file" && event.target.files?.length) onEdit(event);
    }, options);
    document.addEventListener("keydown", (event) => {
      if (!suggestion || !active || event.key !== "Tab" || event.shiftKey || event.altKey || event.ctrlKey ||
          event.metaKey || event.isComposing || event.defaultPrevented ||
          event.target !== active.form.querySelector(editorSelector) || !empty(active.form) ||
          document.querySelector(overlaySelector)?.getClientRects().length) return;
      event.preventDefault();
      event.stopPropagation();
      insert();
    }, options);
    return () => {
      clear();
      unsubscribe();
      observer.disconnect();
      listeners.abort();
    };
  }, [sdk, threadId, enabled, revision, delay]);
  return null;
}
