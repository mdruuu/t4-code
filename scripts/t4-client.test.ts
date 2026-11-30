import { describe, expect, it } from "vite-plus/test";

import { parseT4ClientPort, t4ClientEnv } from "./t4-client.ts";

describe("t4 client launcher", () => {
  it("serves the hosted static app on the origin it advertises", () => {
    const env = t4ClientEnv({ PATH: "/bin" }, 5800);
    expect(env).toMatchObject({
      PATH: "/bin",
      VITE_HOSTED_APP_URL: "http://localhost:5800",
      T3CODE_SINGLE_ORIGIN_DEV: "1",
      PORT: "5800",
      HOST: "localhost",
    });
  });

  it("never bakes a backend origin into the client", () => {
    const env = t4ClientEnv(
      {
        VITE_HTTP_URL: "http://127.0.0.1:3773",
        VITE_WS_URL: "ws://127.0.0.1:3773",
        VITE_DEV_SERVER_URL: "http://localhost:5733",
        VITE_HOSTED_APP_CHANNEL: "latest",
      },
      5733,
    );
    expect(env).not.toHaveProperty("VITE_HTTP_URL");
    expect(env).not.toHaveProperty("VITE_WS_URL");
    expect(env).not.toHaveProperty("VITE_DEV_SERVER_URL");
    expect(env).not.toHaveProperty("VITE_HOSTED_APP_CHANNEL");
  });

  it("defaults to 5733 and rejects ports it cannot serve", () => {
    expect(parseT4ClientPort(undefined)).toBe(5733);
    expect(parseT4ClientPort("6100")).toBe(6100);
    expect(() => parseT4ClientPort("80")).toThrow();
    expect(() => parseT4ClientPort("abc")).toThrow();
  });
});
