import { useAtomValue } from "@effect/atom-react";
import { arrayElementsEqual } from "@t3tools/client-runtime/state/entities";
import type {
  AssistantCitation,
  EnvironmentId,
  OrchestrationV2ThreadShell,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import type { AssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import {
  createPassageNoteAtoms,
  type PassageNote,
  type PassageNotesTarget,
  type PassageSelection,
} from "@t3tools/client-runtime/state/passage-notes";
import {
  createPassageBranchAtoms,
  type PassageBranch,
} from "@t3tools/client-runtime/state/passage-branches";
import { create } from "zustand";

import { connectionAtomRuntime } from "../../../connection/runtime";
import {
  useProject,
  useQuietThreadShell,
  useQuietThreadProjection,
  useThreadStatus,
  useThreadError,
} from "../../../state/entities";
import { useEnvironmentQuery } from "../../../state/query";
import { orchestrationEnvironment } from "../../../state/orchestration";
import { environmentThreadShells } from "../../../state/threads";

export const passageNotesStore = createPassageNoteAtoms(connectionAtomRuntime);
export const passageBranchesStore = createPassageBranchAtoms(connectionAtomRuntime);

/** Native forks can outlive their live shell; load their read-only detail before ending a path. */
export function usePassageAncestorThread(threadRef: ScopedThreadRef | null) {
  const shell = useQuietThreadShell(threadRef);
  const lookupRef = threadRef !== null && shell === null ? threadRef : null;
  const detail = useQuietThreadProjection(lookupRef)?.projection ?? null;
  const status = useThreadStatus(lookupRef);
  const error = useThreadError(lookupRef);
  return {
    thread: shell ?? detail?.thread ?? null,
    pending: lookupRef !== null && detail === null && status !== "deleted" && error === null,
    missing: lookupRef !== null && status === "deleted",
    error,
  };
}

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

/**
 * Another thread's branch link, read from the same project folder as the thread being viewed:
 * a branch and every thread on its path share one project.
 */
export function usePassageBranchOriginAt(
  environmentId: EnvironmentId,
  cwd: string,
  threadId: string | null,
) {
  return useEnvironmentQuery(
    threadId === null
      ? null
      : passageBranchesStore.origin({ environmentId, input: { cwd, threadId } }),
  );
}

/** The branches listed under another thread of the viewed thread's project. */
export function usePassageBranchChildrenAt(
  environmentId: EnvironmentId,
  cwd: string,
  threadId: string | null,
) {
  return useEnvironmentQuery(
    threadId === null
      ? null
      : passageBranchesStore.children({ environmentId, input: { cwd, threadId } }),
  );
}

const EMPTY_SHELLS: ReadonlyArray<OrchestrationV2ThreadShell> = [];
const EMPTY_BRANCHES: ReadonlyArray<PassageBranch> = [];
const EMPTY_SHELLS_ATOM = Atom.make(EMPTY_SHELLS).pipe(
  Atom.withLabel("t4-passage-linked-shells:none"),
);

// Keyed by the ids, so a thread's linked rows subscribe to those shells only, not the whole list.
const passageLinkedShellsAtom = Atom.family((key: string) => {
  const { environmentId, threadIds } = JSON.parse(key) as {
    readonly environmentId: EnvironmentId;
    readonly threadIds: ReadonlyArray<string>;
  };
  let previous = EMPTY_SHELLS;
  return Atom.make((get) => {
    const next = threadIds.flatMap((threadId) => {
      const shell = get(
        environmentThreadShells.quietThreadShellAtom({
          environmentId,
          threadId: ThreadId.make(threadId),
        }),
      );
      return shell === null ? [] : [shell.source];
    });
    if (arrayElementsEqual(previous, next)) return previous;
    previous = next;
    return next;
  }).pipe(Atom.withLabel(`t4-passage-linked-shells:${key}`));
});

/** A thread's passage links for its Related threads rows: its source, its branches, their shells. */
export function usePassageRelationships(threadRef: ScopedThreadRef) {
  const origin = usePassageBranchOrigin(threadRef);
  const children = usePassageBranchChildren(threadRef);
  const source = origin.data?.branch ?? null;
  const branches = children.data?.branches ?? EMPTY_BRANCHES;
  const threadIds = [
    ...(source === null ? [] : [source.parentThreadId]),
    ...branches.map((branch) => branch.childThreadId),
  ].sort();
  const shells = useAtomValue(
    threadIds.length === 0
      ? EMPTY_SHELLS_ATOM
      : passageLinkedShellsAtom(
          JSON.stringify({ environmentId: threadRef.environmentId, threadIds }),
        ),
  );
  return { origin: source, children: branches, shells };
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
