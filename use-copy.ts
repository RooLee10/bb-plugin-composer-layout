import { useSettings } from "@get-bb/plugin-sdk/app";
import { getCopy, getLanguage, languageKey } from "./locale";

export function useLanguage() {
  return getLanguage(useSettings().values?.[languageKey]);
}

export function useCopy() {
  return getCopy(useLanguage());
}
