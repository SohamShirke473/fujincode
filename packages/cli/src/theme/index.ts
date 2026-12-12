export {
  DEFAULT_PREFERENCES,
  getPreferencesPath,
  loadPreferences,
  type Preferences,
  PreferencesSchema,
  savePreferences,
} from "./preferences.ts";
export { createThemeSyntaxStyle, inferFiletype } from "./syntax.ts";
export { DEFAULT_THEME_ID, getThemeById, THEMES } from "./themes.ts";
export {
  THEME_IDS,
  type Theme,
  type ThemeColors,
  ThemeColorsSchema,
  type ThemeId,
  ThemeIdSchema,
  ThemeSchema,
} from "./types.ts";
