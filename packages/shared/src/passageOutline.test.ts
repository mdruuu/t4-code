import { MessageId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { collectPassageOutline, passageOutlineEntries } from "./passageOutline.ts";

const id = MessageId.make("m1");

describe("passage outline", () => {
  it("reads labelled lines and bracketed progress in reading order", () => {
    const text = [
      "Intro text mentioning a DECISION: inline is not a label.",
      "- **DECISION:** use SQLite for notes",
      "TOPIC: storage",
      "[WORKING: wiring the RPC] then [FINISHED: wired]",
      "definition: lowercase is ignored",
    ].join("\n");
    expect(passageOutlineEntries(id, text)).toEqual([
      { kind: "decision", text: "use SQLite for notes", messageId: id },
      { kind: "topic", text: "storage", messageId: id },
      { kind: "working", text: "wiring the RPC", messageId: id },
      { kind: "finished", text: "wired", messageId: id },
    ]);
  });

  it("keeps one progress entry per response and bounds the result to the newest", () => {
    const messages = [
      { id: MessageId.make("a"), text: "[WORKING: one]\n[FINISHED: done]\nTOPIC: first" },
      { id: MessageId.make("b"), text: "CORRECTION: second\nPREFERENCE: third" },
    ];
    expect(collectPassageOutline(messages, 10).entries.map((entry) => entry.text)).toEqual([
      "done",
      "first",
      "second",
      "third",
    ]);
    const bounded = collectPassageOutline(messages, 2);
    expect(bounded.truncated).toBe(true);
    expect(bounded.entries.map((entry) => entry.text)).toEqual(["second", "third"]);
  });
});
