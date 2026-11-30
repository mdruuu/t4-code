import type { AssistantCitation, ScopedThreadRef } from "@t3tools/contracts";
import type { AssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import {
  createPassageNoteAtoms,
  type PassageNote,
  type PassageNotesTarget,
  type PassageSelection,
} from "@t3tools/client-runtime/state/passage-notes";
import { createPassageBranchAtoms } from "@t3tools/client-runtime/state/passage-branches";
import { create } from "zustand";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { useProject, useQuietThreadShell } from "../../../state/entities";
import { useEnvironmentQuery } from "../../../state/query";
import { orchestrationEnvironment } from "../../../state/orchestration";

export const passageNotesStore = createPassageNoteAtoms(connectionAtomRuntime);
export const passageBranchesStore = createPassageBranchAtoms(connectionAtomRuntime);

/** Absence from the live shell alone does not mean a settled or archived chat was deleted. */
export function usePassageThreadTarget(threadRef: ScopedThreadRef | null) {
  const thread = useQuietThreadShell(threadRef);
  const lookup = useEnvironmentQuery(
    threadRef !== null && thread === null
      ? orchestrationEnvironment.threadLinkMetadata({
          environmentId: threadRef.environmentId,
          input: { threadIds: [threadRef.threadId] },
        })
      : null,
  );
  const metadata = threadRef === null ? null : (lookup.data?.[threadRef.threadId] ?? null);
  const missing =
    threadRef !== null &&
    thread === null &&
    lookup.isSuccess &&
    !lookup.isPending &&
    metadata === null;
  return {
    thread,
    title: thread?.title ?? metadata?.title ?? null,
    missing,
    available: thread !== null || (lookup.error === null && metadata !== null),
    error: lookup.error,
  };
}

/**
 * Where a thread's notes live: its project's own folder, never the thread's worktree, so notes
 * stay put when a worktree goes. Null until the project reaches this client.
 */
export function usePassageNotesTarget(
  threadRef: ScopedThreadRef | null,
): PassageNotesTarget | null {
  const shell = useQuietThreadShell(threadRef);
  const project = useProject(
    shell === null ? null : { environmentId: shell.environmentId, projectId: shell.projectId },
  );
  if (threadRef === null || project === null) return null;
  return { cwd: project.workspaceRoot, threadId: threadRef.threadId };
}

/** The one thread query shared by its marks, load status and note editor. */
export function usePassageNotes(threadRef: ScopedThreadRef | null) {
  const target = usePassageNotesTarget(threadRef);
  const query = useEnvironmentQuery(
    threadRef === null || target === null
      ? null
      : passageNotesStore.notes({ environmentId: threadRef.environmentId, input: target }),
  );
  return { target, ...query };
}

/** Branches started from passages of this thread, for chips under their responses. */
export function usePassageBranchChildren(threadRef: ScopedThreadRef | null) {
  const target = usePassageNotesTarget(threadRef);
  const query = useEnvironmentQuery(
    threadRef === null || target === null
      ? null
      : passageBranchesStore.children({ environmentId: threadRef.environmentId, input: target }),
  );
  return { target, ...query };
}

/** The passage this thread branched from, if it is a branch. */
export function usePassageBranchOrigin(threadRef: ScopedThreadRef | null) {
  const target = usePassageNotesTarget(threadRef);
  const query = useEnvironmentQuery(
    threadRef === null || target === null
      ? null
      : passageBranchesStore.origin({ environmentId: threadRef.environmentId, input: target }),
  );
  return { target, ...query };
}

export function passageOfCitation(citation: AssistantCitation): PassageSelection {
  return {
    messageId: citation.messageId,
    text: citation.text,
    start: citation.start,
    end: citation.end,
    prefix: citation.prefix,
    suffix: citation.suffix,
  };
}

export function citationOfPassage(
  threadRef: ScopedThreadRef,
  passage: PassageSelection,
): AssistantCitation {
  return { version: 1, ...threadRef, ...passage };
}

/** The note or branch being written for a selected passage; one at a time across timelines. */
export type PassageDraft =
  | {
      readonly kind: "note";
      readonly threadRef: ScopedThreadRef;
      readonly target: PassageNotesTarget;
      readonly passage: PassageSelection;
      readonly note: PassageNote | null;
      readonly anchor: DOMRect;
    }
  | {
      readonly kind: "branch";
      readonly threadRef: ScopedThreadRef;
      readonly target: PassageNotesTarget;
      readonly passage: PassageSelection;
      readonly anchor: DOMRect;
    };

export const usePassageDraftStore = create<{
  readonly draft: PassageDraft | null;
  readonly open: (draft: PassageDraft) => void;
  readonly close: () => void;
}>((set) => ({
  draft: null,
  open: (draft) => set({ draft }),
  close: () => set({ draft: null }),
}));

/** Opens the note card for a passage the selection toolbar captured. */
export function openPassageNoteDraft(
  threadRef: ScopedThreadRef,
  target: PassageNotesTarget,
  citation: AssistantCitation,
  sourceAnchor: AssistantCitationSourceAnchor,
) {
  usePassageDraftStore.getState().open({
    kind: "note",
    threadRef,
    target,
    passage: passageOfCitation(citation),
    note: null,
    anchor: sourceAnchor.range.getBoundingClientRect(),
  });
}

/** Opens the branch card for a passage the selection toolbar captured. */
export function openPassageBranchDraft(
  threadRef: ScopedThreadRef,
  target: PassageNotesTarget,
  citation: AssistantCitation,
  sourceAnchor: AssistantCitationSourceAnchor,
) {
  usePassageDraftStore.getState().open({
    kind: "branch",
    threadRef,
    target,
    passage: passageOfCitation(citation),
    anchor: sourceAnchor.range.getBoundingClientRect(),
  });
}
