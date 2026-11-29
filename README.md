# T4 Code

T4 Code is an **unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code)** with passage-level
notes and linked conversations. It is not affiliated with, endorsed by, or maintained by T3 Tools.

It retains T3 Code’s agent providers, native thread statuses, Settled/Snooze controls, Git tools,
and relationship machinery. The fork starts from upstream **v0.1.13**.

## Chat additions

- **Note:** highlight an answer passage and save an editable note to yourself. Saving never starts
  an agent turn. Notes persist in the owning environment and agents can inspect them on demand.
- **Continue:** branch with conversation history through the selected response, leaving later turns
  out. Uses the provider’s existing native fork support.
- **New:** start fresh with the selected quote and a link to its source, without copying history.
- **Outline:** browse breadcrumb entries in linked chats, source passages, ancestors and siblings.
- **Navigation:** follow branch chips in either direction and return to your reading position.

See the [passages guide](docs/user/passages.md) for the interaction model.

## Run locally

Install [Vite+](https://viteplus.dev/guide/), which provides the pinned Node runtime, then:

```sh
vp i
vp run dev
```

Development uses `~/.t4/dev`. For fully disposable state, run
`vp run dev --home-dir /tmp/t4-dev`. The startup output supplies the local pairing URL.

Build an unsigned macOS Apple Silicon package:

```sh
vp run dist:desktop:dmg:arm64 --build-version 0.1.13-t4.1
```

Artifacts go in `release/`. T4 has its own application identity, `~/.t4` state, and `t4` command;
it does not import the installed T3 profile or use T3’s automatic update feed. The custom interface
currently targets web and desktop. Native mobile UI remains upstream’s.

## Development and upstream updates

The [fork maintenance guide](docs/operations/t4-fork.md) records the exact baseline, intentional
integration points, persistence model, verification commands, and upgrade procedure. General
[architecture and development documentation](docs/README.md) is inherited from upstream.

## Attribution and license

Derived from T3 Code by T3 Tools and its contributors. Source is under the [MIT License](LICENSE);
third-party notices are retained. T3 Code’s names and brand assets belong to their owners, as
explained in the retained [trademark policy](TRADEMARK.md).
