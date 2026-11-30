import { describe, expect, it, vi } from "@effect/vitest";
import { connectionRegistrationCatalogEntry } from "@t3tools/client-runtime/connection";
import { passageBranchContinueBlock } from "@t3tools/client-runtime/state/passage-branches";
import {
  passageNoteDeleteWrite,
  passageNoteWrite,
  passageOfNote,
  readPassageNoteFiles,
} from "@t3tools/client-runtime/state/passage-notes";
import {
  AuthSessionState,
  CommandId,
  MessageId,
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2ShellHttpSnapshot,
  ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { createDemoEnvironment, DEMO_ENVIRONMENT_ID, DEMO_THREAD_ID } from "./environment";
import { DEMO_MODEL, DEMO_PROJECT_ID, DEMO_WORKSPACE } from "./fixtures";

const METHODS = ORCHESTRATION_V2_WS_METHODS;
const cwd = DEMO_WORKSPACE;
const decodeAuth = Schema.decodeUnknownSync(Schema.toCodecJson(AuthSessionState));
const decodeShell = Schema.decodeUnknownSync(Schema.toCodecJson(OrchestrationV2ShellHttpSnapshot));

const connect = (demo: ReturnType<typeof createDemoEnvironment>) =>
  demo.driver.connect(connectionRegistrationCatalogEntry(demo.registration), () => Effect.void);

describe("T4 demo environment", () => {
  it("serves app bootstrap contracts locally and rejects unsupported or external requests", async () => {
    const realFetch = vi.spyOn(globalThis, "fetch");
    try {
      const demo = createDemoEnvironment("http://localhost:5173");
      const auth = await demo.fetch("/api/auth/session");
      expect(decodeAuth(await auth.json())).toMatchObject({ authenticated: true });
      const shell = await demo.fetch("/api/orchestration/shell");
      const snapshot = decodeShell(await shell.json());
      expect(snapshot.threads.map(({ id }) => id)).toContain(DEMO_THREAD_ID);
      expect(demo.registration.target.environmentId).toBe(DEMO_ENVIRONMENT_ID);
      expect((await demo.fetch("/api/auth/session", { method: "POST" })).status).toBe(404);
      expect((await demo.fetch("/api/unsupported")).status).toBe(404);
      expect((await demo.fetch("https://other.example/api/auth/session")).status).toBe(404);
      expect(realFetch).not.toHaveBeenCalled();
    } finally {
      realFetch.mockRestore();
    }
  });

  it.effect(
    "edits and removes a passage note without adding turns and resets edits in a new demo",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const {
            session: { client },
          } = yield* connect(createDemoEnvironment());
          const before = yield* client[METHODS.getThreadProjection]({ threadId: DEMO_THREAD_ID });
          const directoryPath = ".t4/notes/demo-welcome";
          const list = yield* client[WS_METHODS.projectsListEntries]({ cwd, directoryPath });
          const notePath = list.entries.find((entry) => entry.kind === "file")?.path;
          if (!notePath) throw new Error("Expected a seeded passage note");
          const read = { cwd, relativePath: notePath };
          const file = yield* client[WS_METHODS.projectsReadFile](read);
          const seed = readPassageNoteFiles(DEMO_THREAD_ID, [file])[0];
          if (!seed) throw new Error("Expected a readable seeded passage note");

          const at = DateTime.makeUnsafe("2026-11-29T05:00:00Z");
          const edit = passageNoteWrite({
            environmentId: DEMO_ENVIRONMENT_ID,
            threadId: DEMO_THREAD_ID,
            passage: passageOfNote(seed),
            comment: "Take another look",
            existing: seed,
            now: at,
          });
          yield* client[WS_METHODS.projectsWriteFile]({ cwd, ...edit });
          const revised = yield* client[WS_METHODS.projectsReadFile](read);
          expect(readPassageNoteFiles(DEMO_THREAD_ID, [revised])).toEqual([edit.note]);

          const tombstone = passageNoteDeleteWrite({ note: edit.note, now: at });
          yield* client[WS_METHODS.projectsWriteFile]({ cwd, ...tombstone });
          const deleted = yield* client[WS_METHODS.projectsReadFile](read);
          expect(readPassageNoteFiles(DEMO_THREAD_ID, [deleted])).toEqual([]);
          expect(yield* client[METHODS.getThreadProjection]({ threadId: DEMO_THREAD_ID })).toEqual(
            before,
          );

          const missing = { cwd, relativePath: `${directoryPath}/absent.json` };
          expect(
            yield* client[WS_METHODS.projectsReadFile]({ ...missing, allowMissing: true }),
          ).toMatchObject({ exists: false });
          expect(yield* Effect.flip(client[WS_METHODS.projectsReadFile](missing))).toMatchObject({
            _tag: "ProjectReadFileError",
          });

          const fresh = yield* connect(createDemoEnvironment());
          const resetFile = yield* fresh.session.client[WS_METHODS.projectsReadFile](read);
          expect(readPassageNoteFiles(DEMO_THREAD_ID, [resetFile])[0]?.comment).toBe(seed.comment);
        }),
      ),
  );

  it.effect(
    "forks only through the selected run and retries both native branch commands without duplicates",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const {
            session: { client },
          } = yield* connect(createDemoEnvironment());
          const welcome = yield* client[METHODS.getThreadProjection]({ threadId: DEMO_THREAD_ID });
          const selected = welcome.runs[0];
          const nextRun = welcome.runs[1];
          const response = welcome.visibleTurnItems.find(
            (row) => row.item.type === "assistant_message",
          );
          if (!selected || !nextRun || !response) throw new Error("Expected two seeded answers");
          expect(passageBranchContinueBlock(response, undefined)).toBeNull();
          const continuedId = ThreadId.make("test-continue");
          const command = {
            type: "thread.fork",
            commandId: CommandId.make("fork"),
            sourceThreadId: DEMO_THREAD_ID,
            targetThreadId: continuedId,
            sourcePoint: { type: "run", runId: selected.id },
            createdBy: "user",
            creationSource: "web",
          } as const;
          const continued = yield* client[METHODS.dispatchCommand](command);
          expect(yield* client[METHODS.dispatchCommand](command)).toEqual(continued);
          const fork = yield* client[METHODS.getThreadProjection]({ threadId: continuedId });
          expect(
            fork.visibleTurnItems.map(({ item, visibility, sourceThreadId }) => ({
              runId: item.runId,
              visibility,
              sourceThreadId,
            })),
          ).toEqual(
            Array.from({ length: 2 }, () => ({
              runId: selected.id,
              visibility: "inherited",
              sourceThreadId: DEMO_THREAD_ID,
            })),
          );
          expect(fork.runs).toEqual([]);
          expect(welcome.visibleTurnItems.some(({ item }) => item.runId === nextRun.id)).toBe(true);

          const freshId = ThreadId.make("test-new");
          const launch = {
            commandId: CommandId.make("new"),
            threadId: freshId,
            projectId: DEMO_PROJECT_ID,
            title: "A new branch",
            modelSelection: DEMO_MODEL,
            runtimeMode: "approval-required",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            initialMessage: {
              messageId: MessageId.make("first-question"),
              text: "What does that sentence mean?",
              attachments: [],
            },
          } as const;
          const fresh = yield* client[METHODS.launchThread](launch);
          expect(yield* client[METHODS.launchThread](launch)).toEqual(fresh);
          expect(fresh.projection.visibleTurnItems).toHaveLength(1);
          expect(fresh.projection.visibleTurnItems[0]).toMatchObject({
            visibility: "local",
            sourceThreadId: freshId,
            item: { type: "user_message", text: launch.initialMessage.text },
          });
          expect(fresh.projection.runs).toHaveLength(1);

          const reset = yield* connect(createDemoEnvironment());
          const afterReload = yield* reset.session.client[METHODS.getThreadTitles]({
            threadIds: [continuedId, freshId],
          });
          expect(afterReload).toEqual({});
          yield* TestClock.adjust("350 millis");
        }),
      ),
  );

  it.effect("fans out the same committed turn and its simulated reply to every subscriber", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const {
          session: { client },
        } = yield* connect(createDemoEnvironment());
        const request = { threadId: DEMO_THREAD_ID };
        const first = yield* Stream.toQueue(client[METHODS.subscribeThread](request), {
          capacity: "unbounded",
        });
        const second = yield* Stream.toQueue(client[METHODS.subscribeThread](request), {
          capacity: "unbounded",
        });
        const shell = yield* Stream.toQueue(client[METHODS.subscribeShell]({}), {
          capacity: "unbounded",
        });
        for (const queue of [first, second]) {
          expect(yield* Queue.take(queue)).toMatchObject({ kind: "snapshot" });
          expect(yield* Queue.take(queue)).toEqual({ kind: "synchronized" });
        }
        expect(yield* Queue.take(shell)).toMatchObject({ kind: "snapshot" });
        expect(yield* Queue.take(shell)).toEqual({ kind: "synchronized" });
        const command = {
          type: "message.dispatch",
          commandId: CommandId.make("send"),
          messageId: MessageId.make("follow-up"),
          createdBy: "user",
          creationSource: "web",
          threadId: request.threadId,
          text: "What should I do next?",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
        } as const;
        yield* client[METHODS.dispatchCommand](command);
        const running = yield* Queue.take(first);
        expect(yield* Queue.take(second)).toEqual(running);
        expect(yield* Queue.take(shell)).toMatchObject({
          kind: "thread.updated",
          thread: { status: "running" },
        });

        yield* TestClock.adjust("350 millis");
        const completed = yield* Queue.take(first);
        expect(yield* Queue.take(second)).toEqual(completed);
        expect(yield* Queue.take(shell)).toMatchObject({
          kind: "thread.updated",
          thread: { status: "completed" },
        });
        expect(
          completed.kind === "snapshot" && completed.projection.turnItems.at(-1),
        ).toMatchObject({
          type: "assistant_message",
          text: expect.stringContaining("This is a simulated demo reply."),
        });
      }),
    ),
  );
});
