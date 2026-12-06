const surfaceAttribute = "data-composer-layout-capsule-surface";
const ghostAttribute = "data-composer-layout-capsule-ghost";
const selectors = {
  input: "[data-promptbox-input-region]",
  plus: 'button[aria-label="Prompt actions"], [data-composer-layout-capsule-plus]',
  mic: 'button[aria-description^="Right-click or press Shift+F10 for voice preferences"]',
  submit: '[data-promptbox-submit-action]:not([aria-description^="Right-click or press Shift+F10 for voice preferences"])',
  model: 'button[aria-label^="Provider, model and reasoning"]',
};
type Item = { node: HTMLElement; x: number; y: number; width: number; height: number; opacity: number };
type Frame = {
  compact: boolean;
  width: number;
  height: number;
  radius: number;
  items: Map<string, Item>;
};
type Motion = {
  surface: HTMLSpanElement;
  shape: Animation;
  others: Animation[];
  ghost?: HTMLElement;
};
type State = { frame?: Frame; motion?: Motion };

function measure(form: HTMLFormElement, compact: boolean, motion?: Motion): Frame {
  const bounds = form.getBoundingClientRect();
  const surface = motion?.surface ?? form;
  const outline = surface.getBoundingClientRect();
  const items = new Map<string, Item>();
  for (const [name, selector] of Object.entries(selectors)) {
    for (const node of form.querySelectorAll<HTMLElement>(selector)) {
      const input = name === "input";
      const anchorSelector = input ? ".ProseMirror" : name === "model" ? null : "svg";
      const inner = anchorSelector ? node.querySelector(anchorSelector) : null;
      const anchor = inner?.getClientRects().length ? inner : node;
      const { x, y, width, height } = anchor.getBoundingClientRect();
      if (!width || !height) continue;
      items.set(name, {
        node,
        x: x + (input ? 0 : width / 2) - (bounds.left + bounds.width / 2),
        y: y + (input ? 0 : height / 2) - bounds.bottom,
        width,
        height,
        opacity: name === "model" ? Number(getComputedStyle(node).opacity) : 1,
      });
      break;
    }
  }
  return {
    compact,
    width: outline.width,
    height: outline.height,
    radius: Math.min(parseFloat(getComputedStyle(surface).borderTopLeftRadius), outline.height / 2),
    items,
  };
}

function stop(state: State) {
  const motion = state.motion;
  if (!motion) return;
  state.motion = undefined;
  motion.shape.cancel();
  for (const animation of motion.others) animation.cancel();
  motion.surface.remove();
  motion.ghost?.remove();
}

function sync(form: HTMLFormElement, state: State) {
  const style = getComputedStyle(form);
  const compact = style.getPropertyValue("--composer-layout-capsule-shape-compact").trim() === "1";
  const previous = state.frame;
  if (!previous || previous.compact === compact) {
    state.frame = measure(form, compact, state.motion);
    return;
  }

  stop(state);
  const target = measure(form, compact);
  state.frame = target;
  if (!previous.height || !target.height) return;

  const timing: KeyframeAnimationOptions = {
    duration: compact ? 230 : 310,
    easing: "cubic-bezier(0.22, 0.89, 0.32, 1.12)",
    fill: "backwards",
  };
  const surface = document.createElement("span");
  surface.setAttribute(surfaceAttribute, "");
  surface.setAttribute("aria-hidden", "true");
  form.prepend(surface);
  const sideInset = -1 + (target.width - previous.width) / 2;
  const shape = surface.animate([
    { inset: `-1px ${sideInset}px`, borderRadius: `${previous.radius}px` },
    { inset: "-1px", borderRadius: `${target.radius}px` },
  ], timing);
  const flow = form.animate([
    { minHeight: `${previous.height}px`, maxHeight: `${previous.height}px` },
    { minHeight: `${target.height}px`, maxHeight: `${target.height}px` },
  ], timing);
  const motion: Motion = { surface, shape, others: [flow] };
  state.motion = motion;

  const layoutAtStart = measure(form, compact, motion);
  for (const [name, item] of layoutAtStart.items) {
    const old = previous.items.get(name);
    if (old) {
      const x = old.x - item.x;
      const y = old.y - item.y;
      if (Math.abs(x) >= 0.5 || Math.abs(y) >= 0.5) {
        motion.others.push(item.node.animate([
          { transform: `translate(${x}px, ${y}px)` }, { transform: "translate(0px, 0px)" },
        ], { ...timing, composite: "add" }));
      }
    }
    if (name === "model") {
      motion.others.push(item.node.animate([{ opacity: old?.opacity ?? 0 }, { opacity: 1 }], timing));
    }
  }

  const lastModel = previous.items.get("model");
  if (!target.items.has("model") && lastModel && lastModel.opacity > 0 &&
      !form.hasAttribute("data-promptbox-voice-active")) {
    const ghost = lastModel.node.cloneNode(true);
    if (ghost instanceof HTMLElement) {
      ghost.removeAttribute("id");
      ghost.removeAttribute("aria-expanded");
      ghost.setAttribute(ghostAttribute, "");
      ghost.setAttribute("aria-hidden", "true");
      ghost.inert = true;
      ghost.style.width = `${lastModel.width}px`;
      ghost.style.height = `${lastModel.height}px`;
      ghost.style.left = `calc(50% + ${lastModel.x - lastModel.width / 2}px)`;
      ghost.style.bottom = `${-1 - lastModel.y - lastModel.height / 2}px`;
      form.append(ghost);
      motion.ghost = ghost;
      motion.others.push(ghost.animate([{ opacity: lastModel.opacity }, { opacity: 0 }], timing));
    }
  }
  shape.onfinish = () => {
    if (state.motion !== motion) return;
    stop(state);
    if (form.isConnected) sync(form, state);
  };
  state.frame = measure(form, compact, motion);
}

export function trackCapsuleMotion(signal: AbortSignal) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const states = new Map<HTMLFormElement, State>();
  const observer = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      if (!(target instanceof HTMLFormElement)) continue;
      const state = states.get(target);
      if (state) sync(target, state);
    }
  });
  function clear() {
    observer.disconnect();
    for (const state of states.values()) stop(state);
    states.clear();
  }
  let observedForms: NodeListOf<HTMLFormElement> | undefined;
  reduced.addEventListener("change", () => update(observedForms), { signal });
  signal.addEventListener("abort", clear, { once: true });

  function update(forms: NodeListOf<HTMLFormElement> | undefined) {
    observedForms = forms;
    if (reduced.matches || !forms) {
      clear();
      return;
    }
    const current = new Set(forms);
    for (const [form, state] of states) {
      if (!current.has(form)) {
        stop(state);
        observer.unobserve(form);
        states.delete(form);
      }
    }
    for (const form of forms) {
      let state = states.get(form);
      if (!state) {
        state = {};
        states.set(form, state);
        observer.observe(form);
      }
      sync(form, state);
    }
  }
  return update;
}
