import { MessageId, RunId, ThreadId, type OrchestrationV2AppThread } from "@t3tools/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as PassageNotes from "./PassageNotes.ts";

const threadId = ThreadId.make("thread-notes");
const branchId = ThreadId.make("thread-branch");
const messageId = MessageId.make("message-1");
const passage = {
  messageId,
  text: "the quick fox",
  start: 4,
  end: 17,
  prefix: "and ",
  suffix: " jumps",
};

// Only the reads the store needs exist; a dispatch or any write would die, so saving a note
// provably commits no orchestration command and starts no run.
const projectionStore = Layer.mock(ProjectionStore.ProjectionStoreV2)({
  findThread: (id) =>
    Effect.succeed(
      id === threadId || id === branchId
        ? ({
            id,
            deletedAt: null,
            ...(id === branchId
              ? {
                  branchOrigin: {
                    mode: "new" as const,
                    threadId,
                    runId: RunId.make("run-1"),
                    ...passage,
                  },
                }
              : {}),
          } as unknown as OrchestrationV2AppThread)
        : null,
    ),
  getRecentAssistantMessages: () =>
    Effect.succeed([{ id: messageId, text: "TOPIC: notes\n[FINISHED: stored]" }]),
  listBranchThreads: (id) =>
    Effect.succeed(
      id === threadId
        ? [
            {
              threadId: branchId,
              title: "Branch",
              archived: false,
              branchOrigin: { mode: "new" as const, threadId, runId: null, ...passage },
            },
          ]
        : [],
    ),
});

const withNotes = <A, E>(baseDir: string, body: Effect.Effect<A, E, PassageNotes.PassageNotes>) =>
  body.pipe(
    Effect.provide(
      PassageNotes.layer.pipe(
        Layer.provide(projectionStore),
        Layer.provide(ServerConfig.layerTest(process.cwd(), baseDir)),
        Layer.provide(NodeCrypto.layer),
      ),
    ),
  );

const tempBase = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.makeTempDirectoryScoped({ prefix: "t4-passage-notes-" });
});

describe("PassageNotes", () => {
  it.effect("keeps notes across service restarts, one file per note", () =>
    Effect.gen(function* () {
      const baseDir = yield* tempBase;
      const [first, second] = yield* withNotes(
        baseDir,
        Effect.gen(function* () {
          const notes = yield* PassageNotes.PassageNotes;
          const first = yield* notes.save({ threadId, passage, body: "check this" });
          const second = yield* notes.save({ threadId, passage, body: "" });
          return [first, second] as const;
        }),
      );
      assert.notStrictEqual(first.id, second.id);

      const reloaded = yield* withNotes(
        baseDir,
        Effect.flatMap(PassageNotes.PassageNotes, (notes) => notes.list(threadId)),
      );
      assert.deepStrictEqual(
        reloaded.map((note) => [note.id, note.body, note.revision]).toSorted(),
        [
          [first.id, "check this", 1],
          [second.id, "", 1],
        ].toSorted(),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("edits by revision, rejects a stale edit, and deletes one note alone", () =>
    Effect.gen(function* () {
      const baseDir = yield* tempBase;
      yield* withNotes(
        baseDir,
        Effect.gen(function* () {
          const notes = yield* PassageNotes.PassageNotes;
          const kept = yield* notes.save({ threadId, passage, body: "keep" });
          const edited = yield* notes.save({ threadId, passage, body: "draft" });
          const updated = yield* notes.save({
            threadId,
            noteId: edited.id,
            expectedRevision: 1,
            passage,
            body: "final",
          });
          assert.strictEqual(updated.revision, 2);
          assert.strictEqual(updated.createdAt, edited.createdAt);

          const stale = yield* notes
            .save({ threadId, noteId: edited.id, expectedRevision: 1, passage, body: "lost" })
            .pipe(Effect.flip);
          assert.strictEqual(stale.reason, "conflict");

          const unversioned = yield* notes
            .save({ threadId, noteId: edited.id, passage, body: "unversioned overwrite" })
            .pipe(Effect.flip);
          assert.strictEqual(unversioned.reason, "conflict");
          assert.strictEqual(
            (yield* notes.list(threadId)).find((note) => note.id === edited.id)?.body,
            "final",
          );

          yield* notes.remove({ threadId, noteId: edited.id });
          const remaining = yield* notes.list(threadId);
          assert.deepStrictEqual(
            remaining.map((note) => note.id),
            [kept.id],
          );

          const missing = yield* notes
            .save({ threadId, noteId: edited.id, passage, body: "again" })
            .pipe(Effect.flip);
          assert.strictEqual(missing.reason, "not_found");
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("refuses notes on unknown threads", () =>
    Effect.gen(function* () {
      const baseDir = yield* tempBase;
      const error = yield* withNotes(
        baseDir,
        Effect.flatMap(PassageNotes.PassageNotes, (notes) =>
          notes.save({ threadId: ThreadId.make("gone"), passage, body: "x" }),
        ),
      ).pipe(Effect.flip);
      assert.strictEqual(error.reason, "not_found");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("gives agents notes, the branch origin and the branches in one read", () =>
    Effect.gen(function* () {
      const baseDir = yield* tempBase;
      const [source, branch] = yield* withNotes(
        baseDir,
        Effect.gen(function* () {
          const notes = yield* PassageNotes.PassageNotes;
          yield* notes.save({ threadId, passage, body: "remember" });
          return [yield* notes.overview(threadId), yield* notes.overview(branchId)] as const;
        }),
      );
      assert.strictEqual(source.branchOrigin, null);
      assert.deepStrictEqual(
        source.branches.map((entry) => entry.threadId),
        [branchId],
      );
      assert.deepStrictEqual(
        source.notes.map((note) => note.body),
        ["remember"],
      );
      assert.strictEqual(branch.branchOrigin?.threadId, threadId);
      assert.deepStrictEqual(branch.notes, []);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("outlines only the assistant's labelled lines", () =>
    Effect.gen(function* () {
      const baseDir = yield* tempBase;
      const outline = yield* withNotes(
        baseDir,
        Effect.flatMap(PassageNotes.PassageNotes, (notes) => notes.outline(threadId)),
      );
      assert.deepStrictEqual(outline, {
        entries: [
          { kind: "topic", text: "notes", messageId },
          { kind: "finished", text: "stored", messageId },
        ],
        truncated: false,
      });
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
