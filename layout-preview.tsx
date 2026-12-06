import { experimental_Icon as Icon } from "@get-bb/plugin-sdk/app";
import type { Copy } from "./locale";
import { newThreadComposerPositionKey, type newThreadComposerPositions, type settings } from "./settings";

export type PreviewKind = keyof typeof settings | "navigation";

export function LayoutPreview(props: { copy: Copy } & ({ kind: PreviewKind; enabled: boolean } | {
  kind: typeof newThreadComposerPositionKey;
  position: (typeof newThreadComposerPositions)[number]["value"];
})) {
  const { kind, copy } = props;
  const enabled = "enabled" in props ? props.enabled : undefined;
  return (
    <span
      className="composer-layout-preview"
      data-preview={kind}
      data-enabled={enabled}
      data-position={kind === newThreadComposerPositionKey ? props.position : undefined}
      aria-hidden="true"
    >
      {kind === newThreadComposerPositionKey && (
        <span className="composer-layout-preview-editor">
          <span />
          <Icon name="ArrowUp" />
        </span>
      )}
      {kind === "project-separators" && (
        <>
          <span><Icon name="Folder" />{copy.projectOne}</span>
          <span><Icon name="Folder" />{copy.projectTwo}</span>
        </>
      )}
      {kind === "model-label" && (
        <span>{copy.thread}{enabled && <span className="composer-layout-preview-model"> · GPT</span>}</span>
      )}
      {kind === "unread-pulse" && (
        <>
          <span>{copy.thread}</span>
          <span className="composer-layout-preview-dot" />
        </>
      )}
      {kind === "unread-stripe" && (
        <span className="composer-layout-preview-thread">{copy.thread}</span>
      )}
      {kind === "add-project" && (
        <>
          <span className="composer-layout-preview-action">{copy.newThread}</span>
          {enabled && <Icon name="FolderPlus" />}
        </>
      )}
      {kind === "navigation" && (
        <span className="composer-layout-preview-rail">
          <Icon name="Search" />
          {enabled && <Icon name="SlidersHorizontal" />}
          <Icon name="Settings" />
        </span>
      )}
      {kind === "model-picker-position" && (
        <span className="composer-layout-preview-picker">
          <Icon name="Plus" />
          <span className="composer-layout-preview-model">GPT</span>
          <Icon name="Mic" />
          <Icon name="ArrowUp" />
        </span>
      )}
      {kind === "floating-capsule" && (
        <>
          <span>{copy.collapsed}</span>
          <span className="composer-layout-preview-closed-capsule">
            <Icon name="Plus" />
            <span />
            <Icon name="Mic" />
          </span>
          <span>{copy.expanded}</span>
          <span className="composer-layout-preview-open-capsule">
            <span>{copy.draft}</span>
            <span>
              <Icon name="Plus" />
              <span className="composer-layout-preview-model">GPT</span>
              <Icon name="Mic" />
              <Icon name="ArrowUp" />
            </span>
          </span>
        </>
      )}
    </span>
  );
}
