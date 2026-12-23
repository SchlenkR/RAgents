import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

const readIds = (file: string): readonly string[] => {
  try {
    const ids: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (Array.isArray(ids) && ids.every((id) => typeof id === "string")) return ids;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return [];
    if (!(cause instanceof SyntaxError)) throw cause;
  }
  throw new Error(`${file} is not valid; delete it to start with an empty list of sessions from the Agents window.`);
};

/** The sessions started in the window; Claude Code saves them like those of a script. */
export class OwnSessions {
  readonly #file: string;
  readonly #ids: Set<string>;

  constructor(dataDirectory: string) {
    this.#file = path.join(dataDirectory, "sessions.json");
    this.#ids = new Set(readIds(this.#file));
  }

  has(id: string): boolean { return this.#ids.has(id); }

  add(id: string): void {
    if (this.#ids.has(id)) return;
    this.#ids.add(id);
    mkdirSync(path.dirname(this.#file), { recursive: true, mode: 0o700 });
    writeFileSync(`${this.#file}.tmp`, `${JSON.stringify([...this.#ids])}\n`, { mode: 0o600 });
    renameSync(`${this.#file}.tmp`, this.#file);
  }
}
