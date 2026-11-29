import * as Schema from "effect/Schema";

import {
  ASSISTANT_CITATION_CONTEXT_LENGTH,
  ASSISTANT_CITATION_MAX_ID_LENGTH,
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
} from "./assistantCitations.ts";
import { IsoDateTime, MessageId, NonNegativeInt, RunId, ThreadId } from "./baseSchemas.ts";

const PASSAGE_NOTE_MAX_BODY_LENGTH = 8_000;
/** Notes one thread may hold; listing returns them all, so the cap bounds the wire. */
export const PASSAGE_NOTES_MAX_PER_THREAD = 500;

/**
 * A passage of one assistant response, located the way citations are: quote, normalized
 * offsets, and surrounding context, so it survives re-rendering and virtualization.
 */
const PassageSelectorFields = {
  messageId: MessageId.check(Schema.isMaxLength(ASSISTANT_CITATION_MAX_ID_LENGTH)),
  text: Schema.String.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(ASSISTANT_CITATION_MAX_TEXT_LENGTH),
  ),
  start: NonNegativeInt.check(Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER)),
  end: NonNegativeInt.check(Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER)),
  prefix: Schema.String.check(Schema.isMaxLength(ASSISTANT_CITATION_CONTEXT_LENGTH)),
  suffix: Schema.String.check(Schema.isMaxLength(ASSISTANT_CITATION_CONTEXT_LENGTH)),
} as const;

const validPassage = Schema.makeFilter(
  (passage: { readonly start: number; readonly end: number; readonly text: string }) =>
    passage.end > passage.start && passage.text.trim().length > 0,
);

export const PassageSelector = Schema.Struct(PassageSelectorFields).check(validPassage);
export type PassageSelector = typeof PassageSelector.Type;

/**
 * Where a thread branched from: a passage of an assistant response in `threadId`. `continue`
 * forks history through `runId`, the run that produced the response; `new` starts a fresh
 * provider session that only carries the quote. Set at creation and never changed.
 */
export const ThreadBranchOrigin = Schema.Struct({
  mode: Schema.Literals(["continue", "new"]),
  threadId: ThreadId,
  runId: Schema.NullOr(RunId),
  ...PassageSelectorFields,
}).check(validPassage);
export type ThreadBranchOrigin = typeof ThreadBranchOrigin.Type;

/** A private note on a passage. Saving one never sends a message or starts a run. */
export const PassageNote = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{8,64}$/)),
  threadId: ThreadId,
  ...PassageSelectorFields,
  body: Schema.String.check(Schema.isMaxLength(PASSAGE_NOTE_MAX_BODY_LENGTH)),
  revision: NonNegativeInt,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
}).check(validPassage);
export type PassageNote = typeof PassageNote.Type;

export const PassageNotesListInput = Schema.Struct({ threadId: ThreadId });
export type PassageNotesListInput = typeof PassageNotesListInput.Type;

export const PassageNotesListResult = Schema.Struct({ notes: Schema.Array(PassageNote) });
export type PassageNotesListResult = typeof PassageNotesListResult.Type;

/** Without `noteId` it creates a note; with one it replaces that note's body. */
export const PassageNoteSaveInput = Schema.Struct({
  threadId: ThreadId,
  noteId: Schema.optional(PassageNote.fields.id),
  /** The revision the editor read; a newer one on the server rejects the save. */
  expectedRevision: Schema.optional(NonNegativeInt),
  passage: PassageSelector,
  body: PassageNote.fields.body,
}).check(
  Schema.makeFilter((input) => input.noteId === undefined || input.expectedRevision !== undefined),
);
export type PassageNoteSaveInput = typeof PassageNoteSaveInput.Type;

export const PassageNoteDeleteInput = Schema.Struct({
  threadId: ThreadId,
  noteId: PassageNote.fields.id,
});
export type PassageNoteDeleteInput = typeof PassageNoteDeleteInput.Type;

export const PassageOutlineKind = Schema.Literals([
  "topic",
  "decision",
  "definition",
  "correction",
  "preference",
  "working",
  "question",
  "finished",
  "error",
]);
export type PassageOutlineKind = typeof PassageOutlineKind.Type;

/** A labelled line an assistant wrote, such as `DECISION: ...` or `[FINISHED: ...]`. */
export const PassageOutlineEntry = Schema.Struct({
  kind: PassageOutlineKind,
  text: Schema.String,
  messageId: MessageId,
});
export type PassageOutlineEntry = typeof PassageOutlineEntry.Type;

export const PassageOutlineReadInput = Schema.Struct({ threadId: ThreadId });
export type PassageOutlineReadInput = typeof PassageOutlineReadInput.Type;

export const PassageOutlineReadResult = Schema.Struct({
  entries: Schema.Array(PassageOutlineEntry),
  /** Older responses or entries were left out to keep the read bounded. */
  truncated: Schema.Boolean,
});
export type PassageOutlineReadResult = typeof PassageOutlineReadResult.Type;

export class PassageNoteError extends Schema.TaggedError<PassageNoteError>()("PassageNoteError", {
  reason: Schema.Literals(["not_found", "conflict", "limit", "unavailable"]),
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}
