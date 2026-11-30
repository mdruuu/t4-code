import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { nativeParentThreadId } from "@t3tools/client-runtime/state/passage-branches";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../../test/render";
import { usePassageAncestorThread } from "./passageState";

const source = vi.hoisted(() => ({ detail: null as unknown, requested: vi.fn() }));
vi.mock(import("../../../state/entities"), () => ({
  useQuietThreadShell: (() => null) as never,
  useQuietThreadProjection: ((ref: unknown) => {
    source.requested(ref);
    return ref === null ? null : source.detail;
  }) as never,
  useThreadStatus: (() => (source.detail === null ? "loading" : "live")) as never,
  useThreadError: (() => null) as never,
  useProject: (() => null) as never,
}));

const ref = {
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("native-fork"),
};
function PathParent() {
  const native = usePassageAncestorThread(ref);
  return (
    <output>
      {native.pending ? "Checking ancestry" : (nativeParentThreadId(native.thread) ?? "Root")}
    </output>
  );
}

it("waits for native details before treating an archived or omitted fork as a root", async () => {
  source.detail = null;
  await using screen = await render(<PathParent />);
  await expect.element(screen.getByText("Checking ancestry")).toBeVisible();
  expect(source.requested).toHaveBeenCalledWith(ref);
  source.detail = {
    projection: {
      thread: {
        lineage: { parentThreadId: ThreadId.make("original-parent"), relationshipToParent: "fork" },
        forkedFrom: null,
      },
    },
  };
  await screen.rerender(<PathParent />);
  await expect.element(screen.getByText("original-parent")).toBeVisible();
});
