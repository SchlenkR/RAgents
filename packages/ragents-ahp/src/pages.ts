import type { Turn } from "@microsoft/agent-host-protocol";

const PAGE_TURNS = 20;
const PAGE_PARTS = 200;

const partsOf = (turns: readonly Turn[]): number => turns.reduce((sum, { responseParts }) => sum + responseParts.length, 0);

/** Where the page that ends before a turn begins; it holds at least one turn, however long that is. */
export const pageStart = (turns: readonly Turn[], end: number): number => {
  const first = Math.max(0, end - PAGE_TURNS);
  const page = turns.slice(first, end);
  const tooLong = page.findLastIndex((_turn, index) => partsOf(page.slice(index)) > PAGE_PARTS);
  return Math.max(0, Math.min(first + tooLong + 1, end - 1));
};
