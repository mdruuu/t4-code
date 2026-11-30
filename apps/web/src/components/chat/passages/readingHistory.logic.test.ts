import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  EMPTY_READING_HISTORY,
  readingHistoryTarget,
  recordReadingVisit,
  type ReadingHistory,
} from "./readingHistory";

const ref = (threadId: string) => ({
  environmentId: EnvironmentId.make("env"),
  threadId: ThreadId.make(threadId),
});
const ids = (history: ReadingHistory) => history.entries.map((entry) => entry.threadId);

describe("reading history", () => {
  it("steps back and forward between chats and drops the forward entries on a new visit", () => {
    let history = [ref("a"), ref("b"), ref("b"), ref("c")].reduce(
      recordReadingVisit,
      EMPTY_READING_HISTORY,
    );
    expect(ids(history)).toEqual(["a", "b", "c"]);

    const back = readingHistoryTarget(history, "back")!;
    expect(back.ref.threadId).toBe("b");
    history = recordReadingVisit({ ...history, pending: back }, back.ref);
    expect([ids(history), history.index]).toEqual([["a", "b", "c"], 1]);
    expect(readingHistoryTarget(history, "forward")?.ref.threadId).toBe("c");

    // Opening a chat after stepping back replaces what was forward, as in a browser.
    history = recordReadingVisit(history, ref("a"));
    expect([ids(history), history.index]).toEqual([["a", "b", "a"], 2]);
    expect(readingHistoryTarget(history, "forward")).toBeNull();
  });

  it("treats an abandoned step as an ordinary visit", () => {
    let history = [ref("a"), ref("b")].reduce(recordReadingVisit, EMPTY_READING_HISTORY);
    history = { ...history, pending: readingHistoryTarget(history, "back") };
    history = recordReadingVisit(history, ref("z"));
    expect([ids(history), history.index, history.pending]).toEqual([["a", "b", "z"], 2, null]);
  });
});
