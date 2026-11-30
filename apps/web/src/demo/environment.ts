import {
  AuthStandardClientScopes,
  ExecutionEnvironmentDescriptor,
  MessageId,
  ORCHESTRATION_PROTOCOL_VERSION,
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2DispatchCommandError,
  OrchestrationV2GetThreadProjectionError,
  OrchestrationV2ShellHttpSnapshot,
  OrchestrationV2ThreadDetailSnapshot,
  ProjectListEntriesError,
  ProjectReadFileError,
  ProjectWriteFileError,
  ServerConfig,
  ThreadId,
  WS_METHODS,
  WsRpcGroup,
  type CommandId,
  type OrchestrationV2AppThread,
  type OrchestrationV2DispatchCommandResult,
  type OrchestrationV2ShellSnapshot,
  type OrchestrationV2ShellStreamItem,
  type OrchestrationV2ThreadLaunchResult,
  type OrchestrationV2ThreadStreamItem,
  type ProjectEntry,
  type ProjectReadFileResult,
} from "@t3tools/contracts";
import {
  ConnectionBlockedError,
  PrimaryConnectionRegistration,
  PrimaryConnectionTarget,
  type ConnectionDriver,
  type EnvironmentConnectionLease,
} from "@t3tools/client-runtime/connection";
import type { WsRpcProtocolClient } from "@t3tools/client-runtime/rpc";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { RpcSchema, type Rpc, type RpcClient, type RpcGroup } from "effect/rpc";
import { RpcClientDefect, RpcClientError } from "effect/rpc/RpcClientError";
import { APP_VERSION } from "~/branding";
import {
  completeDemoTurn,
  DEMO_DRIVER,
  DEMO_ENVIRONMENT_ID,
  DEMO_MODEL,
  DEMO_PROJECT_ID,
  DEMO_THREAD_ID,
  DEMO_WORKSPACE,
  demoFixtures,
  emptyThread,
  forkThread,
  isDemoMessage,
  projectDemoThread,
  shellOf,
  startDemoTurn,
  type DemoThread,
} from "./fixtures";

export { DEMO_ENVIRONMENT_ID, DEMO_THREAD_ID } from "./fixtures";

const METHODS = ORCHESTRATION_V2_WS_METHODS;
const REPLY_DELAY_MS = 350;
const REPLY = `**TOPIC:** Simulated follow-up

This is a simulated demo reply. The conversation is stored in this page and resets on reload.

You can select a passage in this response, annotate it, or use it to start another thread.

[FINISHED: Added a demo reply]`;

const descriptor = Schema.decodeSync(ExecutionEnvironmentDescriptor)({
  environmentId: DEMO_ENVIRONMENT_ID,
  // oxlint-disable-next-line t3code/no-untranslated-copy -- Name of the sample environment.
  label: "T4 Demo",
  platform: { os: "linux", arch: "x64" },
  serverVersion: APP_VERSION,
  orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
  capabilities: {
    repositoryIdentity: true,
    sideChats: true,
    freshContext: true,
  },
});
const decodeConfig = Schema.decodeUnknownSync(ServerConfig);
const encodeDescriptor = Schema.encodeSync(Schema.toCodecJson(ExecutionEnvironmentDescriptor));
const encodeShell = Schema.encodeSync(Schema.toCodecJson(OrchestrationV2ShellHttpSnapshot));
const encodeThread = Schema.encodeSync(Schema.toCodecJson(OrchestrationV2ThreadDetailSnapshot));
const auth = {
  policy: "loopback-browser",
  bootstrapMethods: [],
  sessionMethods: ["browser-session-cookie"],
  sessionCookieName: "t4_demo",
};

const noRepo = {
  isRepo: false,
  hasPrimaryRemote: false,
  isDefaultRef: false,
  refName: null,
  hasWorkingTreeChanges: false,
  workingTree: { files: [], insertions: 0, deletions: 0 },
};

type DemoHandlers = {
  [Method in RpcGroup.Rpcs<typeof WsRpcGroup> as Method["_tag"]]?: (
    input: Rpc.PayloadConstructor<Method>,
  ) => RpcClient.RpcClient.Result<Method, RpcClientError, false, false>;
};

type Subscribers<A> = Set<Queue.Queue<A>>;
const subscribe = <A>(
  initial: () => ReadonlyArray<A>,
  register: (queue: Queue.Queue<A>) => () => void,
): Stream.Stream<A> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const queue = yield* Queue.unbounded<A>();
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          for (const item of initial()) Queue.offerUnsafe(queue, item);
          return register(queue);
        }),
        (unregister) => Effect.sync(unregister),
      );
      return Stream.fromQueue(queue);
    }),
  );

function rpcFailure(message: string) {
  return new RpcClientError({ reason: new RpcClientDefect({ message, cause: undefined }) });
}

function validPath(path: string): boolean {
  return (
    path.length > 0 &&
    !path.includes("\\") &&
    path.split("/").every((segment) => segment.length > 0 && segment !== "." && segment !== "..")
  );
}

function unavailableThread(threadId: ThreadId) {
  return new OrchestrationV2GetThreadProjectionError({
    threadId,
    message: "This thread does not exist in the demo.",
  });
}

export function createDemoEnvironment(origin = globalThis.location?.origin ?? "http://localhost") {
  const now = DateTime.nowUnsafe();
  const fixtures = demoFixtures(now);
  const project = fixtures.project;
  const threads = new Map(fixtures.threads.map((thread) => [thread.thread.id, thread]));
  const files = new Map(
    fixtures.files.map(({ relativePath, contents }) => [relativePath, contents]),
  );
  const receipts = new Map<CommandId, OrchestrationV2DispatchCommandResult>();
  const launches = new Map<CommandId, OrchestrationV2ThreadLaunchResult>();
  const shellSubscribers: Subscribers<OrchestrationV2ShellStreamItem> = new Set();
  const threadSubscribers = new Map<ThreadId, Subscribers<OrchestrationV2ThreadStreamItem>>();
  let sequence = 1;

  const target = new PrimaryConnectionTarget({
    environmentId: DEMO_ENVIRONMENT_ID,
    label: descriptor.label,
    httpBaseUrl: origin,
    wsBaseUrl: origin.replace(/^http/, "ws"),
  });

  const config: ServerConfig = {
    ...decodeConfig({
      environment: { ...descriptor, capabilities: descriptor.capabilities },
      auth,
      cwd: DEMO_WORKSPACE,
      keybindingsConfigPath: DEMO_WORKSPACE + "/.t4/keybindings.json",
      keybindings: [],
      issues: [],
      providers: [
        {
          instanceId: DEMO_MODEL.instanceId,
          driver: DEMO_DRIVER,
          displayName: "Demo agent",
          enabled: true,
          installed: true,
          version: APP_VERSION,
          status: "ready",
          auth: { status: "authenticated" },
          checkedAt: DateTime.formatIso(now),
          models: [
            { slug: DEMO_MODEL.model, name: "Demo model", isCustom: false, capabilities: null },
          ],
        },
      ],
      availableEditors: [],
      observability: {
        logsDirectoryPath: DEMO_WORKSPACE + "/.t4/logs",
        localTracingEnabled: false,
        otlpTracesEnabled: false,
        otlpMetricsEnabled: false,
      },
      settings: {},
      threadResumeCompletionMarker: true,
      shellResumeCompletionMarker: true,
    }),
    keybindings: DEFAULT_RESOLVED_KEYBINDINGS,
  };
  const configStream = () =>
    Stream.concat(
      Stream.make({ version: 1 as const, type: "snapshot" as const, config }),
      Stream.never,
    );

  const liveThread = (id: ThreadId) => {
    const thread = threads.get(id);
    return thread?.thread.deletedAt === null ? thread : undefined;
  };
  const currentThreads = () =>
    [...threads.values()].filter(({ thread }) => thread.deletedAt === null);
  const shellSnapshot = (): OrchestrationV2ShellSnapshot => ({
    schemaVersion: 1,
    snapshotSequence: sequence,
    projects: [project],
    threads: currentThreads()
      .filter(({ thread }) => thread.archivedAt === null)
      .map(shellOf),
    archivedThreads: currentThreads()
      .filter(({ thread }) => thread.archivedAt !== null)
      .map(shellOf),
  });
  const threadSnapshot = (thread: DemoThread) => ({
    snapshotSequence: sequence,
    projection: projectDemoThread(thread),
  });

  const saveThread = (thread: DemoThread) => {
    const { id, archivedAt, deletedAt } = thread.thread;
    const prior = threads.get(id);
    threads.set(id, thread);
    sequence += 1;
    const location = archivedAt === null ? "active" : "archive";
    const shellUpdate: OrchestrationV2ShellStreamItem =
      deletedAt !== null
        ? { kind: "thread.removed", sequence, location, threadId: id }
        : { kind: "thread.updated", sequence, location, thread: shellOf(thread) };
    for (const queue of shellSubscribers) Queue.offerUnsafe(queue, shellUpdate);
    // The client applies replacement detail snapshots through the same path as first hydration.
    const snapshot = { kind: "snapshot" as const, ...threadSnapshot(thread) };
    for (const queue of threadSubscribers.get(id) ?? []) Queue.offerUnsafe(queue, snapshot);
    if (prior === undefined) {
      for (const queue of threadSubscribers.get(id) ?? [])
        Queue.offerUnsafe(queue, { kind: "synchronized" });
    }
  };

  const beginTurn = (thread: DemoThread, input: Parameters<typeof startDemoTurn>[1]) => {
    if (
      thread.turnItems.some((item) => isDemoMessage(item) && item.messageId === input.messageId)
    ) {
      return { started: thread, finish: null };
    }
    const started = startDemoTurn(thread, input);
    saveThread(started);
    const run = started.runs.at(-1);
    if (!run) throw new Error("The demo turn was not created.");
    const finish = Effect.sleep(REPLY_DELAY_MS).pipe(
      Effect.andThen(
        Effect.sync(() => {
          const latest = liveThread(thread.thread.id);
          if (
            latest?.runs.some((current) => current.id === run.id && current.status === "running")
          ) {
            saveThread(completeDemoTurn(latest, run, REPLY, DateTime.nowUnsafe()));
          }
        }),
      ),
    );
    return { started, finish };
  };

  function listEntries(directory: string) {
    const prefix = directory ? directory + "/" : "";
    const entries = new Map<string, ProjectEntry>();
    for (const path of files.keys()) {
      if (!path.startsWith(prefix)) continue;
      const name = path.slice(prefix.length).split("/")[0];
      if (!name) continue;
      const entryPath = prefix + name;
      entries.set(entryPath, { path: entryPath, kind: entryPath === path ? "file" : "directory" });
    }
    return [...entries.values()].sort((left, right) => left.path.localeCompare(right.path));
  }

  const dispatch = (command: Parameters<WsRpcProtocolClient[typeof METHODS.dispatchCommand]>[0]) =>
    Effect.suspend(() => {
      const previous = receipts.get(command.commandId);
      if (previous) return Effect.succeed(previous);
      const fail = (message: string) =>
        Effect.fail(
          new OrchestrationV2DispatchCommandError({
            commandId: command.commandId,
            commandType: command.type,
            message,
          }),
        );
      const at = DateTime.nowUnsafe();
      const id = "threadId" in command ? command.threadId : undefined;
      const thread = id === undefined ? undefined : liveThread(id);
      const patch = (update: Partial<OrchestrationV2AppThread>) => {
        if (thread)
          saveThread({ ...thread, thread: { ...thread.thread, updatedAt: at, ...update } });
      };
      if (id !== undefined && !thread && command.type !== "thread.create") {
        return fail("This thread does not exist in the demo.");
      }
      let finish: Effect.Effect<void> | null = null;
      switch (command.type) {
        case "thread.create": {
          if (threads.has(command.threadId) || command.projectId !== DEMO_PROJECT_ID) {
            return fail("The demo thread cannot be created in this project.");
          }
          const created = emptyThread({
            id: command.threadId,
            title: command.title,
            at,
            settings: {
              modelSelection: command.modelSelection,
              runtimeMode: command.runtimeMode,
              interactionMode: command.interactionMode,
              creationSource: command.creationSource,
              createdBy: command.createdBy,
              branch: command.branch,
            },
          });
          if (command.initialMessage)
            finish = beginTurn(created, { ...command.initialMessage, at }).finish;
          else saveThread(created);
          break;
        }
        case "thread.fork": {
          const source = liveThread(command.sourceThreadId);
          if (!source || threads.has(command.targetThreadId))
            return fail("The demo thread cannot be forked.");
          const run =
            command.sourcePoint.type === "run"
              ? source.runs.find(
                  (candidate) =>
                    command.sourcePoint.type === "run" &&
                    candidate.id === command.sourcePoint.runId,
                )
              : source.runs.findLast((candidate) => candidate.status === "completed");
          if (
            command.sourcePoint.type === "checkpoint" ||
            (command.sourcePoint.type === "run" && run?.status !== "completed")
          ) {
            return fail("This demo fork requires a completed run.");
          }
          saveThread(
            forkThread(
              source,
              command.targetThreadId,
              command.title ?? source.thread.title,
              run?.id,
              at,
              {
                sideChat: command.sideChat,
                settings: {
                  modelSelection: source.thread.modelSelection,
                  runtimeMode: source.thread.runtimeMode,
                  interactionMode: source.thread.interactionMode,
                  branch: source.thread.branch,
                  createdBy: command.createdBy,
                  creationSource: command.creationSource,
                },
              },
            ),
          );
          break;
        }
        case "message.dispatch":
          if (!thread || thread.thread.archivedAt !== null)
            return fail("Open the demo thread before sending.");
          finish = beginTurn(thread, { ...command, at }).finish;
          break;
        case "thread.archive":
          patch({ archivedAt: at });
          break;
        case "thread.unarchive":
          patch({ archivedAt: null });
          break;
        case "thread.delete":
          if (!command.onlyIfUnused || thread?.turnItems.length === 0) patch({ deletedAt: at });
          break;
        case "thread.visit":
          if (
            thread &&
            (thread.thread.lastVisitedAt === null ||
              DateTime.toEpochMillis(thread.thread.lastVisitedAt) < Date.parse(command.visitedAt))
          ) {
            patch({
              lastVisitedAt: DateTime.makeUnsafe(command.visitedAt),
              updatedAt: thread.thread.updatedAt,
            });
          }
          break;
        case "thread.mark-unread":
          patch({ lastVisitedAt: null });
          break;
        case "thread.settle":
        case "thread.auto-settle":
          if (
            thread &&
            (command.type !== "thread.auto-settle" || thread.thread.settledOverride === null)
          ) {
            patch({
              settledAt: command.settledAt ?? at,
              settledOverride: command.type === "thread.settle" ? "settled" : null,
            });
          }
          break;
        case "thread.unsettle":
          patch({ settledAt: null, settledOverride: "active", unsettledAt: at });
          break;
        case "thread.snooze":
          patch({ snoozedAt: at, snoozedUntil: DateTime.makeUnsafe(command.snoozedUntil) });
          break;
        case "thread.unsnooze":
          patch({ snoozedAt: null, snoozedUntil: null, lastSnoozeWakeAt: at });
          break;
        case "thread.auto-settle.set":
          patch({ autoSettleDisabledAt: command.enabled ? null : at });
          break;
        case "thread.pin":
          patch({
            pinnedAt: at,
            ...(command.orderKey === undefined ? {} : { pinOrderKey: command.orderKey }),
          });
          break;
        case "thread.unpin":
          patch({ pinnedAt: null, pinOrderKey: null });
          break;
        case "thread.pin.reorder":
          patch({ pinOrderKey: command.orderKey });
          break;
        case "thread.active.reorder":
          patch({ activeOrderKey: command.orderKey });
          break;
        case "thread.metadata.update":
          if (command.title !== undefined) patch({ title: command.title, titleRenamed: true });
          else return fail("That thread edit is unavailable in the demo.");
          break;
        case "thread.model-selection.set":
          patch({
            modelSelection: command.modelSelection,
            providerInstanceId: command.modelSelection.instanceId,
          });
          break;
        case "thread.stop":
        case "run.interrupt":
          if (thread) {
            saveThread({
              ...thread,
              thread: { ...thread.thread, updatedAt: at },
              runs: thread.runs.map((run) =>
                run.status === "running" &&
                (command.type === "thread.stop" || command.runId === run.id)
                  ? { ...run, status: "interrupted", completedAt: at }
                  : run,
              ),
            });
          }
          break;
        default:
          return fail(`${command.type} is unavailable in the demo.`);
      }
      const result = { sequence };
      receipts.set(command.commandId, result);
      return finish === null
        ? Effect.succeed(result)
        : Effect.as(Effect.forkDetach(finish), result);
    });

  const launch = (input: Parameters<WsRpcProtocolClient[typeof METHODS.launchThread]>[0]) =>
    Effect.suspend(() => {
      const previous = launches.get(input.commandId);
      if (previous) return Effect.succeed(previous);
      const fail = (message: string) => Effect.fail(rpcFailure(message));
      const id = input.threadId ?? ThreadId.make(`demo-${input.commandId}`);
      const existing = liveThread(id);
      if (input.projectId !== DEMO_PROJECT_ID || input.workspaceStrategy.type !== "root") {
        return fail("The demo supports only its sample workspace.");
      }
      if (threads.has(id) && (!existing || !input.reuseExistingThread)) {
        return fail("This demo thread already exists.");
      }
      const at = DateTime.nowUnsafe();
      let thread =
        existing ??
        emptyThread({
          id,
          title: input.title,
          at,
          settings: {
            modelSelection: input.modelSelection,
            runtimeMode: input.runtimeMode,
            interactionMode: input.interactionMode,
            creationSource: input.creationSource ?? "web",
            branch: input.workspaceStrategy.branch ?? null,
          },
        });
      let finish: Effect.Effect<void> | null = null;
      if (input.initialMessage) {
        const turn = beginTurn(thread, {
          ...input.initialMessage,
          at,
          messageId:
            input.initialMessage.messageId ?? MessageId.make(`demo-${input.commandId}-user`),
          modelSelection: input.modelSelection,
        });
        thread = turn.started;
        finish = turn.finish;
      } else if (!existing) {
        saveThread(thread);
      }
      const result = {
        threadId: id,
        projection: projectDemoThread(thread),
        resumed: existing !== undefined,
        sequence,
      };
      launches.set(input.commandId, result);
      return finish === null
        ? Effect.succeed(result)
        : Effect.as(Effect.forkDetach(finish), result);
    });

  const handlers = {
    [METHODS.dispatchCommand]: dispatch,
    [METHODS.launchThread]: launch,
    [METHODS.subscribeShell]: () =>
      subscribe<OrchestrationV2ShellStreamItem>(
        () => [{ kind: "snapshot", snapshot: shellSnapshot() }, { kind: "synchronized" }],
        (queue) => {
          shellSubscribers.add(queue);
          return () => {
            shellSubscribers.delete(queue);
          };
        },
      ),
    [METHODS.subscribeThread]: ({ threadId }) =>
      subscribe<OrchestrationV2ThreadStreamItem>(
        () => {
          const thread = liveThread(threadId);
          return thread
            ? [{ kind: "snapshot", ...threadSnapshot(thread) }, { kind: "synchronized" }]
            : [];
        },
        (queue) => {
          const siblings = threadSubscribers.get(threadId) ?? new Set();
          siblings.add(queue);
          threadSubscribers.set(threadId, siblings);
          return () => {
            siblings.delete(queue);
            if (siblings.size === 0) threadSubscribers.delete(threadId);
          };
        },
      ),
    [METHODS.getArchivedShellSnapshot]: () =>
      Effect.sync(() => ({
        schemaVersion: 1,
        snapshotSequence: sequence,
        projects: [project],
        threads: shellSnapshot().archivedThreads,
      })),
    [METHODS.getThreadFamily]: ({ threadId }) =>
      Effect.sync(() => {
        const root = threads.get(threadId)?.thread.lineage.rootThreadId;
        return {
          snapshotSequence: sequence,
          threads: currentThreads()
            .filter(
              ({ thread }) => thread.lineage.rootThreadId === root && thread.archivedAt === null,
            )
            .map(shellOf),
        };
      }),
    [METHODS.getThreadProjection]: ({ threadId }) =>
      Effect.suspend(() => {
        const thread = liveThread(threadId);
        return thread
          ? Effect.succeed(projectDemoThread(thread))
          : Effect.fail(unavailableThread(threadId));
      }),
    [METHODS.getThreadTitles]: ({ threadIds }) =>
      Effect.sync(() =>
        Object.fromEntries(
          threadIds.flatMap((id) => {
            const thread = liveThread(id);
            return thread ? [[id, thread.thread.title]] : [];
          }),
        ),
      ),
    [METHODS.getThreadLinkMetadata]: ({ threadIds }) =>
      Effect.sync(() =>
        Object.fromEntries(
          threadIds.flatMap((id) => {
            const thread = liveThread(id);
            return thread
              ? [[id, { title: thread.thread.title, projectId: thread.thread.projectId }]]
              : [];
          }),
        ),
      ),
    [METHODS.getTurnItem]: ({ threadId, itemId }) =>
      Effect.sync(() => ({
        item: liveThread(threadId)?.turnItems.find((item) => item.id === itemId) ?? null,
      })),
    [METHODS.searchThreads]: ({ query, limit = 20, titlesOnly, projectIds }) =>
      Effect.sync(() => ({
        snapshotSequence: sequence,
        threads: currentThreads()
          .filter(
            ({ thread }) =>
              (projectIds === undefined || projectIds.includes(thread.projectId)) &&
              thread.title.toLowerCase().includes(query.toLowerCase()),
          )
          .slice(0, limit)
          .map(shellOf),
        matches: titlesOnly
          ? []
          : currentThreads()
              .filter(
                ({ thread }) => projectIds === undefined || projectIds.includes(thread.projectId),
              )
              .flatMap(({ thread, turnItems }) =>
                turnItems
                  .filter(isDemoMessage)
                  .filter((item) => item.text.toLowerCase().includes(query.toLowerCase()))
                  .map((item) => ({
                    threadId: thread.id,
                    projectId: thread.projectId,
                    source:
                      item.type === "user_message" ? ("user" as const) : ("assistant" as const),
                    snippet: item.text.slice(0, 240),
                    messageCreatedAt:
                      item.startedAt === null ? null : DateTime.formatIso(item.startedAt),
                    messageId: item.messageId,
                  })),
              )
              .slice(0, limit),
      })),
    [METHODS.getOlderSettledThreads]: () =>
      Effect.sync(() => ({
        snapshotSequence: sequence,
        threads: [],
        counts: [],
      })),
    [METHODS.getWorktreeThreadIds]: () => Effect.succeed({ threadIds: [] }),
    [WS_METHODS.projectsEnsureScratch]: () => Effect.succeed({ projectId: DEMO_PROJECT_ID }),
    [WS_METHODS.projectsListEntries]: ({ cwd, directoryPath = "" }) =>
      Effect.suspend(() => {
        const children = listEntries(directoryPath);
        if (
          cwd !== DEMO_WORKSPACE ||
          (directoryPath !== "" && (!validPath(directoryPath) || children.length === 0))
        ) {
          return Effect.fail(
            new ProjectListEntriesError({ cwd, failure: "directory_list_failed" }),
          );
        }
        return Effect.succeed({ entries: children, truncated: false });
      }),
    [WS_METHODS.projectsReadFile]: ({ cwd, relativePath, allowMissing }) =>
      Effect.suspend<ProjectReadFileResult, ProjectReadFileError, never>(() => {
        const error = (
          failure: "workspace_path_outside_root" | "path_not_file" | "operation_failed",
        ) => Effect.fail(new ProjectReadFileError({ cwd, relativePath, failure }));
        if (cwd !== DEMO_WORKSPACE || !validPath(relativePath))
          return error("workspace_path_outside_root");
        const contents = files.get(relativePath);
        if (contents === undefined) {
          if (listEntries(relativePath).length > 0) return error("path_not_file");
          if (!allowMissing) return error("operation_failed");
          return Effect.succeed({
            relativePath,
            contents: "",
            byteLength: 0,
            truncated: false,
            exists: false,
          });
        }
        return Effect.succeed({
          relativePath,
          contents,
          byteLength: new TextEncoder().encode(contents).byteLength,
          truncated: false,
          exists: true,
        });
      }),
    [WS_METHODS.projectsWriteFile]: ({ cwd, relativePath, contents }) =>
      Effect.suspend(() => {
        if (cwd !== DEMO_WORKSPACE || !validPath(relativePath)) {
          return Effect.fail(
            new ProjectWriteFileError({
              cwd,
              relativePath,
              failure: "workspace_path_outside_root",
            }),
          );
        }
        if (
          [...files.keys()].some(
            (path) => path.startsWith(relativePath + "/") || relativePath.startsWith(path + "/"),
          )
        ) {
          return Effect.fail(
            new ProjectWriteFileError({ cwd, relativePath, failure: "path_not_file" }),
          );
        }
        files.set(relativePath, contents);
        return Effect.succeed({ relativePath });
      }),
    [WS_METHODS.serverGetConfig]: () => Effect.succeed(config),
    [WS_METHODS.subscribeServerConfig]: configStream,
    [WS_METHODS.subscribeServerLifecycle]: () =>
      Stream.concat(
        Stream.make(
          {
            version: 1 as const,
            sequence: 1,
            type: "welcome" as const,
            payload: {
              environment: descriptor,
              cwd: DEMO_WORKSPACE,
              projectName: project.title,
              bootstrapStatus: "complete" as const,
              bootstrapProjectId: DEMO_PROJECT_ID,
              bootstrapThreadId: DEMO_THREAD_ID,
            },
          },
          {
            version: 1 as const,
            sequence: 2,
            type: "ready" as const,
            payload: { at: DateTime.formatIso(now), environment: descriptor },
          },
        ),
        Stream.never,
      ),
    [WS_METHODS.subscribeTerminalMetadata]: () =>
      Stream.concat(Stream.make({ type: "snapshot" as const, terminals: [] }), Stream.never),
    [WS_METHODS.subscribeVcsStatus]: () =>
      Stream.concat(
        Stream.make({ _tag: "snapshot" as const, local: noRepo, remote: null }),
        Stream.never,
      ),
    [WS_METHODS.vcsRefreshStatus]: () =>
      Effect.succeed({
        ...noRepo,
        hasUpstream: false,
        aheadCount: 0,
        behindCount: 0,
        pr: null,
      }),
  } satisfies DemoHandlers;

  const client = new Proxy<Record<string, unknown>>(handlers, {
    get: (known, method: string) => {
      if (Object.hasOwn(known, method)) return known[method];
      const rpc = WsRpcGroup.requests.get(method);
      if (!rpc) return undefined;
      return () =>
        RpcSchema.isStreamSchema(rpc.successSchema)
          ? Stream.never
          : Effect.fail(rpcFailure(`${method} is unavailable in the demo.`));
    },
  }) as WsRpcProtocolClient;

  const session: EnvironmentConnectionLease["session"] = {
    client,
    initialConfig: Effect.succeed(config),
    subscribeServerConfig: configStream,
    ready: Effect.void,
    probe: Effect.void,
    inboundFrames: Effect.succeed(0),
    closed: Effect.never,
  };
  const driver: ConnectionDriver["Service"] = {
    connect: (entry) =>
      entry.target.environmentId === DEMO_ENVIRONMENT_ID
        ? Effect.succeed({
            prepared: {
              environmentId: DEMO_ENVIRONMENT_ID,
              label: target.label,
              target,
              httpBaseUrl: origin,
              socketUrl: target.wsBaseUrl,
              httpAuthorization: null,
            },
            session,
            refusedRouteIds: [],
          })
        : Effect.fail(
            new ConnectionBlockedError({
              reason: "configuration",
              detail: "Only the sample environment is available in demo mode.",
            }),
          ),
    preflight: () => Effect.succeed("unchecked"),
    checkHost: () => Effect.succeed("unchecked"),
  };
  const registration = new PrimaryConnectionRegistration({ target });
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), origin);
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    if (url.origin === origin && method.toUpperCase() === "GET") {
      switch (url.pathname) {
        case "/.well-known/t3/environment":
          return Response.json(encodeDescriptor(descriptor));
        case "/api/auth/session":
          return Response.json({
            authenticated: true,
            auth,
            scopes: AuthStandardClientScopes,
            sessionMethod: "browser-session-cookie",
            expiresAt: "2099-01-01T00:00:00.000Z",
          });
        case "/api/connect/link-state":
          return Response.json({
            linked: false,
            cloudUserId: null,
            relayUrl: null,
            relayIssuer: null,
            publishAgentActivity: false,
            holdWebhooksWhileOffline: false,
          });
        case "/api/projects":
          return Response.json({
            projects: [{ ...project, deletedAt: null }],
            updatedAt: project.updatedAt,
          });
        case "/api/orchestration/shell":
          return Response.json(encodeShell(shellSnapshot()));
      }
      const prefix = "/api/orchestration/threads/";
      if (url.pathname.startsWith(prefix)) {
        const id = url.pathname.slice(prefix.length);
        if (/^[\w-]+$/.test(id)) {
          const thread = liveThread(ThreadId.make(id));
          if (thread) return Response.json(encodeThread(threadSnapshot(thread)));
        }
      }
    }
    // oxlint-disable-next-line t3code/no-untranslated-copy -- Simulated server error.
    return Response.json({ message: "This endpoint is unavailable in the demo." }, { status: 404 });
  };
  return { driver, registration, fetch };
}
