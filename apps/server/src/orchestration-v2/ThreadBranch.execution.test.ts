import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2Run,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "test-model" };
const adapter: ProviderAdapter.ProviderAdapterV2["Service"] = {
  instanceId,
  driver,
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
  openSession: () => Effect.die("Branch tests stop at dispatch"),
};
const layer = ProviderReplayHarness.layerWithRegistry(
  { name: "thread-branch" },
  ProviderAdapterRegistry.layerFromAdapters([adapter]),
  { runEffectWorker: false },
);

const projectId = ProjectId.make("branch-project");
const sourceThreadId = ThreadId.make("branch-source");
const firstRunId = RunId.make("branch-source-run-1");
const laterRunId = RunId.make("branch-source-run-2");
const passage = {
  messageId: MessageId.make("branch-answer-1"),
  text: "cache the parsed config",
  start: 12,
  end: 35,
  prefix: "I suggest we ",
  suffix: " once.",
};

const seedSource = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const eventSink = yield* EventSink.EventSinkV2;
  const now = yield* DateTime.now;
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make("branch-source-create"),
    threadId: sourceThreadId,
    projectId,
    title: "Source",
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  });
  const run = (id: RunId, ordinal: number): OrchestrationV2Run => ({
    id,
    threadId: sourceThreadId,
    ordinal,
    providerInstanceId: instanceId,
    modelSelection,
    providerThreadId: null,
    userMessageId: MessageId.make(`${id}-message`),
    rootNodeId: null,
    activeAttemptId: null,
    status: "completed",
    requestedAt: now,
    startedAt: now,
    completedAt: now,
    checkpointId: null,
    contextHandoffId: null,
  });
  yield* eventSink.write({
    events: [firstRunId, laterRunId].map((runId, index) => ({
      id: EventId.make(`${runId}-created`),
      type: "run.created" as const,
      threadId: sourceThreadId,
      runId,
      occurredAt: now,
      payload: run(runId, index + 1),
    })),
  });
});

it.effect("a continue branch forks through the run that produced the passage, not the latest", () =>
  Effect.gen(function* () {
    yield* seedSource;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const targetThreadId = ThreadId.make("branch-continue");
    const branchOrigin = {
      mode: "continue" as const,
      threadId: sourceThreadId,
      runId: firstRunId,
      ...passage,
    };

    const mismatched = yield* orchestrator
      .dispatch({
        type: "thread.fork",
        commandId: CommandId.make("branch-continue-mismatch"),
        sourceThreadId,
        targetThreadId,
        sourcePoint: { type: "run", runId: laterRunId },
        branchOrigin,
        createdBy: "user",
        creationSource: "web",
      })
      .pipe(Effect.flip);
    assert.equal(mismatched._tag, "OrchestratorDispatchError");
    assert.isNull(yield* orchestrator.getThreadShell(targetThreadId));

    const foreignThreadId = ThreadId.make("branch-foreign-source");
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make("branch-foreign-create"),
      threadId: foreignThreadId,
      projectId: ProjectId.make("foreign-project"),
      title: "Foreign source",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
    for (const originId of [targetThreadId, ThreadId.make("missing-origin"), foreignThreadId]) {
      const rejected = yield* orchestrator
        .dispatch({
          type: "thread.fork",
          commandId: CommandId.make(`branch-invalid-origin-${originId}`),
          sourceThreadId,
          targetThreadId,
          sourcePoint: { type: "run", runId: firstRunId },
          branchOrigin: { ...branchOrigin, threadId: originId },
          createdBy: "user",
          creationSource: "web",
        })
        .pipe(Effect.flip);
      assert.equal(rejected._tag, "OrchestratorDispatchError");
      assert.isNull(yield* orchestrator.getThreadShell(targetThreadId));
    }

    yield* orchestrator.dispatch({
      type: "thread.fork",
      commandId: CommandId.make("branch-continue"),
      sourceThreadId,
      targetThreadId,
      sourcePoint: { type: "run", runId: firstRunId },
      branchOrigin,
      createdBy: "user",
      creationSource: "web",
    });
    const shell = yield* orchestrator.getThreadShell(targetThreadId);
    assert.deepEqual(shell?.branchOrigin, branchOrigin);
    assert.deepEqual(shell?.forkedFrom, {
      type: "run",
      threadId: sourceThreadId,
      runId: firstRunId,
    });
    const projection = yield* orchestrator.getThreadProjection(targetThreadId);
    assert.deepEqual(
      projection.contextTransfers.map((transfer) => transfer.sourcePoint.runId),
      [firstRunId],
    );
    assert.deepEqual(projection.runs, []);
    // The source keeps no branch origin of its own.
    assert.isUndefined((yield* orchestrator.getThreadShell(sourceThreadId))?.branchOrigin);
  }).pipe(Effect.provide(layer)),
);

it.effect("a new branch is a fresh root thread that records its source passage", () =>
  Effect.gen(function* () {
    yield* seedSource;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const create = (threadId: ThreadId, origin: object, project = projectId) =>
      orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make(`${threadId}-create`),
        threadId,
        projectId: project,
        title: "New branch",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        branchOrigin: {
          mode: "new",
          threadId: sourceThreadId,
          runId: firstRunId,
          ...passage,
          ...origin,
        },
        createdBy: "user",
        creationSource: "web",
      });

    for (const [threadId, origin, project] of [
      [ThreadId.make("branch-new-missing"), { threadId: ThreadId.make("nowhere") }, projectId],
      [ThreadId.make("branch-new-mode"), { mode: "continue" }, projectId],
      [ThreadId.make("branch-new-project"), {}, ProjectId.make("other-project")],
    ] as const) {
      const rejected = yield* create(threadId, origin, project).pipe(Effect.flip);
      assert.equal(rejected._tag, "OrchestratorDispatchError");
      assert.isNull(yield* orchestrator.getThreadShell(threadId));
    }

    const threadId = ThreadId.make("branch-new");
    yield* create(threadId, {});
    const shell = yield* orchestrator.getThreadShell(threadId);
    assert.equal(shell?.branchOrigin?.mode, "new");
    assert.equal(shell?.branchOrigin?.threadId, sourceThreadId);
    assert.isNull(shell?.forkedFrom);
    assert.deepEqual(shell?.lineage, {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: threadId,
    });
    const projection = yield* orchestrator.getThreadProjection(threadId);
    assert.deepEqual(projection.contextTransfers, []);
    assert.deepEqual(projection.visibleTurnItems, []);
  }).pipe(Effect.provide(layer)),
);
