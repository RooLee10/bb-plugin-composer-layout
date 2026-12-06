import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const modelRpc = defineRpcContract({
  models: {
    input: z.object({ keys: z.array(z.string().min(1)).min(1).max(200) }).strict(),
    output: z.record(z.string(), z.string().min(1).nullable()),
    keyTags: (threadId) => [threadId],
  },
});
