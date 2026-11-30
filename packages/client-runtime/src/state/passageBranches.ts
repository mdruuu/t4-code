import {
  type EnvironmentId,
  type OrchestrationV2ThreadShell,
  type ProjectEntry,
  ProjectReadFileError,
  ThreadId,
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
  ensureT4FolderIgnored,
  PassageAnchor,
  passageNoteThreadSegment,
  type PassageSelection,
} from "./passageNotes.ts";
import type { ThreadStructureVisibleTurnItem } from "./models.ts";
import type { ThreadRelationshipGraph } from "./threadRelationships.ts";
import { canForkProjectedAssistantItem } from "./threadWorkflows.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentQueryAtomFamily,
  createEnvironmentRpcCommand,
} from "./runtime.ts";

// A branch is an ordinary thread; its link lives in the project folder beside notes. Each thread's
// `.t4/branches/<thread>/` holds its immutable `origin.json` and a `children/<child>.json` pointer
// per branch. The origin is written before the thread exists and the pointer after, so a branch
// whose pointer failed still names its source, and rewriting the pointer repairs the link.
const PASSAGE_BRANCH_KIND = "t4.passage-branch";
const PASSAGE_BRANCH_LINK_KIND = "t4.passage-branch-link";
const READ_CONCURRENCY = 8;

function branchFolder(threadId: string): string {
  return `.t4/branches/${passageNoteThreadSegment(threadId)}`;
}

function passageBranchOriginPath(childThreadId: string): string {
  return `${branchFolder(childThreadId)}/origin.json`;
}

function childrenFolder(parentThreadId: string): string {
  return `${branchFolder(parentThreadId)}/children`;
}

function passageBranchLinkPath(parentThreadId: string, childThreadId: string): string {
  return `${childrenFolder(parentThreadId)}/${passageNoteThreadSegment(childThreadId)}.json`;
}

export const PassageBranchMode = Schema.Literals(["continue", "new"]);
export type PassageBranchMode = typeof PassageBranchMode.Type;

const PassageBranchRecord = Schema.Struct({
  kind: Schema.Literal(PASSAGE_BRANCH_KIND),
  version: Schema.Literal(1),
  mode: PassageBranchMode,
  environmentId: Schema.String,
  /** The thread the passage was selected in, which can differ from the run's owner. */
  parentThreadId: Schema.String.check(Schema.isNonEmpty()),
  childThreadId: Schema.String.check(Schema.isNonEmpty()),
  anchor: PassageAnchor,
  /** The native fork point of a `continue` branch: the run that produced the passage. */
  forkedFrom: Schema.NullOr(
    Schema.Struct({
      threadId: Schema.String.check(Schema.isNonEmpty()),
      runId: Schema.String.check(Schema.isNonEmpty()),
    }),
  ),
  createdAt: Schema.String,
}).check(
  Schema.makeFilter(
    (record) =>
      (record.mode === "continue") === (record.forkedFrom !== null) &&
      record.parentThreadId !== record.childThreadId,
  ),
);
export type PassageBranch = typeof PassageBranchRecord.Type;
const decodePassageBranch = Schema.decodeUnknownOption(Schema.fromJsonString(PassageBranchRecord));

function encodeFile(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export interface PassageBranchFile {
  readonly relativePath: string;
  readonly contents: string;
}

/** The record for a branch about to be created; the same input always writes the same files. */
export function passageBranchRecord(input: {
  readonly environmentId: EnvironmentId;
  readonly parentThreadId: string;
  readonly childThreadId: string;
  readonly mode: PassageBranchMode;
  readonly passage: PassageSelection;
  readonly forkedFrom: PassageBranch["forkedFrom"];
  readonly now: DateTime.DateTime;
}): PassageBranch {
  return {
    kind: PASSAGE_BRANCH_KIND,
    version: 1,
    mode: input.mode,
    environmentId: input.environmentId,
    parentThreadId: input.parentThreadId,
    childThreadId: input.childThreadId,
    anchor: {
      messageId: input.passage.messageId,
      quote: input.passage.text,
      start: input.passage.start,
      end: input.passage.end,
      prefix: input.passage.prefix,
      suffix: input.passage.suffix,
    },
    forkedFrom: input.mode === "continue" ? input.forkedFrom : null,
    createdAt: DateTime.formatIso(input.now),
  };
}

export function passageBranchOriginWrite(branch: PassageBranch): PassageBranchFile {
  return {
    relativePath: passageBranchOriginPath(branch.childThreadId),
    contents: encodeFile(branch),
  };
}

/** The parent's pointer; it names both threads so the folder reads on its own. */
export function passageBranchLinkWrite(branch: PassageBranch): PassageBranchFile {
  return {
    relativePath: passageBranchLinkPath(branch.parentThreadId, branch.childThreadId),
    contents: encodeFile({
      kind: PASSAGE_BRANCH_LINK_KIND,
      version: 1,
      parentThreadId: branch.parentThreadId,
      childThreadId: branch.childThreadId,
      origin: passageBranchOriginPath(branch.childThreadId),
    }),
  };
}

/** A stored origin, only when it is valid and belongs where it was found. */
function readPassageBranchFile(
  file: { readonly contents: string; readonly truncated?: boolean | undefined },
  expected: { readonly childThreadId: string; readonly parentThreadId?: string },
): PassageBranch | null {
  if (file.truncated) return null;
  const branch = Option.getOrNull(decodePassageBranch(file.contents));
  if (branch === null || branch.childThreadId !== expected.childThreadId) return null;
  if (expected.parentThreadId !== undefined && branch.parentThreadId !== expected.parentThreadId) {
    return null;
  }
  return branch;
}

/** Child folder names from a parent's `children` listing. */
function passageBranchChildSegments(entries: ReadonlyArray<ProjectEntry>): ReadonlyArray<string> {
  return entries
    .filter((entry) => entry.kind === "file" && entry.path.endsWith(".json"))
    .map((entry) => (entry.path.split("/").at(-1) ?? "").slice(0, -".json".length))
    .filter((segment) => /^(?:[A-Za-z0-9_-]|%[0-9A-F]{2})+$/.test(segment))
    .sort();
}

function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/**
 * Why Continue cannot fork at a passage's response, or null when it can: the response must be in
 * the loaded timeline, its run finished, and its session able to fork natively or hand off.
 */
export function passageBranchContinueBlock(
  item: ThreadStructureVisibleTurnItem | null,
  capabilities: Parameters<typeof canForkProjectedAssistantItem>[0]["capabilities"],
): "unloaded" | "unfinished" | "unsupported" | null {
  if (item === null || item.item.type !== "assistant_message") return "unloaded";
  if (item.item.status !== "completed" || item.item.runId === null) return "unfinished";
  return canForkProjectedAssistantItem({ projectedItem: item, capabilities })
    ? null
    : "unsupported";
}

export interface PassageBranchTarget {
  /** The project's own folder, as for notes; a thread and its branches share one project. */
  readonly cwd: string;
  readonly threadId: string;
}

/** The valid branches whose pointer sits in a thread's `children` folder, oldest first. */
export const readPassageBranchChildren = Effect.fn("PassageBranches.children")(function* (
  target: PassageBranchTarget,
) {
  const folder = childrenFolder(target.threadId);
  const listing = yield* request(WS_METHODS.projectsListEntries, {
    cwd: target.cwd,
    directoryPath: folder,
  }).pipe(
    // Listing a missing folder fails; an absent path is a thread without branches.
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
  if (listing === null) return { branches: [] as ReadonlyArray<PassageBranch> };
  if (listing.truncated) {
    return yield* new ProjectReadFileError({
      cwd: target.cwd,
      relativePath: folder,
      failure: "operation_failed",
      cause: new Error("The server returned an incomplete branch listing."),
    });
  }
  const children = passageBranchChildSegments(listing.entries).flatMap((segment) => {
    const childThreadId = decodeSegment(segment);
    return childThreadId === null || passageNoteThreadSegment(childThreadId) !== segment
      ? []
      : [childThreadId];
  });
  const branches = yield* Effect.forEach(
    children,
    (childThreadId) =>
      request(WS_METHODS.projectsReadFile, {
        cwd: target.cwd,
        relativePath: passageBranchOriginPath(childThreadId),
        allowMissing: true,
      }).pipe(
        Effect.map((file) =>
          file.exists === false
            ? null
            : readPassageBranchFile(file, { childThreadId, parentThreadId: target.threadId }),
        ),
      ),
    { concurrency: READ_CONCURRENCY },
  );
  return {
    branches: branches
      .filter((branch): branch is PassageBranch => branch !== null)
      .sort(
        (left, right) =>
          left.createdAt.localeCompare(right.createdAt) ||
          left.childThreadId.localeCompare(right.childThreadId),
      ),
  };
});

/** A thread's own origin, and whether its source thread's pointer to it exists. */
export const readPassageBranchOrigin = Effect.fn("PassageBranches.origin")(function* (
  target: PassageBranchTarget,
) {
  const file = yield* request(WS_METHODS.projectsReadFile, {
    cwd: target.cwd,
    relativePath: passageBranchOriginPath(target.threadId),
    allowMissing: true,
  });
  const branch =
    file.exists === false ? null : readPassageBranchFile(file, { childThreadId: target.threadId });
  // A file that exists but does not validate is shown as unreadable, never followed.
  if (branch === null) return { branch: null, linked: false, invalid: file.exists !== false };
  const link = yield* request(WS_METHODS.projectsReadFile, {
    cwd: target.cwd,
    relativePath: passageBranchLinkPath(branch.parentThreadId, branch.childThreadId),
    allowMissing: true,
  });
  return { branch, linked: link.exists !== false, invalid: false };
});

/** How far a branch path is walked before it is shown as cut off, whatever the files claim. */
export const PASSAGE_BRANCH_PATH_LIMIT = 24;

export type PassageAncestorStep =
  | { readonly kind: "pending" }
  | { readonly kind: "unreadable"; readonly error: string }
  | { readonly kind: "invalid" }
  | { readonly kind: "cycle" }
  | { readonly kind: "limit" }
  | { readonly kind: "root" }
  | { readonly kind: "branch"; readonly parentThreadId: string; readonly branch: PassageBranch }
  | { readonly kind: "native"; readonly parentThreadId: string };

/**
 * One step up a branch path. A passage origin wins over native lineage: a Continue branch's native
 * parent is the run's owner, not the thread the passage was read in. Without an origin the native
 * parent continues the path. `visited` holds the threads below this one, nearest first.
 */
export function passageAncestorStep(input: {
  readonly threadId: string;
  readonly visited: ReadonlyArray<string>;
  readonly origin: {
    readonly data: { readonly branch: PassageBranch | null; readonly invalid?: boolean } | null;
    readonly error: string | null;
  };
  readonly nativeParentThreadId: string | null;
}): PassageAncestorStep {
  if (input.visited.length >= PASSAGE_BRANCH_PATH_LIMIT) return { kind: "limit" };
  if (input.origin.error !== null) return { kind: "unreadable", error: input.origin.error };
  if (input.origin.data === null) return { kind: "pending" };
  const seen = (threadId: string) =>
    threadId === input.threadId || input.visited.includes(threadId);
  const branch = input.origin.data.branch;
  if (branch !== null) {
    return seen(branch.parentThreadId)
      ? { kind: "cycle" }
      : { kind: "branch", parentThreadId: branch.parentThreadId, branch };
  }
  if (input.origin.data.invalid === true) return { kind: "invalid" };
  if (input.nativeParentThreadId === null) return { kind: "root" };
  return seen(input.nativeParentThreadId)
    ? { kind: "cycle" }
    : { kind: "native", parentThreadId: input.nativeParentThreadId };
}

/** Whether two branches start from the same passage: one response, overlapping selections. */
function samePassage(left: PassageBranch, right: PassageBranch): boolean {
  if (left.anchor.messageId !== right.anchor.messageId) return false;
  return (
    left.anchor.quote === right.anchor.quote ||
    (left.anchor.start < right.anchor.end && right.anchor.start < left.anchor.end)
  );
}

/**
 * The branches of `branch`'s source passage, oldest first, with `branch` among them even when the
 * source's pointer to it is missing.
 */
export function passageBranchSiblings(
  children: ReadonlyArray<PassageBranch>,
  branch: PassageBranch,
): { readonly siblings: ReadonlyArray<PassageBranch>; readonly index: number } {
  const siblings = children.filter(
    (child) => child.childThreadId !== branch.childThreadId && samePassage(child, branch),
  );
  const ordered = [...siblings, branch].sort(
    (left, right) =>
      left.createdAt.localeCompare(right.createdAt) ||
      left.childThreadId.localeCompare(right.childThreadId),
  );
  return { siblings: ordered, index: ordered.indexOf(branch) };
}

/** A thread's native parent as its relationship graph reads it. */
export function nativeParentThreadId(
  thread: Pick<OrchestrationV2ThreadShell, "forkedFrom" | "lineage"> | null,
): ThreadId | null {
  if (thread === null) return null;
  return thread.forkedFrom?.type === "run"
    ? thread.forkedFrom.threadId
    : thread.lineage.parentThreadId;
}

export interface PassageRelationshipOverlay {
  readonly graph: ThreadRelationshipGraph;
  /** The passage link behind a row: this thread's source, or a branch started here. */
  readonly passages: ReadonlyMap<
    ThreadId,
    { readonly role: "source" | "branch"; readonly branch: PassageBranch }
  >;
  /** Native parents that only own the forked run; the passage source is this thread's parent. */
  readonly forkSources: ReadonlySet<ThreadId>;
}

/**
 * Adds passage links to a thread's native relationship graph as client-only edges. A link native
 * lineage already has (a Continue from this thread's own run) is not repeated; it only gains its
 * passage. Shells come from the caller in the same precedence as the native graph's.
 */
export function overlayPassageBranchRelationships(input: {
  readonly graph: ThreadRelationshipGraph;
  readonly threadId: ThreadId;
  readonly origin: PassageBranch | null;
  readonly children: ReadonlyArray<PassageBranch>;
  readonly shells: ReadonlyArray<OrchestrationV2ThreadShell>;
}): PassageRelationshipOverlay {
  const nodes = new Map(input.graph.nodes);
  const edges = [...input.graph.edges];
  const passages = new Map<
    ThreadId,
    { readonly role: "source" | "branch"; readonly branch: PassageBranch }
  >();
  const forkSources = new Set<ThreadId>();
  const shellOf = (threadId: ThreadId) =>
    nodes.get(threadId)?.thread ?? input.shells.find((shell) => shell.id === threadId) ?? null;
  const ensureNode = (threadId: ThreadId) => {
    const existing = nodes.get(threadId);
    if (existing?.thread) return;
    const thread = input.shells.find((shell) => shell.id === threadId) ?? null;
    nodes.set(threadId, { threadId, thread, missing: thread === null });
  };
  const statusOf = (threadId: ThreadId) => {
    const thread = shellOf(threadId);
    return thread?.activityRunStatus ?? thread?.status ?? null;
  };
  const hasEdge = (source: ThreadId, target: ThreadId) =>
    edges.some(
      (edge) =>
        edge.kind !== "transfer" &&
        edge.sourceThreadId === source &&
        edge.targetThreadId === target,
    );

  if (input.origin !== null) {
    const parent = ThreadId.make(input.origin.parentThreadId);
    passages.set(parent, { role: "source", branch: input.origin });
    for (const edge of edges) {
      if (
        edge.kind !== "transfer" &&
        edge.targetThreadId === input.threadId &&
        edge.sourceThreadId !== parent
      ) {
        forkSources.add(edge.sourceThreadId);
      }
    }
    if (!hasEdge(parent, input.threadId)) {
      ensureNode(parent);
      // Listed first so the source is this thread's row for the parent, ahead of the run owner.
      edges.unshift({
        sourceThreadId: parent,
        targetThreadId: input.threadId,
        kind: "fork",
        status: statusOf(input.threadId),
      });
    }
  }
  for (const branch of input.children) {
    const child = ThreadId.make(branch.childThreadId);
    if (child === input.threadId || passages.has(child)) continue;
    passages.set(child, { role: "branch", branch });
    if (hasEdge(input.threadId, child)) continue;
    ensureNode(child);
    edges.push({
      sourceThreadId: input.threadId,
      targetThreadId: child,
      kind: "fork",
      status: statusOf(child),
    });
  }
  return { graph: { nodes, edges }, passages, forkSources };
}

export interface PassageBranchWriteInput extends PassageBranchFile {
  readonly cwd: string;
  readonly parentThreadId: string;
  readonly childThreadId: string;
}

/** Branch links of a project's threads, read from and written to its folder. */
export function createPassageBranchAtoms<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const children = createEnvironmentQueryAtomFamily(runtime, {
    label: "environment-data:passage-branches:children",
    staleTimeMs: 15_000,
    idleTtlMs: 5 * 60_000,
    execute: (target: PassageBranchTarget) => readPassageBranchChildren(target),
  });
  const origin = createEnvironmentQueryAtomFamily(runtime, {
    label: "environment-data:passage-branches:origin",
    staleTimeMs: 15_000,
    idleTtlMs: 5 * 60_000,
    execute: (target: PassageBranchTarget) => readPassageBranchOrigin(target),
  });
  const write = createEnvironmentRpcCommand<
    R,
    ER,
    typeof WS_METHODS.projectsWriteFile,
    PassageBranchWriteInput
  >(runtime, {
    label: "environment-data:passage-branches:write",
    tag: WS_METHODS.projectsWriteFile,
    scheduler: createAtomCommandScheduler(),
    concurrency: {
      mode: "serial",
      key: ({
        environmentId,
        input,
      }: {
        readonly environmentId: EnvironmentId;
        readonly input: { readonly cwd: string };
      }) => JSON.stringify([environmentId, input.cwd]),
    },
    execute: Effect.fn("PassageBranches.write")(function* (input: PassageBranchWriteInput) {
      yield* ensureT4FolderIgnored(input.cwd);
      return yield* requestGuarded(WS_METHODS.projectsWriteFile, {
        cwd: input.cwd,
        relativePath: input.relativePath,
        contents: input.contents,
      });
    }),
    onSettled: ({ environmentId, input }, registry) =>
      Effect.sync(() => {
        registry.refresh(
          children({ environmentId, input: { cwd: input.cwd, threadId: input.parentThreadId } }),
        );
        registry.refresh(
          origin({ environmentId, input: { cwd: input.cwd, threadId: input.childThreadId } }),
        );
      }),
  });
  return { children, origin, write };
}
