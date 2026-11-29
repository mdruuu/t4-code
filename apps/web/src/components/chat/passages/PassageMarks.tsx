import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { MessageId, PassageNote, PassageSelector, ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { GitBranchIcon, StickyNoteIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { resolveAssistantCitationRange } from "~/lib/assistantTextSelection";
import { buildThreadRouteParams } from "../../../threadRoutes";
import { useThreadRelationshipShells } from "../../../state/entities";
import { useEnvironmentQuery } from "../../../state/query";
import { Button } from "../../ui/button";
import { threadRelationshipStatusLabel } from "../ThreadRelationshipIcon";
import { observePassageHighlights, passageAtPoint } from "./passageHighlights";
import { passageEnvironment, usePassageDraftStore } from "./passageState";

const EMPTY_NOTES: ReadonlyArray<PassageNote> = [];

function preview(text: string, limit = 48) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= limit ? flat : `${flat.slice(0, limit - 1)}…`;
}

/** This thread's notes, read once per thread however many responses show them. */
export function useThreadPassageNotes(threadRef: ScopedThreadRef | null) {
  const query = useEnvironmentQuery(
    threadRef === null
      ? null
      : passageEnvironment.notes({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId },
        }),
  );
  return query.data?.notes ?? EMPTY_NOTES;
}

/**
 * The notes and branch sources of one response: marks on its text and chips under it. Marks are
 * CSS highlights over the rendered text, so the response itself is never changed.
 */
export function PassageMarks({
  threadRef,
  messageId,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly messageId: MessageId;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const containerRef = useRef<HTMLDivElement>(null);
  const [source, setSource] = useState<HTMLElement | null>(null);
  const openDraft = usePassageDraftStore((store) => store.open);
  const { environmentId, threadId } = threadRef;
  // Both lists keep their identity while unchanged, so the effects below run only on real edits.
  const threadNotes = useThreadPassageNotes(threadRef);
  const relationshipShells = useThreadRelationshipShells(threadRef);
  const notes = threadNotes.filter((note) => note.messageId === messageId);
  const branches = relationshipShells.filter(
    (thread) =>
      thread.branchOrigin?.threadId === threadId &&
      thread.branchOrigin.messageId === messageId &&
      thread.id !== threadId,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- finds the rendered response beside this row once it mounts; the source element is owned by AssistantCitationSource
  useEffect(() => {
    const row = containerRef.current?.parentElement;
    const found = row?.querySelector<HTMLElement>(
      `[data-assistant-citation-source="${CSS.escape(messageId)}"]`,
    );
    setSource(found ?? null);
  }, [messageId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers CSS highlights for this response's notes and opens a note when its mark is clicked
  useEffect(() => {
    const own = threadNotes.filter((note) => note.messageId === messageId);
    if (source === null || own.length === 0) return;
    let resolved: ReadonlyArray<{ passage: PassageSelector; range: Range }> = [];
    const dispose = observePassageHighlights({
      source,
      name: "t4-passage-note",
      passages: own,
      onResolved: (ranges) => {
        resolved = ranges;
      },
    });
    const onClick = (event: MouseEvent) => {
      if (window.getSelection()?.isCollapsed === false) return;
      const hit = passageAtPoint(resolved, event.clientX, event.clientY);
      const note = hit ? own.find((entry) => entry === hit.passage) : undefined;
      if (!hit || !note) return;
      openDraft({
        kind: "note",
        threadRef: { environmentId, threadId },
        passage: note,
        note,
        anchor: hit.range.getBoundingClientRect(),
      });
    };
    source.addEventListener("click", onClick);
    return () => {
      source.removeEventListener("click", onClick);
      dispose();
    };
  }, [source, threadNotes, messageId, environmentId, threadId, openDraft]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers CSS highlights over the passages branches started from
  useEffect(() => {
    const passages = relationshipShells.flatMap((thread) =>
      thread.branchOrigin?.threadId === threadId &&
      thread.branchOrigin.messageId === messageId &&
      thread.id !== threadId
        ? [thread.branchOrigin]
        : [],
    );
    if (source === null || passages.length === 0) return;
    return observePassageHighlights({ source, name: "t4-passage-branch", passages });
  }, [source, relationshipShells, messageId, threadId]);

  const openNote = (note: PassageNote) => {
    const range = source === null ? null : resolveAssistantCitationRange(source, note);
    openDraft({
      kind: "note",
      threadRef,
      passage: note,
      note,
      anchor: (range ?? containerRef.current)?.getBoundingClientRect() ?? new DOMRect(),
    });
  };

  return (
    <div
      ref={containerRef}
      data-passage-marks={messageId}
      className={notes.length + branches.length === 0 ? "hidden" : "mt-1 flex flex-wrap gap-1"}
    >
      {branches.map((thread) => {
        const mode = thread.branchOrigin?.mode;
        const status = thread.activityRunStatus ?? thread.status;
        return (
          <Button
            key={thread.id}
            type="button"
            size="micro"
            variant="outline"
            title={thread.branchOrigin?.text}
            aria-label={gt("Open branch {title}", { title: thread.title })}
            onClick={() =>
              void navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams(scopeThreadRef(threadRef.environmentId, thread.id)),
              })
            }
          >
            <GitBranchIcon aria-hidden />
            <span className="text-muted-foreground">
              {mode === "new"
                ? gt("New", { $context: "branch mode: fresh conversation" })
                : gt("Continue", { $context: "branch mode: keeps the conversation history" })}
            </span>
            <span className="max-w-48 truncate">{thread.title}</span>
            {status ? (
              <span className="text-muted-foreground">
                {threadRelationshipStatusLabel(status, m)}
              </span>
            ) : null}
          </Button>
        );
      })}
      {notes.map((note) => (
        <Button
          key={note.id}
          type="button"
          size="micro"
          variant="ghost"
          title={note.body || note.text}
          aria-label={gt("Open note on {quote}", { quote: preview(note.text, 80) })}
          onClick={() => openNote(note)}
        >
          <StickyNoteIcon aria-hidden />
          <span className="max-w-56 truncate">{preview(note.body || note.text)}</span>
        </Button>
      ))}
    </div>
  );
}
