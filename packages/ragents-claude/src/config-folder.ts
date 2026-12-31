import { homedir } from "node:os";
import path from "node:path";

/** Where Claude Code keeps its files. */
export const configFolder = (environment: NodeJS.ProcessEnv): string => environment.CLAUDE_CONFIG_DIR ?? path.join(homedir(), ".claude");
