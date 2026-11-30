import {
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type ChatAttachment,
  type ModelSelection,
  type OrchestrationProjectShell,
  type OrchestrationV2AppThread,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import {
  passageBranchLinkWrite,
  passageBranchOriginWrite,
  passageBranchRecord,
} from "@t3tools/client-runtime/state/passage-branches";
import { passageNoteWrite } from "@t3tools/client-runtime/state/passage-notes";
import { passageOutlineEntries } from "@t3tools/client-runtime/state/passage-outline";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import * as DateTime from "effect/DateTime";

export const DEMO_ENVIRONMENT_ID = EnvironmentId.make("t4-demo");
export const DEMO_THREAD_ID = ThreadId.make("demo-welcome");
export const DEMO_PROJECT_ID = ProjectId.make("demo-reading-room");
export const DEMO_WORKSPACE = "/demo/reading-room";
export const DEMO_DRIVER = "codex";
export const DEMO_MODEL = {
  instanceId: ProviderInstanceId.make(DEMO_DRIVER),
  model: "demo",
} satisfies ModelSelection;

function demoProject(at: DateTime.Utc): OrchestrationProjectShell {
  return {
    id: DEMO_PROJECT_ID,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- Sample project data.
    title: "Reading Room",
    workspaceRoot: DEMO_WORKSPACE,
    repositoryIdentity: null,
    defaultModelSelection: DEMO_MODEL,
    scripts: [],
    createdAt: DateTime.formatIso(at),
    updatedAt: DateTime.formatIso(at),
  };
}

export type DemoThread = Pick<OrchestrationV2ThreadProjection, "thread" | "runs" | "turnItems"> & {
  readonly inherited: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
};

export function emptyThread(input: {
  readonly id: ThreadId;
  readonly title: string;
  readonly at: DateTime.Utc;
  readonly settings?: Partial<
    Pick<
      OrchestrationV2AppThread,
      | "modelSelection"
      | "runtimeMode"
      | "interactionMode"
      | "createdBy"
      | "creationSource"
      | "branch"
    >
  >;
}): DemoThread {
  const modelSelection = input.settings?.modelSelection ?? DEMO_MODEL;
  return {
    thread: {
      id: input.id,
      projectId: DEMO_PROJECT_ID,
      title: input.title,
      providerInstanceId: modelSelection.instanceId,
      modelSelection,
      runtimeMode: "approval-required",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: { rootThreadId: input.id, parentThreadId: null, relationshipToParent: null },
      forkedFrom: null,
      createdBy: "user",
      creationSource: "web",
      createdAt: input.at,
      updatedAt: input.at,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: input.at,
      deletedAt: null,
      ...input.settings,
    },
    runs: [],
    turnItems: [],
    inherited: [],
  };
}

type DemoMessage = Extract<OrchestrationV2TurnItem, { type: "user_message" | "assistant_message" }>;

export function isDemoMessage(item: OrchestrationV2TurnItem): item is DemoMessage {
  return item.type === "user_message" || item.type === "assistant_message";
}

export function forkThread(
  source: DemoThread,
  id: ThreadId,
  title: string,
  runId: RunId | undefined,
  at: DateTime.Utc,
  options?: {
    readonly sideChat?: boolean | undefined;
    readonly settings?: Parameters<typeof emptyThread>[0]["settings"];
  },
): DemoThread {
  const target = emptyThread({
    id,
    title,
    at,
    ...(options?.settings ? { settings: options.settings } : {}),
  });
  const selected = source.runs.find((run) => run.id === runId);
  const eligibleRuns = new Set(
    source.runs
      .filter((run) => selected !== undefined && run.ordinal <= selected.ordinal)
      .map((run) => run.id),
  );
  const inherited = options?.sideChat
    ? []
    : [
        ...source.inherited,
        ...source.turnItems
          .filter((item) => item.runId !== null && eligibleRuns.has(item.runId))
          .map((item, index) => ({
            position: source.inherited.length + index,
            visibility: "inherited" as const,
            sourceThreadId: source.thread.id,
            sourceItemId: item.id,
            item,
          })),
      ];
  return {
    ...target,
    inherited,
    thread: {
      ...target.thread,
      lineage: {
        rootThreadId: source.thread.lineage.rootThreadId,
        parentThreadId: source.thread.id,
        relationshipToParent: "fork",
        ...(options?.sideChat ? { sideChat: true } : {}),
      },
      forkedFrom: runId === undefined ? null : { type: "run", runId, threadId: source.thread.id },
    },
  };
}

export function startDemoTurn(
  source: DemoThread,
  input: {
    readonly messageId: MessageId;
    readonly text: string;
    readonly at: DateTime.Utc;
    readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
    readonly modelSelection?: ModelSelection | undefined;
  },
): DemoThread {
  const ordinal = (source.runs.at(-1)?.ordinal ?? 0) + 1;
  const modelSelection = input.modelSelection ?? source.thread.modelSelection;
  const runId = RunId.make(`${source.thread.id}-run-${ordinal}`);
  const run: OrchestrationV2Run = {
    id: runId,
    threadId: source.thread.id,
    ordinal,
    providerInstanceId: modelSelection.instanceId,
    modelSelection,
    providerThreadId: null,
    userMessageId: input.messageId,
    rootNodeId: null,
    activeAttemptId: null,
    status: "running",
    requestedAt: input.at,
    startedAt: input.at,
    completedAt: null,
    checkpointId: null,
    contextHandoffId: null,
  };
  return {
    ...source,
    thread: {
      ...source.thread,
      modelSelection,
      providerInstanceId: modelSelection.instanceId,
      updatedAt: input.at,
      lastVisitedAt: input.at,
      settledAt: null,
      settledOverride: null,
    },
    runs: [...source.runs, run],
    turnItems: [
      ...source.turnItems,
      {
        ...turnItemBase(source, run, input.messageId, input.at),
        type: "user_message",
        messageId: input.messageId,
        text: input.text,
        attachments: input.attachments ?? [],
        inputIntent: "turn_start",
        createdBy: "user",
        creationSource: "web",
      },
    ],
  };
}

function turnItemBase(
  source: DemoThread,
  run: OrchestrationV2Run,
  messageId: MessageId,
  at: DateTime.Utc,
) {
  return {
    id: TurnItemId.make(messageId),
    threadId: source.thread.id,
    runId: run.id,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: source.turnItems.length,
    status: "completed" as const,
    title: null,
    startedAt: at,
    completedAt: at,
    updatedAt: at,
  };
}

export function completeDemoTurn(
  source: DemoThread,
  run: OrchestrationV2Run,
  text: string,
  at: DateTime.Utc,
): DemoThread {
  const messageId = MessageId.make(`${run.id}-assistant`);
  return {
    ...source,
    thread: { ...source.thread, updatedAt: at },
    runs: source.runs.map((current) =>
      current.id === run.id ? { ...run, status: "completed", completedAt: at } : current,
    ),
    turnItems: [
      ...source.turnItems,
      {
        ...turnItemBase(source, run, messageId, at),
        type: "assistant_message",
        messageId,
        text,
        streaming: false,
      },
    ],
  };
}

export function projectDemoThread({
  thread,
  runs,
  turnItems,
  inherited,
}: DemoThread): OrchestrationV2ThreadProjection {
  return {
    thread,
    runs,
    turnItems,
    visibleTurnItems: [
      ...inherited,
      ...turnItems.map((item, index) => ({
        position: inherited.length + index,
        visibility: "local" as const,
        sourceThreadId: thread.id,
        sourceItemId: item.id,
        item,
      })),
    ],
    attempts: [],
    nodes: [],
    subagents: [],
    providerSessions: [],
    providerThreads: [],
    providerTurns: [],
    runtimeRequests: [],
    messages: [],
    plans: [],
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
    updatedAt: thread.updatedAt,
  };
}

export function shellOf({
  thread,
  runs,
  turnItems,
  inherited,
}: DemoThread): OrchestrationV2ThreadShell {
  const latest = runs.at(-1);
  const running = runs.findLast((run) => run.status === "running");
  return {
    ...thread,
    latestRunId: latest?.id ?? null,
    latestRunRequestedAt: latest?.requestedAt ?? null,
    latestRunStartedAt: latest?.startedAt ?? null,
    latestRunCompletedAt: latest?.completedAt ?? null,
    activeRunId: running?.id ?? null,
    activityRunStatus: running ? "running" : null,
    activityRunStartedAt: running?.startedAt ?? null,
    status: running
      ? "running"
      : latest?.status === "interrupted"
        ? "interrupted"
        : latest
          ? "completed"
          : "idle",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: latest?.requestedAt ?? null,
    hasActionableProposedPlan: false,
    itemCount: turnItems.length,
    visibleItemCount: turnItems.length + inherited.length,
  };
}

const WELCOME = `## Welcome to the reading room

This conversation is sample data. Select any sentence in this answer to try a private note or start a thread from the selection.

**TOPIC:** Reading an unfamiliar codebase

**DECISION:** Start with one complete request before mapping the rest of the system.

Follow a small request through these three places:

1. **Entry point** where arguments or input are read.
2. **Boundary** where the request becomes a domain operation.
3. **Result** where the caller learns whether it worked.

> How would you explain the path to someone joining the project tomorrow?

\`\`\`ts
const request = parse(input);
const result = await run(request);
return format(result);
\`\`\`

**PREFERENCE:** Write down the file and the question you still have.

[FINISHED: Sketched the first reading pass]`;

const SECOND = `## Turn the first pass into a map

**DEFINITION:** A boundary is a point where data or responsibility changes hands.

| Stop | What to record |
| --- | --- |
| Input | Which values have already been validated |
| Domain | Which rules apply to every caller |
| Response | What gets shown when a request fails |

Keep a record of both the **normal path** and a concrete failure case. Try jumping to this section from the thread outline, then use Back to return to the previous passage.

[FINISHED: Added a second answer to test outline and branch navigation]`;

function answered(
  thread: DemoThread,
  question: string,
  answer: string,
  at: DateTime.Utc,
): DemoThread {
  const started = startDemoTurn(thread, {
    at,
    messageId: MessageId.make(`${thread.thread.id}-user-${thread.runs.length + 1}`),
    text: question,
  });
  const run = started.runs.at(-1);
  if (!run) throw new Error("Demo answer requires a run");
  return completeDemoTurn(started, run, answer, at);
}

export function demoFixtures(now: DateTime.Utc) {
  const at = DateTime.subtract(now, { minutes: 8 });
  const secondAt = DateTime.add(at, { minutes: 2 });
  const continueAt = DateTime.add(at, { minutes: 3 });
  const newAt = DateTime.add(at, { minutes: 4 });
  const first = answered(
    // oxlint-disable-next-line t3code/no-untranslated-copy -- Sample thread data.
    emptyThread({ id: DEMO_THREAD_ID, title: "A first pass through a codebase", at }),
    "How should I start reading an unfamiliar codebase?",
    WELCOME,
    at,
  );
  const initialRun = first.runs.at(0);
  const firstAnswer = first.turnItems.find((item) => item.type === "assistant_message");
  if (!initialRun || !firstAnswer) throw new Error("Demo welcome is missing its first answer");
  const decision = passageOutlineEntries(firstAnswer.messageId, WELCOME).find(
    (entry) => entry.kind === "decision",
  );
  if (!decision) throw new Error("Demo welcome is missing its branch anchor");
  const passage = { ...decision.selector, messageId: firstAnswer.messageId };
  const welcome = answered(first, "What details should I put in the map?", SECOND, secondAt);
  const citation = serializeAssistantCitation({
    version: 1,
    environmentId: DEMO_ENVIRONMENT_ID,
    threadId: DEMO_THREAD_ID,
    ...passage,
  });
  const continued = answered(
    forkThread(
      welcome,
      ThreadId.make("demo-continue"),
      "Continue · Pick an example request",
      initialRun.id,
      continueAt,
      { settings: { modelSelection: DEMO_MODEL } },
    ),
    `${citation}\n\nWhich example request should I trace first?`,
    "This is a scripted demo reply. The first answer is visible above because this branch starts at that run.\n\n**DECISION:** Trace the smallest request that reaches the real domain code.",
    continueAt,
  );
  const fresh = answered(
    emptyThread({
      id: ThreadId.make("demo-new"),
      // oxlint-disable-next-line t3code/no-untranslated-copy -- Sample thread data.
      title: "New · Apply the idea elsewhere",
      at: newAt,
    }),
    `${citation}\n\nHow could I use this idea for a batch job?`,
    "This is a scripted demo reply. The selected passage and question are the first message in this fresh thread.\n\n**TOPIC:** Reading a batch job through one record",
    newAt,
  );
  const note = passageNoteWrite({
    environmentId: DEMO_ENVIRONMENT_ID,
    threadId: DEMO_THREAD_ID,
    passage,
    comment: "Try this with an input error as well as a successful request.",
    existing: {
      kind: "t4.passage-note",
      version: 1,
      id: "demo-note",
      environmentId: DEMO_ENVIRONMENT_ID,
      threadId: DEMO_THREAD_ID,
      anchor: {
        messageId: passage.messageId,
        quote: passage.text,
        start: passage.start,
        end: passage.end,
        prefix: passage.prefix,
        suffix: passage.suffix,
      },
      comment: "",
      createdAt: DateTime.formatIso(at),
      updatedAt: DateTime.formatIso(at),
    },
    now: at,
  });
  const branches = [continued, fresh].flatMap(({ thread }) => {
    const fork = thread.forkedFrom;
    const branch = passageBranchRecord({
      environmentId: DEMO_ENVIRONMENT_ID,
      parentThreadId: DEMO_THREAD_ID,
      childThreadId: thread.id,
      mode: fork?.type === "run" ? "continue" : "new",
      forkedFrom: fork?.type === "run" ? { threadId: fork.threadId, runId: fork.runId } : null,
      passage,
      now: thread.createdAt,
    });
    return [passageBranchOriginWrite(branch), passageBranchLinkWrite(branch)];
  });
  return {
    project: demoProject(at),
    threads: [welcome, continued, fresh],
    files: [note, ...branches],
  };
}
