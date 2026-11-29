import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { PassageSelector, ScopedThreadRef, ThreadBranchOrigin } from "@t3tools/contracts";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import { useNavigate } from "@tanstack/react-router";
import { msg } from "gt-react";

import { m } from "~/i18n/messages";
import { newMessageId, newThreadId } from "~/lib/utils";
import { buildThreadRouteParams } from "../../../threadRoutes";
import { readThreadShell, readThreadTurnItems, waitForThreadShell } from "../../../state/entities";
import { threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useOrchestrationCommand } from "../../../state/use-orchestration-command";
import { citationOfPassage } from "./passageState";

export type PassageBranchMode = ThreadBranchOrigin["mode"];

/** The response item that holds a passage, when this client has it loaded. */
export function findPassageResponseItem(
  threadRef: ScopedThreadRef,
  passage: PassageSelector,
): ThreadStructureVisibleTurnItem | null {
  return (
    readThreadTurnItems(threadRef).find(
      (projected) =>
        projected.item.type === "assistant_message" &&
        projected.item.messageId === passage.messageId,
    ) ?? null
  );
}

function branchTitle(question: string, passage: PassageSelector): string {
  const line = (question.split("\n").find((text) => text.trim()) ?? passage.text)
    .replace(/\s+/g, " ")
    .trim();
  return line.length <= 72 ? line : `${line.slice(0, 71)}…`;
}

/**
 * Starts a branch from a passage. `continue` forks through the run that produced the passage, so
 * later turns of the source stay out; `new` launches a fresh provider session that carries only
 * the quote. Both send the quote and question as the branch's first message.
 */
export function usePassageBranch() {
  const navigate = useNavigate();
  const forkFromRun = useAtomCommand(threadEnvironment.forkFromRun, { reportFailure: false });
  const deleteThread = useAtomCommand(threadEnvironment.delete, { reportFailure: false });
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });

  const failure = (
    result: Extract<AtomCommandResult<unknown, unknown>, { readonly _tag: "Failure" }>,
    fallback: string,
  ) =>
    isAtomCommandInterrupted(result)
      ? null
      : (thrownErrorMessage(squashAtomCommandFailure(result), m) ?? fallback);

  /** Resolves null once the branch is open, or the reason it did not start. */
  const start = async (input: {
    readonly threadRef: ScopedThreadRef;
    readonly passage: PassageSelector;
    readonly question: string;
    readonly mode: PassageBranchMode;
  }): Promise<string | null> => {
    const { threadRef, passage, mode } = input;
    const source = readThreadShell(threadRef);
    if (source === null) return m(msg("The source thread is not loaded."));
    const item = findPassageResponseItem(threadRef, passage);
    const runId = item?.item.runId ?? null;
    const question = input.question.trim();
    const text = `${serializeAssistantCitation(citationOfPassage(threadRef, passage))}\n\n${question}`;
    const title = branchTitle(question, passage);
    const origin = { threadId: threadRef.threadId, runId, ...passage };
    const targetThreadId = newThreadId();
    const targetRef = scopeThreadRef(threadRef.environmentId, targetThreadId);
    const message = {
      messageId: newMessageId(),
      role: "user" as const,
      text,
      attachments: [],
    };

    if (mode === "continue") {
      if (item === null || runId === null) {
        return m(msg("This response's run is not available to continue from. Use New instead."));
      }
      const fork = await forkFromRun({
        environmentId: threadRef.environmentId,
        input: {
          sourceThreadId: item.sourceThreadId,
          targetThreadId,
          runId,
          title,
          branchOrigin: { mode: "continue", ...origin },
        },
      });
      if (fork._tag === "Failure") {
        return failure(fork, m(msg("Could not continue from this passage."))) ?? "";
      }
      // A fork that never got its question is removed, so a failed branch leaves no thread.
      const discard = () =>
        void deleteThread({
          environmentId: threadRef.environmentId,
          input: { threadId: targetThreadId, onlyIfUnused: true },
        });
      if (!(await waitForThreadShell(targetRef))) {
        discard();
        return m(msg("The branch was created, but it did not reach this client."));
      }
      const branch = readThreadShell(targetRef);
      const turn = await startTurn({
        environmentId: threadRef.environmentId,
        input: {
          threadId: targetThreadId,
          message,
          titleSeed: question,
          runtimeMode: branch?.runtimeMode ?? source.runtimeMode,
          interactionMode: branch?.interactionMode ?? source.interactionMode,
          createdAt: new Date().toISOString(),
        },
      });
      if (turn._tag === "Failure") {
        discard();
        return failure(turn, m(msg("Could not send the branch's question."))) ?? "";
      }
    } else {
      // Thread and first message commit together, so a failed launch leaves no empty thread.
      const launch = await startTurn({
        environmentId: threadRef.environmentId,
        input: {
          threadId: targetThreadId,
          message,
          modelSelection: source.modelSelection,
          titleSeed: question,
          runtimeMode: source.runtimeMode,
          interactionMode: source.interactionMode,
          bootstrap: {
            createThread: {
              projectId: source.projectId,
              title,
              modelSelection: source.modelSelection,
              runtimeMode: source.runtimeMode,
              interactionMode: source.interactionMode,
              branch: source.branch,
              worktreePath: source.worktreePath,
              createdAt: new Date().toISOString(),
              branchOrigin: { mode: "new", ...origin },
            },
          },
          createdAt: new Date().toISOString(),
        },
      });
      if (launch._tag === "Failure") {
        return failure(launch, m(msg("Could not start a new branch."))) ?? "";
      }
      if (!(await waitForThreadShell(targetRef))) {
        return m(msg("The branch was created, but it did not reach this client."));
      }
    }
    await navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(targetRef) });
    return null;
  };

  return { start };
}
