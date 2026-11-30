import { showBootError } from "./lib/bootError";
import { chunkLoadState, handleChunkLoadErrors } from "./lib/chunkReloadGuard";
import { isDemoMode } from "./demo/mode";

// Demo session storage resets on reload, so it cannot retain the guard against a reload loop.
if (!isDemoMode()) handleChunkLoadErrors();

// Shared dev chunks need the React refresh preamble first. Catch failures before React mounts.
export const boot = (
  isDemoMode()
    ? import("./demo/browser").then(({ installDemoBrowser }) => installDemoBrowser())
    : Promise.resolve()
)
  .then(() => import("./main"))
  .then(({ startup }) => startup)
  .catch((error: unknown) => {
    if (!chunkLoadState.reloadScheduled) showBootError(error);
  });
