import { defineRpcContract } from "@get-bb/plugin-sdk";
import { generationConnection, generationRequest, generationResult, hostConnectionStatus } from "./ai-connection.ts";
import { z } from "zod";

export const hostContract = defineRpcContract({
  generate: {
    input: generationRequest,
    output: generationResult,
  },
  status: { input: generationConnection, output: hostConnectionStatus },
  putKey: { input: z.object({ id: z.string().min(2).max(64).regex(/^[a-z0-9][a-z0-9-]*$/), url: z.string().min(1).max(2048), key: z.string().min(1).max(8192).regex(/^[\x21-\x7e]+$/) }).strict(), output: z.null() },
  removeKey: { input: z.object({ id: z.string().min(2).max(64).regex(/^[a-z0-9][a-z0-9-]*$/) }).strict(), output: z.null() },
});
