# T4 Code fork (client branch)

T4 Code is an unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code). On the `t4-client`
branch it is an **editable web frontend only**: it pairs with an official, unmodified T3 Code
server, and native T3 owns every chat, agent, status and update. MIT license and notices are
unchanged; T3 Code's name and marks belong to its owners (see [TRADEMARK.md](../../TRADEMARK.md)).

- **Source baseline:** upstream `v0.1.13` at `bc0f04da94f64b5e487c598761a43b4cf06b2ac9`.
- **Oldest server exercised:** the installed T3 Code (Beta) `v0.1.9` (protocol 2). Matching
  protocol numbers are not proof of compatibility; see [Verifying against stock T3](#verifying-against-stock-t3).
- **Branches:** `t4-client` is this design. `t4-code` keeps the earlier standalone build (its own
  server, `passageNotes.*` / `passageOutline.read` RPCs, `branchOrigin`, the `t3_thread_passages`
  tool and a packaged app). Those are T4 additions, not stock APIs, and none of them exist here.
- **Remotes:** `origin` is the fork, `upstream` is `pingdotgg/t3code`.

## Rules for this branch

- No new server process, server RPCs, contract fields, MCP tools, shared database, history copy or
  browser-only durable state. A feature that needs the server must use methods an official server
  already has, and must be exercised against one.
- `apps/server`, `packages/contracts` and the MCP toolkit match upstream except for the identity
  rows below. Keep it that way so upgrades stay mechanical.
- Gate anything that would need T4-only server support. Do not show an action that silently loses
  metadata on a stock server.

## Where the fork diverges

| Area                   | What changed                                                                                                                                                                                                                                                                                                                                                                                                                                  | Why                                                                                                                                                                                                                                              |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Launcher               | [`scripts/t4-client.ts`](../../scripts/t4-client.ts) (`vp run t4`) runs only the web dev server as a hosted static app on `http://localhost:<port>`.                                                                                                                                                                                                                                                                                          | One command, no backend. Hosted static mode keys off the page origin, so the launcher sets `VITE_HOSTED_APP_URL` to the exact served origin and strips any `VITE_HTTP_URL` / `VITE_WS_URL`.                                                      |
| Passage notes          | [`packages/client-runtime/src/state/passageNotes.ts`](../../packages/client-runtime/src/state/passageNotes.ts) (store and file format) and [`apps/web/src/components/chat/passages/`](../../apps/web/src/components/chat/passages) (UI).                                                                                                                                                                                                      | One owner for notes. Integration points are the Note button in the selection toolbar, the draft host in the timeline, and the marks row under assistant answers.                                                                                 |
| Passage branches       | [`packages/client-runtime/src/state/passageBranches.ts`](../../packages/client-runtime/src/state/passageBranches.ts) (link files and lookups), [`usePassageBranch.ts`](../../apps/web/src/components/chat/passages/usePassageBranch.ts) (creation) and [`PassageBranches.tsx`](../../apps/web/src/components/chat/passages/PassageBranches.tsx) (card, chips, origin line).                                                                   | Branches are native threads; only the passage link is T4's, kept in files beside notes. Integration points are the Branch button in the selection toolbar, the draft host and the marks row.                                                     |
| Outline and navigation | [`passageOutline.ts`](../../packages/client-runtime/src/state/passageOutline.ts) (label parser), `passageBranches.ts` (path steps, siblings, Related overlay), [`PassageNavigation.tsx`](../../apps/web/src/components/chat/passages/PassageNavigation.tsx), [`PassageOutline.tsx`](../../apps/web/src/components/chat/passages/PassageOutline.tsx) and [`readingHistory.ts`](../../apps/web/src/components/chat/passages/readingHistory.ts). | Derived in the client from link files and loaded thread items; nothing new is stored. Integration points are the origin line, `ThreadRelationshipsPanel` (overlay, outline toggle, current-chat outline row) and the chat header's Back/Forward. |
| Identity               | [`packages/shared/src/appIdentity.ts`](../../packages/shared/src/appIdentity.ts) names the product, bundle id, `~/.t4` home, `t4` command and update-feed variable; web, desktop and dev runner read it. Icons in `assets/*` carry a T4 mark.                                                                                                                                                                                                 | A T4 build or dev server never shares data, identity or an update feed with an installed T3 Code. Wire protocols, `@t3tools/*` packages and `T3CODE_*` server variables stay upstream's.                                                         |

## Pairing

For disposable UX work, open `/demo` on the same frontend. Its bootstrap installs memory-backed
browser storage before app stores initialize and injects an in-process connection driver. The
ordinary UI and stock file/command interfaces are reused; no server starts. Reloading always seeds
a new environment. Normal tabs retain their native storage and pairing. Keep demo fixtures and
adapters under `apps/web/src/demo`; this is not another server API or persistence format.

`vp run t4` serves `http://localhost:5733` (`--port` overrides; Vite uses a strict port, so a busy
port fails instead of moving, which would break the origin match). The stock first-run screen's
**Add pairing link** opens **Settings → Environments**; **Add environment** accepts the whole T3
pairing link (`http://<host>:<port>/pair#token=…`) in its Host field and splits it with the native
parser, so no T4 affordance is needed. Opening
`http://localhost:<port>/pair?host=<backend URL>#token=<token>` reaches the same flow. T4 then
holds a bearer/DPoP session to that backend like any hosted client. `vp run dev:web --port
<backendPort>` (Vite proxying to a backend) also works but is not the supported path. Setting
`VITE_DEV_SERVER_URL` on a packaged desktop app does not attach to a running T3; it changes the
app's dev identity.

## Passage note storage

Notes live in the **thread's project folder** (the project's `workspaceRoot`, never the thread's
worktree), written and listed with stock `projects.writeFile`, `projects.readFile` and
`projects.listEntries` (with `directoryPath`). Those exist in v0.1.9 and v0.1.13.

```
<project root>/.t4/.gitignore                          "*": ignores the whole folder
<project root>/.t4/notes/<thread folder>/<note id>.json one record per note
```

- **Thread folder:** the thread id with every byte outside `[A-Za-z0-9_-]` percent-encoded
  (`mcp:8966…` → `mcp%3A8966…`). Records also carry `threadId` and `environmentId`.
- **Ignore:** before the first write the client reads `.t4/.gitignore` and writes it only if it is
  absent. The project's own `.gitignore` is never read or written.
- **Delete:** the server has no delete method, so a deleted note is overwritten by a tombstone
  (`"deleted": true`, no quote or comment). Readers skip tombstones. Files are not removed.
- **Concurrency:** `writeFile` truncates and writes in place, with no rename or revision check. One
  client serializes a thread's writes; across clients the last save wins. Each note is its own
  file, so two notes never overwrite each other and there is no shared index.
- **Cost:** creating a file makes the server rescan the project's file index; editing an existing
  note does not. A thread's notes load as one directory listing plus one read per file.
  Reads run eight at a time; note records are never silently sliced away.
  A failed or incomplete directory read shows a thread-level error with Retry and blocks new saves
  until the collection can be read again.
- **Write access:** `writeFile` only accepts registered workspaces, so notes need a real project.
  Saving needs the session's `filesystem:write` scope; a pairing link without it cannot save notes.
- **Agents** read the files with ordinary tools; saving a note adds nothing to prompts or project
  instruction files. The record format is in [the passages guide](../user/passages.md).

## Passage branch links

A branch is an ordinary T3 thread made with stock commands: **Continue** dispatches the native
`thread.fork` from the run that produced the selected answer, then sends the citation and question
as the fork's first turn; **New** launches a thread in the source's project, workspace, model and
modes with that message (`orchestration.launchThread`). Stock thread shells have nowhere to record
the passage, so T4 writes it with the same file methods as notes:

```
<project root>/.t4/branches/<thread folder>/origin.json             the branch's immutable record
<project root>/.t4/branches/<thread folder>/children/<child>.json   pointer from the source thread
```

- **Parent vs. fork point:** `parentThreadId` is the thread the passage was selected in, which owns
  the chip and the back link. `forkedFrom` is the projected item's `sourceThreadId` and run, which
  differ for an answer a fork inherited; native fork must use the latter.
- **Lookup:** a thread's chips are one listing of its `children` folder plus one read per branch; a
  branch's back link is one read of its `origin.json` plus one of the parent's pointer. Nothing scans
  transcripts and there is no shared index to overwrite.
- **Order and failures:** creating the thread and writing files cannot be one transaction. The
  origin is written first, so a failed write creates nothing. The pointer is written after the
  thread exists; if it fails, the branch opens with a warning and its origin line offers **Repair
  link**, which rewrites the same pointer and never creates a thread. A Continue question that fails
  to send stays in the fork's composer. An origin whose thread was never created is unreachable and
  harmless (no delete method). Records are validated on read (kind, version, both thread ids, the
  folder they sit in, and `forkedFrom` exactly for Continue); invalid or dangling ones are skipped.
- **Continue gating:** the card disables Continue with a reason when the answer is not a finished,
  loaded assistant response with a run, or when its session can neither fork natively nor hand off
  full-thread context (`canForkProjectedAssistantItem`). The server still decides between a native
  fork and its bounded context handoff; errors from either are shown as-is.
- **Retries:** one open branch card retains the child, message and native command ids for an
  unchanged question/mode, so a lost reply replays T3's receipt instead of creating another chat.
- **Unavailable threads:** a missing shell prompts native thread-link metadata lookup (with the
  existing titles fallback on older servers). Confirmed missing sources/branches remain visible
  but cannot navigate to an unrelated draft. Their files stay. Branch collection read failures
  show one thread-level error with Retry.
- Branch appears wherever citations and the project folder are available, including embedded chats;
  Continue checks the response's own native capabilities independently of the view's fork button.

## Outline and navigation

- **Path:** the origin line walks one `origin.json` per ancestor, nearest first, then the native
  parent (`forkedFrom` run owner or lineage parent) when a thread has no origin. An origin wins
  over native lineage because a Continue's native parent is the run owner, not the viewed thread.
  The walk stops visibly at an unreadable or invalid file, a repeated thread, or a fixed depth, so
  a bad file cannot start an endless chain of reads. Ancestors return through the citation route.
- **Siblings:** branches in the parent's `children/` whose anchor is in the same response and
  overlaps (or quotes the same text), ordered by `createdAt` then child id.
- **Related threads:** passage links join `deriveThreadRelationshipGraph`'s result as client-only
  edges (`overlayPassageBranchRelationships`); wire shells are never altered. A link native lineage
  already has gains only its passage. When a Continue's native owner differs from the passage
  source, the owner's row keeps its merge-back control but is shown as the fork source, and the
  passage source is the parent row. Rows then go through the native title lookup, archived
  snapshots and hidden filters unchanged, so a deleted branch drops out exactly as a native fork does.
- **Outline:** read from `timelineVisibleTurnItemsAtom` items. The quiet thread structure omits
  assistant `text`, so it cannot feed the parser. A related chat's outline subscribes to its detail
  only while expanded (as opening any thread does; no visit, no run) and pages with the native
  `loadEarlierHistory`. Entries carry a citation selector computed over an approximation of the
  rendered text, so native citation matching lands on the exact line; when context differs, the
  quote alone still matches if it is unique in that response.
- **Back/Forward:** a per-tab, in-memory list of thread routes. Browser history also holds settings,
  pairing and citation-hash entries, so it is not reused. Positions come from the timeline's own
  remembered scroll positions.

## Deferred

- **Agent tool for passages.** Agents use file reads for now; any tool must live outside the
  official server.

## Verifying against stock T3

Run an unmodified server with a disposable home; never point anything at `~/.t3`:

```sh
APP="/Applications/T3 Code (Beta).app"
env -u T3CODE_CLI_PATH -u T3CODE_THREAD_ID -u T3CODE_HOME ELECTRON_RUN_AS_NODE=1 \
  "$APP/Contents/MacOS/T3 Code (Beta)" "$APP/Contents/Resources/app.asar/apps/server/dist/bin.mjs" \
  serve --base-dir <disposable home> --port 14773 --host 127.0.0.1 --no-browser
```

It prints a one-time pairing token for that disposable server. Add a project with the same binary
(`project add --base-dir <home> <folder>`). For free assistant answers, add the repo's Replay agent
to `<home>/userdata/settings.json` as an ordinary local ACP provider (`providerInstances.devReplay`
with driver `acpRegistry`, `source: "local"`, `commandPath` = a Node 24+ binary, `commandArgs` =
`[<repo>/apps/server/scripts/dev-replay-agent.ts]`), then
`thread start --base-dir <home> --provider devReplay --model multi-turn --wait <project id> "…"`.
Stop the server by the PID you started. Unset `ELECTRON_RUN_AS_NODE` before launching Electron as a
GUI.

For prompts you can inspect, add the repo's mock ACP agent as a second instance: `commandPath`
`/usr/bin/env` with `commandArgs` `["T3_ACP_REQUEST_LOG_PATH=<file>", "<node>",
"<repo>/apps/server/scripts/acp-mock-agent.ts"]` logs every request the agent receives. It does not
advertise `session/fork`, so the server answers Continue with its bounded context handoff, which is
visible in the log as `Context handoff (full_thread_summary) … Covered app runs: 1-1`.

Walk the flow in `vp run t4`: pair, open the thread, send a message, then select an answer and save,
reload, edit and delete a note. For branches, give the source two turns and select in the first:
Continue must hand the agent only runs up to that one, New must send only the quote and question,
and both must survive a reload with a chip on the source and a back link that lands on the passage.
Make the source's `children` folder read-only to check the pointer-failure path, then **Repair link**
after restoring it; the thread count must not change. Check that the thread's message and run
counts (`thread show --json`) do not change when notes change, that the note file matches the
selection, that `git status` stays clean and that the project's `.gitignore` is byte-identical.

For outline and navigation, give the mock agent a reply with labels
(`T3_ACP_PROMPT_RESPONSE_TEXT`, including a bolded label, a repeated label and a quoted label) and
build a parent with two answers, New and Continue branches of one passage, a branch of the Continue
branch, a native **Fork**, and a branch of that fork. Check the path after a reload, that each
ancestor lands on its passage, `‹ 2 of 2 ›` siblings, outline entries landing on the second answer,
a related outline opening on demand, Back/Forward restoring a scrolled thread, and **Load earlier**
on a thread past the snapshot's recent turns (about 30 turns on v0.1.9). Corrupt, `chmod 000` and
looping `origin.json` files must each stop the path with a notice. Delete and archive branches with
T3's own menu. Record `thread show --json` run ordinals and the mock's prompt count before reading;
they must not change.

Focused automated checks:

- `vp run scenarios scenarios/t4-demo.e2e.ts --target web --no-cache` (notes, both branch modes,
  reset, and preservation of a normal chat and its native localStorage/IndexedDB data)

- `vp test run packages/client-runtime/src/state/passageNotes.test.ts packages/client-runtime/src/state/passageBranches.test.ts packages/client-runtime/src/state/passageOutline.test.ts scripts/t4-client.test.ts`
- `vp test run apps/web/src/components/chat/MessagesTimeline.browser.test.tsx -t passages`
- `vp test run apps/web/src/components/chat/ThreadRelationshipsControl.browser.test.tsx apps/web/src/components/chat/passages/readingHistory.logic.test.ts`
- `vp run scenarios scenarios/t4-passage-review.e2e.ts --target web --no-cache` (repo dev server
  with Replay; it uses upstream server code, so it is not by itself proof of stock compatibility)
- `vp run check:changed` before committing

## Upgrading from upstream

1. `git fetch upstream --tags && git merge <upstream tag>` on a branch.
2. Server and contracts should merge cleanly. New upstream literals of `"T3 Code"`, `.t3`,
   `com.t3tools.t3code`, `t3code-v2` or `t3` command names in desktop, build or dev-runner code
   should read `APP_IDENTITY` instead.
3. Re-check the hosted static pairing path (`hostedPairing.ts`, the root route's auth gate and
   `connection/platform.ts`), the three project file methods notes and branches depend on, and
   `thread.fork` from a run plus `orchestration.launchThread` for branches. If upstream changes
   `ThreadRelationshipsControl.tsx`, `ChatHeader.tsx` or the timeline's visible-items atoms, re-apply
   the small passage seams there.
4. Run the focused checks above and repeat the stock walk against the oldest T3 server you still
   use. If an official server lacks a method T4 needs, record the exact method here instead of
   adding a compatibility layer.

On this Mac, unmodified v0.1.13 fails the `ChatView.browser.test.tsx` right-panel shortcut test when
the whole file runs, and two `DesktopLinuxUrlHandler.test.ts` cases that need case-sensitive icon
filenames. These reproduce on the baseline; don't classify other failures as inherited.

The packaged desktop build (`vp run dist:desktop:dmg:arm64`) still uses the T4 identity, but this
branch neither tests nor supports it; its server would be upstream's.
