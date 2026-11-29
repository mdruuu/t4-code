import {
  PASSAGE_NOTES_MAX_PER_THREAD,
  PassageNote,
  PassageNoteError,
  type PassageNoteDeleteInput,
  type PassageNoteSaveInput,
  type PassageOutlineReadResult,
  type ThreadBranchOrigin,
  type ThreadId,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { collectPassageOutline } from "@t3tools/shared/passageOutline";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";

/** What an agent reads about a thread's passages: its notes, where it branched from, its branches. */
export interface PassageOverview {
  readonly threadId: ThreadId;
  readonly branchOrigin: ThreadBranchOrigin | null;
  readonly branches: ReadonlyArray<ProjectionStore.ProjectionBranchThread>;
  readonly notes: ReadonlyArray<PassageNote>;
}

export class PassageNotes extends Context.Service<
  PassageNotes,
  {
    readonly list: (
      threadId: ThreadId,
    ) => Effect.Effect<ReadonlyArray<PassageNote>, PassageNoteError>;
    readonly save: (input: PassageNoteSaveInput) => Effect.Effect<PassageNote, PassageNoteError>;
    readonly remove: (input: PassageNoteDeleteInput) => Effect.Effect<void, PassageNoteError>;
    readonly overview: (threadId: ThreadId) => Effect.Effect<PassageOverview, PassageNoteError>;
    /** Labelled lines from the thread's own recent responses, read on demand and bounded. */
    readonly outline: (
      threadId: ThreadId,
    ) => Effect.Effect<PassageOutlineReadResult, PassageNoteError>;
  }
>()("t3/passages/PassageNotes") {}

const OUTLINE_RESPONSE_LIMIT = 200;
const OUTLINE_ENTRY_LIMIT = 60;

const decodeNote = Schema.decodeUnknownOption(Schema.fromJsonString(PassageNote));
const encodeNote = Schema.encodeSync(Schema.fromJsonString(PassageNote));

const unavailable = (cause: unknown) =>
  new PassageNoteError({ reason: "unavailable", message: "Passage notes are unavailable.", cause });

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const digester = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  // One file per note, so saving one never rewrites another; the lock orders saves on one server.
  const writes = yield* Semaphore.make(1);
  const notesRoot = path.join(stateDir, "passage-notes");
  // Thread ids can outgrow a file name and hold path separators.
  const threadDirectory = (threadId: ThreadId) =>
    digester
      .digest(Digest.sha256, new TextEncoder().encode(threadId))
      .pipe(Effect.map((hash) => path.join(notesRoot, Hex.encode(hash))));

  const list = Effect.fn("PassageNotes.list")(function* (threadId: ThreadId) {
    const directory = yield* threadDirectory(threadId);
    const names = yield* fs.readDirectory(directory).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed([] as Array<string>),
      ),
      Effect.mapError(unavailable),
    );
    const notes = yield* Effect.forEach(
      names.filter((name) => name.endsWith(".json")),
      (name) =>
        fs.readFileString(path.join(directory, name)).pipe(
          Effect.map((text) => Option.getOrUndefined(decodeNote(text))),
          // A note deleted between listing and reading is simply gone.
          Effect.orElseSucceed(() => undefined),
        ),
      { concurrency: 16 },
    );
    return notes
      .filter((note): note is PassageNote => note !== undefined && note.threadId === threadId)
      .toSorted((left, right) => left.createdAt.localeCompare(right.createdAt));
  });

  const requireThread = Effect.fn("PassageNotes.requireThread")(function* (threadId: ThreadId) {
    const thread = yield* projections.findThread(threadId).pipe(Effect.mapError(unavailable));
    if (thread === null || thread.deletedAt !== null) {
      return yield* new PassageNoteError({
        reason: "not_found",
        message: "The thread for this note no longer exists.",
      });
    }
    return thread;
  });

  const save = Effect.fn("PassageNotes.save")(
    function* (input: PassageNoteSaveInput) {
      yield* Effect.annotateCurrentSpan({ "orchestration_v2.thread_id": input.threadId });
      yield* requireThread(input.threadId);
      const existing = yield* list(input.threadId);
      const now = DateTime.formatIso(yield* DateTime.now);
      const previous =
        input.noteId === undefined ? undefined : existing.find((note) => note.id === input.noteId);
      if (input.noteId !== undefined && previous === undefined) {
        return yield* new PassageNoteError({
          reason: "not_found",
          message: "This note was deleted.",
        });
      }
      if (
        previous !== undefined &&
        input.expectedRevision !== undefined &&
        previous.revision !== input.expectedRevision
      ) {
        return yield* new PassageNoteError({
          reason: "conflict",
          message: "This note changed elsewhere. Reopen it to see the latest text.",
        });
      }
      if (previous === undefined && existing.length >= PASSAGE_NOTES_MAX_PER_THREAD) {
        return yield* new PassageNoteError({
          reason: "limit",
          message: `A thread holds at most ${PASSAGE_NOTES_MAX_PER_THREAD} notes.`,
        });
      }
      const note: PassageNote =
        previous === undefined
          ? {
              id: (yield* random.uuidV4()).replaceAll("-", ""),
              threadId: input.threadId,
              ...input.passage,
              body: input.body,
              revision: 1,
              createdAt: now,
              updatedAt: now,
            }
          : { ...previous, body: input.body, revision: previous.revision + 1, updatedAt: now };
      const directory = yield* threadDirectory(input.threadId);
      yield* writeFileStringAtomically({
        filePath: path.join(directory, `${note.id}.json`),
        contents: encodeNote(note),
      }).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.mapError(unavailable),
      );
      return note;
    },
    (effect) => writes.withPermits(1)(effect),
  );

  const remove = Effect.fn("PassageNotes.remove")(
    function* (input: PassageNoteDeleteInput) {
      yield* Effect.annotateCurrentSpan({ "orchestration_v2.thread_id": input.threadId });
      const directory = yield* threadDirectory(input.threadId);
      yield* fs.remove(path.join(directory, `${input.noteId}.json`)).pipe(
        Effect.catchIf(
          (error) => error.reason._tag === "NotFound",
          () => Effect.void,
        ),
        Effect.mapError(unavailable),
      );
    },
    (effect) => writes.withPermits(1)(effect),
  );

  const overview = Effect.fn("PassageNotes.overview")(function* (threadId: ThreadId) {
    const thread = yield* requireThread(threadId);
    const branches = yield* projections
      .listBranchThreads(threadId)
      .pipe(Effect.mapError(unavailable));
    return {
      threadId,
      branchOrigin: thread.branchOrigin ?? null,
      branches,
      notes: yield* list(threadId),
    };
  });

  const outline = Effect.fn("PassageNotes.outline")(function* (threadId: ThreadId) {
    yield* requireThread(threadId);
    const { messages } = yield* projections
      .getThreadRecords(threadId, ["messages"])
      .pipe(Effect.mapError(unavailable));
    const responses = messages.filter((message) => message.role === "assistant");
    const recent = responses.slice(-OUTLINE_RESPONSE_LIMIT);
    const result = collectPassageOutline(recent, OUTLINE_ENTRY_LIMIT);
    return {
      entries: result.entries,
      truncated: result.truncated || recent.length < responses.length,
    };
  });

  return PassageNotes.of({ list, save, remove, overview, outline });
});

export const layer = Layer.effect(PassageNotes, make);
