import {
  threadPassageOutline,
  type PassageOutlineEntry,
  type PassageOutlineKind,
  type ThreadPassageOutline,
} from "@t3tools/client-runtime/state/passage-outline";
import type { PassageSelection } from "@t3tools/client-runtime/state/passage-notes";
import {
  MessageId,
  type OrchestrationV2ThreadShell,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { ChevronDownIcon, ListTreeIcon, PlusIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { assistantCitationNavigation } from "~/lib/assistantCitationNavigation";
import { cn } from "~/lib/utils";
import {
  useThreadError,
  useThreadHistory,
  useThreadStatus,
  useTimelineVisibleTurnItems,
} from "../../../state/entities";
import { threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import { ThreadDetailsControl } from "../ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_CHEVRON_CLASS,
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
} from "../threadDetailsPanelStyles";
import { citationOfPassage } from "./passageState";

const OUTLINE_INITIAL_COUNT = 8;
const OUTLINE_PAGE_COUNT = 24;
const KIND_LABEL: Record<PassageOutlineKind, string> = {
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

type SourceThread = Pick<OrchestrationV2ThreadShell, "lineage"> | null;

/** Opens a thread at a passage through the citation route, which pages and scrolls to it. */
export function usePassageNavigation() {
  const navigate = useNavigate();
  return (threadRef: ScopedThreadRef, passage: PassageSelection, thread: SourceThread) =>
    void navigate(assistantCitationNavigation(citationOfPassage(threadRef, passage), thread));
}

function passageOfEntry(entry: PassageOutlineEntry): PassageSelection {
  return { messageId: MessageId.make(entry.messageId), ...entry.selector };
}

/**
 * A thread's outline from the timeline's visible items, which keep answer text but hold still
 * while a reply streams. Null until the thread's detail has loaded.
 */
export function useThreadPassageOutline(
  threadRef: ScopedThreadRef | null,
): ThreadPassageOutline | null {
  const items = useTimelineVisibleTurnItems(threadRef);
  const status = useThreadStatus(threadRef);
  if (threadRef === null || (items.length === 0 && status !== "live")) return null;
  return threadPassageOutline(threadRef.threadId, items);
}

function OutlineNote({ children }: { readonly children: ReactNode }) {
  return <p className="m-0 px-2.5 py-1 text-2xs text-muted-foreground">{children}</p>;
}

function OutlineEntries(props: {
  readonly threadRef: ScopedThreadRef;
  readonly thread: SourceThread;
  readonly outline: ThreadPassageOutline;
}) {
  const gt = useGT();
  const goToPassage = usePassageNavigation();
  const [visibleCount, setVisibleCount] = useState(OUTLINE_INITIAL_COUNT);
  const visible = props.outline.entries.slice(0, visibleCount);
  const hidden = props.outline.entries.length - visible.length;
  return (
    <>
      <ol aria-label={gt("Outline")} className="m-0 list-none p-0">
        {visible.map((entry) => (
          // A response's entries sit at distinct offsets of its text.
          <li key={`${entry.messageId}\u001f${entry.selector.start}`}>
            <ThreadDetailsControl
              size="sm"
              variant="ghost"
              part="row"
              multiline
              onClick={() => goToPassage(props.threadRef, passageOfEntry(entry), props.thread)}
            >
              <span className="w-[4.75rem] shrink-0 font-mono text-3xs tracking-wide text-muted-foreground">
                {KIND_LABEL[entry.kind]}
              </span>
              <span className="line-clamp-2 min-w-0 flex-1 text-left text-xs whitespace-normal">
                {entry.text}
              </span>
            </ThreadDetailsControl>
          </li>
        ))}
      </ol>
      {hidden > 0 ? (
        <ThreadDetailsControl
          size="sm"
          variant="ghost"
          part="row"
          tone="muted"
          onClick={() => setVisibleCount((count) => count + OUTLINE_PAGE_COUNT)}
        >
          <PlusIcon aria-hidden className="size-4 shrink-0" />
          <T>
            Show <Var>{Math.min(hidden, OUTLINE_PAGE_COUNT)}</Var> more
          </T>
        </ThreadDetailsControl>
      ) : null}
    </>
  );
}

/**
 * A thread's breadcrumb outline, read from its detail only while shown: mounting the detail is
 * how T3 loads any thread for reading, and it never starts a run or marks the thread visited.
 * The outline covers the loaded turns; older ones load through the native history pages.
 */
function PassageThreadOutline(props: {
  readonly threadRef: ScopedThreadRef;
  readonly thread: SourceThread;
}) {
  const gt = useGT();
  const outline = useThreadPassageOutline(props.threadRef);
  const history = useThreadHistory(props.threadRef);
  const status = useThreadStatus(props.threadRef);
  const error = useThreadError(props.threadRef);
  const loadEarlier = useAtomCommand(threadEnvironment.loadEarlierHistory, {
    label: "load earlier outline history",
    reportFailure: false,
  });
  if (status === "deleted") {
    return (
      <OutlineNote>
        <T>This chat is no longer available.</T>
      </OutlineNote>
    );
  }
  if (outline === null) {
    return <OutlineNote>{error ?? <T>Reading responses…</T>}</OutlineNote>;
  }
  return (
    <div data-passage-outline={props.threadRef.threadId}>
      {outline.entries.length === 0 ? (
        <OutlineNote>
          <T>No breadcrumb lines in the loaded responses.</T>
        </OutlineNote>
      ) : (
        <OutlineEntries threadRef={props.threadRef} thread={props.thread} outline={outline} />
      )}
      {outline.inheritedCount > 0 ? (
        <OutlineNote>
          <T>
            <Var>{outline.inheritedCount}</Var> more in the history this chat continued from; they
            are listed under that chat.
          </T>
        </OutlineNote>
      ) : null}
      {history.hasMoreHistory ? (
        <div className="flex items-center gap-2 px-2.5 py-1 text-2xs text-muted-foreground">
          <span className="min-w-0 flex-1">
            {history.error ?? <T>Covers the recent turns that are loaded.</T>}
          </span>
          <ThreadDetailsControl
            size="xs"
            variant="ghost"
            part="meta"
            disabled={history.loading}
            aria-label={gt("Load earlier turns for the outline")}
            onClick={() =>
              void loadEarlier({
                environmentId: props.threadRef.environmentId,
                input: { threadId: props.threadRef.threadId },
              })
            }
          >
            <T>Load earlier</T>
          </ThreadDetailsControl>
        </div>
      ) : null}
    </div>
  );
}

function OutlineChevron({ expanded }: { readonly expanded: boolean }) {
  return (
    <ChevronDownIcon
      aria-hidden
      className={cn(
        THREAD_DETAILS_PANEL_CHEVRON_CLASS,
        "transition-transform",
        !expanded && "-rotate-90",
      )}
    />
  );
}

/** The open thread's outline, folded into one row at the top of its Related threads. */
export function PassageCurrentOutline(props: {
  readonly threadRef: ScopedThreadRef;
  readonly thread: SourceThread;
  readonly count: number;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div data-passage-outline-expanded={expanded || undefined}>
      <ThreadDetailsControl aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <ListTreeIcon aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
        <span className={cn(THREAD_DETAILS_PANEL_LABEL_CLASS, "min-w-0 flex-1 truncate")}>
          <T>Outline</T>
        </span>
        {expanded ? null : (
          <span className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground">
            {props.count}
          </span>
        )}
        <OutlineChevron expanded={expanded} />
      </ThreadDetailsControl>
      {expanded ? (
        <div className="max-h-[min(24rem,45dvh)] overflow-y-auto">
          <PassageThreadOutline threadRef={props.threadRef} thread={props.thread} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * A related thread's row with a toggle for its outline beneath it. The outline's list item
 * follows the row's, so the native row keeps its own layout.
 */
export function PassageOutlineDisclosure(props: {
  readonly threadRef: ScopedThreadRef;
  readonly thread: SourceThread;
  readonly title: string;
  readonly children: (toggle: ReactNode) => ReactNode;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const toggle = (
    <ThreadDetailsControl
      size="icon-xs"
      variant="ghost"
      part="icon"
      aria-expanded={expanded}
      aria-label={
        expanded
          ? gt("Hide outline of {title}", { title: props.title })
          : gt("Show outline of {title}", { title: props.title })
      }
      onClick={() => setExpanded(!expanded)}
    >
      <ListTreeIcon aria-hidden className="size-3.5" />
    </ThreadDetailsControl>
  );
  return (
    <>
      {props.children(toggle)}
      {expanded ? (
        <li data-passage-outline-expanded className="ms-6 border-s ps-1">
          <PassageThreadOutline threadRef={props.threadRef} thread={props.thread} />
        </li>
      ) : null}
    </>
  );
}
