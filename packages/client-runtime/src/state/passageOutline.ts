import { createAssistantTextSelector } from "@t3tools/shared/assistantCitations";
import { sentMessageFromToolItem } from "@t3tools/shared/toolOutput";

// Agents can mark their answers with breadcrumb lines (`DECISION: …`, `[FINISHED: …]`). The outline
// is read from a thread's loaded responses in the client; nothing is stored or sent for it.
const PASSAGE_OUTLINE_KINDS = [
  "topic",
  "decision",
  "definition",
  "correction",
  "preference",
  "working",
  "question",
  "finished",
  "error",
] as const;
export type PassageOutlineKind = (typeof PASSAGE_OUTLINE_KINDS)[number];

const PROGRESS_KINDS: ReadonlySet<PassageOutlineKind> = new Set([
  "working",
  "question",
  "finished",
  "error",
]);
const ENTRY_TEXT_LIMIT = 240;

const LINE_LABEL = /^(TOPIC|DECISION|DEFINITION|CORRECTION|PREFERENCE)[\t ]*:[\t ]*(\S.*)$/;
const BRACKET_LABEL =
  /\[(TOPIC|DECISION|DEFINITION|CORRECTION|PREFERENCE|WORKING|QUESTION|FINISHED|ERROR):[\t ]*([^\]\n]*\S)[\t ]*\]/g;

export interface PassageOutlineEntry {
  readonly kind: PassageOutlineKind;
  /** The label's text, flattened for a one-line row. */
  readonly text: string;
  /** The response's citation id: its message id, or the tool item id of `send_to_user` text. */
  readonly messageId: string;
  /** A citation selector over the response's rendered text, so a click lands on the line itself. */
  readonly selector: {
    readonly text: string;
    readonly start: number;
    readonly end: number;
    readonly prefix: string;
    readonly suffix: string;
  };
}

/**
 * A response's markdown as the timeline renders it to text, which citation offsets are counted
 * against: markers, link targets and code ticks dropped, blocks on their own lines. Lines in code
 * blocks and quotes are kept as text but are not labels; they show code or someone else's words.
 */
function renderedLines(markdown: string): ReadonlyArray<{ text: string; labels: boolean }> {
  const lines: Array<{ text: string; labels: boolean }> = [];
  let fence: string | null = null;
  for (const raw of markdown.split(/\r?\n/)) {
    const fenceMatch = /^[\t ]*(```+|~~~+)/.exec(raw);
    if (fenceMatch) {
      if (fence === null) fence = fenceMatch[1]!.slice(0, 3);
      else if (fenceMatch[1]!.startsWith(fence)) fence = null;
      continue;
    }
    if (fence !== null) {
      lines.push({ text: raw, labels: false });
      continue;
    }
    if (/^[\t ]*\|?[\t ]*:?-{3,}:?[\t ]*(\|[\t ]*:?-{3,}:?[\t ]*)*\|?[\t ]*$/.test(raw)) continue;
    const quoted = /^[\t ]*>/.test(raw);
    const text = raw
      .replace(/^[\t ]*(?:>[\t ]?)+/, "")
      .replace(/^[\t ]*#{1,6}[\t ]+/, "")
      .replace(/^[\t ]*(?:[-*+]|\d+[.)])[\t ]+(?:\[[ xX]\][\t ]+)?/, "")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/<(https?:\/\/[^>\s]+)>/g, "$1")
      .replace(/\*\*|__|~~|`/g, "")
      .replace(/(^|[^\w*])\*(?=\S)([^*\n]*\S)\*(?=[^\w*]|$)/g, "$1$2")
      .replace(/^[\t ]*\||\|[\t ]*$/g, "")
      .replace(/\|/g, " ")
      .trim();
    if (text.length > 0) lines.push({ text, labels: !quoted });
  }
  return lines;
}

function flatten(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= ENTRY_TEXT_LIMIT ? flat : `${flat.slice(0, ENTRY_TEXT_LIMIT - 1)}…`;
}

/** The labelled lines one response declares, in reading order. */
export function passageOutlineEntries(
  messageId: string,
  markdown: string,
): ReadonlyArray<PassageOutlineEntry> {
  const lines = renderedLines(markdown);
  const rendered = lines.map((line) => line.text).join("\n");
  const found: Array<{ kind: PassageOutlineKind; text: string; start: number; end: number }> = [];
  let offset = 0;
  for (const line of lines) {
    if (line.labels) {
      const whole = LINE_LABEL.exec(line.text);
      if (whole) {
        found.push({
          kind: whole[1]!.toLowerCase() as PassageOutlineKind,
          text: whole[2]!,
          start: offset,
          end: offset + line.text.length,
        });
      }
      for (const match of line.text.matchAll(BRACKET_LABEL)) {
        // A whole-line label already covers brackets inside it.
        if (whole) continue;
        found.push({
          kind: match[1]!.toLowerCase() as PassageOutlineKind,
          text: match[2]!,
          start: offset + match.index + 1,
          end: offset + match.index + match[0].length - 1,
        });
      }
    }
    offset += line.text.length + 1;
  }
  return found.flatMap((entry) => {
    const text = flatten(entry.text);
    const selector = createAssistantTextSelector(rendered, entry.start, entry.end);
    return text.length === 0 || selector === null
      ? []
      : [{ kind: entry.kind, text, messageId, selector }];
  });
}

/**
 * Keeps one copy of a label repeated within a response, and only a response's last progress
 * label, which is its current state. Repeats across responses stay: each lands on its own.
 */
function responseOutline(entries: ReadonlyArray<PassageOutlineEntry>) {
  const progress = entries.findLast((entry) => PROGRESS_KINDS.has(entry.kind));
  const seen = new Set<string>();
  return entries.filter((entry) => {
    if (PROGRESS_KINDS.has(entry.kind) && entry !== progress) return false;
    const key = `${entry.kind}\u001f${entry.text}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The part of a visible turn item the outline reads. Thread structures leave assistant text out
 * while it streams, so text is read only where present.
 */
export interface PassageOutlineItem {
  readonly sourceThreadId: string;
  readonly item: {
    readonly type: string;
    readonly id: string;
    readonly messageId?: string;
    readonly text?: string;
    readonly streaming?: boolean;
    readonly status?: string;
    readonly toolName?: string | null;
    readonly output?: unknown;
  };
}

export interface ThreadPassageOutline {
  readonly entries: ReadonlyArray<PassageOutlineEntry>;
  /** Entries in history this thread inherited from the thread it was forked from. */
  readonly inheritedCount: number;
}

/**
 * The outline of a thread's loaded responses: assistant answers and `send_to_user` text, never
 * the user's messages. History a fork inherited is counted, not listed; its own thread lists it.
 */
export function threadPassageOutline(
  threadId: string,
  items: ReadonlyArray<PassageOutlineItem>,
): ThreadPassageOutline {
  const entries: PassageOutlineEntry[] = [];
  let inheritedCount = 0;
  for (const row of items) {
    const item = row.item;
    let own: ReadonlyArray<PassageOutlineEntry> = [];
    if (item.type === "assistant_message") {
      if (item.streaming === true || item.messageId === undefined || item.text === undefined) {
        continue;
      }
      own = passageOutlineEntries(item.messageId, item.text);
    } else if (item.type === "dynamic_tool" && item.status === "completed") {
      const sent = sentMessageFromToolItem({ toolName: item.toolName, output: item.output });
      if (sent !== undefined) own = passageOutlineEntries(item.id, sent);
    }
    const kept = responseOutline(own);
    if (row.sourceThreadId !== threadId) inheritedCount += kept.length;
    else entries.push(...kept);
  }
  return { entries, inheritedCount };
}
