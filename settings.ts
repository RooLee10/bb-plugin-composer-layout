import type { PluginSettingDescriptors } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { defaultLanguage, getCopy, languageOptions, languages } from "./locale.ts";

const english = getCopy(defaultLanguage);

export const languageSetting = {
  type: "select",
  label: english.language,
  options: [...languages],
  experimental_optionLabels: languageOptions,
  default: defaultLanguage,
} satisfies PluginSettingDescriptors[string];

export const settings = {
  "project-separators": { type: "boolean", label: english["project-separators"], default: true },
  "model-label": { type: "boolean", label: english["model-label"], default: false },
  "unread-pulse": { type: "boolean", label: english["unread-pulse"], default: true },
  "unread-stripe": { type: "boolean", label: english["unread-stripe"], default: true },
  "add-project": { type: "boolean", label: english["add-project"], default: true },
  "model-picker-position": { type: "boolean", label: english["model-picker-position"], default: true },
  "floating-capsule": { type: "boolean", label: english["floating-capsule"], default: true },
} satisfies PluginSettingDescriptors;

export const newThreadComposerPositionKey = "new-thread-composer-position";
export const newThreadComposerPositions = [
  { value: "top", label: english.top },
  { value: "center", label: english.center },
  { value: "bottom", label: english.bottom },
] as const;

export const newThreadComposerPositionSetting = {
  type: "select",
  label: english.composerPosition,
  options: newThreadComposerPositions.map(({ value }) => value),
  experimental_optionLabels: Object.fromEntries(newThreadComposerPositions.map(({ value, label }) => [value, label])),
  default: "center" as const,
} satisfies PluginSettingDescriptors[string];

export function getNewThreadComposerPosition(value: unknown) {
  return newThreadComposerPositions.find((position) => position.value === value)?.value ?? newThreadComposerPositionSetting.default;
}

export const accentColorKey = "accent-color";
export const customAccentColorKey = "accent-custom-color";
export const themeAccentFill = "var(--timeline-accent)";

const customAccent = { value: "custom", label: english.custom, fill: null } as const;
export const accentColors = [
  { value: "default", label: english.default, fill: null },
  { value: "blue", label: english.blue, fill: "#3968C8" },
  { value: "green", label: english.green, fill: "#60B554" },
  { value: "yellow", label: english.yellow, fill: "#F1C433" },
  { value: "pink", label: english.pink, fill: "#E876B0" },
  { value: "orange", label: english.orange, fill: "#E67B2D" },
  { value: "purple", label: english.purple, fill: "#8753F2" },
  { value: "black", label: english.black, fill: "#000000" },
  customAccent,
] as const;

const legacyAccentFills = { red: "#E5484D", teal: "#12A594" } as const;
const accentHexPattern = /^#?[0-9a-f]{6}$/i;

export const accentSettings = {
  [accentColorKey]: {
    type: "select",
    label: english.accent,
    options: [...accentColors.map(({ value }) => value), ...Object.keys(legacyAccentFills)],
    experimental_optionLabels: Object.fromEntries([
      ...accentColors.map(({ value, label }) => [value, label]),
      ...Object.entries(legacyAccentFills).map(([id, hex]) => [id, `${customAccent.label} (${hex})`]),
    ]),
    default: accentColors[0].value,
  },
  [customAccentColorKey]: {
    type: "string",
    label: english.hex,
    experimental_schema: z.string().regex(accentHexPattern, english.hexHint),
  },
} satisfies PluginSettingDescriptors;

export function normalizeAccentHex(value: unknown) {
  return typeof value === "string" && accentHexPattern.test(value)
    ? `#${value.replace(/^#/, "").toUpperCase()}`
    : null;
}

export function getAccentColor(values: Readonly<Record<string, unknown>> | undefined) {
  const value = values?.[accentColorKey];
  const legacyFill = value === "red" || value === "teal" ? legacyAccentFills[value] : null;
  const customColor = legacyFill ?? normalizeAccentHex(values?.[customAccentColorKey]);
  const option = legacyFill ? customAccent : accentColors.find((color) => color.value === value) ?? accentColors[0];
  return {
    option,
    customColor,
    legacyFill,
    fill: option.value === "custom" ? customColor ?? themeAccentFill : option.fill,
  };
}

export function selectAccentColor(accent: ReturnType<typeof getAccentColor>, next: string, readThemeAccent: () => string) {
  const update: Record<string, string> = { [accentColorKey]: next };
  if (accent.legacyFill) update[customAccentColorKey] = accent.legacyFill;
  if (next === "custom" && accent.customColor === null) {
    update[customAccentColorKey] = accent.option.fill ?? readThemeAccent();
  }
  return update;
}
