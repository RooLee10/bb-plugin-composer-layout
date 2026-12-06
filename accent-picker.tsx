import { experimental_Icon as Icon, type PluginSettingsState } from "@get-bb/plugin-sdk/app";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { useEffect, useId, useRef, useState } from "react";
import type { Copy } from "./locale";
import {
  accentColorKey,
  accentColors,
  customAccentColorKey,
  getAccentColor,
  normalizeAccentHex,
  selectAccentColor,
  themeAccentFill,
} from "./settings";

function readThemeAccent() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d")!;
  context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--timeline-accent");
  context.fillRect(0, 0, 1, 1);
  const rgb = context.getImageData(0, 0, 1, 1).data.subarray(0, 3);
  return `#${Array.from(rgb, (channel) => channel.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

function Swatch({ fill }: { fill: string | null }) {
  return <span aria-hidden="true" className="composer-layout-accent-swatch" style={{ backgroundColor: fill ?? themeAccentFill }} />;
}

function AccentHex({ color, pending, save, copy }: {
  color: string;
  pending: boolean;
  save: (color: string) => Promise<void>;
  copy: Copy;
}) {
  const palette = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);

  async function confirm(value: string) {
    if (pending) return;
    const hex = normalizeAccentHex(value);
    setInvalid(hex === null);
    if (hex === null) return;
    if (hex !== color) {
      setDraft(hex);
      await save(hex);
    }
    setDraft(null);
  }

  useEffect(() => {
    palette.current!.value = color;
  }, [color]);

  useEffect(() => {
    const input = palette.current!;
    const choose = () => void confirm(input.value);
    input.addEventListener("change", choose);
    return () => input.removeEventListener("change", choose);
  });

  return (
    <div className="composer-layout-accent-custom">
      <div className="composer-layout-accent-hex">
        <span className="composer-layout-accent-palette">
          <Swatch fill={color} />
          <input ref={palette} type="color" aria-label={copy.palette} defaultValue={color} disabled={pending} />
        </span>
        <input
          type="text"
          size={7}
          aria-label={copy.hex}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? hintId : undefined}
          autoComplete="off"
          spellCheck={false}
          value={draft ?? color}
          readOnly={pending}
          onChange={(event) => {
            setInvalid(false);
            setDraft(event.currentTarget.value);
          }}
          onBlur={(event) => {
            if (draft !== null && event.relatedTarget !== palette.current) void confirm(draft);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || draft === null) return;
            if (event.key === "Enter") {
              event.preventDefault();
              void confirm(draft);
            }
            if (event.key === "Escape" && !pending) {
              event.preventDefault();
              event.stopPropagation();
              setDraft(null);
              setInvalid(false);
            }
          }}
        />
      </div>
      {invalid && <div id={hintId} role="alert" className="composer-layout-accent-hint">{copy.hexHint}</div>}
    </div>
  );
}

export function AccentPicker({ pluginId, values, pending, change, copy }: {
  pluginId: string;
  values: PluginSettingsState["values"];
  pending: boolean;
  change: (values: Record<string, string>) => Promise<void>;
  copy: Copy;
}) {
  const labelId = useId();
  const [open, setOpen] = useState(false);
  const accent = getAccentColor(values);
  const custom = accent.option.value === "custom";

  return (
    <div className="composer-layout-row composer-layout-accent-row">
      <span id={labelId}>{copy.accent}</span>
      <div className="composer-layout-accent-controls">
        <Menu.Root
          modal={false}
          open={open}
          onOpenChange={(next) => {
            if (!next || !pending) setOpen(next);
          }}
        >
          <Menu.Trigger
            className="composer-layout-accent-trigger"
            disabled={!values}
            aria-labelledby={`${labelId} ${labelId}-value`}
            aria-disabled={pending || undefined}
          >
            {!custom && <Swatch fill={accent.option.fill} />}
            <span id={`${labelId}-value`} className="composer-layout-accent-value">{copy[accent.option.value]}</span>
            <Icon name="ChevronDown" className="composer-layout-accent-chevron" aria-hidden="true" />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content
              align="end"
              sideOffset={4}
              collisionPadding={8}
              className="composer-layout-accent-menu"
              aria-labelledby={labelId}
              data-bb-portaled-overlay=""
              data-bb-plugin-root=""
              data-bb-plugin={pluginId}
            >
              <Menu.RadioGroup value={accent.option.value} onValueChange={(next) => {
                if (!pending && next !== accent.option.value) void change(selectAccentColor(accent, next, readThemeAccent));
              }}>
                {accentColors.map(({ value, fill }) => (
                  <Menu.RadioItem key={value} value={value} textValue={copy[value]} className="composer-layout-accent-option">
                    {value !== "custom" && <Swatch fill={fill} />}
                    <span>{copy[value]}</span>
                    <Menu.ItemIndicator asChild><Icon name="Check" className="composer-layout-accent-check" aria-hidden="true" /></Menu.ItemIndicator>
                  </Menu.RadioItem>
                ))}
              </Menu.RadioGroup>
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
        {custom && (
          <AccentHex
            copy={copy}
            color={accent.customColor ?? readThemeAccent()}
            pending={pending}
            save={(color) => change({ [accentColorKey]: "custom", [customAccentColorKey]: color })}
          />
        )}
      </div>
    </div>
  );
}
