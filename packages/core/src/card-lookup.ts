// Taskfold plugin module implements card lookup behavior.
import type { TaskfoldCard } from "./contract/index.js";

type TaskfoldCardLookupResult =
  | { card: TaskfoldCard; error?: undefined }
  | { card?: undefined; error: string };

function normalizeScratchDisplayQuery(raw: string): string | undefined {
  const match = /^([a-z0-9._-]+)[/#](\d+)$/i.exec(raw.trim());
  if (!match) return undefined;
  return `${match[1]!.toLowerCase()}#${Number.parseInt(match[2]!, 10)}`;
}

export function resolveTaskfoldCardByIdOrPrefix(
  cards: readonly TaskfoldCard[],
  id: string,
): TaskfoldCardLookupResult {
  const query = id.trim();
  const exact = cards.find((card) => card.id === query);
  if (exact) {
    return { card: exact };
  }
  const normalizedDisplay = query.toLowerCase();
  const displayExact = cards.find(
    (card) => card.displayId?.toLowerCase() === normalizedDisplay,
  );
  if (displayExact) {
    return { card: displayExact };
  }
  const canonicalScratch = normalizeScratchDisplayQuery(query);
  if (canonicalScratch) {
    const scratchMatch = cards.filter(
      (card) =>
        card.displayId !== undefined &&
        normalizeScratchDisplayQuery(card.displayId) === canonicalScratch,
    );
    if (scratchMatch.length === 1) {
      return { card: scratchMatch[0]! };
    }
    if (scratchMatch.length > 1) {
      return { error: `Ambiguous card id prefix: ${id} (${scratchMatch.length} matches)` };
    }
  }
  const matches = cards.filter((card) => card.id.startsWith(query));
  if (matches.length === 0) {
    return { error: `Card not found: ${id}` };
  }
  if (matches.length > 1) {
    return { error: `Ambiguous card id prefix: ${id} (${matches.length} matches)` };
  }
  const card = matches[0];
  return card ? { card } : { error: `Card not found: ${id}` };
}
