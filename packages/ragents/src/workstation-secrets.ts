import type { WorkstationSecret } from "./plugin-types.ts";

export const isEnvironmentName = (name: string): boolean => typeof name === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);

export const workstationSecret = ({ name, label, description, url }: WorkstationSecret, owner: string): WorkstationSecret => {
  if (!isEnvironmentName(name)) throw new Error(`Invalid workstation secret name in ${owner}: ${name}`);
  if (typeof label !== "string" || !label.trim() || typeof description !== "string" || !description.trim()) {
    throw new Error(`Workstation secret ${name} in ${owner} needs a label and description`);
  }
  if (url !== undefined && (typeof url !== "string" || !/^https:\/\//i.test(url) || !URL.canParse(url))) {
    throw new Error(`Workstation secret ${name} in ${owner} needs an HTTPS URL`);
  }
  return Object.freeze({ name, label, description, ...(url === undefined ? {} : { url }) });
};
