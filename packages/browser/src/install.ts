import { spawn } from "node:child_process";

/** Lets playwright-core fetch the Chromium of its version into its own browser cache; `cli` is the cli.js of that package. */
export const installChromium = (cli: string, log: (line: string) => void): Promise<void> => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [cli, "install", ...(process.platform === "linux" ? ["--with-deps"] : []), "chromium"], { stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk: Buffer) => log(chunk.toString().trimEnd()));
  child.once("error", reject);
  child.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`playwright-core install chromium exited with code ${code}`)));
});
