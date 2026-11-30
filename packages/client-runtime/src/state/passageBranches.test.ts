import { describe, expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  MessageId,
  ProjectListEntriesError,
  ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { AVAILABLE_CONNECTION_STATE, BearerConnectionTarget } from "../connection/model.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import type { RpcSession } from "../rpc/session.ts";
import {
  overlayPassageBranchRelationships,
  PASSAGE_BRANCH_PATH_LIMIT,
  passageAncestorStep,
  passageBranchContinueBlock,
  passageBranchLinkWrite,
  passageBranchOriginWrite,
  passageBranchRecord,
  passageBranchSiblings,
  readPassageBranchChildren,
  readPassageBranchOrigin,
  type PassageBranchMode,
} from "./passageBranches.ts";
import {
  deriveThreadRelationshipGraph,
  immediateThreadRelationships,
  isParentThreadRelationship,
} from "./threadRelationships.ts";

const environmentId = EnvironmentId.make("environment-1");
const CWD = "/repo";
const now = DateTime.makeUnsafe("2026-11-29T10:00:00.000Z");
const passage = {
  messageId: MessageId.make("message-1"),
  text: "the cache is keyed by tenant",
  start: 12,
  end: 40,
  prefix: "We found that ",
  suffix: ", not by user.",
};

/** The project folder as the stock `projects.*` file methods see it. */
function makeProject() {
  const files = new Map<string, string>();
  const client = {
    [WS_METHODS.projectsListEntries]: (input: { cwd: string; directoryPath: string }) => {
      const prefix = `${input.directoryPath}/`;
      const names = new Set<string>();
      for (const path of files.keys()) {
        if (path.startsWith(prefix)) names.add(path.slice(prefix.length).split("/")[0]!);
      }
      if (names.size === 0) {
        return Effect.fail(
          new ProjectListEntriesError({ cwd: input.cwd, failure: "directory_list_failed" }),
        );
      }
      return Effect.succeed({
        entries: [...names].map((name) => ({
          path: `${prefix}${name}`,
          kind: files.has(`${prefix}${name}`) ? ("file" as const) : ("directory" as const),
        })),
        truncated: false,
      });
    },
    [WS_METHODS.projectsReadFile]: (input: { relativePath: string }) => {
      const contents = files.get(input.relativePath);
      const isFolder = [...files.keys()].some((path) => path.startsWith(`${input.relativePath}/`));
      return Effect.succeed(
        contents === undefined && !isFolder
          ? {
              relativePath: input.relativePath,
              byteLength: 0,
              contents: "",
              truncated: false,
              exists: false,
            }
          : {
              relativePath: input.relativePath,
              byteLength: contents?.length ?? 0,
              contents: contents ?? "",
              truncated: false,
            },
      );
    },
  };
  const supervisor = Effect.gen(function* () {
    return EnvironmentSupervisor.EnvironmentSupervisor.of({
      target: new BearerConnectionTarget({ environmentId, label: "Test", connectionId: "test" }),
      session: yield* SubscriptionRef.make(Option.some({ client } as unknown as RpcSession)),
      state: yield* SubscriptionRef.make({
        ...AVAILABLE_CONNECTION_STATE,
        phase: "connected" as const,
      }),
    } as EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
  });
  const run = <A, E>(
    effect: Effect.Effect<A, E, EnvironmentSupervisor.EnvironmentSupervisor>,
  ): Effect.Effect<A, E> =>
    Effect.flatMap(supervisor, (service) =>
      Effect.provideService(effect, EnvironmentSupervisor.EnvironmentSupervisor, service),
    );
  const put = (file: { readonly relativePath: string; readonly contents: string }) =>
    files.set(file.relativePath, file.contents);
  return { files, run, put };
}

function branch(
  parent: string,
  child: string,
  mode: PassageBranchMode = "new",
  forkedFrom: { threadId: string; runId: string } | null = null,
) {
  return passageBranchRecord({
    environmentId,
    parentThreadId: ThreadId.make(parent),
    childThreadId: ThreadId.make(child),
    mode,
    passage,
    forkedFrom,
    now,
  });
}

describe("passage branch links", () => {
  it.effect("finds a branch from its source and the source from the branch after a reload", () =>
    Effect.gen(function* () {
      const project = makeProject();
      // The viewed thread is the parent, while Continue forks the run's owner, which differs here.
      const record = branch("mcp:viewed", "child-1", "continue", {
        threadId: "grandparent",
        runId: "run-1",
      });
      project.put(passageBranchOriginWrite(record));
      project.put(passageBranchLinkWrite(record));
      expect([...project.files.keys()]).toEqual([
        ".t4/branches/child-1/origin.json",
        ".t4/branches/mcp%3Aviewed/children/child-1.json",
      ]);
      expect(JSON.parse(project.files.get(".t4/branches/child-1/origin.json")!)).toMatchObject({
        kind: "t4.passage-branch",
        mode: "continue",
        parentThreadId: "mcp:viewed",
        childThreadId: "child-1",
        anchor: { messageId: "message-1", quote: passage.text, start: 12, end: 40 },
        forkedFrom: { threadId: "grandparent", runId: "run-1" },
      });

      const children = yield* project.run(
        readPassageBranchChildren({ cwd: CWD, threadId: "mcp:viewed" }),
      );
      expect(children.branches).toEqual([record]);
      const origin = yield* project.run(readPassageBranchOrigin({ cwd: CWD, threadId: "child-1" }));
      expect(origin).toEqual({ branch: record, linked: true, invalid: false });
      // The run's owner is not the passage's source, so it lists no branch.
      expect(
        (yield* project.run(readPassageBranchChildren({ cwd: CWD, threadId: "grandparent" })))
          .branches,
      ).toEqual([]);
    }),
  );

  it.effect("a branch whose pointer was never written still names its source as unlinked", () =>
    Effect.gen(function* () {
      const project = makeProject();
      const record = branch("parent", "child-1");
      project.put(passageBranchOriginWrite(record));
      expect(
        (yield* project.run(readPassageBranchChildren({ cwd: CWD, threadId: "parent" }))).branches,
      ).toEqual([]);
      expect(
        yield* project.run(readPassageBranchOrigin({ cwd: CWD, threadId: "child-1" })),
      ).toEqual({ branch: record, linked: false, invalid: false });
      // Repairing writes the same pointer again; repeating it changes nothing.
      project.put(passageBranchLinkWrite(record));
      const once = new Map(project.files);
      project.put(passageBranchLinkWrite(record));
      expect(project.files).toEqual(once);
      expect(
        (yield* project.run(readPassageBranchChildren({ cwd: CWD, threadId: "parent" }))).branches,
      ).toEqual([record]);
    }),
  );

  it.effect("nests: a branch of a branch is listed under the branch, not the root", () =>
    Effect.gen(function* () {
      const project = makeProject();
      const first = branch("root", "child");
      const second = branch("child", "grandchild");
      for (const record of [first, second]) {
        project.put(passageBranchOriginWrite(record));
        project.put(passageBranchLinkWrite(record));
      }
      const list = (threadId: string) =>
        project.run(readPassageBranchChildren({ cwd: CWD, threadId }));
      expect((yield* list("root")).branches.map((b) => b.childThreadId)).toEqual(["child"]);
      expect((yield* list("child")).branches.map((b) => b.childThreadId)).toEqual(["grandchild"]);
      expect(
        (yield* project.run(readPassageBranchOrigin({ cwd: CWD, threadId: "child" }))).branch,
      ).toEqual(first);
    }),
  );

  it.effect("skips dangling, foreign and malformed records instead of linking them", () =>
    Effect.gen(function* () {
      const project = makeProject();
      const good = branch("parent", "good");
      project.put(passageBranchOriginWrite(good));
      project.put(passageBranchLinkWrite(good));
      // A pointer whose origin is missing, e.g. a creation that never got further.
      project.put(passageBranchLinkWrite(branch("parent", "dangling")));
      // An origin that claims another parent cannot be listed under this one.
      const foreign = branch("elsewhere", "foreign");
      project.put(passageBranchOriginWrite(foreign));
      project.put({ ...passageBranchLinkWrite(branch("parent", "foreign")) });
      project.files.set(".t4/branches/broken/origin.json", "{not json");
      project.put(passageBranchLinkWrite(branch("parent", "broken")));
      // A continue record without its fork point is invalid.
      project.files.set(
        ".t4/branches/nofork/origin.json",
        JSON.stringify({ ...branch("parent", "nofork"), mode: "continue" }),
      );
      project.put(passageBranchLinkWrite(branch("parent", "nofork")));

      expect(
        (yield* project.run(readPassageBranchChildren({ cwd: CWD, threadId: "parent" }))).branches,
      ).toEqual([good]);
      for (const threadId of ["broken", "nofork", "missing"]) {
        expect(yield* project.run(readPassageBranchOrigin({ cwd: CWD, threadId }))).toEqual({
          branch: null,
          linked: false,
          // A path above an unreadable origin is shown as cut off, not as a root.
          invalid: threadId !== "missing",
        });
      }
    }),
  );
});

describe("Continue from a passage", () => {
  const item = (status: string, runId: string | null = "run-1", type = "assistant_message") =>
    ({ sourceThreadId: "owner", item: { type, status, runId } }) as never;
  const capabilities = (input: { nativeFork?: boolean; handoff?: boolean }) =>
    ({
      threads: {
        canForkThread: input.nativeFork ?? false,
        canForkFromTurn: input.nativeFork ?? false,
      },
      identity: { nativeThreadIds: input.nativeFork ? "strong" : "none" },
      context: { supportsFullThreadHandoff: input.handoff ?? false },
    }) as never;

  it.each([
    ["no loaded response (sent message, unloaded history)", null, undefined, "unloaded"],
    ["a response of another kind", item("completed", "run-1", "reasoning"), undefined, "unloaded"],
    ["a response still running", item("running"), capabilities({ handoff: true }), "unfinished"],
    ["an interrupted response", item("interrupted"), capabilities({ handoff: true }), "unfinished"],
    ["a response without a run", item("completed", null), undefined, "unfinished"],
    [
      "a provider that can neither fork nor hand off",
      item("completed"),
      capabilities({}),
      "unsupported",
    ],
    ["a provider with native fork", item("completed"), capabilities({ nativeFork: true }), null],
    [
      "a provider with a bounded handoff (stock ACP)",
      item("completed"),
      capabilities({ handoff: true }),
      null,
    ],
    ["an inherited row whose session record is gone", item("completed"), undefined, null],
  ] as const)("%s", (_name, projected, caps, expected) => {
    expect(passageBranchContinueBlock(projected, caps)).toBe(expected);
  });
});

describe("branch paths and siblings", () => {
  const origin = (
    data: { branch: ReturnType<typeof branch> | null; invalid?: boolean } | null,
  ) => ({
    data,
    error: null,
  });

  it("walks origins before native lineage and stops visibly on cycles, bad files and depth", () => {
    const step = (
      input: Partial<Parameters<typeof passageAncestorStep>[0]> &
        Pick<Parameters<typeof passageAncestorStep>[0], "origin">,
    ) => passageAncestorStep({ threadId: "c", visited: [], nativeParentThreadId: null, ...input });
    const continued = branch("viewed", "c", "continue", { threadId: "owner", runId: "r" });
    // The viewed parent, not the run owner native lineage names.
    expect(step({ origin: origin({ branch: continued }), nativeParentThreadId: "owner" })).toEqual({
      kind: "branch",
      parentThreadId: "viewed",
      branch: continued,
    });
    expect(step({ origin: origin({ branch: null }), nativeParentThreadId: "p" })).toEqual({
      kind: "native",
      parentThreadId: "p",
    });
    expect(step({ origin: origin({ branch: null }) })).toEqual({ kind: "root" });
    expect(step({ origin: origin(null) })).toEqual({ kind: "pending" });
    expect(step({ origin: { data: null, error: "denied" } })).toEqual({
      kind: "unreadable",
      error: "denied",
    });
    expect(
      step({ origin: origin({ branch: null, invalid: true }), nativeParentThreadId: "p" }),
    ).toEqual({
      kind: "invalid",
    });
    expect(
      step({ threadId: "b", visited: ["c"], origin: origin({ branch: branch("c", "b") }) }),
    ).toEqual({ kind: "cycle" });
    expect(step({ origin: origin({ branch: null }), nativeParentThreadId: "c" })).toEqual({
      kind: "cycle",
    });
    expect(
      step({
        visited: Array.from({ length: PASSAGE_BRANCH_PATH_LIMIT }, (_, index) => `t${index}`),
        origin: origin({ branch: continued }),
      }),
    ).toEqual({ kind: "limit" });
  });

  it("orders branches of the same passage and keeps a branch the source does not list yet", () => {
    const at = (child: string, minute: number, anchor: Partial<typeof passage> = {}) => ({
      ...passageBranchRecord({
        environmentId,
        parentThreadId: ThreadId.make("p"),
        childThreadId: ThreadId.make(child),
        mode: "new",
        passage: { ...passage, ...anchor },
        forkedFrom: null,
        now: DateTime.makeUnsafe(`2026-11-29T10:0${minute}:00.000Z`),
      }),
    });
    const first = at("first", 1);
    const overlapping = at("overlap", 2, { text: "keyed by tenant", start: 25, end: 40 });
    const elsewhere = at("elsewhere", 3, { text: "not by user", start: 42, end: 53 });
    const otherAnswer = at("other", 4, { messageId: MessageId.make("message-2") });
    const unlisted = at("unlisted", 5);
    expect(
      passageBranchSiblings([first, overlapping, elsewhere, otherAnswer], unlisted).siblings.map(
        (sibling) => sibling.childThreadId,
      ),
    ).toEqual(["first", "overlap", "unlisted"]);
    expect(passageBranchSiblings([first, overlapping], overlapping).index).toBe(1);
  });

  it("adds passage links to the native graph without repeating or contradicting lineage", () => {
    const shell = (id: string, extra: object = {}) =>
      ({
        id: ThreadId.make(id),
        title: id,
        status: "idle",
        activityRunStatus: null,
        forkedFrom: null,
        lineage: { parentThreadId: null, relationshipToParent: null, sideChat: false },
        ...extra,
      }) as never;
    const nativeFork = (id: string, owner: string) =>
      shell(id, {
        forkedFrom: { type: "run", threadId: ThreadId.make(owner), runId: "r" },
        lineage: {
          parentThreadId: ThreadId.make(owner),
          relationshipToParent: "fork",
          sideChat: false,
        },
      });
    // Viewed `viewed` (itself a fork of `owner`) and continued from an answer it inherited.
    const current = nativeFork("current", "owner");
    const graph = deriveThreadRelationshipGraph({
      threads: [current, shell("owner"), nativeFork("native-child", "current")],
      projection: null,
    });
    const overlay = overlayPassageBranchRelationships({
      graph,
      threadId: ThreadId.make("current"),
      origin: branch("viewed", "current", "continue", { threadId: "owner", runId: "r" }),
      children: [
        branch("current", "native-child", "continue", { threadId: "current", runId: "r2" }),
        branch("current", "new-child"),
      ],
      shells: [shell("viewed"), shell("new-child", { status: "running" })],
    });
    const rows = immediateThreadRelationships(overlay.graph, ThreadId.make("current"));
    expect(rows.map((row) => row.threadId)).toEqual([
      "viewed",
      "owner",
      "native-child",
      "new-child",
    ]);
    expect(
      rows
        .filter((row) => isParentThreadRelationship(row.edge, ThreadId.make("current")))
        .map((row) => row.threadId),
    ).toEqual(["viewed", "owner"]);
    expect([...overlay.forkSources]).toEqual(["owner"]);
    expect(overlay.passages.get(ThreadId.make("viewed"))?.role).toBe("source");
    expect(overlay.passages.get(ThreadId.make("native-child"))?.role).toBe("branch");
    expect(rows.find((row) => row.threadId === "new-child")?.edge.status).toBe("running");
    expect(
      overlay.graph.edges.filter((edge) => edge.targetThreadId === "native-child"),
    ).toHaveLength(1);
  });
});
