import { expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { act } from "react";
import { Providers, type ToastContextValue, useToast } from "./index.ts";

function ToastHarness({
  onReady,
}: {
  onReady: (toast: ToastContextValue) => void;
}) {
  const toast = useToast();
  onReady(toast);
  return <text>App body</text>;
}

test("renders toast message with variant icon and optional title", async () => {
  let toastApi: ToastContextValue | null = null;
  const setup = await testRender(
    <Providers dbPath=":memory:">
      <ToastHarness
        onReady={(api) => {
          toastApi = api;
        }}
      />
    </Providers>,
    { width: 60, height: 12 },
  );

  try {
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("App body");

    await act(async () => {
      toastApi?.show({
        message: "Saved settings",
        variant: "success",
        duration: 5000,
      });
    });
    await setup.renderOnce();
    const successFrame = setup.captureCharFrame();
    expect(successFrame).toContain("✓");
    expect(successFrame).toContain("Saved settings");

    await act(async () => {
      toastApi?.show({
        title: "Error",
        message: "Connection failed",
        variant: "error",
        duration: 5000,
      });
    });
    await setup.renderOnce();
    const errorFrame = setup.captureCharFrame();
    expect(errorFrame).toContain("✕ Error");
    expect(errorFrame).toContain("Connection failed");
    expect(errorFrame).not.toContain("Saved settings");
  } finally {
    act(() => {
      setup.renderer.destroy();
    });
  }
});

test("auto-dismisses toast after duration and supports manual dismiss", async () => {
  let toastApi: ToastContextValue | null = null;
  const setup = await testRender(
    <Providers dbPath=":memory:">
      <ToastHarness
        onReady={(api) => {
          toastApi = api;
        }}
      />
    </Providers>,
    { width: 60, height: 12 },
  );

  try {
    await act(async () => {
      toastApi?.show({
        message: "Temporary notice",
        duration: 40,
      });
    });
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("Temporary notice");

    await act(async () => {
      await Bun.sleep(80);
    });
    await setup.renderOnce();
    expect(setup.captureCharFrame()).not.toContain("Temporary notice");

    await act(async () => {
      toastApi?.show({
        message: "Sticky notice",
        duration: 0,
      });
    });
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("Sticky notice");

    await act(async () => {
      toastApi?.dismiss();
    });
    await setup.renderOnce();
    expect(setup.captureCharFrame()).not.toContain("Sticky notice");
  } finally {
    act(() => {
      setup.renderer.destroy();
    });
  }
});
