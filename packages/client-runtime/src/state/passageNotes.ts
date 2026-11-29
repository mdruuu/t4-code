import { WS_METHODS, type EnvironmentId, type ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { Atom, AtomRegistry } from "effect/reactivity";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "./runtime.ts";

/**
 * A thread's private passage notes. Notes live on the environment that owns the thread, so every
 * client and agent sees the same ones; saving or deleting a note never dispatches to the thread.
 */
export function createPassageNoteAtoms<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const notes = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:passage-notes:list",
    tag: WS_METHODS.passageNotesList,
    idleTtlMs: 5 * 60_000,
  });
  const refresh = (
    registry: AtomRegistry.AtomRegistry,
    environmentId: EnvironmentId,
    threadId: ThreadId,
  ) => Effect.sync(() => registry.refresh(notes({ environmentId, input: { threadId } })));
  // Saves of one thread's notes run in order, so a quick edit never lands before its create.
  const scheduler = createAtomCommandScheduler();
  const concurrency = {
    mode: "serial" as const,
    key: ({
      environmentId,
      input,
    }: {
      readonly environmentId: EnvironmentId;
      readonly input: { readonly threadId: ThreadId };
    }) => JSON.stringify([environmentId, input.threadId]),
  };
  return {
    notes,
    // Read when a linked chat's outline is expanded, never for every related thread up front.
    outline: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:passage-outline:read",
      tag: WS_METHODS.passageOutlineRead,
      staleTimeMs: 30_000,
      idleTtlMs: 60_000,
    }),
    save: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:passage-notes:save",
      tag: WS_METHODS.passageNotesSave,
      scheduler,
      concurrency,
      onSuccess: ({ environmentId, input }, registry) =>
        refresh(registry, environmentId, input.threadId),
    }),
    remove: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:passage-notes:delete",
      tag: WS_METHODS.passageNotesDelete,
      scheduler,
      concurrency,
      onSettled: ({ environmentId, input }, registry) =>
        refresh(registry, environmentId, input.threadId),
    }),
  };
}
