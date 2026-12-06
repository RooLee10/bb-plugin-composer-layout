import { experimental_defineHostEntry } from "@get-bb/plugin-sdk";
import { generateSuggestion, safeGenerationError } from "./suggestion-generator";
import { hostContract } from "./suggestion-host-rpc";

export default experimental_defineHostEntry({
  contract: hostContract,
  handlers: {
    async generate(input, { signal }) {
      try {
        return await generateSuggestion(input, signal);
      } catch (error) {
        throw new Error(safeGenerationError(error));
      }
    },
  },
});
