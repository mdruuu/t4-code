import {
  ASSISTANT_CITATION_CONTEXT_LENGTH,
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  type EnvironmentId,
  type MessageId,
  type ProjectEntry,
  type ProjectReadFileResult,
  ProjectReadFileError,
  ProjectWriteFileError,
  type ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Atom } from "effect/reactivity";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import { request, requestGuarded } from "../rpc/client.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentQueryAtomFamily,
  createEnvironmentRpcCommand,
} from "./runtime.ts";

// Notes are JSON files at `<project root>/.t4/notes/<thread folder>/<note id>.json`, written with
// stock project file methods so any T3 server stores them and agents read them as files. The server
// has no delete or compare-and-swap: deletes leave tombstones and concurrent edits keep the last.
const PASSAGE_NOTES_ROOT = ".t4";
const PASSAGE_NOTES_IGNORE = `${PASSAGE_NOTES_ROOT}/.gitignore`;
const PASSAGE_NOTES_IGNORE_CONTENTS =
  "# Written by T4 Code: keeps its notes and branch links out of git.\n*\n";
const PASSAGE_NOTE_KIND = "t4.passage-note";
export const PASSAGE_NOTE_MAX_COMMENT_LENGTH = 8_000;
const READ_CONCURRENCY = 8;

/**
 * A thread's folder name: its id with every character but letters, digits, `-` and `_`
 * percent-encoded, so `mcp:8f2c…` becomes `mcp%3A8f2c…` and no id can leave its folder.
 */
export function passageNoteThreadSegment(threadId: string): string {
  return Array.from(new TextEncoder().encode(threadId), (byte) => {
    const char = String.fromCharCode(byte);
    return /[A-Za-z0-9_-]/.test(char)
      ? char
      : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }).join("");
}

function passageNotesFolder(threadId: string): string {
  return `${PASSAGE_NOTES_ROOT}/notes/${passageNoteThreadSegment(threadId)}`;
}

export function passageNotePath(threadId: string, noteId: string): string {
  return `${passageNotesFolder(threadId)}/${noteId}.json`;
}

const NoteId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{8,64}$/));

/** Where a note points: the quote and its place in one assistant response, as citations do. */
export const PassageAnchor = Schema.Struct({
  messageId: Schema.String.check(Schema.isNonEmpty()),
  quote: Schema.String.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(ASSISTANT_CITATION_MAX_TEXT_LENGTH),
  ),
  start: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  end: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  prefix: Schema.String.check(Schema.isMaxLength(ASSISTANT_CITATION_CONTEXT_LENGTH)),
  suffix: Schema.String.check(Schema.isMaxLength(ASSISTANT_CITATION_CONTEXT_LENGTH)),
}).check(Schema.makeFilter((anchor) => anchor.end > anchor.start));
export type PassageAnchor = typeof PassageAnchor.Type;

const PassageNoteRecord = Schema.Struct({
  kind: Schema.Literal(PASSAGE_NOTE_KIND),
  version: Schema.Literal(1),
  id: NoteId,
  environmentId: Schema.String,
  threadId: Schema.String,
  anchor: PassageAnchor,
  comment: Schema.String.check(Schema.isMaxLength(PASSAGE_NOTE_MAX_COMMENT_LENGTH)),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
const PassageNoteTombstone = Schema.Struct({
  kind: Schema.Literal(PASSAGE_NOTE_KIND),
  version: Schema.Literal(1),
  id: NoteId,
  threadId: Schema.String,
  deleted: Schema.Literal(true),
  updatedAt: Schema.String,
});
const PassageNoteFile = Schema.Union([PassageNoteTombstone, PassageNoteRecord]);
const decodePassageNoteFile = Schema.decodeUnknownOption(Schema.fromJsonString(PassageNoteFile));

export type PassageNote = typeof PassageNoteRecord.Type;

/** The selected passage, in the shape the citation helpers resolve against rendered text. */
export interface PassageSelection {
  readonly messageId: MessageId;
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly prefix: string;
  readonly suffix: string;
}

export function passageOfNote(note: PassageNote): PassageSelection {
  return {
    messageId: note.anchor.messageId as MessageId,
    text: note.anchor.quote,
    start: note.anchor.start,
    end: note.anchor.end,
    prefix: note.anchor.prefix,
    suffix: note.anchor.suffix,
  };
}

function encodeFile(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function randomNoteId(): string {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The file a save writes: a new note, or an existing one with a new comment. */
export function passageNoteWrite(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly passage: PassageSelection;
  readonly comment: string;
  readonly existing: PassageNote | null;
  readonly now: DateTime.DateTime;
}): { readonly relativePath: string; readonly contents: string; readonly note: PassageNote } {
  const timestamp = DateTime.formatIso(input.now);
  const note: PassageNote = {
    kind: PASSAGE_NOTE_KIND,
    version: 1,
    id: input.existing?.id ?? randomNoteId(),
    environmentId: input.environmentId,
    threadId: input.threadId,
    anchor: input.existing?.anchor ?? {
      messageId: input.passage.messageId,
      quote: input.passage.text,
      start: input.passage.start,
      end: input.passage.end,
      prefix: input.passage.prefix,
      suffix: input.passage.suffix,
    },
    comment: input.comment.trim().slice(0, PASSAGE_NOTE_MAX_COMMENT_LENGTH),
    createdAt: input.existing?.createdAt ?? timestamp,
    updatedAt: timestamp,
  };
  return {
    relativePath: passageNotePath(input.threadId, note.id),
    contents: encodeFile(note),
    note,
  };
}

/** Deleting replaces the record with a tombstone that keeps neither the quote nor the comment. */
export function passageNoteDeleteWrite(input: {
  readonly note: PassageNote;
  readonly now: DateTime.DateTime;
}) {
  return {
    relativePath: passageNotePath(input.note.threadId, input.note.id),
    contents: encodeFile({
      kind: PASSAGE_NOTE_KIND,
      version: 1,
      id: input.note.id,
      threadId: input.note.threadId,
      deleted: true,
      updatedAt: DateTime.formatIso(input.now),
    }),
  };
}

/** The live notes among a thread folder's files, oldest first. Unreadable files are skipped. */
export function readPassageNoteFiles(
  threadId: string,
  files: ReadonlyArray<Pick<ProjectReadFileResult, "contents" | "truncated">>,
): ReadonlyArray<PassageNote> {
  const notes: PassageNote[] = [];
  for (const file of files) {
    if (file.truncated) continue;
    const decoded = Option.getOrUndefined(decodePassageNoteFile(file.contents));
    if (decoded === undefined || "deleted" in decoded || decoded.threadId !== threadId) continue;
    notes.push(decoded);
  }
  return notes.sort(
    (left, right) =>
      left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id),
  );
}

export function passageNoteFilePaths(entries: ReadonlyArray<ProjectEntry>): ReadonlyArray<string> {
  return entries
    .filter((entry) => entry.kind === "file" && entry.path.endsWith(".json"))
    .map((entry) => entry.path)
    .sort();
}

/** Writes `.t4/.gitignore` once, before T4's first file in a project; an existing one is kept. */
export const ensureT4FolderIgnored = Effect.fn("PassageNotes.ensureIgnored")(function* (
  cwd: string,
) {
  const ignore = yield* request(WS_METHODS.projectsReadFile, {
    cwd,
    relativePath: PASSAGE_NOTES_IGNORE,
    allowMissing: true,
  }).pipe(
    Effect.mapError((error) =>
      error._tag === "ProjectReadFileError"
        ? new ProjectWriteFileError({
            cwd,
            relativePath: PASSAGE_NOTES_IGNORE,
            failure: error.failure ?? "operation_failed",
            cause: error,
          })
        : error,
    ),
  );
  if (ignore.exists === false) {
    yield* requestGuarded(WS_METHODS.projectsWriteFile, {
      cwd,
      relativePath: PASSAGE_NOTES_IGNORE,
      contents: PASSAGE_NOTES_IGNORE_CONTENTS,
    });
  }
});

export interface PassageNotesTarget {
  /** The project's own folder, never a thread worktree, so every thread of it shares one store. */
  readonly cwd: string;
  readonly threadId: ThreadId;
}

const listThreadNotePaths = Effect.fn("PassageNotes.listPaths")(function* (
  target: PassageNotesTarget,
) {
  const folder = passageNotesFolder(target.threadId);
  const listing = yield* request(WS_METHODS.projectsListEntries, {
    cwd: target.cwd,
    directoryPath: folder,
  }).pipe(
    // Listing a missing folder fails; an absent path is a thread without notes.
    Effect.catch((error) =>
      request(WS_METHODS.projectsReadFile, {
        cwd: target.cwd,
        relativePath: folder,
        allowMissing: true,
      }).pipe(
        Effect.matchEffect({
          onFailure: () => Effect.fail(error),
          onSuccess: (absent) =>
            absent.exists === false ? Effect.succeed(null) : Effect.fail(error),
        }),
      ),
    ),
  );
  if (listing === null) return [] as ReadonlyArray<string>;
  if (listing.truncated) {
    return yield* new ProjectReadFileError({
      cwd: target.cwd,
      relativePath: folder,
      failure: "operation_failed",
      cause: new Error("The server returned an incomplete notes directory listing."),
    });
  }
  return passageNoteFilePaths(listing.entries);
});

const listThreadNotes = Effect.fn("PassageNotes.list")(function* (target: PassageNotesTarget) {
  const paths = yield* listThreadNotePaths(target);
  const files = yield* Effect.forEach(
    paths,
    (relativePath) =>
      request(WS_METHODS.projectsReadFile, {
        cwd: target.cwd,
        relativePath,
        allowMissing: true,
      }),
    { concurrency: READ_CONCURRENCY },
  );
  return { notes: readPassageNoteFiles(target.threadId, files) };
});

/** One note file of a thread; writes of one thread run in order. */
export interface PassageNoteWriteInput extends PassageNotesTarget {
  readonly relativePath: string;
  readonly contents: string;
}

/** A thread's notes, read from and written to its project folder through stock file methods. */
export function createPassageNoteAtoms<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const notes = createEnvironmentQueryAtomFamily(runtime, {
    label: "environment-data:passage-notes:list",
    staleTimeMs: 15_000,
    idleTtlMs: 5 * 60_000,
    execute: (target: PassageNotesTarget) => listThreadNotes(target),
  });
  // One thread's writes run in order, so an edit or delete never lands before its create.
  const scheduler = createAtomCommandScheduler();
  const write = createEnvironmentRpcCommand<
    R,
    ER,
    typeof WS_METHODS.projectsWriteFile,
    PassageNoteWriteInput
  >(runtime, {
    label: "environment-data:passage-notes:write",
    tag: WS_METHODS.projectsWriteFile,
    scheduler,
    concurrency: {
      mode: "serial",
      key: ({
        environmentId,
        input,
      }: {
        readonly environmentId: EnvironmentId;
        readonly input: { readonly cwd: string; readonly threadId: ThreadId };
      }) => JSON.stringify([environmentId, input.cwd, input.threadId]),
    },
    execute: Effect.fn("PassageNotes.write")(function* (input: PassageNoteWriteInput) {
      // Do not report a save as usable when the server cannot list the collection it belongs to.
      yield* listThreadNotePaths(input).pipe(
        Effect.mapError((error) =>
          error._tag === "EnvironmentRpcUnavailableError"
            ? error
            : new ProjectWriteFileError({
                cwd: input.cwd,
                relativePath: passageNotesFolder(input.threadId),
                failure: "operation_failed",
                cause: error,
              }),
        ),
      );
      yield* ensureT4FolderIgnored(input.cwd);
      return yield* requestGuarded(WS_METHODS.projectsWriteFile, {
        cwd: input.cwd,
        relativePath: input.relativePath,
        contents: input.contents,
      });
    }),
    onSettled: ({ environmentId, input }, registry) =>
      Effect.sync(() =>
        registry.refresh(
          notes({ environmentId, input: { cwd: input.cwd, threadId: input.threadId } }),
        ),
      ),
  });
  return { notes, write };
}
