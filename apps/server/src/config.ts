import path from "node:path";
import { fileURLToPath } from "node:url";
import { configuredBindAddress } from "./bind-address.js";
import { configuredUsers } from "./config-file.js";
import { HOST_SECTION, configurationVariable } from "./configuration-variables.js";
import { loginSessionTtlMs } from "./login-session-store.js";
import { parseAllowedOrigins } from "./request-origin.js";
import { modelAliasEnvDescriptors } from "./plugin-support/model-aliases.js";
import { modelProviderEnvDescriptors } from "./plugin-support/model-providers.js";
import { declaredEnvironment } from "./plugin-support/plugin-config.js";
import { dataDirectoryFor } from "./data-directory.js";
import { hostWebDirectory } from "./host-web.js";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

export const hostConfigDescriptors = [
  { key: "PORT", source: "environment" },
  { key: "BIND_ADDRESS", source: "environment" },
  { key: "ALLOWED_ORIGINS", source: "environment" },
  { key: "LOGIN_SESSION_DAYS", source: "environment" },
  { key: "DATA_DIR", source: "environment" },
  { key: "RAGENTS_HOST_TARBALL", source: "environment" },
  { key: "TITLE_MODEL", source: "environment" },
  ...modelProviderEnvDescriptors,
  ...modelAliasEnvDescriptors,
  { key: "PRODUCT_PROFILE", source: "environment" },
  { key: "PLUGINS", source: "environment" },
  { key: "PRODUCT_ID", source: "environment" },
  { key: "PRODUCT_TITLE", source: "environment" },
  { key: "RAGENTS_BASH_TIMEOUT_SECONDS", source: "environment" },
  { key: "RESUME_AFTER_RESTART", source: "environment" },
  { key: "ACCESS_TOKEN", source: "environment", secret: true },
] as const;

export const hostConfigKeys: readonly string[] = hostConfigDescriptors.map((descriptor) => descriptor.key);

export const HOST_SECRET_ENV_NAMES: readonly string[] = hostConfigDescriptors
  .filter((descriptor) => "secret" in descriptor && descriptor.secret)
  .flatMap((descriptor) => [descriptor.key, configurationVariable(HOST_SECTION, descriptor.key)]);

const env = declaredEnvironment(HOST_SECTION, hostConfigDescriptors);

const resumeAfterRestart = env.value("RESUME_AFTER_RESTART", "true");
if (resumeAfterRestart !== "true" && resumeAfterRestart !== "false")
  throw new Error("RESUME_AFTER_RESTART must be true or false");

const dataDir = dataDirectoryFor(env.required("PRODUCT_PROFILE"), env.optional("DATA_DIR"));

export const config = Object.freeze({
  port: Number(env.value("PORT", "4710")),
  bindAddress: configuredBindAddress(undefined, process.env, configuredUsers() !== undefined),
  allowedOrigins: parseAllowedOrigins(env.list("ALLOWED_ORIGINS")),
  loginSessionTtlMs: loginSessionTtlMs(env.optional("LOGIN_SESSION_DAYS")),
  dataDir,
  profileDir: process.env.RAGENTS_PROFILE_DATA_DIR ?? dataDir,
  hostTarball: env.value("RAGENTS_HOST_TARBALL", ""),
  webDistDir: hostWebDirectory(rootDir),
  titleModel: env.value("TITLE_MODEL", ""),
  productProfile: env.required("PRODUCT_PROFILE"),
  productId: env.required("PRODUCT_ID"),
  productTitle: env.required("PRODUCT_TITLE"),
  plugins: env.list("PLUGINS"),
  resumeAfterRestart: resumeAfterRestart === "true",
});

export type Config = typeof config;
