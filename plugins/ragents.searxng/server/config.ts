import { declaredEnvironment } from "@ragents/host/plugin-support/plugin-config.js";
import { authorizationValue, baseUrlOf, languageCode, safeSearchMode, type SearxngConfig } from "./client.js";

export const searxngConfigDescriptors = [
  { key: "SEARXNG_URL", source: "environment" },
  { key: "SEARXNG_AUTHORIZATION", source: "environment", secret: true },
  { key: "SEARXNG_LANGUAGE", source: "environment" },
  { key: "SEARXNG_SAFESEARCH", source: "environment" },
  { key: "SEARXNG_TIMEOUT_SECONDS", source: "environment" },
] as const;

const env = declaredEnvironment(searxngConfigDescriptors);

/** The address of the instance is required; every setting is checked when the server starts. */
export const searxngConfig = (): SearxngConfig => {
  const authorization = env.optional("SEARXNG_AUTHORIZATION");
  const language = env.optional("SEARXNG_LANGUAGE");
  const safeSearch = env.optional("SEARXNG_SAFESEARCH");
  return {
    baseUrl: baseUrlOf(env.required("SEARXNG_URL"), "SEARXNG_URL"),
    ...(authorization ? { authorization: authorizationValue(authorization, "SEARXNG_AUTHORIZATION") } : {}),
    ...(language ? { language: languageCode(language, "SEARXNG_LANGUAGE") } : {}),
    ...(safeSearch ? { safeSearch: safeSearchMode(safeSearch, "SEARXNG_SAFESEARCH") } : {}),
    timeoutSeconds: env.positiveNumber("SEARXNG_TIMEOUT_SECONDS", "15"),
  };
};
