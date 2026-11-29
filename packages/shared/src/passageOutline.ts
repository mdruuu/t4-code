import type { PassageOutlineEntry, PassageOutlineKind } from "@t3tools/contracts";

const LABELS: Readonly<Record<string, PassageOutlineKind>> = {
  TOPIC: "topic",
  DECISION: "decision",
  DEFINITION: "definition",
  CORRECTION: "correction",
  PREFERENCE: "preference",
  WORKING: "working",
  QUESTION: "question",
  FINISHED: "finished",
  ERROR: "error",
};
const ENTRY_TEXT_LIMIT = 240;

// `DECISION: x` at a line start, optionally bulleted or bolded; `[FINISHED: x]` anywhere.
const LINE_LABEL =
  /^[\t ]*(?:[-*+][\t ]+)?(?:\*\*|__)?(TOPIC|DECISION|DEFINITION|CORRECTION|PREFERENCE)(?:\*\*|__)?[\t ]*:(?:\*\*|__)?[\t ]*(\S.*)$/gm;
const BRACKET_LABEL =
  /\[(TOPIC|DECISION|DEFINITION|CORRECTION|PREFERENCE|WORKING|QUESTION|FINISHED|ERROR):[\t ]*([^\]\n]+)\]/g;

function cleanEntryText(text: string): string {
  const plain = text
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length <= ENTRY_TEXT_LIMIT ? plain : `${plain.slice(0, ENTRY_TEXT_LIMIT - 1)}…`;
}

/** The outline entries one response's text declares, in reading order. */
export function passageOutlineEntries(
  messageId: PassageOutlineEntry["messageId"],
  text: string,
): ReadonlyArray<PassageOutlineEntry> {
  const found: Array<{ index: number; entry: PassageOutlineEntry }> = [];
  for (const pattern of [LINE_LABEL, BRACKET_LABEL]) {
    for (const match of text.matchAll(pattern)) {
      const kind = LABELS[match[1]!];
      const entryText = cleanEntryText(match[2]!);
      if (kind === undefined || entryText.length === 0) continue;
      found.push({ index: match.index, entry: { kind, text: entryText, messageId } });
    }
  }
  return [...found].sort((left, right) => left.index - right.index).map(({ entry }) => entry);
}

/**
 * Entries across responses, oldest first, keeping the newest `limit` so a long thread stays
 * bounded. A progress label is shown once per response: its last one is the current state.
 */
export function collectPassageOutline(
  messages: ReadonlyArray<{ readonly id: PassageOutlineEntry["messageId"]; readonly text: string }>,
  limit: number,
): { readonly entries: ReadonlyArray<PassageOutlineEntry>; readonly truncated: boolean } {
  const entries: PassageOutlineEntry[] = [];
  for (const message of messages) {
    const own = passageOutlineEntries(message.id, message.text);
    const progress = own.findLast((entry) => PROGRESS_KINDS.has(entry.kind));
    entries.push(...own.filter((entry) => !PROGRESS_KINDS.has(entry.kind) || entry === progress));
  }
  return entries.length <= limit
    ? { entries, truncated: false }
    : { entries: entries.slice(entries.length - limit), truncated: true };
}

const PROGRESS_KINDS = new Set<PassageOutlineKind>(["working", "question", "finished", "error"]);
