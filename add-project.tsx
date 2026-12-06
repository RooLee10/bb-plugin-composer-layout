import { useSdk, type PluginContentScriptContext } from "@get-bb/plugin-sdk/app";
import { useEffect, useRef, useState } from "react";
import { getCopy, languageAttribute } from "./locale";
import { useCopy } from "./use-copy";

const openProject = new EventTarget();

export function mountAddProjectButton({ signal }: PluginContentScriptContext) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "composer-layout-add-project";
  button.setAttribute("aria-haspopup", "dialog");
  button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7L11 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2Z"/><path d="M12 10v6m-3-3h6"/></svg>';
  const label = document.createElement("span");
  label.setAttribute("aria-hidden", "true");
  button.append(label);
  button.addEventListener("click", () => {
    button.focus();
    openProject.dispatchEvent(new Event("open"));
  }, { signal });

  function placeButton() {
    const text = getCopy(document.documentElement.getAttribute(languageAttribute)).addProject;
    if (label.textContent !== text) {
      label.textContent = text;
      button.setAttribute("aria-label", text);
      button.title = text;
    }
    const header = document.querySelector('[data-testid="app-sidebar-top-reserve-row"]');
    const history = header?.querySelector('button[aria-label="Go back"]')?.parentElement;
    const newThread = header?.querySelector('[data-sidebar-header-slot] button[aria-label^="New thread"]');
    if (newThread && history?.parentElement === header) {
      if (button.nextElementSibling !== history) history.before(button);
    } else {
      button.remove();
    }
  }

  const observer = new MutationObserver(placeButton);
  observer.observe(document.body, { childList: true, subtree: true });
  observer.observe(document.documentElement, { attributeFilter: [languageAttribute] });
  placeButton();
  return () => {
    observer.disconnect();
    button.remove();
  };
}

export function AddProjectDialog() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const listener = () => setOpen(true);
    openProject.addEventListener("open", listener);
    return () => openProject.removeEventListener("open", listener);
  }, []);
  return open ? <ProjectForm onClose={() => setOpen(false)} /> : null;
}

function ProjectForm({ onClose }: { onClose(): void }) {
  const sdk = useSdk();
  const copy = useCopy();
  const dialog = useRef<HTMLDialogElement>(null);
  const pathInput = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const [hosts, setHosts] = useState<Awaited<ReturnType<typeof sdk.hosts.list>>>();
  const [target, setTarget] = useState<{ hostId: string; path?: string }>();
  const [listing, setListing] = useState<Awaited<ReturnType<typeof sdk.hosts.directory>>>();
  const [enteredPath, setEnteredPath] = useState<string>();
  const [error, setError] = useState<"loadMachines" | "loadFolders" | "createProject">();
  const [pending, setPending] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    const request = new AbortController();
    sdk.hosts.list({ signal: request.signal }).then((allHosts) => {
      if (request.signal.aborted) return;
      const connected = allHosts.filter((host) => host.status === "connected");
      setHosts(connected);
      if (connected[0]) setTarget({ hostId: connected[0].id });
    }).catch(() => {
      if (!request.signal.aborted) setError("loadMachines");
    });
    return () => request.abort();
  }, [sdk]);

  useEffect(() => {
    if (!target) return;
    const request = new AbortController();
    sdk.hosts.directory({ ...target, signal: request.signal }).then((directory) => {
      if (!request.signal.aborted) setListing(directory);
    }).catch(() => {
      if (!request.signal.aborted) setError("loadFolders");
    });
    return () => request.abort();
  }, [sdk, target]);

  function browse(hostId: string, path?: string) {
    setListing(undefined);
    setEnteredPath(undefined);
    setError(undefined);
    setTarget({ hostId, path });
  }

  const path = listing?.directory;
  const name = path && listing.parent && !/^[\\/]{2}/u.test(path)
    ? path.split(path.startsWith("/") ? "/" : /[\\/]/u).filter(Boolean).at(-1)?.trim()
    : undefined;
  const inputPath = enteredPath ?? path ?? target?.path ?? "";

  async function create() {
    if (!target || !path || !name || enteredPath !== undefined || submitting.current) return;
    submitting.current = true;
    setPending(true);
    setError(undefined);
    try {
      await sdk.projects.create({ name, source: { type: "local_path", hostId: target.hostId, path } });
      dialog.current?.close();
    } catch {
      setError("createProject");
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return (
    <dialog
      className="composer-layout-project-dialog"
      ref={dialog}
      aria-labelledby="composer-layout-project-title"
      onClose={onClose}
      onCancel={(event) => {
        event.stopPropagation();
        if (submitting.current) event.preventDefault();
      }}
    >
      <form onSubmit={(event) => { event.preventDefault(); void create(); }}>
        <h2 id="composer-layout-project-title">{copy.addProject}</h2>
        <fieldset disabled={pending}>
          <label>
            {copy.machine}
            <select
              value={target?.hostId ?? ""}
              disabled={!hosts?.length}
              onChange={(event) => browse(event.currentTarget.value)}
            >
              {!hosts?.length && <option value="">{hosts ? copy.noMachines : copy.loadingMachines}</option>}
              {hosts?.map((host) => <option key={host.id} value={host.id}>{host.name}</option>)}
            </select>
          </label>
          {target && (
            <section aria-label={copy.folders}>
              <label>
                {copy.folderPath}
                <input
                  ref={pathInput}
                  type="text"
                  value={inputPath}
                  onChange={(event) => setEnteredPath(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter") return;
                    event.preventDefault();
                    if (inputPath.trim()) browse(target.hostId, inputPath.trim());
                  }}
                />
              </label>
              <div className="composer-layout-folder-actions">
                <button type="button" disabled={!inputPath.trim()} onClick={() => browse(target.hostId, inputPath.trim())}>
                  {copy.openFolder}
                </button>
                <button type="button" onClick={() => browse(target.hostId)}>{copy.homeFolder}</button>
                <button
                  type="button"
                  disabled={!listing?.parent}
                  onClick={() => { if (listing?.parent) browse(target.hostId, listing.parent); }}
                >
                  {copy.parentFolder}
                </button>
              </div>
              {listing && (
                <>
                  <p role="status">{name ? path : copy.chooseFolder}</p>
                  {listing.roots.length > 1 && (
                    <label>
                      {copy.root}
                      <select value="" onChange={(event) => browse(target.hostId, event.currentTarget.value)}>
                        <option value="" disabled>{copy.chooseRoot}</option>
                        {listing.roots.map((root) => <option key={root} value={root}>{root}</option>)}
                      </select>
                    </label>
                  )}
                  <ul>
                    {listing.entries.filter((entry) => entry.kind === "directory").map((entry) => (
                      <li key={entry.path}>
                        <button type="button" onClick={() => {
                          browse(target.hostId, entry.path);
                          pathInput.current?.focus();
                        }}>{entry.name}</button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {!listing && !error && <p role="status">{copy.loadingFolders}</p>}
            </section>
          )}
        </fieldset>
        {error && <p role="alert">{copy[error]}</p>}
        <div className="composer-layout-folder-actions">
          <button type="button" disabled={pending} onClick={() => dialog.current?.close()}>{copy.cancel}</button>
          <button type="submit" disabled={!name || enteredPath !== undefined || pending}>{pending ? copy.addingProject : copy.addProject}</button>
        </div>
      </form>
    </dialog>
  );
}
