import type {
  AssistantCitation,
  PassageNote,
  PassageSelector,
  ScopedThreadRef,
} from "@t3tools/contracts";
import type { AssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import { createPassageNoteAtoms } from "@t3tools/client-runtime/state/passage-notes";
import { create } from "zustand";

import { connectionAtomRuntime } from "../../../connection/runtime";

export const passageEnvironment = createPassageNoteAtoms(connectionAtomRuntime);

function passageOfCitation(citation: AssistantCitation): PassageSelector {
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
  passage: PassageSelector,
): AssistantCitation {
  return { version: 1, ...threadRef, ...passage };
}

/** The note or branch being written for a selected passage; one at a time across timelines. */
export type PassageDraft =
  | {
      readonly kind: "note";
      readonly threadRef: ScopedThreadRef;
      readonly passage: PassageSelector;
      readonly note: PassageNote | null;
      readonly anchor: DOMRect;
    }
  | {
      readonly kind: "branch";
      readonly threadRef: ScopedThreadRef;
      readonly passage: PassageSelector;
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

/** Opens the note or branch card for a passage the selection toolbar captured. */
export function openPassageDraft(
  threadRef: ScopedThreadRef,
  action: "note" | "branch",
  citation: AssistantCitation,
  sourceAnchor: AssistantCitationSourceAnchor,
) {
  const passage = passageOfCitation(citation);
  const anchor = sourceAnchor.range.getBoundingClientRect();
  usePassageDraftStore
    .getState()
    .open(
      action === "note"
        ? { kind: "note", threadRef, passage, note: null, anchor }
        : { kind: "branch", threadRef, passage, anchor },
    );
}
