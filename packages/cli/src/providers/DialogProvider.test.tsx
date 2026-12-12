import { expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { act } from "react";
import {
  type DialogContextValue,
  type KeyboardLayerContextValue,
  Providers,
  useDialog,
  useKeyboardLayer,
} from "./index.ts";

interface HarnessApis {
  dialog: DialogContextValue;
  keyboardLayer: KeyboardLayerContextValue;
}

function DialogHarness({ onReady }: { onReady: (apis: HarnessApis) => void }) {
  const dialog = useDialog();
  const keyboardLayer = useKeyboardLayer();
  onReady({ dialog, keyboardLayer });
  return <text>App body</text>;
}

test("opens dialog, closes on Escape, and updates keyboard layer", async () => {
  const apisRef: { current: HarnessApis | null } = { current: null };

  const setup = await testRender(
    <Providers dbPath=":memory:">
      <DialogHarness
        onReady={(ready) => {
          apisRef.current = ready;
        }}
      />
    </Providers>,
    { width: 60, height: 16, exitOnCtrlC: false },
  );

  try {
    await setup.renderOnce();
    expect(apisRef.current?.dialog.isOpen).toBe(false);
    expect(apisRef.current?.keyboardLayer.isTopLayer("base")).toBe(true);

    let closedCount = 0;
    await act(async () => {
      apisRef.current?.dialog.open({
        title: "Help & Shortcuts",
        children: <text>Press Esc to close</text>,
        onClose: () => {
          closedCount += 1;
        },
      });
    });
    await setup.renderOnce();

    const openFrame = setup.captureCharFrame();
    expect(openFrame).toContain("Help & Shortcuts");
    expect(openFrame).toContain("Press Esc to close");
    expect(apisRef.current?.dialog.isOpen).toBe(true);
    expect(apisRef.current?.keyboardLayer.isTopLayer("dialog")).toBe(true);

    await act(async () => {
      setup.mockInput.pressEscape();
      await Bun.sleep(20);
    });
    await setup.renderOnce();

    const closedFrame = setup.captureCharFrame();
    expect(closedFrame).not.toContain("Help & Shortcuts");
    expect(apisRef.current?.dialog.isOpen).toBe(false);
    expect(apisRef.current?.keyboardLayer.isTopLayer("base")).toBe(true);
    expect(closedCount).toBe(1);
  } finally {
    act(() => {
      setup.renderer.destroy();
    });
  }
});

test("Ctrl+C dismisses open dialog before exiting", async () => {
  const apisRef: { current: HarnessApis | null } = { current: null };

  const setup = await testRender(
    <Providers dbPath=":memory:">
      <DialogHarness
        onReady={(ready) => {
          apisRef.current = ready;
        }}
      />
    </Providers>,
    { width: 60, height: 16, exitOnCtrlC: false },
  );

  try {
    await act(async () => {
      apisRef.current?.dialog.open({
        title: "Session Status",
        children: <text>Active session</text>,
      });
    });
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("Session Status");

    await act(async () => {
      setup.mockInput.pressCtrlC();
    });
    await setup.renderOnce();

    expect(setup.renderer.isDestroyed).toBe(false);
    expect(apisRef.current?.dialog.isOpen).toBe(false);
    expect(setup.captureCharFrame()).not.toContain("Session Status");
  } finally {
    if (!setup.renderer.isDestroyed) {
      act(() => {
        setup.renderer.destroy();
      });
    }
  }
});

test("keyboard layer responder chain respects stack order", async () => {
  const apisRef: { current: HarnessApis | null } = { current: null };

  const setup = await testRender(
    <Providers dbPath=":memory:">
      <DialogHarness
        onReady={(ready) => {
          apisRef.current = ready;
        }}
      />
    </Providers>,
    { width: 40, height: 10, exitOnCtrlC: false },
  );

  try {
    const calls: string[] = [];

    await act(async () => {
      apisRef.current?.keyboardLayer.push("layer-a", () => {
        calls.push("a");
        return true;
      });
      apisRef.current?.keyboardLayer.push("layer-b", () => {
        calls.push("b");
        return true;
      });
    });

    expect(apisRef.current?.keyboardLayer.isTopLayer("layer-b")).toBe(true);
    expect(apisRef.current?.keyboardLayer.isTopLayer("layer-a")).toBe(false);

    await act(async () => {
      setup.mockInput.pressCtrlC();
    });
    expect(calls).toEqual(["b"]);

    await act(async () => {
      apisRef.current?.keyboardLayer.pop("layer-b");
    });
    expect(apisRef.current?.keyboardLayer.isTopLayer("layer-a")).toBe(true);

    await act(async () => {
      setup.mockInput.pressCtrlC();
    });
    expect(calls).toEqual(["b", "a"]);
  } finally {
    if (!setup.renderer.isDestroyed) {
      act(() => {
        setup.renderer.destroy();
      });
    }
  }
});
