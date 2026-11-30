import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  nativeParentThreadId,
  passageAncestorStep,
  passageBranchSiblings,
  type PassageBranch,
} from "@t3tools/client-runtime/state/passage-branches";
import type { PassageSelection } from "@t3tools/client-runtime/state/passage-notes";
import { MessageId, ThreadId, type EnvironmentId, type ScopedThreadRef } from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon, ArrowRightIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useEffect, type ReactNode } from "react";

import { buildThreadRouteParams } from "../../../threadRoutes";
import { Button } from "../../ui/button";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { usePassageNavigation } from "./PassageOutline";
import {
  usePassageBranchChildrenAt,
  usePassageBranchOriginAt,
  usePassageThreadTarget,
  usePassageAncestorThread,
} from "./passageState";
import { readingHistoryTarget, useReadingHistoryStore } from "./readingHistory";

export function preview(text: string, limit = 48) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= limit ? flat : `${flat.slice(0, limit - 1)}…`;
}

export function passageOfBranch(branch: PassageBranch): PassageSelection {
  return {
    messageId: MessageId.make(branch.anchor.messageId),
    text: branch.anchor.quote,
    start: branch.anchor.start,
    end: branch.anchor.end,
    prefix: branch.anchor.prefix,
    suffix: branch.anchor.suffix,
  };
}

function ReadingHistoryButton(props: {
  readonly direction: "back" | "forward";
  readonly target: { readonly ref: ScopedThreadRef; readonly index: number } | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const begin = useReadingHistoryStore((store) => store.begin);
  const target = usePassageThreadTarget(props.target?.ref ?? null);
  const title = target.title ?? (target.missing ? null : gt("Checking chat…"));
  const label =
    props.target === null
      ? props.direction === "back"
        ? gt("No previous chat")
        : gt("No next chat")
      : target.missing
        ? props.direction === "back"
          ? gt("The previous chat is no longer available")
          : gt("The next chat is no longer available")
        : props.direction === "back"
          ? gt("Back to {title}", { title: title ?? "" })
          : gt("Forward to {title}", { title: title ?? "" });
  const Icon = props.direction === "back" ? ArrowLeftIcon : ArrowRightIcon;
  return (
    <SharedTooltipTrigger
      label={label}
      side="bottom"
      render={
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={label}
          aria-disabled={props.target === null || target.missing || undefined}
          onClick={() => {
            if (props.target === null || target.missing) return;
            begin(props.target);
            // Without the citation hash the timeline reopens where it was left.
            void navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(props.target.ref),
            });
          }}
        />
      }
    >
      <Icon aria-hidden className="size-3.5" />
    </SharedTooltipTrigger>
  );
}

/**
 * Back and Forward between the chats read in this tab, skipping settings and pairing pages that
 * browser history also holds. Shown once there is somewhere to go.
 */
export function PassageReadingHistory({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const visit = useReadingHistoryStore((store) => store.visit);
  const entries = useReadingHistoryStore((store) => store.entries);
  const index = useReadingHistoryStore((store) => store.index);
  const back = readingHistoryTarget({ entries, index }, "back");
  const forward = readingHistoryTarget({ entries, index }, "forward");
  const { environmentId, threadId } = threadRef;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records the routed chat in the tab's in-memory reading history
  useEffect(() => {
    visit({ environmentId, threadId });
  }, [visit, environmentId, threadId]);
  if (back === null && forward === null) return null;
  return (
    <div className="flex shrink-0 items-center [-webkit-app-region:no-drag]">
      <ReadingHistoryButton direction="back" target={back} />
      <ReadingHistoryButton direction="forward" target={forward} />
    </div>
  );
}

function Separator() {
  return <ChevronRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />;
}

function PathNote({ children }: { readonly children: ReactNode }) {
  return <span className="shrink-0 text-muted-foreground italic">{children}</span>;
}

/** One ancestor: its title, linking to the passage that led down the path, or to the chat. */
function AncestorCrumb(props: {
  readonly ancestorRef: ScopedThreadRef;
  readonly passage: PassageSelection | null;
}) {
  const gt = useGT();
  const goToPassage = usePassageNavigation();
  const target = usePassageThreadTarget(props.ancestorRef);
  if (!target.available) {
    return (
      <PathNote>
        {target.missing || target.error !== null ? <T>Unavailable chat</T> : <T>Checking…</T>}
      </PathNote>
    );
  }
  const title = target.title ?? gt("Untitled chat");
  const className =
    "min-w-0 max-w-40 shrink truncate text-muted-foreground underline-offset-2 hover:text-foreground hover:underline";
  if (props.passage === null) {
    return (
      <Link
        to="/$environmentId/$threadId"
        params={buildThreadRouteParams(props.ancestorRef)}
        className={className}
      >
        {title}
      </Link>
    );
  }
  const passage = props.passage;
  return (
    <button
      type="button"
      className={`cursor-pointer ${className}`}
      aria-label={gt("Back to the passage in {title}: {quote}", {
        title,
        quote: preview(passage.text, 80),
      })}
      onClick={() => goToPassage(props.ancestorRef, passage, target.thread)}
    >
      {title}
    </button>
  );
}

/**
 * The ancestors of `threadId`, root first, each followed by a separator. Each level reads one
 * origin file; the walk stops visibly at an unreadable, invalid or looping link, or past the limit.
 */
export function PassageAncestorCrumbs(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly threadId: string;
  /** The threads below this one on the path, nearest first. */
  readonly visited: ReadonlyArray<string>;
}) {
  const gt = useGT();
  const ref = scopeThreadRef(props.environmentId, ThreadId.make(props.threadId));
  const origin = usePassageBranchOriginAt(props.environmentId, props.cwd, props.threadId);
  const needsNative =
    origin.error === null && origin.data?.branch === null && origin.data.invalid === false;
  const native = usePassageAncestorThread(needsNative ? ref : null);
  if (needsNative && (native.pending || native.missing || native.error !== null)) {
    return (
      <>
        <PathNote>
          {native.pending ? (
            <T>Checking…</T>
          ) : (
            <span aria-description={native.error ?? undefined}>
              <T>Earlier path could not be read</T>
            </span>
          )}
        </PathNote>
        <Separator />
      </>
    );
  }
  const step = passageAncestorStep({
    threadId: props.threadId,
    visited: props.visited,
    origin: { data: origin.data, error: origin.error },
    nativeParentThreadId: nativeParentThreadId(native.thread),
  });
  switch (step.kind) {
    case "root":
      return null;
    case "pending":
      return (
        <>
          <PathNote>
            <T>Checking…</T>
          </PathNote>
          <Separator />
        </>
      );
    case "unreadable":
      return (
        <>
          <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
            <span aria-description={step.error}>
              <T>Earlier path could not be read</T>
            </span>
            <Button type="button" size="xs" variant="ghost" onClick={origin.refresh}>
              <T>Retry</T>
            </Button>
          </span>
          <Separator />
        </>
      );
    case "invalid":
    case "cycle":
    case "limit":
      return (
        <>
          <PathNote>
            {step.kind === "invalid"
              ? gt("Earlier path link is unreadable")
              : step.kind === "cycle"
                ? gt("Earlier path loops back")
                : gt("Earlier path not shown")}
          </PathNote>
          <Separator />
        </>
      );
    case "branch":
    case "native": {
      const parentRef = scopeThreadRef(props.environmentId, ThreadId.make(step.parentThreadId));
      return (
        <>
          <PassageAncestorCrumbs
            environmentId={props.environmentId}
            cwd={props.cwd}
            threadId={step.parentThreadId}
            visited={[props.threadId, ...props.visited]}
          />
          <AncestorCrumb
            ancestorRef={parentRef}
            passage={step.kind === "branch" ? passageOfBranch(step.branch) : null}
          />
          <Separator />
        </>
      );
    }
  }
}

function SiblingStep(props: {
  readonly direction: "previous" | "next";
  readonly sibling: PassageBranch | undefined;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const siblingRef =
    props.sibling === undefined
      ? null
      : scopeThreadRef(props.environmentId, ThreadId.make(props.sibling.childThreadId));
  const target = usePassageThreadTarget(siblingRef);
  const Icon = props.direction === "previous" ? ChevronLeftIcon : ChevronRightIcon;
  const label =
    props.sibling === undefined
      ? props.direction === "previous"
        ? gt("No earlier branch of this passage")
        : gt("No later branch of this passage")
      : target.missing
        ? gt("That branch is no longer available")
        : gt("Open branch {title}", {
            title: target.title ?? preview(props.sibling.anchor.quote),
          });
  const enabled = siblingRef !== null && target.available;
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={label}
          aria-disabled={!enabled || undefined}
          {...(enabled
            ? {
                render: (
                  <Link
                    to="/$environmentId/$threadId"
                    params={buildThreadRouteParams(siblingRef)}
                  />
                ),
              }
            : {})}
        />
      }
    >
      <Icon aria-hidden className="size-3.5" />
    </SharedTooltipTrigger>
  );
}

/** Steps between the branches started from the same source passage, oldest first. */
export function PassageSiblingStepper(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly branch: PassageBranch;
}) {
  const gt = useGT();
  const children = usePassageBranchChildrenAt(
    props.environmentId,
    props.cwd,
    props.branch.parentThreadId,
  );
  if (children.error !== null) {
    return (
      <span className="flex items-center gap-1 text-muted-foreground">
        <span aria-description={children.error}>
          <T>Other branches of this passage could not be read</T>
        </span>
        <Button type="button" size="xs" variant="ghost" onClick={children.refresh}>
          <T>Retry</T>
        </Button>
      </span>
    );
  }
  if (children.data === null) return null;
  const { siblings, index } = passageBranchSiblings(children.data.branches, props.branch);
  if (siblings.length < 2) return null;
  return (
    <span
      role="group"
      aria-label={gt("Branches of this passage")}
      className="flex shrink-0 items-center tabular-nums text-muted-foreground"
    >
      <SiblingStep
        direction="previous"
        sibling={siblings[index - 1]}
        environmentId={props.environmentId}
      />
      <span>{gt("{position} of {count}", { position: index + 1, count: siblings.length })}</span>
      <SiblingStep
        direction="next"
        sibling={siblings[index + 1]}
        environmentId={props.environmentId}
      />
    </span>
  );
}
