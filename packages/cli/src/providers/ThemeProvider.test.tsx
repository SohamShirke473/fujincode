import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testRender } from "@opentui/react/test-utils";
import { act } from "react";
import {
  DEFAULT_THEME_ID,
  loadPreferences,
  savePreferences,
  THEMES,
} from "../theme/index.ts";
import { Providers, type ThemeContextValue, useTheme } from "./index.ts";

function ThemeHarness({
  onReady,
}: {
  onReady: (theme: ThemeContextValue) => void;
}) {
  const theme = useTheme();
  onReady(theme);
  return <text>{`Theme: ${theme.theme.name}`}</text>;
}

test("provides 10+ named themes and defaults to Fujin", () => {
  expect(THEMES.length).toBeGreaterThanOrEqual(10);
  const ids = new Set(THEMES.map((t) => t.id));
  expect(ids.size).toBe(THEMES.length);
  expect(ids.has(DEFAULT_THEME_ID)).toBe(true);
});

test("persists and loads theme preference from preferences file", async () => {
  const tempDir = await mkdtemp(join(tmpdir(), "fujincode-theme-test-"));
  const prefsPath = join(tempDir, ".fujincode", "preferences.json");

  try {
    const initial = await loadPreferences(prefsPath);
    expect(initial.theme).toBe(DEFAULT_THEME_ID);

    await savePreferences({ theme: "tokyo-night" }, prefsPath);
    const loaded = await loadPreferences(prefsPath);
    expect(loaded.theme).toBe("tokyo-night");

    // Corrupted JSON falls back gracefully
    await Bun.write(prefsPath, "{ invalid json");
    const fallback = await loadPreferences(prefsPath);
    expect(fallback.theme).toBe(DEFAULT_THEME_ID);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("ThemeProvider loads saved theme and persists changes via setTheme", async () => {
  const tempDir = await mkdtemp(join(tmpdir(), "fujincode-theme-provider-"));
  const prefsPath = join(tempDir, ".fujincode", "preferences.json");
  await savePreferences({ theme: "dracula" }, prefsPath);

  const themeRef: { current: ThemeContextValue | null } = { current: null };
  const setup = await testRender(
    <Providers preferencesPath={prefsPath} dbPath=":memory:">
      <ThemeHarness
        onReady={(ctx) => {
          themeRef.current = ctx;
        }}
      />
    </Providers>,
    { width: 40, height: 6, exitOnCtrlC: false },
  );

  try {
    await act(async () => {
      await Bun.sleep(20);
    });
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("Theme: Dracula");
    expect(themeRef.current?.themeId).toBe("dracula");

    await act(async () => {
      await themeRef.current?.setTheme("nord");
    });
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("Theme: Nord");

    const persisted = await loadPreferences(prefsPath);
    expect(persisted.theme).toBe("nord");
  } finally {
    act(() => {
      setup.renderer.destroy();
    });
    await rm(tempDir, { recursive: true, force: true });
  }
});
