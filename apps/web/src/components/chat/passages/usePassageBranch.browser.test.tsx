import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../../test/render";
import { usePassageBranch } from "./usePassageBranch";

const calls = vi.hoisted(() => ({
  fork: vi.fn<(request: { input: Record<string, unknown> }) => Promise<unknown>>(),
  turn: vi.fn<(request: { input: Record<string, unknown> }) => Promise<unknown>>(),
  write: vi.fn(),
  prompt: vi.fn(),
}));

vi.mock(import("../../../state/threads"), () => ({
  threadEnvironment: { forkFromRun: "fork", startTurn: "turn" } as never,
}));
vi.mock(import("../../../state/use-atom-command"), () => ({
  useAtomCommand: ((atom: unknown) => (atom === "fork" ? calls.fork : calls.write)) as never,
}));
vi.mock(import("../../../state/use-orchestration-command"), () => ({
  useOrchestrationCommand: (() => calls.turn) as never,
}));
vi.mock(import("../../../state/entities"), () => ({
  readThreadShell: (() => ({
    projectId: "project-1",
    modelSelection: {},
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
  })) as never,
  readThreadTurnItems: (() => [
    {
      sourceThreadId: "source-owner",
      item: { type: "assistant_message", messageId: "answer-1", runId: "run-1" },
    },
  ]) as never,
  waitForThreadShell: async () => false,
}));
vi.mock(import("../../../composerDraftStore"), () => ({
  DraftId: { make: (id: string) => id } as never,
  useComposerDraftStore: { getState: () => ({ setPrompt: calls.prompt }) } as never,
}));
vi.mock(import("../../ui/toast"), () => ({
  toastManager: { add: vi.fn() } as never,
}));
vi.mock(import("./passageState"), () => ({
  passageBranchesStore: { write: "write" } as never,
  citationOfPassage: ((ref: object, selection: object) => ({
    version: 1,
    ...ref,
    ...selection,
  })) as never,
}));

const threadRef = {
  environmentId: EnvironmentId.make("environment-1"),
  threadId: ThreadId.make("viewed-parent"),
};
const passage = {
  messageId: MessageId.make("answer-1"),
  text: "selected answer",
  start: 0,
  end: 15,
  prefix: "",
  suffix: "",
};

function Harness({ mode }: { mode: "continue" | "new" }) {
  const branch = usePassageBranch();
  const [result, setResult] = useState("ready");
  return (
    <>
      <button
        onClick={async () =>
          setResult(
            (await branch.start({
              threadRef,
              passage,
              mode,
              cwd: "/repo",
              question: "What follows?",
            })) ?? "done",
          )
        }
      >
        Start
      </button>
      <output>{result}</output>
    </>
  );
}

describe("passage branch transport retry", () => {
  it.each(["continue", "new"] as const)(
    "replays the same %s attempt after acceptance loses its reply",
    async (mode) => {
      vi.resetAllMocks();
      calls.write.mockResolvedValue(AsyncResult.success({}));
      const operation = mode === "continue" ? calls.fork : calls.turn;
      operation
        .mockResolvedValueOnce(AsyncResult.failure(Cause.fail(new Error("Reply lost"))))
        .mockResolvedValueOnce(AsyncResult.success({}));
      await using screen = await render(<Harness mode={mode} />);
      await screen.getByRole("button", { name: "Start" }).click();
      await expect.element(screen.getByText("Reply lost")).toBeVisible();
      await screen.getByRole("button", { name: "Start" }).click();
      await expect.element(screen.getByText("done", { exact: true })).toBeVisible();
      expect(operation).toHaveBeenCalledTimes(2);
      const first = operation.mock.calls[0]![0].input;
      const retry = operation.mock.calls[1]![0].input;
      expect(retry.commandId).toBe(first.commandId);
      expect(first.commandId).toEqual(expect.any(String));
      expect(retry.targetThreadId ?? retry.threadId).toBe(first.targetThreadId ?? first.threadId);
      if (mode === "new") {
        expect(retry.message).toEqual(first.message);
        expect(retry.createdAt).toBe(first.createdAt);
      }
      // Rewriting the pre-created origin must not change its id or creation time on retry.
      expect(calls.write.mock.calls[1]![0]).toEqual(calls.write.mock.calls[0]![0]);
    },
  );
});
