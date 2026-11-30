#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off - a thin launcher that only parses flags and spawns Vite.
// Runs only the editable T4 web client, with HMR, as a hosted static app. It starts no server:
// pair it with an official T3 Code backend through Settings → Connections → Add backend.
//
//   vp run t4                 http://localhost:5733
//   vp run t4 --port 5800     when 5733 is taken
import * as NodeChildProcess from "node:child_process";
import * as NodeUtil from "node:util";

export const T4_CLIENT_DEFAULT_PORT = 5733;

export function parseT4ClientPort(value: string | undefined): number {
  if (value === undefined) return T4_CLIENT_DEFAULT_PORT;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`--port must be a whole number from 1024 to 65535, got "${value}".`);
  }
  return port;
}

/**
 * Hosted static mode keys off the page's origin, so the URL Vite serves and the hosted app URL
 * must match exactly. Backend URLs are never baked in: each backend is added by pairing.
 */
export function t4ClientEnv(
  base: Readonly<Record<string, string | undefined>>,
  port: number,
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {
    ...base,
    VITE_HOSTED_APP_URL: `http://localhost:${port}`,
    T3CODE_SINGLE_ORIGIN_DEV: "1",
    PORT: String(port),
    HOST: "localhost",
  };
  delete env.VITE_HTTP_URL;
  delete env.VITE_WS_URL;
  delete env.VITE_DEV_SERVER_URL;
  delete env.VITE_HOSTED_APP_CHANNEL;
  return env;
}

function main() {
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone Node launcher with no Effect runtime.
  const windows = process.platform === "win32";
  const { values } = NodeUtil.parseArgs({
    args: process.argv.slice(2),
    options: { port: { type: "string" } },
  });
  const port = parseT4ClientPort(values.port);
  process.stdout.write(
    `[t4] Web client only, no backend: open http://localhost:${port} and pair a T3 Code backend.\n`,
  );
  const child = NodeChildProcess.spawn("vp", ["run", "--filter", "@t3tools/web", "dev"], {
    cwd: new URL("..", import.meta.url),
    env: t4ClientEnv(process.env, port),
    stdio: "inherit",
    shell: windows,
    // vp does not pass SIGTERM on to Vite, so stop the whole group it starts.
    detached: !windows,
  });
  const stop = (signal: NodeJS.Signals) => {
    if (child.pid === undefined || child.exitCode !== null) return;
    if (windows) child.kill(signal);
    else process.kill(-child.pid, signal);
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.on(signal, () => stop(signal));
  child.on("exit", (code, signal) => process.exit(code ?? (signal === null ? 0 : 1)));
}

if (import.meta.main) main();
