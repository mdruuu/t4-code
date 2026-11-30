import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  passageNoteDeleteWrite,
  passageNoteFilePaths,
  passageNotePath,
  passageNoteThreadSegment,
  passageNoteWrite,
  readPassageNoteFiles,
} from "./passageNotes.ts";

const environmentId = EnvironmentId.make("environment-1");
const threadId = ThreadId.make("4d7c1e9a-2b6f-4a1d-9c3e-5f8a7b6c0d21");
const passage = {
  messageId: MessageId.make("message-1"),
  text: "the cache is keyed by tenant",
  start: 12,
  end: 40,
  prefix: "We found that ",
  suffix: ", not by user.",
};
const file = (contents: string) => ({ contents, truncated: false });

describe("passage note files", () => {
  it("writes a note an agent can read as plain JSON beside the thread id", () => {
    const write = passageNoteWrite({
      environmentId,
      threadId,
      passage,
      comment: "  check the eviction path  ",
      existing: null,
      now: DateTime.makeUnsafe("2026-11-29T10:00:00.000Z"),
    });
    expect(write.relativePath).toBe(`.t4/notes/${threadId}/${write.note.id}.json`);
    expect(JSON.parse(write.contents)).toEqual({
      kind: "t4.passage-note",
      version: 1,
      id: write.note.id,
      environmentId,
      threadId,
      anchor: {
        messageId: "message-1",
        quote: "the cache is keyed by tenant",
        start: 12,
        end: 40,
        prefix: "We found that ",
        suffix: ", not by user.",
      },
      comment: "check the eviction path",
      createdAt: "2026-11-29T10:00:00.000Z",
      updatedAt: "2026-11-29T10:00:00.000Z",
    });
    expect(readPassageNoteFiles(threadId, [file(write.contents)])).toEqual([write.note]);
  });

  it("an edit keeps the note's id, anchor and creation time in the same file", () => {
    const created = passageNoteWrite({
      environmentId,
      threadId,
      passage,
      comment: "",
      existing: null,
      now: DateTime.makeUnsafe("2026-11-29T10:00:00.000Z"),
    });
    const edited = passageNoteWrite({
      environmentId,
      threadId,
      passage: { ...passage, text: "ignored on edit" },
      comment: "second thought",
      existing: created.note,
      now: DateTime.makeUnsafe("2026-11-29T11:00:00.000Z"),
    });
    expect(edited.relativePath).toBe(created.relativePath);
    expect(edited.note).toMatchObject({
      id: created.note.id,
      anchor: created.note.anchor,
      comment: "second thought",
      createdAt: "2026-11-29T10:00:00.000Z",
      updatedAt: "2026-11-29T11:00:00.000Z",
    });
  });

  it("a deleted note leaves a tombstone without its quote or comment, and is not listed", () => {
    const created = passageNoteWrite({
      environmentId,
      threadId,
      passage,
      comment: "private",
      existing: null,
      now: DateTime.makeUnsafe("2026-11-29T10:00:00.000Z"),
    });
    const deleted = passageNoteDeleteWrite({
      note: created.note,
      now: DateTime.makeUnsafe("2026-11-29T12:00:00.000Z"),
    });
    expect(deleted.relativePath).toBe(created.relativePath);
    expect(deleted.contents).not.toContain("private");
    expect(deleted.contents).not.toContain(passage.text);
    expect(JSON.parse(deleted.contents)).toMatchObject({ id: created.note.id, deleted: true });
    expect(readPassageNoteFiles(threadId, [file(deleted.contents)])).toEqual([]);
  });

  it("lists notes oldest first and skips unreadable, truncated or foreign files", () => {
    const write = (comment: string, iso: string) =>
      passageNoteWrite({
        environmentId,
        threadId,
        passage,
        comment,
        existing: null,
        now: DateTime.makeUnsafe(iso),
      });
    const late = write("late", "2026-11-29T12:00:00.000Z");
    const early = write("early", "2026-11-29T09:00:00.000Z");
    const foreign = passageNoteWrite({
      environmentId,
      threadId: ThreadId.make("other-thread"),
      passage,
      comment: "",
      existing: null,
      now: DateTime.makeUnsafe("2026-11-29T08:00:00.000Z"),
    });
    const notes = readPassageNoteFiles(threadId, [
      file(late.contents),
      file("{not json"),
      file(JSON.stringify({ kind: "something-else" })),
      { contents: early.contents, truncated: true },
      file(foreign.contents),
      file(early.contents),
    ]);
    expect(notes.map((note) => note.comment)).toEqual(["early", "late"]);
  });

  it("reads only JSON files from a thread folder listing", () => {
    expect(
      passageNoteFilePaths([
        { path: ".t4/notes/t/b.json", kind: "file", ignored: true },
        { path: ".t4/notes/t/a.json", kind: "file", ignored: true },
        { path: ".t4/notes/t/scratch.txt", kind: "file" },
        { path: ".t4/notes/t/nested.json", kind: "directory" },
      ]),
    ).toEqual([".t4/notes/t/a.json", ".t4/notes/t/b.json"]);
  });

  it("keeps note files beyond 500 records, including after earlier notes were deleted", () => {
    const entries = Array.from({ length: 520 }, (_, index) => ({
      path: `.t4/notes/t/note${String(index).padStart(8, "0")}.json`,
      kind: "file" as const,
    }));
    const paths = passageNoteFilePaths(entries);
    expect(paths).toHaveLength(520);
    expect(paths.at(-1)).toBe(entries.at(-1)!.path);
  });

  it("percent-encodes thread ids so none can leave its folder", () => {
    expect(passageNoteThreadSegment("thread_1-A")).toBe("thread_1-A");
    expect(passageNoteThreadSegment("mcp:8966cea9-4451")).toBe("mcp%3A8966cea9-4451");
    expect(passageNoteThreadSegment("../é")).toBe("%2E%2E%2F%C3%A9");
    expect(passageNotePath("../x", "abcdef0123456789")).toBe(
      ".t4/notes/%2E%2E%2Fx/abcdef0123456789.json",
    );
  });
});
