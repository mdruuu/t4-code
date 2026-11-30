import { T, useGT } from "gt-react";
import { Button } from "../components/ui/button";
import { openDemo } from "./mode";

export function DemoBanner() {
  const gt = useGT();
  return (
    <div
      role="region"
      aria-label={gt("Demo mode")}
      className="fixed inset-x-0 top-0 z-40 flex h-10 items-center justify-between gap-3 border-b border-border bg-muted px-3 text-xs"
    >
      <p className="truncate">
        <strong>
          <T>Demo mode</T>
        </strong>
        <span className="ml-2 text-muted-foreground">
          <T>In memory · simulated replies · resets on reload</T>
        </span>
      </p>
      <div className="flex shrink-0 items-center gap-1">
        <Button size="compact" variant="outline" onClick={openDemo}>
          <T>Reset demo</T>
        </Button>
        <Button size="compact" variant="ghost" onClick={() => window.location.assign("/")}>
          <T>Exit demo</T>
        </Button>
      </div>
    </div>
  );
}
