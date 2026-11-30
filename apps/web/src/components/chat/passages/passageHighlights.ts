import type { PassageSelection } from "@t3tools/client-runtime/state/passage-notes";

import { useEffect } from "react";

import {
  findAssistantCitationSourceAnchor,
  resolveAssistantCitationRange,
} from "~/lib/assistantTextSelection";
import { citationOfPassage, type PassageDraft } from "./passageState";

export type PassageHighlightName = "t4-passage-note" | "t4-passage-branch" | "t4-passage-draft";

function highlightRegistry() {
  return typeof CSS !== "undefined" && typeof Highlight !== "undefined" ? CSS.highlights : null;
}

/**
 * Marks passages of one rendered response with a CSS highlight, never touching its DOM. The
 * ranges are resolved again whenever the response re-renders, and dropped when it unmounts, so a
 * virtualized row only marks while it is on screen. Returns the live ranges and a disposer.
 */
export function observePassageHighlights(input: {
  readonly source: HTMLElement;
  readonly name: PassageHighlightName;
  readonly passages: ReadonlyArray<PassageSelection>;
  readonly onResolved?: (
    ranges: ReadonlyArray<{ passage: PassageSelection; range: Range }>,
  ) => void;
}): () => void {
  const registry = highlightRegistry();
  let ranges: Array<{ passage: PassageSelection; range: Range }> = [];
  let frame: number | null = null;
  const highlight = () => {
    if (!registry) return null;
    const existing = registry.get(input.name);
    if (existing) return existing;
    const created = new Highlight();
    registry.set(input.name, created);
    return created;
  };
  const clear = () => {
    const current = registry?.get(input.name);
    for (const { range } of ranges) current?.delete(range);
    if (current && current.size === 0) registry?.delete(input.name);
    ranges = [];
  };
  const resolve = () => {
    frame = null;
    clear();
    if (!input.source.isConnected) return;
    const target = highlight();
    for (const passage of input.passages) {
      const range = resolveAssistantCitationRange(input.source, passage);
      if (range === null) continue;
      ranges.push({ passage, range });
      target?.add(range);
    }
    input.onResolved?.(ranges);
  };
  const schedule = () => {
    if (frame === null) frame = requestAnimationFrame(resolve);
  };
  resolve();
  const observer = new MutationObserver(schedule);
  observer.observe(input.source, { childList: true, subtree: true, characterData: true });
  return () => {
    observer.disconnect();
    if (frame !== null) cancelAnimationFrame(frame);
    clear();
  };
}

/** The passage whose rendered text holds the point, for opening a note by clicking its mark. */
export function passageAtPoint<T extends { range: Range }>(
  ranges: ReadonlyArray<T>,
  x: number,
  y: number,
): T | null {
  for (const entry of ranges) {
    for (const rect of entry.range.getClientRects()) {
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return entry;
    }
  }
  return null;
}

/** Keeps the passage visibly selected while its note or branch card is open. */
export function usePassageDraftHighlight(draft: PassageDraft) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- highlights the passage in the timeline DOM while the draft card is open
  useEffect(() => {
    const anchor = findAssistantCitationSourceAnchor(
      document,
      citationOfPassage(draft.threadRef, draft.passage),
    );
    if (anchor === null) return;
    return observePassageHighlights({
      source: anchor.source,
      name: "t4-passage-draft",
      passages: [draft.passage],
    });
  }, [draft]);
}
