/// <reference lib="dom" />
import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test(
  "Demo changes reset without touching paired storage or chats",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const project = await t3.project("paired-project-kept");
    const realThread = await t3.thread({
      project,
      title: "Paired chat kept",
      messages: ["Original"],
    });
    await t3.open(realThread);
    await expect(screen.getByRole("button", "Reply to this response")).toHaveCount(1);
    await browser.evaluate(async () => {
      localStorage.setItem("t4:demo-isolation-probe", "paired-value");
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("t4-demo-isolation-probe", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("probe");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const transaction = request.result.transaction("probe", "readwrite");
          transaction.objectStore("probe").put("paired-value", "key");
          transaction.oncomplete = () => {
            request.result.close();
            resolve();
          };
          transaction.onerror = () => reject(transaction.error);
        };
      });
      return null;
    });

    await app.open("/demo");
    await expect(screen.getByRole("region", "Demo mode")).toBeVisible();
    await expect(screen.getByText("Turn the first pass into a map", { exact: true })).toBeVisible();
    await expect(screen.getByText("Paired chat kept", { exact: true })).toHaveCount(0);
    const probe = await browser.evaluate(async () => ({
      stored: localStorage.getItem("t4:demo-isolation-probe"),
      realDatabase: (await indexedDB.databases()).some(
        (database) => database.name === "t4-demo-isolation-probe",
      ),
      backendBlocked: await window
        .fetch("/api/demo-unsupported")
        .then((response) => response.status === 404),
      foreignBlocked: await window.fetch("http://127.0.0.1:3773/api/auth/session").then(
        () => false,
        () => true,
      ),
    }));
    expect(probe).toEqual({
      stored: null,
      realDatabase: false,
      backendBlocked: true,
      foreignBlocked: true,
    });
    await app.screenshot("demo-sample-chat");

    const selectPassage = async () => {
      await browser.evaluate(() => {
        const quote = "Start with one complete request before mapping the rest of the system.";
        const source = [
          ...document.querySelectorAll<HTMLElement>("[data-assistant-citation-source]"),
        ].find((element) => element.textContent?.includes(quote));
        if (!source) throw new Error("Demo passage is missing");
        source.scrollIntoView({ block: "center" });
        const walker = document.createTreeWalker(source, NodeFilter.SHOW_TEXT);
        let text: Node | null = null;
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          if (node.textContent?.includes(quote)) {
            text = node;
            break;
          }
        }
        if (!text) throw new Error("Demo passage text is missing");
        const range = document.createRange();
        const start = text.textContent!.indexOf(quote);
        range.setStart(text, start);
        range.setEnd(text, start + quote.length);
        const bounds = range.getBoundingClientRect();
        const event = {
          bubbles: true,
          isPrimary: true,
          clientX: bounds.left + 4,
          clientY: bounds.top + 4,
        };
        source.dispatchEvent(new PointerEvent("pointerdown", event));
        const selection = window.getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
        source.dispatchEvent(new PointerEvent("pointerup", event));
        source.dispatchEvent(new MouseEvent("mouseup", event));
        return null;
      });
    };

    await selectPassage();
    await screen.getByRole("button", "Add a private note to the selection").tap();
    await screen.getByRole("textbox", "Note").fill("Only in this demo tab");
    await screen.getByRole("button", "Save note").tap();
    await expect(
      screen.getByRole("button", /^Open note on Start with one complete/),
    ).toHaveAttribute("title", "Only in this demo tab");
    expect(
      await browser.evaluate(
        () => document.querySelectorAll('[title="Only in this demo tab"]').length,
      ),
    ).toBe(1);
    await expect(screen.getByRole("button", "Reply to this response")).toHaveCount(2);

    for (const mode of ["New", "Continue"] as const) {
      await selectPassage();
      await screen.getByRole("button", "Branch a new chat from the selection").tap();
      await screen.getByRole("textbox", "Question for the branch").fill(`Demo ${mode} question`);
      await screen.getByRole("button", mode).tap();
      const source = screen.getByRole("link", /^Go to the source passage/);
      await expect(source).toBeVisible();
      await expect(screen.getByRole("button", "Reply to this response")).toHaveCount(
        mode === "Continue" ? 2 : 1,
      );
      await app.screenshot(`demo-${mode.toLowerCase()}-branch`);
      await source.tap();
    }

    await screen.getByRole("button", "Reset demo").tap();
    await expect(screen.getByText("Turn the first pass into a map", { exact: true })).toBeVisible();
    expect(
      await browser.evaluate(
        () => document.querySelectorAll('[title="Only in this demo tab"]').length,
      ),
    ).toBe(0);
    await expect(screen.getByText("Demo New question", { exact: true })).toHaveCount(0);
    await expect(screen.getByRole("button", "Reply to this response")).toHaveCount(2);

    await screen.getByRole("button", "Exit demo").tap();
    await t3.open(realThread);
    await expect(screen.getByRole("region", "Demo mode")).toHaveCount(0);
    await expect(screen.getByRole("button", "Reply to this response")).toHaveCount(1);
    expect(
      await browser.evaluate(async () => ({
        stored: localStorage.getItem("t4:demo-isolation-probe"),
        databaseValue: await new Promise<string | null>((resolve, reject) => {
          const request = indexedDB.open("t4-demo-isolation-probe", 1);
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const read = request.result.transaction("probe").objectStore("probe").get("key");
            read.onsuccess = () => {
              request.result.close();
              resolve(typeof read.result === "string" ? read.result : null);
            };
            read.onerror = () => reject(read.error);
          };
        }),
      })),
    ).toEqual({ stored: "paired-value", databaseValue: "paired-value" });
  },
);
