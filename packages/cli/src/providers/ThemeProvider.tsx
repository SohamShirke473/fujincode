import type { SyntaxStyle } from "@opentui/core";
import { useRenderer } from "@opentui/react";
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
  createThemeSyntaxStyle,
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
  syntaxStyle: SyntaxStyle;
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
  const renderer = useRenderer();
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
  const lastSyntaxStyleRef = useRef<SyntaxStyle | null>(null);
  const pendingDestroyTimersRef = useRef<
    Map<SyntaxStyle, ReturnType<typeof setTimeout>>
  >(new Map());

  const syntaxStyle = useMemo(() => {
    if (renderer.isDestroyed && lastSyntaxStyleRef.current) {
      return lastSyntaxStyleRef.current;
    }
    const created = createThemeSyntaxStyle(theme.colors, renderer.nativeScene);
    lastSyntaxStyleRef.current = created;
    return created;
  }, [renderer, theme.colors]);

  useEffect(() => {
    const pendingTimer = pendingDestroyTimersRef.current.get(syntaxStyle);
    if (pendingTimer !== undefined) {
      clearTimeout(pendingTimer);
      pendingDestroyTimersRef.current.delete(syntaxStyle);
    }

    return () => {
      if (renderer.isDestroyed) return;

      // Defer destruction so mounted CodeRenderable/MarkdownRenderable instances
      // finish switching handles and React StrictMode remounts can cancel cleanup.
      const timer = setTimeout(() => {
        pendingDestroyTimersRef.current.delete(syntaxStyle);
        if (!renderer.isDestroyed) {
          try {
            syntaxStyle.destroy();
          } catch {
            // Ignore if renderer scene was already torn down
          }
        }
      }, 50);
      timer.unref?.();
      pendingDestroyTimersRef.current.set(syntaxStyle, timer);
    };
  }, [renderer, syntaxStyle]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      themeId: theme.id,
      colors: theme.colors,
      syntaxStyle,
      themes: THEMES,
      setTheme,
      previewTheme,
    }),
    [theme, syntaxStyle, setTheme, previewTheme],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}
