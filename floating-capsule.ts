import { useComposer, useSettings, type PluginContentScriptContext } from "@get-bb/plugin-sdk/app";
import { createElement, useLayoutEffect, useRef } from "react";
import { trackCapsuleMotion } from "./capsule-motion";
import { getCopy, languageAttribute } from "./locale";

const setting = "data-composer-layout-floating-capsule";
const primary = '[data-app-composer-role="primary"]';
const formSelector = `:is(${primary} > [data-composer-box], ${primary} > [data-follow-up-composer-anchor] > [data-follow-up-composer] > [data-composer-box]) [data-promptbox]`;
const nativeCompact = "data-promptbox-compact";
const voiceActive = "data-promptbox-voice-active";
const voiceEmpty = "data-composer-layout-voice-empty";
const idleFocus = "data-composer-layout-idle-focus";
const compactProxy = "data-composer-layout-capsule-plus";
const openOverlay = "data-composer-layout-capsule-overlay";
const keyboardGrip = "data-composer-layout-keyboard-grip";
const swipeThreshold = 36;
const horizontalSlop = 12;
const tapSlop = 8;
const tapDuration = 300;
const plusSelector = 'button[aria-label="Prompt actions"]';
const modelTriggerSelector = 'button[aria-label^="Provider, model and reasoning"][aria-expanded="false"]:enabled';
const editorSelector = "[data-promptbox-editor-content] .ProseMirror";
const interactiveSelector = 'a[href], button, input, select, textarea, [contenteditable="true"], [data-prompt-mention="true"], [role="button"], [role="link"], [role="menuitem"], [role="option"]';
const overlaySelector = '[aria-haspopup][aria-expanded="true"], [aria-description^="Right-click or press Shift+F10 for voice preferences"][data-state="open"]';

export function FloatingCapsuleSubmission() {
  const { values } = useSettings();
  const { isSubmitting, key } = useComposer();
  const enabled = values?.["floating-capsule"] === true;
  const marker = useRef<HTMLSpanElement>(null);
  const collapsedForm = useRef<Element | null>(null);

  useLayoutEffect(() => () => {
    collapsedForm.current?.removeAttribute(idleFocus);
    collapsedForm.current = null;
  }, [enabled, key]);

  useLayoutEffect(() => {
    if (!enabled || !isSubmitting) return;
    const shell = marker.current?.closest("[data-app-composer]");
    if (!shell?.matches(primary)) return;
    const form = shell.querySelector(formSelector);
    if (!form || form.closest("[data-app-composer]") !== shell || !form.contains(document.activeElement)) return;
    collapsedForm.current = form;
    form.setAttribute(idleFocus, "");
  }, [enabled, isSubmitting, key]);

  return enabled ? createElement("span", { ref: marker, hidden: true, "data-composer-layout-submit-observer": "" }) : null;
}

export function mountFloatingCapsule({ signal }: PluginContentScriptContext) {
  const syncMotion = trackCapsuleMotion(signal);
  const proxies = new Map<HTMLFormElement, HTMLButtonElement>();
  const overlays = new Map<HTMLFormElement, number | undefined>();
  const grips = new Map<HTMLFormElement, HTMLSpanElement>();
  const requestedMenu = new WeakSet<HTMLFormElement>();
  const observedFocus = new WeakSet<HTMLFormElement>();
  const explicitlyCollapsed = new WeakSet<HTMLFormElement>();
  let keyboardFocus = false;
  let pressedOverlay: { form: HTMLFormElement; pointerId: number } | undefined;
  let swipe: { form: HTMLFormElement; editor: HTMLElement; controller: AbortController } | undefined;

  function cancelSwipe() {
    swipe?.controller.abort();
    swipe = undefined;
  }

  function swipeEditor(form: HTMLFormElement) {
    if (!document.documentElement.hasAttribute(setting) ||
        !form.isConnected || !form.matches(formSelector) || !form.closest("[data-app-composer]")?.matches(primary) ||
        form.hasAttribute(voiceActive) || form.hasAttribute(openOverlay) ||
        form.querySelector(`${overlaySelector}, [data-promptbox-typeahead-menu]`)) return null;
    return form.querySelector<HTMLElement>(`${editorSelector}[contenteditable="true"]`);
  }

  function startSwipe(event: TouchEvent) {
    if (!event.isTrusted || !event.cancelable || event.touches.length !== 1) return;
    const form = formFor(event);
    if (!form) return;
    const editor = swipeEditor(form);
    if (!editor) return;

    event.preventDefault();
    cancelSwipe();
    const start = event.touches[0];
    let moved = false;
    const controller = new AbortController();
    swipe = { form, editor, controller };
    const options = { capture: true, passive: true, signal: controller.signal };

    document.addEventListener("touchstart", (next) => {
      if (next.isTrusted) cancelSwipe();
    }, options);
    document.addEventListener("touchcancel", (cancel) => {
      if (cancel.isTrusted) cancelSwipe();
    }, options);
    document.addEventListener("touchmove", (move) => {
      if (!move.isTrusted) return;
      const touch = move.touches[0];
      if (move.touches.length !== 1 || touch.identifier !== start.identifier) {
        cancelSwipe();
        return;
      }
      const dx = Math.abs(touch.clientX - start.clientX);
      const dy = Math.abs(touch.clientY - start.clientY);
      moved ||= Math.hypot(dx, dy) > tapSlop;
      if (dx >= horizontalSlop && dx >= dy) cancelSwipe();
    }, options);
    document.addEventListener("touchend", (end) => {
      if (!end.isTrusted) return;
      cancelSwipe();
      const touch = end.changedTouches[0];
      if (end.touches.length || touch?.identifier !== start.identifier || swipeEditor(form) !== editor) return;
      const dx = Math.abs(touch.clientX - start.clientX);
      const dy = touch.clientY - start.clientY;
      const tapped = !moved && Math.hypot(dx, dy) <= tapSlop && end.timeStamp - event.timeStamp <= tapDuration;
      const verticalSwipe = Math.abs(dy) >= swipeThreshold && Math.abs(dy) > dx;
      if (tapped || (verticalSwipe && dy < 0)) {
        observedFocus.add(form);
        form.removeAttribute(idleFocus);
        editor.focus({ preventScroll: true });
      } else if (verticalSwipe && document.activeElement === editor) {
        editor.blur();
      }
    }, options);
  }

  function removeGrip(grip: HTMLSpanElement) {
    grip.removeEventListener("touchstart", startSwipe);
    grip.remove();
  }

  function refresh() {
    const enabled = document.documentElement.hasAttribute(setting);
    if (!enabled || !pressedOverlay?.form.isConnected) pressedOverlay = undefined;
    for (const [form, grip] of grips) {
      if (enabled && grip.isConnected && form.matches(formSelector) && form.closest("[data-app-composer]")?.matches(primary)) continue;
      removeGrip(grip);
      grips.delete(form);
    }
    if (swipe && (!grips.has(swipe.form) || swipeEditor(swipe.form) !== swipe.editor)) cancelSwipe();
    for (const [form, timer] of overlays) {
      if (!enabled || !form.isConnected) {
        window.clearTimeout(timer);
        form.removeAttribute(openOverlay);
        overlays.delete(form);
      }
    }
    for (const [form, proxy] of proxies) {
      if (enabled && form.isConnected && form.hasAttribute(nativeCompact)) continue;
      proxies.delete(form);
      const focused = document.activeElement === proxy;
      proxy.remove();
      const open = requestedMenu.delete(form);
      if (enabled && (focused || open)) {
        const plus = form.querySelector<HTMLButtonElement>(plusSelector);
        plus?.focus({ preventScroll: true });
        if (open && plus?.id) {
          plus.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        } else if (open) {
          plus?.click();
        }
      }
    }
    if (!enabled) {
      syncMotion(undefined);
      return;
    }
    const icon = document.querySelector("[data-composer-layout-plus-icon] > svg");
    const forms = document.querySelectorAll<HTMLFormElement>(formSelector);
    for (const form of forms) {
      if (!grips.has(form) && form.closest("[data-app-composer]")?.matches(primary)) {
        const grip = document.createElement("span");
        grip.setAttribute(keyboardGrip, "");
        grip.setAttribute("aria-hidden", "true");
        grip.addEventListener("touchstart", startSwipe, { passive: false });
        form.prepend(grip);
        grips.set(form, grip);
      }
      const emptyParagraph = form.hasAttribute(voiceActive)
        ? form.querySelector(`${editorSelector} > p:only-child`)
        : null;
      form.toggleAttribute(voiceEmpty, emptyParagraph?.textContent === "" &&
        (emptyParagraph.childElementCount === 0 || emptyParagraph.matches(":has(> br.ProseMirror-trailingBreak:only-child)")));
      const timer = overlays.get(form);
      if (pressedOverlay?.form === form || form.querySelector(overlaySelector)) {
        window.clearTimeout(timer);
        form.toggleAttribute(openOverlay, true);
        overlays.set(form, undefined);
      } else if (overlays.has(form) && timer === undefined) {
        overlays.set(form, window.setTimeout(() => {
          form.removeAttribute(openOverlay);
          overlays.delete(form);
        }, 250));
      }
      const active = document.activeElement;
      if (active?.matches(editorSelector) && form.contains(active) && !observedFocus.has(form)) {
        observedFocus.add(form);
        form.setAttribute(idleFocus, "");
      }
      if (!form.hasAttribute(nativeCompact)) {
        explicitlyCollapsed.delete(form);
        continue;
      }
      const main = form.querySelector("[data-promptbox-main]");
      if (!main) continue;
      const hasDraft = form.querySelector(editorSelector)?.matches(":not(:has(> .is-editor-empty:only-child))");
      if (!explicitlyCollapsed.has(form) && (hasDraft || form.querySelector("[data-promptbox-attachments]")) &&
          !form.hasAttribute(voiceActive)) {
        form.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      }
      if (proxies.has(form) || !icon) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute(compactProxy, "");
      button.setAttribute("aria-label", getCopy(document.documentElement.getAttribute(languageAttribute)).promptActions);
      button.setAttribute("aria-haspopup", "menu");
      button.append(icon.cloneNode(true));
      button.addEventListener("click", () => {
        requestedMenu.add(form);
        form.removeAttribute(idleFocus);
        form.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      });
      main.prepend(button);
      proxies.set(form, button);
    }
    syncMotion(forms);
  }

  let motionFrame = 0;
  function scheduleMotion() {
    if (motionFrame) return;
    motionFrame = window.requestAnimationFrame(() => {
      motionFrame = 0;
      if (document.documentElement.hasAttribute(setting)) {
        syncMotion(document.querySelectorAll<HTMLFormElement>(formSelector));
      }
    });
  }

  function formFor(event: Event) {
    return event.target instanceof Element ? event.target.closest<HTMLFormElement>(formSelector) : null;
  }

  document.addEventListener("focusin", (event) => {
    const form = formFor(event);
    if (!form || event.target === form) return;
    if (!observedFocus.has(form) && !keyboardFocus &&
        event.target instanceof Element && event.target.matches(editorSelector) &&
        (event.relatedTarget === null || event.relatedTarget === document.body)) {
      form.setAttribute(idleFocus, "");
    }
    observedFocus.add(form);
    scheduleMotion();
  }, { capture: true, signal });
  document.addEventListener("focusout", (event) => {
    const form = formFor(event);
    if (form && !(event.relatedTarget instanceof Node && form.contains(event.relatedTarget))) {
      form.removeAttribute(idleFocus);
    }
    if (form) scheduleMotion();
  }, { capture: true, signal });
  document.addEventListener("keydown", (event) => {
    keyboardFocus = true;
    formFor(event)?.removeAttribute(idleFocus);
  }, { capture: true, signal });
  document.addEventListener("beforeinput", (event) => {
    formFor(event)?.removeAttribute(idleFocus);
  }, { capture: true, signal });
  document.addEventListener("pointerdown", (event) => {
    keyboardFocus = false;
    const form = formFor(event);
    if (!form || !(event.target instanceof Element)) return;
    if (event.target.closest(`[${compactProxy}]`)) {
      event.preventDefault();
      event.stopPropagation();
    } else if (event.target.closest(editorSelector)) {
      observedFocus.add(form);
    } else if (getComputedStyle(form).getPropertyValue("--composer-layout-capsule-idle").trim() === "1") {
      form.setAttribute(idleFocus, "");
      if (event.isPrimary && event.pointerType === "touch" && event.button === 0 &&
          event.target.closest('button[data-promptbox-submit-action][aria-label="Stop run"]:enabled')) {
        event.preventDefault();
      }
    } else if (event.isPrimary && event.button === 0 &&
        document.documentElement.hasAttribute(setting) &&
        event.target.closest(modelTriggerSelector)) {
      pressedOverlay = { form, pointerId: event.pointerId };
      refresh();
    }
  }, { capture: true, signal });
  function releaseOverlay(event: PointerEvent) {
    if (pressedOverlay?.pointerId !== event.pointerId) return;
    pressedOverlay = undefined;
    refresh();
  }
  window.addEventListener("pointerup", releaseOverlay, { capture: true, signal });
  window.addEventListener("pointercancel", releaseOverlay, { capture: true, signal });
  document.addEventListener("click", (event) => {
    const form = formFor(event);
    if (!form || !(event.target instanceof Element)) return;
    if (event.detail > 0 && document.documentElement.hasAttribute(setting)) {
      event.target.closest<HTMLButtonElement>(modelTriggerSelector)?.focus({ preventScroll: true });
    }
    if (event.target.closest(editorSelector) || !event.target.closest(interactiveSelector)) {
      form.removeAttribute(idleFocus);
    }
    if (event.target.closest('button[aria-label="Collapse prompt box"]')) explicitlyCollapsed.add(form);
  }, { capture: true, signal });

  const observer = new MutationObserver((records) => {
    if (records.some(({ attributeName }) => attributeName === languageAttribute)) {
      const { promptActions } = getCopy(document.documentElement.getAttribute(languageAttribute));
      for (const proxy of proxies.values()) proxy.setAttribute("aria-label", promptActions);
    }
    if (records.some(({ target, attributeName, addedNodes, removedNodes }) =>
      (target === document.documentElement && attributeName === setting) ||
      (target instanceof Element && (target.closest(formSelector) ||
        target.matches("[data-app-composer]"))) ||
      [...addedNodes, ...removedNodes].some((node) =>
        node instanceof Element && (node.matches("[data-app-composer], [data-composer-layout-plus-icon], [data-promptbox]") ||
          node.querySelector("[data-app-composer], [data-composer-layout-plus-icon], [data-promptbox]")),
      ),
    )) refresh();
  });
  observer.observe(document.documentElement, { attributeFilter: [setting, languageAttribute] });
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributeFilter: [nativeCompact, voiceActive, idleFocus, openOverlay, "data-app-composer-role", "aria-expanded", "data-state"],
  });
  refresh();

  return () => {
    observer.disconnect();
    cancelSwipe();
    for (const grip of grips.values()) removeGrip(grip);
    grips.clear();
    window.cancelAnimationFrame(motionFrame);
    syncMotion(undefined);
    for (const proxy of proxies.values()) proxy.remove();
    for (const [form, timer] of overlays) {
      window.clearTimeout(timer);
      form.removeAttribute(openOverlay);
    }
    document.querySelectorAll(`[${idleFocus}]`).forEach((form) => form.removeAttribute(idleFocus));
    document.querySelectorAll(`[${voiceEmpty}]`).forEach((form) => form.removeAttribute(voiceEmpty));
  };
}
