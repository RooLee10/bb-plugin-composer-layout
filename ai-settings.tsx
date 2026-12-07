import { experimental_PluginRpcCallError, experimental_useRpcMutation, experimental_useRpcQuery } from "@get-bb/plugin-sdk/app";
import { useId, useState } from "react";
import { suggestionRpc } from "./suggestion-rpc";
import { useCopy } from "./use-copy";
import { EndpointsSettings } from "./features/endpoints-settings/EndpointsSettings";

export function AIConnectionSettings() {
  const copy = useCopy();
  const title = useId();
  const { data, error: loadError } = experimental_useRpcQuery({ contract: suggestionRpc, method: "connectionSettings", input: null });
  const save = experimental_useRpcMutation({ contract: suggestionRpc, method: "setConnectionSettings" });
  const [failed, setFailed] = useState<string>();
  return <section className="composer-layout-suggestion-settings" aria-labelledby={title}>
    <label className="composer-layout-suggestion-heading">
      <strong id={title}>OpenAI-compatible inference</strong>
      <input className="composer-layout-switch" type="checkbox" role="switch" checked={data?.enabled === true}
        disabled={!data || save.isPending} onChange={(event) => {
          setFailed(undefined);
          void save.mutate({ enabled: event.currentTarget.checked }).catch((error) =>
            setFailed(error instanceof experimental_PluginRpcCallError && error.code === "handler_error" ? error.message : copy.saveSetting));
        }} />
    </label>
    {data?.enabled && <div className="mt-4 flex flex-col gap-3">
      <h3 className="text-sm font-medium">{copy.endpointConfiguration}</h3>
      <div className="flex flex-col gap-3">
        <h4 className="text-sm font-medium">{copy.endpoints}</h4>
        <p className="text-sm text-muted-foreground">{copy.endpointDescription}</p>
        <EndpointsSettings />
      </div>
    </div>}
    {(failed || loadError) && <p className="composer-layout-suggestion-error" role="alert">{failed || copy.loadConnection}</p>}
  </section>;
}
