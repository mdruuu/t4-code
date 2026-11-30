# T4 Code

T4 Code is an **unofficial, editable web client for [T3 Code](https://github.com/pingdotgg/t3code)**.
It is not affiliated with, endorsed by, or maintained by T3 Tools.

T4 runs no backend of its own. It pairs with the official T3 Code server you already run, so your
existing chats, agents, statuses and settings stay in T3 and native T3 keeps doing every chat and
agent operation. T4 adds passage notes and passage branches on top. The source starts from
upstream **v0.1.13** and has been exercised against the official **v0.1.9** server.

## Run it

Install [Vite+](https://viteplus.dev/guide/), which provides the pinned Node runtime, then:

```sh
vp i
vp run t4                 # http://localhost:5733, with hot reload
vp run t4 --port 5800     # if 5733 is taken
```

This starts only the web client. Then pair it with T3 Code:

1. In T3 Code, open **Settings → Sharing & access** and create a pairing link.
2. Open `http://localhost:5733/pair?host=<backend URL>#token=<token>` with the link's backend URL
   and token (for the desktop app the backend URL is usually `http://127.0.0.1:3773`), and confirm
   **Add backend**. You can also choose **Add backend** in T4 and enter the same details.

Pairing is per browser and per origin, so keep using the same URL. Nothing is baked into the build.

## Passage notes

Select text in an answer and choose **Note** next to **Cite** to mark it and keep an optional
comment. Saving never sends a message or starts a turn. Notes are plain JSON files in the thread's
project folder, at `.t4/notes/<thread id>/<note id>.json`, so they survive reloads, show on every
paired T4 client, and the thread's agents can read them with ordinary file tools. `.t4/.gitignore`
keeps the folder out of git; the project's own `.gitignore` is never touched. See the
[passages guide](docs/user/passages.md).

## Passage branches

Choose **Branch** on a selection to ask a follow-up in a new chat. **Continue** forks the
conversation natively at the answer you selected from, so later turns stay out; **New** starts a
fresh chat that carries only the quote. Either way the branch is an ordinary T3 thread whose first
message is the quote and your question. The source answer shows a chip for each branch, and the
branch links back to the exact passage, including branches of branches. The links are files beside
the notes, under `.t4/branches/`.

## Not in this version

The branch outline and its navigation (breadcrumbs, siblings, back/forward) are not available yet.
The earlier standalone build, with its own server, is preserved on the `t4-code` branch.

## Development and upstream updates

The [fork maintenance guide](docs/operations/t4-fork.md) records the baseline, the integration
points, the storage convention, verification against an unmodified T3 server, and the upgrade
procedure. General [architecture and development documentation](docs/README.md) is inherited from
upstream.

## Attribution and license

Derived from T3 Code by T3 Tools and its contributors. Source is under the [MIT License](LICENSE);
third-party notices are retained. T3 Code’s names and brand assets belong to their owners, as
explained in the retained [trademark policy](TRADEMARK.md).
