import { findAssistantCitationText } from "@t3tools/shared/assistantCitations";
import { describe, expect, it } from "vite-plus/test";

import { passageOutlineEntries, threadPassageOutline } from "./passageOutline.ts";

describe("passage outline", () => {
  it("ignores indented code, nested fences and lazy blockquote continuations", () => {
    const markdown = [
      "    TOPIC: indented example",
      "",
      "> Quoted paragraph.",
      "DECISION: lazy quote continuation",
      "",
      "````markdown",
      "```",
      "TOPIC: nested fence example",
      "```",
      "````",
      "",
      "TOPIC: real discussion",
      "",
      "- **DECISION:** actual list choice",
    ].join("\n");
    expect(passageOutlineEntries("answer", markdown).map((entry) => entry.text)).toEqual([
      "real discussion",
      "actual list choice",
    ]);
  });

  it("keeps distinct long labels even when their displayed prefixes match", () => {
    const prefix = "shared wording ".repeat(25);
    const result = threadPassageOutline("thread", [
      {
        sourceThreadId: "thread",
        item: {
          type: "assistant_message",
          id: "item",
          messageId: "answer",
          text: `TOPIC: ${prefix}alpha\nTOPIC: ${prefix}beta`,
        },
      },
    ]);
    expect(result.entries).toHaveLength(2);
    expect(result.entries[0]!.text).toBe(result.entries[1]!.text);
    expect(result.entries[0]!.selector.text).not.toBe(result.entries[1]!.selector.text);
  });
  it("reads labelled lines and bracketed progress, and lands each on its rendered text", () => {
    const markdown = [
      "Intro mentioning a DECISION: inline is not a label.",
      "",
      "- **DECISION:** use `SQLite` for [notes](https://example.com)",
      "## TOPIC: storage",
      "> PREFERENCE: a quoted line is someone else's words",
      "```",
      "TOPIC: code is not a label",
      "```",
      "[WORKING: wiring the reader] then [FINISHED: wired]",
      "definition: lowercase is ignored",
    ].join("\n");
    // What the timeline's DOM reads for that markdown: markers gone, one line per block.
    const rendered = [
      "Intro mentioning a DECISION: inline is not a label.",
      "DECISION: use SQLite for notes",
      "TOPIC: storage",
      "PREFERENCE: a quoted line is someone else's words",
      "TOPIC: code is not a label",
      "[WORKING: wiring the reader] then [FINISHED: wired]",
      "definition: lowercase is ignored",
    ].join("\n");
    const entries = passageOutlineEntries("m1", markdown);
    expect(entries.map(({ kind, text }) => [kind, text])).toEqual([
      ["decision", "use SQLite for notes"],
      ["topic", "storage"],
      ["working", "wiring the reader"],
      ["finished", "wired"],
    ]);
    const landed = entries.map((entry) => {
      const range = findAssistantCitationText(rendered, entry.selector);
      return range && rendered.replace(/\s+/g, " ").slice(range.start, range.end);
    });
    expect(landed).toEqual([
      "DECISION: use SQLite for notes",
      "TOPIC: storage",
      "WORKING: wiring the reader",
      "FINISHED: wired",
    ]);
  });

  it("tells repeated labels in one response apart by their context", () => {
    const markdown = "First part.\n\nTOPIC: retries\n\nSecond part.\n\nTOPIC: retries";
    const rendered = "First part.\nTOPIC: retries\nSecond part.\nTOPIC: retries";
    const [first, second] = passageOutlineEntries("m1", markdown);
    expect(findAssistantCitationText(rendered, first!.selector)?.start).toBe(12);
    expect(findAssistantCitationText(rendered, second!.selector)?.start).toBe(40);
  });

  it("lists a thread's own answers and sent messages, counting inherited history apart", () => {
    const outline = threadPassageOutline("child", [
      {
        sourceThreadId: "parent",
        item: { type: "assistant_message", id: "i0", messageId: "m0", text: "TOPIC: inherited" },
      },
      {
        sourceThreadId: "child",
        item: { type: "user_message", id: "i1", messageId: "u1", text: "DECISION: mine" } as never,
      },
      {
        sourceThreadId: "child",
        item: {
          type: "assistant_message",
          id: "i2",
          messageId: "m2",
          text: "[WORKING: one]\nTOPIC: first\nTOPIC: first\n[FINISHED: done]",
        },
      },
      {
        sourceThreadId: "child",
        item: {
          type: "assistant_message",
          id: "i3",
          messageId: "m3",
          text: "TOPIC: x",
          streaming: true,
        },
      },
      {
        sourceThreadId: "child",
        item: {
          type: "dynamic_tool",
          id: "tool-4",
          status: "completed",
          toolName: "t3-code.send_to_user",
          output: JSON.stringify({ sentMessage: "CORRECTION: second" }),
        },
      },
      {
        sourceThreadId: "child",
        item: { type: "assistant_message", id: "i5", messageId: "m5", text: "TOPIC: first" },
      },
    ]);
    expect(outline.inheritedCount).toBe(1);
    expect(outline.entries.map(({ messageId, kind, text }) => [messageId, kind, text])).toEqual([
      ["m2", "topic", "first"],
      ["m2", "finished", "done"],
      ["tool-4", "correction", "second"],
      ["m5", "topic", "first"],
    ]);
  });
});
