/** Splits a stream of text into lines; an unfinished one waits for its rest. */
export class LineReader {
  #parts: string[] = [];

  read(chunk: string): readonly string[] {
    const [first = "", ...others] = chunk.split("\n");
    this.#parts.push(first);
    if (others.length === 0) return [];
    const lines = [this.#parts.join(""), ...others];
    this.#parts = [lines.pop() ?? ""];
    return lines;
  }

  /** What came after the last line break. */
  get rest(): string {
    return this.#parts.join("");
  }
}
