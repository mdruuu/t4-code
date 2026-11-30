import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  passageBranchContinueBlock,
  type PassageBranch,
  type PassageBranchMode,
} from "@t3tools/client-runtime/state/passage-branches";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import { ThreadId, type MessageId, type ScopedThreadRef } from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { GitBranchIcon, GitForkIcon, Link2OffIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import {
  assistantCitationNavigation,
  assistantCitationRoute,
} from "~/lib/assistantCitationNavigation";
import { useV2ItemSupport } from "~/state/v2ItemSupport";
import { buildThreadRouteParams } from "../../../threadRoutes";
import { Button } from "../../ui/button";
import { Textarea } from "../../ui/textarea";
import { observePassageHighlights, usePassageDraftHighlight } from "./passageHighlights";
import {
  PassageAncestorCrumbs,
  PassageSiblingStepper,
  passageOfBranch,
  preview,
} from "./PassageNavigation";
import {
  citationOfPassage,
  usePassageBranchChildren,
  usePassageBranchOrigin,
  usePassageThreadTarget,
  type PassageDraft,
} from "./passageState";
import {
  findPassageResponseItem,
  usePassageBranch,
  usePassageBranchLinkRepair,
} from "./usePassageBranch";

type BranchDraft = Extract<PassageDraft, { kind: "branch" }>;
type ContinueBlocked = ReturnType<typeof passageBranchContinueBlock>;

const EMPTY_BRANCHES: ReadonlyArray<PassageBranch> = [];

export function PassageBranchCard({
  draft,
  onDone,
}: {
  readonly draft: BranchDraft;
  readonly onDone: () => void;
}) {
  const item = findPassageResponseItem(draft.threadRef, draft.passage);
  return item === null ? (
    <PassageBranchForm draft={draft} onDone={onDone} continueBlocked="unloaded" />
  ) : (
    <PassageBranchFormForItem draft={draft} onDone={onDone} item={item} />
  );
}

function PassageBranchFormForItem(props: {
  readonly draft: BranchDraft;
  readonly onDone: () => void;
  readonly item: ThreadStructureVisibleTurnItem;
}) {
  // Capabilities come from the session that ran the response, which an inherited row does not share.
  const support = useV2ItemSupport({
    environmentId: props.draft.threadRef.environmentId,
    sourceThreadId: props.item.sourceThreadId,
    sourceItemId: props.item.sourceItemId,
  });
  return (
    <PassageBranchForm
      draft={props.draft}
      onDone={props.onDone}
      continueBlocked={passageBranchContinueBlock(
        props.item,
        support.providerSession?.capabilities,
      )}
    />
  );
}

function PassageBranchForm({
  draft,
  onDone,
  continueBlocked,
}: {
  readonly draft: BranchDraft;
  readonly onDone: () => void;
  readonly continueBlocked: ContinueBlocked;
}) {
  const gt = useGT();
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState<PassageBranchMode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const branch = usePassageBranch();
  usePassageDraftHighlight(draft);
  const ready = question.trim().length > 0 && busy === null;
  const submit = async (mode: PassageBranchMode) => {
    if (!ready || (mode === "continue" && continueBlocked !== null)) return;
    setBusy(mode);
    setError(null);
    const failure = await branch.start({
      threadRef: draft.threadRef,
      cwd: draft.target.cwd,
      passage: draft.passage,
      question,
      mode,
    });
    setBusy(null);
    if (failure === null) {
      onDone();
      return;
    }
    if (failure) setError(failure);
  };
  const preferred: PassageBranchMode = continueBlocked === null ? "continue" : "new";
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(preferred);
      }}
    >
      <div className="flex items-center gap-1.5 text-xs font-medium">
        <GitBranchIcon aria-hidden className="size-3.5" />
        <T>Branch from this passage</T>
      </div>
      <blockquote className="mb-2 border-s-2 border-primary/40 ps-2 text-xs text-muted-foreground">
        {preview(draft.passage.text, 160)}
      </blockquote>
      <Textarea
        size="sm"
        autoFocus
        value={question}
        placeholder={gt("Ask about this passage…")}
        aria-label={gt("Question for the branch")}
        onChange={(event) => setQuestion(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void submit(preferred);
          }
        }}
      />
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      <p className="text-2xs text-muted-foreground">
        {continueBlocked === "unloaded" ? (
          <T>Continue needs a finished response from this timeline. New starts a fresh chat.</T>
        ) : continueBlocked === "unfinished" ? (
          <T>
            Continue is available once this response's run has finished. New starts a fresh chat.
          </T>
        ) : continueBlocked === "unsupported" ? (
          <T>This provider cannot continue from this response. New starts a fresh chat.</T>
        ) : (
          <T>
            Continue keeps the history up to this response. New starts a fresh chat with only the
            quote.
          </T>
        )}
      </p>
      <div className="flex items-center gap-1.5">
        <span className="flex-1" />
        <Button type="button" size="xs" variant="ghost" onClick={onDone}>
          <T>Cancel</T>
        </Button>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={!ready || continueBlocked !== null}
          onClick={() => void submit("continue")}
        >
          <GitForkIcon aria-hidden className={busy === "continue" ? "animate-pulse" : undefined} />
          {gt("Continue", { $context: "branch mode: keeps the conversation history" })}
        </Button>
        <Button type="button" size="xs" disabled={!ready} onClick={() => void submit("new")}>
          <GitBranchIcon aria-hidden className={busy === "new" ? "animate-pulse" : undefined} />
          {gt("New", { $context: "branch mode: fresh conversation" })}
        </Button>
      </div>
    </form>
  );
}

/** Keeps the origin line in the chat column, clear of the floating side panel. */
function OriginLane({ children }: { readonly children: ReactNode }) {
  return (
    <div className="chat-composer-lane shrink-0 pt-2">
      <div className="chat-content-lane">{children}</div>
    </div>
  );
}

/**
 * Where a branch came from, above its timeline. The link opens the source thread at the passage
 * through the citation route, which scrolls the virtualized timeline to it.
 */
export function PassageBranchOrigin({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const navigate = useNavigate();
  const query = usePassageBranchOrigin(threadRef);
  const repairLink = usePassageBranchLinkRepair();
  const [repair, setRepair] = useState<{ busy: boolean; error: string | null }>({
    busy: false,
    error: null,
  });
  const branch = query.data?.branch ?? null;
  const parentRef =
    branch === null
      ? null
      : scopeThreadRef(threadRef.environmentId, ThreadId.make(branch.parentThreadId));
  const target = usePassageThreadTarget(parentRef);
  const parent = target.thread;
  if (query.error !== null) {
    return (
      <OriginLane>
        <div role="alert" className="flex items-center gap-2 rounded border px-3 py-2 text-xs">
          <span className="flex-1">
            <T>Could not read where this branch came from</T>: {query.error}
          </span>
          <Button type="button" size="xs" variant="outline" onClick={query.refresh}>
            <T>Retry</T>
          </Button>
        </div>
      </OriginLane>
    );
  }
  if (query.data?.invalid === true) {
    return (
      <OriginLane>
        <div role="status" className="rounded border px-3 py-1.5 text-xs text-muted-foreground">
          <T>This chat's branch link file is unreadable, so where it came from is unknown.</T>
        </div>
      </OriginLane>
    );
  }
  if (branch === null || parentRef === null || query.target === null) return null;
  const citation = citationOfPassage(parentRef, passageOfBranch(branch));
  const cwd = query.target.cwd;
  return (
    <OriginLane>
      <div
        data-passage-branch-origin={branch.parentThreadId}
        className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded border bg-background px-3 py-1.5 text-xs"
      >
        {branch.mode === "continue" ? (
          <GitForkIcon aria-hidden className="size-3.5 shrink-0" />
        ) : (
          <GitBranchIcon aria-hidden className="size-3.5 shrink-0" />
        )}
        <span className="text-muted-foreground">
          {branch.mode === "continue" ? <T>Continued from</T> : <T>New chat from</T>}
        </span>
        <nav
          aria-label={gt("Branch path")}
          className="flex min-w-0 max-w-full flex-wrap items-center gap-x-1 gap-y-0.5"
        >
          <PassageAncestorCrumbs
            environmentId={threadRef.environmentId}
            cwd={cwd}
            threadId={branch.parentThreadId}
            visited={[threadRef.threadId]}
          />
          {!target.available ? (
            <span className="text-muted-foreground" aria-description={target.error ?? undefined}>
              {target.missing || target.error !== null ? (
                <T>Source unavailable</T>
              ) : (
                <T>Checking source…</T>
              )}
            </span>
          ) : (
            <Link
              {...assistantCitationRoute(citation, parent)}
              onClick={(event) => {
                if (
                  event.button !== 0 ||
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey
                )
                  return;
                event.preventDefault();
                void navigate(assistantCitationNavigation(citation, parent));
              }}
              aria-label={gt("Go to the source passage: {quote}", {
                quote: preview(branch.anchor.quote, 80),
              })}
              className="min-w-0 max-w-full truncate font-medium text-foreground underline-offset-2 hover:underline"
            >
              {target.title ?? gt("source thread")} · “{preview(branch.anchor.quote, 64)}”
            </Link>
          )}
        </nav>
        <PassageSiblingStepper environmentId={threadRef.environmentId} cwd={cwd} branch={branch} />
        {query.data?.linked === false ? (
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <Link2OffIcon aria-hidden className="size-3.5" />
            <span>
              <T>The source does not list this branch yet.</T>
            </span>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={repair.busy}
              onClick={async () => {
                setRepair({ busy: true, error: null });
                const error = await repairLink({
                  environmentId: threadRef.environmentId,
                  cwd,
                  branch,
                });
                setRepair({ busy: false, error });
              }}
            >
              <T>Repair link</T>
            </Button>
            {repair.error ? <span className="text-destructive">{repair.error}</span> : null}
          </span>
        ) : null}
      </div>
    </OriginLane>
  );
}

/** Branches started from one response: underlined passages and chips that open each branch. */
export function PassageBranchChips({
  threadRef,
  messageId,
  source,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly messageId: MessageId;
  readonly source: HTMLElement | null;
}) {
  const query = usePassageBranchChildren(threadRef);
  const all = query.data?.branches ?? EMPTY_BRANCHES;
  const branches = all.filter((branch) => branch.anchor.messageId === messageId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers CSS highlights over the rendered response for passages that started branches
  useEffect(() => {
    const own = all.filter((branch) => branch.anchor.messageId === messageId);
    if (source === null || own.length === 0) return;
    return observePassageHighlights({
      source,
      name: "t4-passage-branch",
      passages: own.map(passageOfBranch),
    });
  }, [source, all, messageId]);
  return (
    <>
      {branches.map((branch) => (
        <PassageBranchChip key={branch.childThreadId} threadRef={threadRef} branch={branch} />
      ))}
    </>
  );
}

function PassageBranchChip({
  threadRef,
  branch,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly branch: PassageBranch;
}) {
  const gt = useGT();
  const childRef = scopeThreadRef(threadRef.environmentId, ThreadId.make(branch.childThreadId));
  const target = usePassageThreadTarget(childRef);
  const label = target.title ?? preview(branch.anchor.quote);
  return (
    <Button
      type="button"
      size="micro"
      variant="ghost"
      disabled={!target.available}
      title={target.error ?? branch.anchor.quote}
      aria-label={gt("Open branch {title}", { title: label })}
      {...(target.available
        ? {
            render: (
              <Link to="/$environmentId/$threadId" params={buildThreadRouteParams(childRef)} />
            ),
          }
        : {})}
    >
      {branch.mode === "continue" ? <GitForkIcon aria-hidden /> : <GitBranchIcon aria-hidden />}
      <span className="max-w-56 truncate">
        {target.missing ? <T>Branch unavailable</T> : label}
      </span>
    </Button>
  );
}
