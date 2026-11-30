import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  passageBranchLinkWrite,
  passageBranchOriginWrite,
  passageBranchRecord,
  type PassageBranch,
  type PassageBranchMode,
} from "@t3tools/client-runtime/state/passage-branches";
import type { PassageSelection } from "@t3tools/client-runtime/state/passage-notes";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import { CommandId, ThreadId, type EnvironmentId, type ScopedThreadRef } from "@t3tools/contracts";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import { useNavigate } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import { msg } from "gt-react";
import { useRef } from "react";

import { m } from "~/i18n/messages";
import { newMessageId, newThreadId, randomUUID } from "~/lib/utils";
import { useComposerDraftStore } from "../../../composerDraftStore";
import { buildThreadRouteParams } from "../../../threadRoutes";
import { readThreadShell, readThreadTurnItems, waitForThreadShell } from "../../../state/entities";
import { threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useOrchestrationCommand } from "../../../state/use-orchestration-command";
import { toastManager } from "../../ui/toast";
import { citationOfPassage, passageBranchesStore } from "./passageState";

/** The response item that holds a passage, when this client has it loaded. */
export function findPassageResponseItem(
  threadRef: ScopedThreadRef,
  passage: PassageSelection,
): ThreadStructureVisibleTurnItem | null {
  return (
    readThreadTurnItems(threadRef).find(
      (projected) =>
        projected.item.type === "assistant_message" &&
        projected.item.messageId === passage.messageId,
    ) ?? null
  );
}

function branchTitle(question: string, passage: PassageSelection): string {
  const line = (question.split("\n").find((text) => text.trim()) ?? passage.text)
    .replace(/\s+/g, " ")
    .trim();
  return line.length <= 72 ? line : `${line.slice(0, 71)}…`;
}

type Failure = Extract<AtomCommandResult<unknown, unknown>, { readonly _tag: "Failure" }>;

function failureMessage(result: Failure, fallback: string): string | null {
  return isAtomCommandInterrupted(result)
    ? null
    : (thrownErrorMessage(squashAtomCommandFailure(result), m) ?? fallback);
}

/** Writes the parent's pointer to a branch; safe to repeat, so it doubles as the repair. */
export function usePassageBranchLinkRepair() {
  const write = useAtomCommand(passageBranchesStore.write, { reportFailure: false });
  return async (input: {
    readonly environmentId: EnvironmentId;
    readonly cwd: string;
    readonly branch: PassageBranch;
  }) => {
    const result = await write({
      environmentId: input.environmentId,
      input: {
        cwd: input.cwd,
        parentThreadId: input.branch.parentThreadId,
        childThreadId: input.branch.childThreadId,
        ...passageBranchLinkWrite(input.branch),
      },
    });
    return result._tag === "Failure"
      ? (failureMessage(result, m(msg("Could not save the link to this branch."))) ?? "")
      : null;
  };
}

/**
 * Starts a branch from a passage as an ordinary thread: `continue` forks natively at the passage's
 * run, `new` launches a thread carrying only the quote. Both send quote and question first. The
 * origin file is written before the thread is created and the parent's pointer after.
 */
export function usePassageBranch() {
  const navigate = useNavigate();
  const forkFromRun = useAtomCommand(threadEnvironment.forkFromRun, { reportFailure: false });
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  const writeFile = useAtomCommand(passageBranchesStore.write, { reportFailure: false });
  const repairLink = usePassageBranchLinkRepair();
  // A retry replays T3's receipt instead of allocating another chat after a lost reply.
  const attempts = useRef(
    new Map<
      string,
      {
        branch: PassageBranch;
        messageId: ReturnType<typeof newMessageId>;
        forkCommandId: CommandId;
        turnCommandId: CommandId;
      }
    >(),
  );

  /** Resolves null once the branch is open, or the reason it did not start. */
  const start = async (input: {
    readonly threadRef: ScopedThreadRef;
    readonly cwd: string;
    readonly passage: PassageSelection;
    readonly question: string;
    readonly mode: PassageBranchMode;
  }): Promise<string | null> => {
    const { threadRef, passage, mode, cwd } = input;
    const source = readThreadShell(threadRef);
    if (source === null) return m(msg("The source thread is not loaded."));
    const item = mode === "continue" ? findPassageResponseItem(threadRef, passage) : null;
    if (mode === "continue" && (item === null || item.item.runId === null)) {
      return m(msg("This response's run is not available to continue from. Use New instead."));
    }
    const question = input.question.trim();
    const text = `${serializeAssistantCitation(citationOfPassage(threadRef, passage))}\n\n${question}`;
    const title = branchTitle(question, passage);
    const attemptKey = JSON.stringify([threadRef, cwd, passage, question, mode]);
    let attempt = attempts.current.get(attemptKey);
    if (attempt === undefined) {
      // The fork point is the run's owner, which differs from the viewed thread for inherited rows.
      const branch = passageBranchRecord({
        environmentId: threadRef.environmentId,
        parentThreadId: threadRef.threadId,
        childThreadId: newThreadId(),
        mode,
        passage,
        forkedFrom:
          item === null || item.item.runId === null
            ? null
            : { threadId: item.sourceThreadId, runId: item.item.runId },
        now: DateTime.nowUnsafe(),
      });
      attempt = {
        branch,
        messageId: newMessageId(),
        forkCommandId: CommandId.make(randomUUID()),
        turnCommandId: CommandId.make(randomUUID()),
      };
      attempts.current.set(attemptKey, attempt);
    }
    const { branch } = attempt;
    const childThreadId = ThreadId.make(branch.childThreadId);
    const childRef = scopeThreadRef(threadRef.environmentId, childThreadId);
    const origin = await writeFile({
      environmentId: threadRef.environmentId,
      input: {
        cwd,
        parentThreadId: branch.parentThreadId,
        childThreadId,
        ...passageBranchOriginWrite(branch),
      },
    });
    if (origin._tag === "Failure") {
      return (
        failureMessage(
          origin,
          m(msg("Could not save the branch record, so no branch was created.")),
        ) ?? ""
      );
    }
    const message = { messageId: attempt.messageId, role: "user" as const, text, attachments: [] };
    const createdAt = branch.createdAt;

    let questionError: string | null = null;
    if (mode === "continue" && item !== null && item.item.runId !== null) {
      const fork = await forkFromRun({
        environmentId: threadRef.environmentId,
        input: {
          commandId: attempt.forkCommandId,
          sourceThreadId: item.sourceThreadId,
          targetThreadId: childThreadId,
          runId: item.item.runId,
          title,
        },
      });
      if (fork._tag === "Failure") {
        return failureMessage(fork, m(msg("Could not continue from this passage."))) ?? "";
      }
    } else {
      // Atomic launch may commit before a reply is lost; retries keep its command and message ids.
      const launch = await startTurn({
        environmentId: threadRef.environmentId,
        input: {
          commandId: attempt.turnCommandId,
          threadId: childThreadId,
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
              createdAt,
            },
          },
          createdAt,
        },
      });
      if (launch._tag === "Failure") {
        return failureMessage(launch, m(msg("Could not start a new branch."))) ?? "";
      }
    }

    const linkError = await repairLink({ environmentId: threadRef.environmentId, cwd, branch });
    const reached = await waitForThreadShell(childRef);
    if (mode === "continue" && reached) {
      const child = readThreadShell(childRef);
      const turn = await startTurn({
        environmentId: threadRef.environmentId,
        input: {
          commandId: attempt.turnCommandId,
          threadId: childThreadId,
          message,
          titleSeed: question,
          runtimeMode: child?.runtimeMode ?? source.runtimeMode,
          interactionMode: child?.interactionMode ?? source.interactionMode,
          createdAt,
        },
      });
      if (turn._tag === "Failure") {
        // A lost reply is uncertain: keep the draft, but ask the user to inspect the branch first.
        useComposerDraftStore.getState().setPrompt(childRef, text);
        questionError =
          failureMessage(turn, m(msg("Could not confirm the question was sent."))) ??
          m(msg("Could not confirm the question was sent."));
      }
    }
    if (linkError !== null) {
      toastManager.add({
        type: "warning",
        title: m(msg("Branch created, but the source thread does not link to it yet.")),
        ...(linkError ? { description: linkError } : {}),
      });
    }
    if (!reached) {
      if (mode === "continue") useComposerDraftStore.getState().setPrompt(childRef, text);
      toastManager.add({
        type: "error",
        title: m(msg("The branch was created, but it has not reached this client yet.")),
        description: m(msg("Reconnect and open it from the sidebar.")),
      });
      return null;
    }
    if (questionError !== null) {
      toastManager.add({
        type: "error",
        title: m(
          msg(
            "Branch created. Check its messages before resending the question from the composer.",
          ),
        ),
        description: questionError,
      });
    }
    await navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(childRef) });
    return null;
  };

  return { start };
}
