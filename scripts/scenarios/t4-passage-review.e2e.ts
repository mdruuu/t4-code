/// <reference lib="dom" />
import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test(
  "Passage notes persist without a turn, and passage branches link both ways with a path",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const project = await t3.project("passage-review");
    const parent = await t3.thread({
      project,
      title: "Review parent",
      messages: ["First topic", "Later topic"],
    });
    await t3.open(parent);
    await expect(screen.getByText("second fixture turn complete", { exact: false })).toBeVisible();

    const selectResponse = async () => {
      await browser.evaluate(() => {
        const sources = [
          ...document.querySelectorAll<HTMLElement>("[data-assistant-citation-source]"),
        ].filter((source) => source.textContent?.includes("first fixture turn complete"));
        const source = sources[0];
        if (!source) throw new Error("The source response is not rendered");
        source.scrollIntoView({ block: "center" });
        const walker = document.createTreeWalker(source, NodeFilter.SHOW_TEXT);
        let text = walker.nextNode();
        while (text && !text.textContent?.includes("first fixture turn complete"))
          text = walker.nextNode();
        if (!text) throw new Error("The source passage is not rendered");
        const range = document.createRange();
        range.selectNodeContents(text);
        const bounds = range.getBoundingClientRect();
        source.dispatchEvent(
          new PointerEvent("pointerdown", {
            bubbles: true,
            isPrimary: true,
            clientX: bounds.left + 4,
            clientY: bounds.top + 4,
          }),
        );
        const selection = window.getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
        source.dispatchEvent(
          new PointerEvent("pointerup", {
            bubbles: true,
            isPrimary: true,
            clientX: bounds.left + 4,
            clientY: bounds.top + 4,
          }),
        );
        source.dispatchEvent(
          new MouseEvent("mouseup", {
            bubbles: true,
            clientX: bounds.left + 4,
            clientY: bounds.top + 4,
          }),
        );
        return null;
      });
    };
    const note = screen.getByRole("button", /^Open note on first fixture turn complete/);
    const responseCount = () =>
      browser.evaluate(() => document.querySelectorAll("[data-assistant-citation-source]").length);

    await selectResponse();
    await expect(screen.getByRole("button", "Branch a new chat from the selection")).toBeVisible();
    await screen.getByRole("button", "Add a private note to the selection").tap();
    await screen.getByRole("textbox", "Note").fill("Check this assumption");
    await screen.getByRole("button", "Save note").tap();
    await expect(note).toBeVisible();
    // Saving wrote a file; no message was sent and no response started.
    expect(await responseCount()).toBe(2);
    await app.screenshot("passive-note-on-answer");

    await t3.open(parent);
    await expect(note).toBeVisible();
    await note.tap();
    await expect(screen.getByRole("textbox", "Note")).toHaveValue("Check this assumption");
    await screen.getByRole("textbox", "Note").fill("Assumption reviewed");
    await screen.getByRole("button", "Save").tap();
    await expect(note).toHaveAttribute("title", "Assumption reviewed");

    await t3.open(parent);
    await expect(note).toHaveAttribute("title", "Assumption reviewed");
    expect(await responseCount()).toBe(2);

    await t3.open(parent);
    await note.tap();
    await screen.getByRole("button", "Delete").tap();
    await expect(note).toHaveCount(0);
    await t3.open(parent);
    await expect(note).toHaveCount(0);

    // A New branch is an ordinary thread linked both ways through files in the project folder.
    await expect(screen.getByText("second fixture turn complete", { exact: false })).toBeVisible();
    await selectResponse();
    await screen.getByRole("button", "Branch a new chat from the selection").tap();
    await screen.getByRole("textbox", "Question for the branch").fill("Why this order?");
    await screen.getByRole("button", "New").tap();
    const source = screen.getByRole("link", /^Go to the source passage/);
    await expect(source).toBeVisible();
    await app.screenshot("new-branch-links-to-source");
    await source.tap();
    const chip = screen.getByRole("link", /^Open branch /);
    await expect(chip).toBeVisible();
    expect(await responseCount()).toBe(2);
    await t3.open(parent);
    await expect(chip).toBeVisible();
    await app.screenshot("source-lists-branch");

    // A branch of the branch shows its path; the first chat in it returns to the passage.
    await chip.tap();
    await expect(source).toBeVisible();
    // The branch's own answer has finished once it offers a reply.
    await expect(screen.getByRole("button", "Reply to this response")).toBeVisible();
    await selectResponse();
    await screen.getByRole("button", "Branch a new chat from the selection").tap();
    await screen.getByRole("textbox", "Question for the branch").fill("And below that?");
    await screen.getByRole("button", "New").tap();
    const ancestor = screen.getByRole("button", /^Back to the passage in Review parent/);
    await expect(ancestor).toBeVisible();
    await app.screenshot("nested-branch-path");
    await ancestor.tap();
    await expect(chip).toBeVisible();
    // Back returns to the chat read before, not to a browser entry such as the citation hash.
    await screen.getByRole("button", /^Back to /).tap();
    await expect(ancestor).toBeVisible();
  },
);
