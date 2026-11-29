/// <reference lib="dom" />
import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test(
  "Passage notes persist without turns and Continue/New keep their intended history",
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

    const selectResponse = async (last = false) => {
      await browser.evaluate((last) => {
        const sources = [
          ...document.querySelectorAll<HTMLElement>("[data-assistant-citation-source]"),
        ].filter((source) => source.textContent?.includes("first fixture turn complete"));
        const source = last ? sources.at(-1) : sources[0];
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
      }, last);
    };
    const note = screen.getByRole("button", /^Open note on first fixture turn complete/);
    const beginBranch = async (question: string, mode: "Continue" | "New", last = false) => {
      await selectResponse(last);
      await screen.getByRole("button", "Branch a new chat from the selection").tap();
      await screen.getByRole("textbox", "Question for the branch").fill(question);
      await screen.getByRole("button", mode).tap();
      await expect(screen.getByRole("button", `Thread actions for ${question}`)).toBeVisible();
    };

    await selectResponse();
    await screen.getByRole("button", "Add a private note to the selection").tap();
    await screen.getByRole("textbox", "Note").fill("Check this assumption");
    await screen.getByRole("button", "Save note").tap();
    await expect(note).toBeVisible();
    expect(
      await browser.evaluate(
        () => document.querySelectorAll("[data-assistant-citation-source]").length,
      ),
    ).toBe(2);
    await app.screenshot("passive-note-on-answer");

    await t3.open(parent);
    await expect(note).toBeVisible();
    await note.tap();
    await expect(screen.getByRole("textbox", "Note")).toHaveValue("Check this assumption");
    await screen.getByRole("textbox", "Note").fill("Assumption reviewed");
    await screen.getByRole("button", "Save").tap();
    await expect(note).toHaveAttribute("title", "Assumption reviewed");

    await beginBranch("Fresh branch question", "New");
    await expect
      .poll(() =>
        browser.evaluate(
          () =>
            [...document.querySelectorAll("[data-assistant-citation-source]")].filter((source) =>
              source.textContent?.includes("first fixture turn complete"),
            ).length,
        ),
      )
      .toBe(1);
    await expect(screen.getByText("second fixture turn complete", { exact: false })).toHaveCount(0);
    expect(
      await browser.evaluate(
        () => document.querySelectorAll("[data-assistant-citation-source]").length,
      ),
    ).toBe(1);
    await app.screenshot("fresh-branch-with-parent-path");
    await screen.getByRole("button", /^“first fixture turn complete/).tap();
    await expect(note).toBeVisible();
    await expect(screen.getByRole("button", "Open branch Fresh branch question")).toBeVisible();

    await beginBranch("Continue earlier answer", "Continue");
    await expect
      .poll(() =>
        browser.evaluate(
          () =>
            [...document.querySelectorAll("[data-assistant-citation-source]")].filter((source) =>
              source.textContent?.includes("first fixture turn complete"),
            ).length,
        ),
      )
      .toBe(2);
    await expect(screen.getByText("second fixture turn complete", { exact: false })).toHaveCount(0);
    expect(
      await browser.evaluate(
        () => document.querySelectorAll("[data-assistant-citation-source]").length,
      ),
    ).toBe(2);
    await app.screenshot("continued-branch-excludes-later-turn");

    await beginBranch("Nested fresh question", "New", true);
    await expect(screen.getByRole("button", "Review parent")).toBeVisible();
    await expect(screen.getByRole("button", "Continue earlier answer")).toBeVisible();
    await app.screenshot("nested-branch-ancestor-navigation");

    await t3.open(parent);
    await note.tap();
    await screen.getByRole("button", "Delete").tap();
    await expect(note).toHaveCount(0);
    await t3.open(parent);
    await expect(note).toHaveCount(0);
  },
);
