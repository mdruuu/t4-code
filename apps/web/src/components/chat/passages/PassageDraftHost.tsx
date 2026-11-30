import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  PASSAGE_NOTE_MAX_COMMENT_LENGTH,
  passageNoteDeleteWrite,
  passageNoteWrite,
} from "@t3tools/client-runtime/state/passage-notes";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { T, useGT, useMessages } from "gt-react";
import { StickyNoteIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { useAtomCommand } from "../../../state/use-atom-command";
import { Button } from "../../ui/button";
import { Popover, PopoverPopup } from "../../ui/popover";
import { Textarea } from "../../ui/textarea";
import { toastManager } from "../../ui/toast";
import { PassageBranchCard, PassageBranchOrigin } from "./PassageBranches";
import { usePassageDraftHighlight } from "./passageHighlights";
import {
  passageNotesStore,
  usePassageDraftStore,
  usePassageNotes,
  usePassageBranchChildren,
  type PassageDraft,
} from "./passageState";

function quotePreview(text: string) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= 160 ? flat : `${flat.slice(0, 159)}…`;
}

/**
 * The card for a note or branch on a selected passage. It lives outside the selection toolbar, which closes
 * as soon as focus leaves the selection. Saving a note writes a file and never sends anything to
 * the chat; a branch starts its own thread.
 */
export function PassageDraftHost({ threadRef }: { readonly threadRef: ScopedThreadRef | null }) {
  const draft = usePassageDraftStore((store) => store.draft);
  const close = usePassageDraftStore((store) => store.close);
  const query = usePassageNotes(threadRef);
  const branches = usePassageBranchChildren(threadRef);
  const activeDraft =
    draft !== null &&
    threadRef !== null &&
    draft.threadRef.environmentId === threadRef.environmentId &&
    draft.threadRef.threadId === threadRef.threadId
      ? draft
      : null;
  return (
    <>
      {threadRef === null ? null : <PassageBranchOrigin threadRef={threadRef} />}
      {query.error === null ? null : (
        <div
          role="alert"
          className="m-2 flex shrink-0 items-center gap-2 rounded border bg-background px-3 py-2 text-xs"
        >
          <span className="flex-1">
            <T>Could not load notes</T>: {query.error}
          </span>
          <Button type="button" size="xs" variant="outline" onClick={query.refresh}>
            <T>Retry</T>
          </Button>
        </div>
      )}
      {branches.error === null ? null : (
        <div
          role="alert"
          className="m-2 flex shrink-0 items-center gap-2 rounded border bg-background px-3 py-2 text-xs"
        >
          <span className="flex-1">
            <T>Could not load passage branches</T>: {branches.error}
          </span>
          <Button type="button" size="xs" variant="outline" onClick={branches.refresh}>
            <T>Retry</T>
          </Button>
        </div>
      )}
      {activeDraft === null ? null : (
        <Popover open onOpenChange={(open) => !open && close()}>
          <PopoverPopup
            anchor={{ getBoundingClientRect: () => activeDraft.anchor }}
            side="bottom"
            align="start"
            width="md"
            padding="compact"
          >
            {activeDraft.kind === "branch" ? (
              <PassageBranchCard draft={activeDraft} onDone={close} />
            ) : (
              <PassageNoteCard
                key={activeDraft.note?.id ?? "new"}
                draft={activeDraft}
                onDone={close}
                loadError={query.error}
              />
            )}
          </PopoverPopup>
        </Popover>
      )}
    </>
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
  loadError,
}: {
  readonly draft: Extract<PassageDraft, { kind: "note" }>;
  readonly onDone: () => void;
  readonly loadError: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const [body, setBody] = useState(draft.note?.comment ?? "");
  const [busy, setBusy] = useState(false);
  const write = useAtomCommand(passageNotesStore.write, { reportFailure: false });
  usePassageDraftHighlight(draft);
  const run = async (file: { readonly relativePath: string; readonly contents: string }) => {
    setBusy(true);
    const result = await write({
      environmentId: draft.threadRef.environmentId,
      input: { ...draft.target, ...file },
    });
    setBusy(false);
    return result;
  };
  const submit = async () => {
    if (busy || loadError !== null) return;
    const result = await run(
      passageNoteWrite({
        environmentId: draft.threadRef.environmentId,
        threadId: draft.threadRef.threadId,
        passage: draft.passage,
        comment: body,
        existing: draft.note,
        now: DateTime.nowUnsafe(),
      }),
    );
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
    const result = await run(
      passageNoteDeleteWrite({ note: draft.note, now: DateTime.nowUnsafe() }),
    );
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
      {loadError === null ? null : <p className="text-xs text-destructive">{loadError}</p>}
      <Textarea
        size="sm"
        autoFocus
        value={body}
        maxLength={PASSAGE_NOTE_MAX_COMMENT_LENGTH}
        placeholder={gt("Optional. Saved as a note without starting a turn.")}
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
        <Button type="submit" size="xs" disabled={busy || loadError !== null}>
          {draft.note === null ? <T>Save note</T> : <T>Save</T>}
        </Button>
      </div>
    </form>
  );
}
