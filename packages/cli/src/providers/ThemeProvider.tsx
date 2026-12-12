import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  DEFAULT_THEME_ID,
  getThemeById,
  loadPreferences,
  savePreferences,
  THEMES,
  type Theme,
  type ThemeColors,
  type ThemeId,
} from "../theme/index.ts";

export interface ThemeContextValue {
  theme: Theme;
  themeId: ThemeId;
  colors: ThemeColors;
  themes: readonly Theme[];
  setTheme: (id: ThemeId) => Promise<void>;
  previewTheme: (id: ThemeId) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
}

export interface ThemeProviderProps {
  children: ReactNode;
  initialThemeId?: ThemeId;
  preferencesPath?: string;
}

export function ThemeProvider({
  children,
  initialThemeId = DEFAULT_THEME_ID,
  preferencesPath,
}: ThemeProviderProps) {
  const [themeId, setThemeId] = useState<ThemeId>(initialThemeId);
  const userChangedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;

    void loadPreferences(preferencesPath).then((prefs) => {
      if (!cancelled && !userChangedRef.current) {
        setThemeId(prefs.theme);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [preferencesPath]);

  const previewTheme = useCallback((id: ThemeId) => {
    userChangedRef.current = true;
    setThemeId(id);
  }, []);

  const setTheme = useCallback(
    async (id: ThemeId) => {
      userChangedRef.current = true;
      setThemeId(id);
      await savePreferences({ theme: id }, preferencesPath);
    },
    [preferencesPath],
  );

  const theme = useMemo(() => getThemeById(themeId), [themeId]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      themeId: theme.id,
      colors: theme.colors,
      themes: THEMES,
      setTheme,
      previewTheme,
    }),
    [theme, setTheme, previewTheme],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}
