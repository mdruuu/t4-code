import type { ScopedThreadRef } from "@t3tools/contracts";
import { create } from "zustand";

const READING_HISTORY_LIMIT = 50;

/**
 * The chats this tab has shown, for Back and Forward between them. Browser history also holds
 * settings, pairing and citation hashes; this holds only chats, in memory, and each chat reopens
 * where its timeline was left.
 */
export interface ReadingHistory {
  readonly entries: ReadonlyArray<ScopedThreadRef>;
  readonly index: number;
  /** The entry a Back or Forward is moving to, so arriving there moves the index, not the end. */
  readonly pending: { readonly ref: ScopedThreadRef; readonly index: number } | null;
}

export const EMPTY_READING_HISTORY: ReadingHistory = { entries: [], index: -1, pending: null };

const same = (left: ScopedThreadRef | undefined, right: ScopedThreadRef) =>
  left !== undefined &&
  left.environmentId === right.environmentId &&
  left.threadId === right.threadId;

export function recordReadingVisit(history: ReadingHistory, ref: ScopedThreadRef): ReadingHistory {
  if (history.pending !== null && same(history.pending.ref, ref)) {
    return { ...history, index: history.pending.index, pending: null };
  }
  if (same(history.entries[history.index], ref)) {
    return history.pending === null ? history : { ...history, pending: null };
  }
  const entries = [...history.entries.slice(0, history.index + 1), ref].slice(
    -READING_HISTORY_LIMIT,
  );
  return { entries, index: entries.length - 1, pending: null };
}

export function readingHistoryTarget(
  history: Pick<ReadingHistory, "entries" | "index">,
  direction: "back" | "forward",
): { readonly ref: ScopedThreadRef; readonly index: number } | null {
  const index = history.index + (direction === "back" ? -1 : 1);
  const ref = history.entries[index];
  return ref === undefined ? null : { ref, index };
}

export const useReadingHistoryStore = create<
  ReadingHistory & {
    readonly visit: (ref: ScopedThreadRef) => void;
    readonly begin: (target: { readonly ref: ScopedThreadRef; readonly index: number }) => void;
  }
>((set) => ({
  ...EMPTY_READING_HISTORY,
  visit: (ref) => set((history) => recordReadingVisit(history, ref)),
  begin: (pending) => set({ pending }),
}));
