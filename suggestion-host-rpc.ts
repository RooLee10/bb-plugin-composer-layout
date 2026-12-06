import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { choice } from "./suggestion-rpc";

export const hostContract = defineRpcContract({
  generate: {
    input: z.object({ model: choice, reasoningEffort: choice, prompt: z.string().max(1800), answer: z.string().max(2400) }).strict(),
    output: z.string().min(1).max(180),
  },
});
