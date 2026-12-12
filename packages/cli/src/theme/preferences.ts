import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import { DEFAULT_THEME_ID } from "./themes.ts";
import { ThemeIdSchema } from "./types.ts";

export const PreferencesSchema = z.object({
  theme: ThemeIdSchema.catch(DEFAULT_THEME_ID),
});

export type Preferences = z.infer<typeof PreferencesSchema>;

export const DEFAULT_PREFERENCES: Preferences = {
  theme: DEFAULT_THEME_ID,
};

export function getPreferencesPath(): string {
  return join(homedir(), ".fujincode", "preferences.json");
}

export async function loadPreferences(
  filePath = getPreferencesPath(),
): Promise<Preferences> {
  try {
    const file = Bun.file(filePath);
    if (!(await file.exists())) {
      return DEFAULT_PREFERENCES;
    }

    const raw: unknown = await file.json();
    const parsed = PreferencesSchema.safeParse(raw);
    return parsed.success ? parsed.data : DEFAULT_PREFERENCES;
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export async function savePreferences(
  preferences: Preferences,
  filePath = getPreferencesPath(),
): Promise<void> {
  const validated = PreferencesSchema.parse(preferences);
  await mkdir(dirname(filePath), { recursive: true });
  await Bun.write(filePath, `${JSON.stringify(validated, null, 2)}\n`);
}
