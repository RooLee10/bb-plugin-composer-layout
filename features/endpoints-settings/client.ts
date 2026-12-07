import { useMemo } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import type { z } from "zod";
import type { Endpoint } from "../../endpoints";
import type { Draft, saveResult } from "../../endpoint-rules";
import type { suggestionRpc } from "../../suggestion-rpc";

export interface Saved { endpoints: Endpoint[]; notice: string | null }
export interface EndpointsApi {
  endpoints(): Promise<Saved>;
  save(draft: Draft, create: boolean): Promise<z.infer<typeof saveResult>>;
  remove(id: string): Promise<z.infer<typeof saveResult>>;
}

export function useEndpointsApi(): EndpointsApi {
  const rpc = useRpc<typeof suggestionRpc>();
  return useMemo(() => ({
    endpoints: () => rpc.call("connectionSettings", null).then(({ endpoints }) => ({ endpoints, notice: null })),
    save: (draft: Draft, create: boolean) => rpc.call("saveEndpoint", { draft, create }),
    remove: (id: string) => rpc.call("removeEndpoint", { id }),
  }), [rpc]);
}

export const messageOf = (_error: unknown): string => "Could not save the Endpoint. Try again.";
