import * as memoryIndexedDB from "fake-indexeddb";

import { createDemoEnvironment, DEMO_ENVIRONMENT_ID, DEMO_THREAD_ID } from "./environment";
import { setDemoEnvironment } from "./state";

export function createDemoStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(String(key)) ?? null,
    setItem: (key, value) => {
      entries.set(String(key), String(value));
    },
    removeItem: (key) => {
      entries.delete(String(key));
    },
    key: (index) => [...entries.keys()][index] ?? null,
  };
}

// Runs before main's imports: the stores capture browser storage while their modules initialize.
export function installDemoBrowser(): void {
  for (const [name, value] of Object.entries(memoryIndexedDB)) {
    if (/^(?:IDB|indexedDB$)/.test(name)) {
      Object.defineProperty(window, name, { configurable: true, value, writable: true });
    }
  }
  Object.defineProperty(window, "indexedDB", {
    configurable: true,
    value: new memoryIndexedDB.IDBFactory(),
  });
  for (const name of ["localStorage", "sessionStorage"] as const) {
    Object.defineProperty(window, name, { configurable: true, value: createDemoStorage() });
  }
  // These APIs otherwise share disk state or messages with the paired tab on the same origin.
  Object.defineProperty(window, "caches", { configurable: true, value: undefined });
  Object.defineProperty(window, "BroadcastChannel", {
    configurable: true,
    value: undefined,
  });
  window.addEventListener("storage", (event) => event.stopImmediatePropagation(), true);

  const demo = createDemoEnvironment();
  setDemoEnvironment(demo);
  const fetchAssets = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    if (
      url.origin !== window.location.origin &&
      url.protocol !== "blob:" &&
      url.protocol !== "data:"
    ) {
      throw new Error("Demo mode cannot connect to another host.");
    }
    if (/^\/(?:api|oauth|\.well-known)(?:\/|$)/.test(url.pathname)) return demo.fetch(input, init);
    return fetchAssets(input, init);
  };

  const NativeWebSocket = window.WebSocket;
  window.WebSocket = class extends NativeWebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      const target = new URL(url, window.location.href);
      const requestedProtocols = typeof protocols === "string" ? [protocols] : (protocols ?? []);
      const isHotReload =
        target.host === window.location.host &&
        requestedProtocols.some((protocol) => protocol === "vite-hmr" || protocol === "vite-ping");
      if (!isHotReload) throw new Error("Demo mode cannot open backend connections.");
      super(url, protocols);
    }
  };

  document.documentElement.dataset.t4Demo = "true";
  // A reload is a new demo; a branch created in the previous document no longer exists.
  window.history.replaceState(null, "", `/demo#/${DEMO_ENVIRONMENT_ID}/${DEMO_THREAD_ID}`);
}
