import {
  passageOfNote,
  type PassageNote,
  type PassageSelection,
} from "@t3tools/client-runtime/state/passage-notes";
import type { MessageId, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { StickyNoteIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { resolveAssistantCitationRange } from "~/lib/assistantTextSelection";
import { Button } from "../../ui/button";
import { observePassageHighlights, passageAtPoint } from "./passageHighlights";
import { PassageBranchChips } from "./PassageBranches";
import { usePassageBranchChildren, usePassageDraftStore, usePassageNotes } from "./passageState";

const EMPTY_NOTES: ReadonlyArray<PassageNote> = [];

function preview(text: string, limit = 48) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= limit ? flat : `${flat.slice(0, limit - 1)}…`;
}

/**
 * The notes and branches of one response: marks on its text and chips under it. Marks are CSS
 * highlights over the rendered text, so the response itself is never changed.
 */
export function PassageMarks({
  threadRef,
  messageId,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly messageId: MessageId;
}) {
  const gt = useGT();
  const containerRef = useRef<HTMLDivElement>(null);
  const [source, setSource] = useState<HTMLElement | null>(null);
  const openDraft = usePassageDraftStore((store) => store.open);
  const query = usePassageNotes(threadRef);
  const target = query.target;
  // The list keeps its identity while unchanged, so the effects below run only on real edits.
  const threadNotes = query.data?.notes ?? EMPTY_NOTES;
  const notes = threadNotes.filter((note) => note.anchor.messageId === messageId);
  const branchCount =
    usePassageBranchChildren(threadRef).data?.branches.filter(
      (branch) => branch.anchor.messageId === messageId,
    ).length ?? 0;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- finds the rendered response beside this row once it mounts; the source element is owned by AssistantCitationSource
  useEffect(() => {
    const row = containerRef.current?.parentElement;
    const found = row?.querySelector<HTMLElement>(
      `[data-assistant-citation-source="${CSS.escape(messageId)}"]`,
    );
    setSource(found ?? null);
  }, [messageId]);

  const { environmentId, threadId } = threadRef;
  const cwd = target?.cwd ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers CSS highlights for this response's notes and opens a note when its mark is clicked
  useEffect(() => {
    const own = threadNotes.filter((note) => note.anchor.messageId === messageId);
    if (source === null || cwd === null || own.length === 0) return;
    const passages = new Map<PassageSelection, PassageNote>(
      own.map((note) => [passageOfNote(note), note]),
    );
    let resolved: ReadonlyArray<{ passage: PassageSelection; range: Range }> = [];
    const dispose = observePassageHighlights({
      source,
      name: "t4-passage-note",
      passages: [...passages.keys()],
      onResolved: (ranges) => {
        resolved = ranges;
      },
    });
    const onClick = (event: MouseEvent) => {
      if (window.getSelection()?.isCollapsed === false) return;
      const hit = passageAtPoint(resolved, event.clientX, event.clientY);
      const note = hit ? passages.get(hit.passage) : undefined;
      if (!hit || !note) return;
      openDraft({
        kind: "note",
        threadRef: { environmentId, threadId },
        target: { cwd, threadId },
        passage: hit.passage,
        note,
        anchor: hit.range.getBoundingClientRect(),
      });
    };
    source.addEventListener("click", onClick);
    return () => {
      source.removeEventListener("click", onClick);
      dispose();
    };
  }, [source, cwd, threadNotes, messageId, environmentId, threadId, openDraft]);

  const openNote = (note: PassageNote) => {
    if (target === null) return;
    const passage = passageOfNote(note);
    const range = source === null ? null : resolveAssistantCitationRange(source, passage);
    openDraft({
      kind: "note",
      threadRef,
      target,
      passage,
      note,
      anchor: (range ?? containerRef.current)?.getBoundingClientRect() ?? new DOMRect(),
    });
  };

  return (
    <div
      ref={containerRef}
      data-passage-marks={messageId}
      className={notes.length + branchCount === 0 ? "hidden" : "mt-1 flex flex-wrap gap-1"}
    >
      <PassageBranchChips threadRef={threadRef} messageId={messageId} source={source} />
      {notes.map((note) => (
        <Button
          key={note.id}
          type="button"
          size="micro"
          variant="ghost"
          title={note.comment || note.anchor.quote}
          aria-label={gt("Open note on {quote}", { quote: preview(note.anchor.quote, 80) })}
          onClick={() => openNote(note)}
        >
          <StickyNoteIcon aria-hidden />
          <span className="max-w-56 truncate">{preview(note.comment || note.anchor.quote)}</span>
        </Button>
      ))}
    </div>
  );
}
