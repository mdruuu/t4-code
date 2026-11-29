import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  deriveThreadRelationshipGraph,
  relationshipParentThreadId,
  threadAncestorPath,
  threadBranchChildren,
} from "@t3tools/client-runtime/state/thread-relationships";
import type {
  EnvironmentId,
  OrchestrationV2ThreadShell,
  PassageOutlineEntry,
  PassageSelector,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CornerLeftUpIcon,
  ListTreeIcon,
  StickyNoteIcon,
} from "lucide-react";
import { useState } from "react";

import { assistantCitationNavigation } from "../../../lib/assistantCitationNavigation";
import { useArchivedThreadSnapshots } from "../../../lib/archivedThreadsState";
import { buildThreadRouteParams } from "../../../threadRoutes";
import { useQuietThreadProjection } from "../../../state/entities";
import { useEnvironmentQuery } from "../../../state/query";
import { environmentThreadShells } from "../../../state/threads";
import { cn } from "~/lib/utils";
import { ThreadDetailsControl } from "../ThreadDetailsControl";
import { ThreadDetailsSection } from "../ThreadDetailsSection";
import { threadRelationshipStatusLabel } from "../ThreadRelationshipIcon";
import { THREAD_DETAILS_PANEL_ICON_CLASS } from "../threadDetailsPanelStyles";
import { useThreadPassageNotes } from "./PassageMarks";
import { citationOfPassage, passageEnvironment } from "./passageState";

const OUTLINE_KIND_LABEL: Record<PassageOutlineEntry["kind"], string> = {
  topic: "TOPIC",
  decision: "DECISION",
  definition: "DEFINITION",
  correction: "CORRECTION",
  preference: "PREFERENCE",
  working: "WORKING",
  question: "QUESTION",
  finished: "FINISHED",
  error: "ERROR",
};

/** Entries can repeat within a response, so a key counts earlier twins. */
function keyedEntries(entries: ReadonlyArray<PassageOutlineEntry>) {
  const seen = new Map<string, number>();
  return entries.map((entry) => {
    const base = `${entry.messageId}\u001f${entry.kind}\u001f${entry.text}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return { key: `${base}\u001f${count}`, entry };
  });
}

function preview(text: string, limit = 64) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= limit ? flat : `${flat.slice(0, limit - 1)}…`;
}

/** Goes to a passage of a thread, scrolling its (virtualized) timeline to it and marking it. */
function usePassageNavigation() {
  const navigate = useNavigate();
  return (
    threadRef: ScopedThreadRef,
    passage: PassageSelector,
    thread: Pick<OrchestrationV2ThreadShell, "lineage"> | null,
  ) => void navigate(assistantCitationNavigation(citationOfPassage(threadRef, passage), thread));
}

/**
 * A response's labelled lines (`DECISION:`, `[FINISHED: ...]`, ...). Read from the environment
 * only while shown, so the panel never fetches every related chat's history up front.
 */
export function PassageOutlineEntries({
  threadRef,
  thread,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly thread: Pick<OrchestrationV2ThreadShell, "lineage"> | null;
}) {
  const goToPassage = usePassageNavigation();
  const outline = useEnvironmentQuery(
    passageEnvironment.outline({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    }),
  );
  if (outline.data === null) {
    return (
      <p className="px-2.5 py-1 text-2xs text-muted-foreground">
        {outline.error ?? <T>Reading outline…</T>}
      </p>
    );
  }
  if (outline.data.entries.length === 0) {
    return (
      <p className="px-2.5 py-1 text-2xs text-muted-foreground">
        <T>No outline entries in its responses.</T>
      </p>
    );
  }
  return (
    <ol className="m-0 list-none p-0">
      {outline.data.truncated ? (
        <li className="px-2.5 py-0.5 text-2xs text-muted-foreground">
          <T>Showing the most recent entries.</T>
        </li>
      ) : null}
      {keyedEntries(outline.data.entries).map(({ key, entry }) => (
        <li key={key}>
          <ThreadDetailsControl
            size="sm"
            variant="ghost"
            part="row"
            multiline
            title={entry.text}
            onClick={() =>
              goToPassage(
                threadRef,
                {
                  messageId: entry.messageId,
                  text: entry.text,
                  start: 0,
                  end: entry.text.length,
                  prefix: "",
                  suffix: "",
                },
                thread,
              )
            }
          >
            <span
              className={cn(
                "shrink-0 font-mono text-3xs tracking-wide",
                entry.kind === "error" ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {OUTLINE_KIND_LABEL[entry.kind]}
            </span>
            <span className="min-w-0 flex-1 truncate text-left text-xs">{entry.text}</span>
          </ThreadDetailsControl>
        </li>
      ))}
    </ol>
  );
}

/** The expand control a related-thread row gets for its outline. */
export function PassageOutlineToggle({
  expanded,
  title,
  onToggle,
}: {
  readonly expanded: boolean;
  readonly title: string;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  return (
    <ThreadDetailsControl
      size="icon-xs"
      variant="ghost"
      part="icon"
      aria-expanded={expanded}
      aria-label={
        expanded
          ? gt("Hide outline of {title}", { title })
          : gt("Show outline of {title}", { title })
      }
      onClick={onToggle}
    >
      <ChevronDownIcon
        aria-hidden
        className={cn("size-3.5 transition-transform", !expanded && "-rotate-90")}
      />
    </ThreadDetailsControl>
  );
}

/**
 * Where this thread sits among its branches: the path from its root, back and forward through
 * visited chats, its siblings, the passage it came from, its notes, and its own outline. Built
 * from the shells this client already holds; only the outline reads more, and only when opened.
 */
export function PassageOutlineSection({
  environmentId,
  threadId,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const m = useMessages();
  const router = useRouter();
  const navigate = useNavigate();
  const goToPassage = usePassageNavigation();
  const ref = scopeThreadRef(environmentId, threadId);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const projection = useQuietThreadProjection(ref)?.projection ?? null;
  const listed = useAtomValue(environmentThreadShells.environmentThreadsAtom(environmentId));
  const archived = useArchivedThreadSnapshots([environmentId]);
  const archivedShells =
    archived.snapshots.find((entry) => entry.environmentId === environmentId)?.snapshot.threads ??
    [];
  const notes = useThreadPassageNotes(ref);
  const graph = deriveThreadRelationshipGraph({
    threads: [...listed, ...archivedShells],
    projection,
  });
  const current = graph.nodes.get(threadId)?.thread ?? null;
  const archivedIds = new Set(archivedShells.map((thread) => thread.id));
  const path = threadAncestorPath(graph, threadId);
  const parentId = current === null ? null : relationshipParentThreadId(current);
  const siblings = parentId === null ? [] : threadBranchChildren(graph, parentId);
  const siblingIndex = siblings.findIndex((edge) => edge.targetThreadId === threadId);
  const previousSibling = siblingIndex > 0 ? siblings[siblingIndex - 1] : undefined;
  const nextSibling = siblingIndex >= 0 ? siblings[siblingIndex + 1] : undefined;
  const branchOrigin = current?.branchOrigin;
  const branchSource =
    branchOrigin === undefined ? null : (graph.nodes.get(branchOrigin.threadId)?.thread ?? null);

  const openThread = (target: ThreadId) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, target)),
    });
  const titleOf = (target: ThreadId) =>
    graph.nodes.get(target)?.thread?.title ?? gt("Unavailable thread");

  return (
    <ThreadDetailsSection
      headingId="thread-details-outline-heading"
      title={gt("Outline", { $context: "thread details section: branch path, notes and outline" })}
      data-passage-outline-panel
    >
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-0.5 px-1">
          <ThreadDetailsControl
            size="icon-xs"
            variant="ghost"
            part="icon"
            aria-label={gt("Back to the previous chat")}
            disabled={!router.history.canGoBack()}
            onClick={() => router.history.back()}
          >
            <ArrowLeftIcon aria-hidden className="size-3.5" />
          </ThreadDetailsControl>
          <ThreadDetailsControl
            size="icon-xs"
            variant="ghost"
            part="icon"
            aria-label={gt("Forward to the next chat")}
            onClick={() => router.history.forward()}
          >
            <ArrowRightIcon aria-hidden className="size-3.5" />
          </ThreadDetailsControl>
          <span className="flex-1" />
          {siblings.length > 1 ? (
            <>
              <ThreadDetailsControl
                size="icon-xs"
                variant="ghost"
                part="icon"
                aria-label={gt("Previous sibling branch")}
                disabled={previousSibling === undefined}
                onClick={() => previousSibling && openThread(previousSibling.targetThreadId)}
              >
                <ChevronLeftIcon aria-hidden className="size-3.5" />
              </ThreadDetailsControl>
              <span className="text-2xs tabular-nums text-muted-foreground">
                {siblingIndex + 1}/{siblings.length}
              </span>
              <ThreadDetailsControl
                size="icon-xs"
                variant="ghost"
                part="icon"
                aria-label={gt("Next sibling branch")}
                disabled={nextSibling === undefined}
                onClick={() => nextSibling && openThread(nextSibling.targetThreadId)}
              >
                <ChevronRightIcon aria-hidden className="size-3.5" />
              </ThreadDetailsControl>
            </>
          ) : null}
        </div>

        {path.length > 1 ? (
          <nav
            aria-label={gt("Branch path")}
            className="flex flex-wrap items-center gap-0.5 px-2.5"
          >
            {path.map((entry, index) => {
              const last = index === path.length - 1;
              const missing = entry.thread === null;
              return (
                <span key={entry.threadId} className="flex min-w-0 items-center gap-0.5">
                  {index > 0 ? (
                    <ChevronRightIcon aria-hidden className="size-3 text-muted-foreground" />
                  ) : null}
                  {last || missing ? (
                    <span
                      aria-current={last ? "page" : undefined}
                      className={cn(
                        "max-w-40 truncate text-xs",
                        missing ? "text-muted-foreground italic" : "font-medium",
                      )}
                    >
                      {missing ? gt("Unavailable thread") : titleOf(entry.threadId)}
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="max-w-40 cursor-pointer truncate text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                      onClick={() => openThread(entry.threadId)}
                    >
                      {titleOf(entry.threadId)}
                      {archivedIds.has(entry.threadId) ? ` · ${gt("archived")}` : ""}
                    </button>
                  )}
                </span>
              );
            })}
          </nav>
        ) : null}

        {branchOrigin === undefined ? null : (
          <ThreadDetailsControl
            size="sm"
            variant="ghost"
            part="row"
            title={branchOrigin.text}
            onClick={() =>
              goToPassage(
                scopeThreadRef(environmentId, branchOrigin.threadId),
                branchOrigin,
                branchSource,
              )
            }
          >
            <CornerLeftUpIcon aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
            <span className="min-w-0 flex-1 truncate text-left text-sm">
              “{preview(branchOrigin.text)}”
            </span>
            <span className="shrink-0 text-2xs text-muted-foreground">
              {branchOrigin.mode === "new"
                ? gt("New", { $context: "branch mode: fresh conversation" })
                : gt("Continue", { $context: "branch mode: keeps the conversation history" })}
              {branchSource === null
                ? ""
                : ` · ${threadRelationshipStatusLabel(branchSource.activityRunStatus ?? branchSource.status, m)}`}
            </span>
          </ThreadDetailsControl>
        )}

        {notes.length > 0 ? (
          <ul aria-label={gt("Notes")} className="m-0 list-none p-0">
            {notes.map((note) => (
              <li key={note.id}>
                <ThreadDetailsControl
                  size="sm"
                  variant="ghost"
                  part="row"
                  title={note.body ? `${note.text}\n\n${note.body}` : note.text}
                  onClick={() => goToPassage(ref, note, current)}
                >
                  <StickyNoteIcon aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
                  <span className="min-w-0 flex-1 truncate text-left text-sm">
                    {preview(note.body || note.text)}
                  </span>
                </ThreadDetailsControl>
              </li>
            ))}
          </ul>
        ) : null}

        <ThreadDetailsControl
          size="sm"
          variant="ghost"
          part="row"
          aria-expanded={outlineOpen}
          onClick={() => setOutlineOpen(!outlineOpen)}
        >
          <ListTreeIcon aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          <span className="min-w-0 flex-1 truncate text-left text-sm">
            <T>Outline of this chat</T>
          </span>
          <ChevronDownIcon
            aria-hidden
            className={cn("size-3.5 transition-transform", !outlineOpen && "-rotate-90")}
          />
        </ThreadDetailsControl>
        {outlineOpen ? <PassageOutlineEntries threadRef={ref} thread={current} /> : null}
      </div>
    </ThreadDetailsSection>
  );
}
