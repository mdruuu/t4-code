# Notes on answers

_T4 Code only._ Select any text in an agent's answer to see **Cite** and **Note**.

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

## Not available yet

Branching a new chat from a passage, the branch outline and branch navigation are not part of this
version.
