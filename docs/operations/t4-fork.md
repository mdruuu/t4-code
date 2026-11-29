# T4 Code fork

T4 Code is an unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code). It adds passage
notes and passage branches to the chat and otherwise stays upstream. MIT license and notices are
unchanged; T3 Code's name and marks belong to its owners (see [TRADEMARK.md](../../TRADEMARK.md)).

- **Baseline:** upstream `v0.1.13` at `bc0f04da94f64b5e487c598761a43b4cf06b2ac9`.
- **Remotes:** `origin` is the fork, `upstream` is `pingdotgg/t3code`.

## Where the fork diverges, and why

Keep divergences inside these boundaries so upstream merges stay mechanical.

| Area              | What changed                                                                                                                                                                                                                                                                                | Why                                                                                                                                                                                                                                                                                         |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity          | [`packages/shared/src/appIdentity.ts`](../../packages/shared/src/appIdentity.ts) names the product, bundle id, user-data folder, `~/.t4` home (`T4CODE_HOME`), `t4` command, Linux entry and update-feed variable. Desktop, web, server default home, dev runner and desktop build read it. | An installed T3 Code must never share data, identity, a command, a URL scheme or an update feed with T4. Wire protocols, `@t3tools/*` packages, `T3CODE_*` server variables and the internal `t3code://app` renderer origin stay upstream's, so T4 and T3 clients and servers interoperate. |
| Desktop isolation | No legacy-profile or local-storage import from T3 Code; `t3code://` is not registered with the OS; the build only publishes an update feed when `T4CODE_DESKTOP_UPDATE_REPOSITORY` is set.                                                                                                  | Without a feed the updater is off, so neither T3's feed nor its updater can replace T4.                                                                                                                                                                                                     |
| Branch origin     | Optional `branchOrigin` on threads, shells, `thread.create`, `thread.fork` and `orchestration.launchThread` ([`passages.ts`](../../packages/contracts/src/passages.ts)). Stored in the thread's existing `payload_json`; no migration.                                                      | Native relationship metadata both the UI and agents read. Older clients ignore the field.                                                                                                                                                                                                   |
| Passage notes     | [`PassageNotes`](../../apps/server/src/passages/PassageNotes.ts) service and `passageNotes.*` / `passageOutline.read` RPCs.                                                                                                                                                                 | See storage below.                                                                                                                                                                                                                                                                          |
| Agent read        | `t3_thread_passages` MCP tool in the thread toolkit.                                                                                                                                                                                                                                        | Agents discover notes, a branch's source and a thread's branches on demand without waking anything.                                                                                                                                                                                         |
| Web               | [`components/chat/passages/`](../../apps/web/src/components/chat/passages) plus small hooks into the selection toolbar, assistant rows, timeline, ChatView's parent link, the details panel and the related-threads rows.                                                                   | One module; integration points stay a few lines each.                                                                                                                                                                                                                                       |
| Icons             | `assets/*` exports and the Icon Composer `text.svg` layers carry a T4 mark.                                                                                                                                                                                                                 | Distinct app icon.                                                                                                                                                                                                                                                                          |

Upstream merge-back is untouched; it applies to Continue branches (real forks) only.

T4-specific RPCs and passage UI require a T4 server; an unmodified T3 server does not provide
annotation storage or passage-origin metadata.

## Storage and the agent-read convention

- **Branch links** live on the branch thread as `branchOrigin`: mode (`continue`/`new`), source
  thread, source run (Continue), and the passage selector (message id, quote, normalized offsets,
  context). Relationship graphs treat it as the thread's parent, so New branches appear in the
  native Related threads panel. Forks never inherit a source's `branchOrigin`.
- **Notes** live in the environment that owns the thread, one JSON file per note under
  `<state dir>/passage-notes/<sha256(threadId)>/<noteId>.json`, written atomically and serialized by
  the server with a revision check. Nothing is written to project folders or worktrees, saving never
  dispatches a command, and two notes never rewrite each other. Notes of a deleted thread stay on
  disk but are no longer listed by agents.
- **Agents** call `t3_thread_passages` (notes, branch origin, branches) and `t3_thread_read` for any
  source or branch history. A New branch's first message is a citation whose JSON names the source
  thread, so its agent can read the source on demand. No transcript is injected and nothing wakes.
- **Outline entries** are lines in assistant responses labelled `TOPIC:`, `DECISION:`,
  `DEFINITION:`, `CORRECTION:`, `PREFERENCE:` or `[WORKING: …]`, `[QUESTION: …]`, `[FINISHED: …]`,
  `[ERROR: …]`. The server reads them from a thread's newest 200 responses only when its outline is
  opened (60 entries max). They never change a thread's status; the native run status, Settled and
  Snooze stay authoritative.

## Run and build

```sh
curl -fsSL https://vite.plus | bash   # once; provides vp and the pinned Node
vp i
vp run dev                            # server + web; state in ~/.t4/dev, never ~/.t3
vp run dev --home-dir /tmp/t4-dev     # fully disposable state
vp run dist:desktop:dmg:arm64 --build-version 0.1.13-t4.1 # unsigned build in release/
```

Dev servers register the free `Replay (dev)` provider, which streams recorded transcripts. Use it to
exercise notes, both branch modes and the outline without a paid model. Web scenarios
(`vp run scenarios`, [testing](../internals/15_testing.md#scenarios)) run against a repo-local home
under `.t3/scenarios`.

Never point a T4 dev server or build at `~/.t3/userdata`. The dev runner treats `~/.t3` like the
live home and falls back to `~/.t4/dev`.

## Upgrading from upstream

1. `git fetch upstream --tags && git merge <upstream tag>` on a branch.
2. Resolve conflicts at the boundaries above. New upstream literals of `"T3 Code"`, `.t3`,
   `com.t3tools.t3code`, `t3code-v2` or `t3` command names in desktop, build or dev-runner code
   should read `APP_IDENTITY` instead.
3. If upstream adds fields to `thread.create`, `thread.fork`, the launch input or the shell
   projection, keep `branchOrigin` threaded through (`Orchestrator`, `ThreadForkService`,
   `ThreadLaunchService`, `ProjectionStore` shell builders, `ws.ts` launch handler).
4. Verify: `vp run check:changed`, then
   `vp test run apps/server/src/passages apps/server/src/orchestration-v2/ThreadBranch.execution.test.ts apps/server/src/orchestration-v2/ThreadForkService.test.ts`,
   `vp test run packages/client-runtime/src/state/threadRelationships.test.ts packages/shared/src/passageOutline.test.ts`,
   `vp test run apps/web/src/components/chat/MessagesTimeline.browser.test.tsx -t passages`,
   and the desktop/scripts identity tests (`apps/desktop/src/app`, `scripts/dev-runner.test.ts`,
   `scripts/build-desktop-artifact.test.ts`).
5. Walk the flows once in a dev client with Replay: note, edit and delete a passage note and reload;
   Continue and New from an older answer; open the branch's source passage; branch from a branch;
   use back/forward and siblings in the outline.

The automated integrated flow is `vp run scenarios scenarios/t4-passage-review.e2e.ts --target web
--no-cache`. It uses isolated scenario state and Replay, checks passive note persistence and both
branch modes, and captures the rendered result.

On this Mac, unmodified v0.1.13 also fails the `ChatView.browser.test.tsx` right-panel shortcut test
when the whole file runs, and two `DesktopLinuxUrlHandler.test.ts` cases that require case-sensitive
icon filenames. These were reproduced on the baseline; don't classify other failures as inherited.

The MCP tool-use guard cases are in `evals/mcp-tool-use/cases/passages.ndjson`. Validate their
request construction with `--dry-run`; paid model-choice runs require the eval credentials described
in `evals/mcp-tool-use/README.md`. No such credentials were configured for the initial build.

## Initial build verification — 2026-11-29

The Apple Silicon artifact `release/T4-Code-0.1.13-t4.1-arm64.dmg` was built from `1224f1a1a9`.
Its bundle is `com.mdruuu.t4code`, version `0.1.13-t4.1`. The Replay scenario, focused passage
regressions, affected workspace typechecks, catalog checks, lint and formatting passed. The broad
changed-code test run passed 1,256 tests and failed only the three baseline cases described above.

The final packaged launch still needs a human Keychain approval on this Mac: its backend starts,
but the main process blocks in `SecItemCopyMatching` / `SecKeychainItemCopyContent`, and the seeded
chat does not appear before the smoke timeout. The protected SecurityAgent dialog is unavailable
to computer-use automation. Approve the T4 prompt manually, then rerun the packaged launch check;
this final artifact's desktop smoke test is not yet a pass. When launching the check from a T3
agent shell, unset `ELECTRON_RUN_AS_NODE`, `T3CODE_CLI_PATH` and `T3CODE_THREAD_ID` first.
