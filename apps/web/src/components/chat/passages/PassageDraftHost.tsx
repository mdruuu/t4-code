import { canForkProjectedAssistantItem } from "@t3tools/client-runtime/state/thread-workflows";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { GitBranchIcon, GitForkIcon, StickyNoteIcon, Trash2Icon } from "lucide-react";
import { useEffect, useState } from "react";

import { useAtomCommand } from "../../../state/use-atom-command";
import { useV2ItemSupport } from "../../../state/v2ItemSupport";
import { Button } from "../../ui/button";
import { Popover, PopoverPopup } from "../../ui/popover";
import { Textarea } from "../../ui/textarea";
import { toastManager } from "../../ui/toast";
import { findAssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import { observePassageHighlights } from "./passageHighlights";
import {
  citationOfPassage,
  passageEnvironment,
  usePassageDraftStore,
  type PassageDraft,
} from "./passageState";
import {
  findPassageResponseItem,
  usePassageBranch,
  type PassageBranchMode,
} from "./usePassageBranch";

const NOTE_BODY_LIMIT = 8_000;

function quotePreview(text: string) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= 160 ? flat : `${flat.slice(0, 159)}…`;
}

/** Keeps the passage visibly selected while its note or branch is being written. */
function usePassageDraftHighlight(draft: PassageDraft) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- highlights the passage in the timeline DOM while the draft card is open
  useEffect(() => {
    const anchor = findAssistantCitationSourceAnchor(
      document,
      citationOfPassage(draft.threadRef, draft.passage),
    );
    if (anchor === null) return;
    return observePassageHighlights({
      source: anchor.source,
      name: "t4-passage-draft",
      passages: [draft.passage],
    });
  }, [draft]);
}

/**
 * The card for a note or branch on a selected passage. It lives outside the selection toolbar,
 * which closes as soon as focus leaves the selection.
 */
export function PassageDraftHost({ threadRef }: { readonly threadRef: ScopedThreadRef | null }) {
  const draft = usePassageDraftStore((store) => store.draft);
  const close = usePassageDraftStore((store) => store.close);
  if (
    draft === null ||
    threadRef === null ||
    draft.threadRef.environmentId !== threadRef.environmentId ||
    draft.threadRef.threadId !== threadRef.threadId
  ) {
    return null;
  }
  const anchor = { getBoundingClientRect: () => draft.anchor };
  return (
    <Popover open onOpenChange={(open) => !open && close()}>
      <PopoverPopup anchor={anchor} side="bottom" align="start" width="md" padding="compact">
        {draft.kind === "note" ? (
          <PassageNoteCard key={draft.note?.id ?? "new"} draft={draft} onDone={close} />
        ) : (
          <PassageBranchCard draft={draft} onDone={close} />
        )}
      </PopoverPopup>
    </Popover>
  );
}

function PassageQuote({ text }: { readonly text: string }) {
  return (
    <blockquote className="mb-2 border-s-2 border-primary/40 ps-2 text-xs text-muted-foreground">
      {quotePreview(text)}
    </blockquote>
  );
}

function PassageNoteCard({
  draft,
  onDone,
}: {
  readonly draft: Extract<PassageDraft, { kind: "note" }>;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [body, setBody] = useState(draft.note?.body ?? "");
  const [busy, setBusy] = useState(false);
  const save = useAtomCommand(passageEnvironment.save, { reportFailure: false });
  const remove = useAtomCommand(passageEnvironment.remove, { reportFailure: false });
  usePassageDraftHighlight(draft);
  const target = {
    environmentId: draft.threadRef.environmentId,
    threadId: draft.threadRef.threadId,
  };
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    const result = await save({
      environmentId: target.environmentId,
      input: {
        threadId: target.threadId,
        ...(draft.note === null
          ? {}
          : { noteId: draft.note.id, expectedRevision: draft.note.revision }),
        passage: draft.passage,
        body: body.trim(),
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt("Could not save the note"),
        description: thrownErrorMessage(squashAtomCommandFailure(result), m) ?? undefined,
      });
      return;
    }
    onDone();
  };
  const destroy = async () => {
    if (busy || draft.note === null) return;
    setBusy(true);
    const result = await remove({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, noteId: draft.note.id },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      toastManager.add({ type: "error", title: gt("Could not delete the note") });
      return;
    }
    onDone();
  };
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="flex items-center gap-1.5 text-xs font-medium">
        <StickyNoteIcon aria-hidden className="size-3.5" />
        {draft.note === null ? <T>Note to self</T> : <T>Edit note</T>}
      </div>
      <PassageQuote text={draft.passage.text} />
      <Textarea
        size="sm"
        autoFocus
        value={body}
        maxLength={NOTE_BODY_LIMIT}
        placeholder={gt("Optional. Saved privately; nothing is sent to the agent.")}
        aria-label={gt("Note")}
        onChange={(event) => setBody(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void submit();
          }
        }}
      />
      <div className="flex items-center gap-1.5">
        {draft.note === null ? null : (
          <Button
            type="button"
            size="xs"
            variant="ghost-destructive"
            disabled={busy}
            onClick={() => void destroy()}
          >
            <Trash2Icon aria-hidden />
            <T>Delete</T>
          </Button>
        )}
        <span className="flex-1" />
        <Button type="button" size="xs" variant="ghost" onClick={onDone}>
          <T>Cancel</T>
        </Button>
        <Button type="submit" size="xs" disabled={busy}>
          {draft.note === null ? <T>Save note</T> : <T>Save</T>}
        </Button>
      </div>
    </form>
  );
}

function PassageBranchCard({
  draft,
  onDone,
}: {
  readonly draft: Extract<PassageDraft, { kind: "branch" }>;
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
  readonly draft: Extract<PassageDraft, { kind: "branch" }>;
  readonly onDone: () => void;
  readonly item: ThreadStructureVisibleTurnItem;
}) {
  const support = useV2ItemSupport({
    environmentId: props.draft.threadRef.environmentId,
    sourceThreadId: props.item.sourceThreadId,
    sourceItemId: props.item.sourceItemId,
  });
  const canContinue = canForkProjectedAssistantItem({
    projectedItem: props.item,
    capabilities: support.providerSession?.capabilities,
  });
  return (
    <PassageBranchForm
      draft={props.draft}
      onDone={props.onDone}
      continueBlocked={canContinue ? null : "unsupported"}
    />
  );
}

function PassageBranchForm({
  draft,
  onDone,
  continueBlocked,
}: {
  readonly draft: Extract<PassageDraft, { kind: "branch" }>;
  readonly onDone: () => void;
  readonly continueBlocked: "unloaded" | "unsupported" | null;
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
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(continueBlocked === null ? "continue" : "new");
      }}
    >
      <div className="flex items-center gap-1.5 text-xs font-medium">
        <GitBranchIcon aria-hidden className="size-3.5" />
        <T>Branch from this passage</T>
      </div>
      <PassageQuote text={draft.passage.text} />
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
            void submit(continueBlocked === null ? "continue" : "new");
          }
        }}
      />
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      <p className="text-2xs text-muted-foreground">
        {continueBlocked === "unloaded" ? (
          <T>Continue needs this response loaded in the timeline. New starts a fresh chat.</T>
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
