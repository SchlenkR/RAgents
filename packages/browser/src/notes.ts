import type { BrowserPictures } from "./contract.js";

/** What a model reads next to the pictures of an operation. */
export const pictureNotes = ({ changed, held }: Pick<BrowserPictures, "changed" | "held">, errors: readonly string[]): readonly string[] => [
  ...(changed === false ? ["The page looks the same as before."] : []),
  ...(held ? ["The left button is held."] : []),
  ...(errors.length > 0 ? [`Page errors: ${errors.slice(-3).map((error) => error.slice(0, 300)).join("; ")}`] : []),
];
