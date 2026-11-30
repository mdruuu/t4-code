# T4 Code

T4 Code is an **unofficial, editable web client for [T3 Code](https://github.com/pingdotgg/t3code)**.
It is not affiliated with, endorsed by, or maintained by T3 Tools.

T4 runs no backend of its own. It pairs with the official T3 Code server you already run, so your
existing chats, agents, statuses and settings stay in T3 and native T3 keeps doing every chat and
agent operation. T4 adds passage notes, passage branches, and an outline with reading navigation on
top. The source starts from
upstream **v0.1.13** and has been exercised against the official **v0.1.9** server.

## Run it

Install [Vite+](https://viteplus.dev/guide/), which provides the pinned Node runtime, then:

```sh
vp i
vp run t4                 # http://localhost:5733, with hot reload
vp run t4 --port 5800     # if 5733 is taken
```

This starts only the web client. Then pair it with T3 Code once:

1. Get a pairing link from T3 Code: **Settings → Sharing & access** in the app, or `t3 pair` in a
   terminal. It looks like `http://127.0.0.1:3773/pair#token=…`.
2. Open `http://localhost:5733`. On the first screen choose **Add pairing link** (later:
   **Settings → Environments → Add environment**), paste the whole link into **Host**, and choose
   **Add environment**. T4 fills in the host and code from the link.

Opening `http://localhost:5733/pair?host=<backend URL>#token=<token>` also works. Pairing is per
browser and per origin, so keep using the same URL. Nothing is baked into the build.

## Demo mode

Open **http://localhost:5733/demo**, or choose **Try demo mode** on the connection screen. No pairing
is needed. The normal chat UI opens with sample answers, notes and linked Continue/New branches.
You can send messages for simulated replies, add notes, create branches and try the outline and
navigation. No agent runs and no project files are written.

Everything in a demo tab lives in memory, including its browser storage. **Reset demo** or a page
reload restores the samples and discards your changes. **Exit demo** returns to the paired client;
its connections and data are separate. Code changes still hot reload. This mode is for UX work;
real providers, terminals, git and external integrations need a paired backend.

## Passage notes

Select text in an answer and choose **Note** next to **Cite** to mark it and keep an optional
comment. Saving never sends a message or starts a turn. Notes are plain JSON files in the thread's
project folder, at `.t4/notes/<thread id>/<note id>.json`, so they survive reloads, show on every
paired T4 client, and the thread's agents can read them with ordinary file tools. `.t4/.gitignore`
keeps the folder out of git; the project's own `.gitignore` is never touched. See the
[passages guide](docs/user/passages.md).

## Passage branches

Choose **Branch** on a selection to ask a follow-up in a new chat. **Continue** uses T3's own fork
at the answer you selected from, so later turns stay out; **New** starts a
fresh chat that carries only the quote. Either way the branch is an ordinary T3 thread whose first
message is the quote and your question. The source answer shows a chip for each branch, and the
branch links back to the exact passage, including branches of branches. The links are files beside
the notes, under `.t4/branches/`.

## Outline and reading navigation

- A branch shows its path from the first chat above its timeline. Each earlier chat in the path
  returns to the passage that led onward; arrows step between branches of the same passage.
- **Lineage** in the details panel lists a chat's passage source and branches beside T3's own
  forks, subagents and side chats, with T3's statuses and archived and hidden filters.
- Agents can mark answers with lines such as `TOPIC:`, `DECISION:`, `DEFINITION:`, `CORRECTION:`,
  `PREFERENCE:` or `[WORKING: …]`, `[QUESTION: …]`, `[FINISHED: …]`, `[ERROR: …]`. **Outline** lists
  them for the open chat, and each related chat can show its own; a click lands on that line.
- Back and forward arrows in the chat header move between the chats you read in this tab and
  reopen each where you left it.

Reading an outline never sends anything or starts a turn. See the
[passages guide](docs/user/passages.md).

## Limits

- Back and forward history lives in the open tab; reloading starts it again.
- An outline covers the turns the chat has loaded. **Load earlier** pages older history in.
- T4 has no tool for agents to read notes and branch links; they use ordinary file reads.
- Only the web client is supported. The earlier standalone build, with its own server, is preserved
  on the `t4-code` branch.

## Development and upstream updates

The [fork maintenance guide](docs/operations/t4-fork.md) records the baseline, the integration
points, the storage convention, verification against an unmodified T3 server, and the upgrade
procedure. General [architecture and development documentation](docs/README.md) is inherited from
upstream.

## Attribution and license

Derived from T3 Code by T3 Tools and its contributors. Source is under the [MIT License](LICENSE);
third-party notices are retained. T3 Code’s names and brand assets belong to their owners, as
explained in the retained [trademark policy](TRADEMARK.md).
