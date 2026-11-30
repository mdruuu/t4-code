# Notes and branches on answers

_T4 Code only._ Select any text in an agent's answer to see **Cite**, **Note** and **Branch**.

**Note** marks the passage and lets you write an optional comment to yourself. Saving a note never
sends anything to the agent and never starts a turn.

- Marked passages stay highlighted and show a note chip under the answer. Click the highlight or
  the chip to edit or delete the note.
- Notes are saved in the thread's project folder on the computer that runs T3 Code, so they
  survive reloads and appear in every T4 client paired with it.
- **Note** appears once the thread's project has loaded, because notes are stored in its folder.
- If two T4 clients edit the same note at once, the last save wins.

## Where notes are stored

Each note is one JSON file:

```
<project folder>/.t4/notes/<thread id>/<note id>.json
```

The thread folder is the thread id with every character other than letters, digits, `-` and `_`
percent-encoded, so thread `mcp:8966…` is stored in `mcp%3A8966…`. Notes go in the project's own
folder even when the thread runs in a worktree. `.t4/.gitignore` (containing `*`) keeps the folder
out of git; T4 never edits the project's own `.gitignore`.

A note file holds the quote and where it sits in the answer, plus your comment:

```json
{
  "kind": "t4.passage-note",
  "version": 1,
  "id": "25938152fe538f57d1d2862a",
  "environmentId": "7a57e7e2-…",
  "threadId": "mcp:8966cea9-…",
  "anchor": {
    "messageId": "message:…",
    "quote": "the selected text",
    "start": 0,
    "end": 17,
    "prefix": "text just before it",
    "suffix": "text just after it"
  },
  "comment": "your note",
  "createdAt": "2026-11-30T00:29:53.255Z",
  "updatedAt": "2026-11-30T00:29:53.255Z"
}
```

T3 Code cannot delete files for a client, so deleting a note replaces its file with a short record
that has `"deleted": true` and no quote or comment. Skip those when reading.

## For agents

Agents read notes with their usual file tools; nothing is added to their prompt. An agent working
on thread `$T3CODE_THREAD_ID` finds its notes under `.t4/notes/` in the project's registered folder.
Use the project folder shown in T3, which can differ from the thread's worktree. For example:
`ls <project folder>/.t4/notes/` and `cat <project folder>/.t4/notes/<thread folder>/*.json`.
A branch's `origin.json` (below) tells it which chat and passage it came from. To have your
answers outlined, ask the agent to start key lines with the labels under [Outline](#outline).

## Branching a chat from a passage

**Branch** asks a follow-up about the selected passage in a new chat, so the original stays as it
is. Type your question, then choose:

- **Continue** forks the conversation at the answer you selected from. The branch keeps the history
  up to and including that answer and nothing after it, then asks your question.
  T3 uses a provider-native fork when available; other providers may receive its bounded context
  handoff instead of the complete transcript.
- **New** starts a fresh chat in the same project with only the quote and your question. The agent
  can still open the source chat with its usual tools if it needs more.

Either way the branch is an ordinary chat in the sidebar, with the usual statuses, settling and
snoozing. Its first message is the quote and your question, exactly as if you had cited the passage
yourself.

- The source answer underlines the passage and shows a chip for each branch; click it to open the
  branch. The branch shows where it came from at the top; click it to return to the passage.
- You can branch from a branch. Each one links to the chat you branched from.
- **Continue** is unavailable, with the reason shown, while the answer is still running, when it
  was interrupted, when its history is not loaded, or when the agent cannot continue from that
  point. **New** always works.
- Branch is available wherever Cite and the project folder are available, including embedded chats.
  Continue still requires a supported fork point; New does not require the native fork button.
- If a branch opens but its link could not be saved, it says that the source does not list it yet.
  Choose **Repair link** to save the link again; no second chat is created.
- A deleted branch or source keeps its record but is shown as unavailable after T3 confirms it is
  missing. Older settled chats are checked through T3 before being treated as missing.
- If a connection loses a creation reply, retrying the same question and mode in the same card reuses T3's command
  receipt and the same child id. It does not create another branch. If question delivery remains
  uncertain, inspect the branch's messages before resending the retained composer draft.

## Where branch links are stored

Links live beside notes, in the project's own folder:

```
<project folder>/.t4/branches/<thread id>/origin.json            where this chat branched from
<project folder>/.t4/branches/<thread id>/children/<branch>.json  one per branch started here
```

Thread ids are encoded as for notes. `origin.json` names both chats, whether it was **Continue** or
**New**, the passage (`anchor`, as in a note), and for **Continue** the run it forked from
(`forkedFrom`). It never changes after the branch is created. A `children` file only points to the
branch's `origin.json`.

## Finding your way between branches

- **Path.** A branch shows its path from the first chat above its timeline: `First chat › Next ›
  source · “quote”`. Choosing an earlier chat opens it at the passage that led onward. A chat that
  was forked with T3's own **Fork** button appears in the path too, and opens at its saved place.
- **Other branches of the passage.** When a passage has several branches, `‹ 2 of 3 ›` steps
  between them, oldest first. A deleted branch stays counted but cannot be opened.
- **Lineage.** This section of the details panel lists the chat this one came from and the branches
  started here, next to T3's forks, subagents and side chats. The source opens at the passage; statuses are
  T3's own. When **Continue** used an answer this chat inherited, T3 records the older chat as the
  fork's source: it stays listed with its merge-back button, and the path follows the chat you were
  reading.
- **Back and forward.** The arrows at the left of the chat header move between the chats you read
  in this tab, skipping settings and pairing pages, and reopen each chat where you left it. The
  history starts again when you reload.
- If a link file cannot be read, is invalid or points in a circle, the path says so where it stops
  instead of guessing. Use **Retry** after fixing access to the folder.

## Outline

Agents can mark lines of their answers so a long chat reads as a list of headings. A line that
starts with one of these labels, or a label in square brackets anywhere, becomes an outline entry:

```
TOPIC: Cache design
DECISION: key the cache by tenant
DEFINITION: a tenant is one billing account
CORRECTION: the limit is per tenant, not per user
PREFERENCE: keep the cache in memory
[WORKING: drafting]  [QUESTION: which store?]  [FINISHED: plan ready]  [ERROR: tests failed]
```

- **Outline** in the details panel lists the open chat's entries. Each chat under **Lineage** has
  its own outline; it is read only when you open it. Choosing an entry opens the
  answer with that line highlighted.
- Only answers and messages the agent sent count, never your messages, quoted lines or code blocks.
  Of the bracketed progress labels, an answer keeps only its last one. A label repeated within one
  answer is listed once.
- A **Continue** branch lists only its own answers; the history it continued from is listed under
  the chat it came from.
- An outline covers the turns the chat has loaded. When older turns exist, the outline says so and
  **Load earlier** brings them in.
- Reading an outline sends nothing and starts no turn. The labels are text; a chat's status is
  always T3's own.
