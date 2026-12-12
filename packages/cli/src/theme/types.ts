import { z } from "zod";

export const THEME_IDS = [
  "fujin",
  "tokyo-night",
  "catppuccin-mocha",
  "dracula",
  "nord",
  "gruvbox",
  "one-dark",
  "rose-pine",
  "kanagawa",
  "solarized-dark",
  "monokai",
  "everforest",
  "github-dark",
] as const;

export const ThemeIdSchema = z.enum(THEME_IDS);
export type ThemeId = z.infer<typeof ThemeIdSchema>;

const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const ThemeColorsSchema = z.object({
  primary: HexColorSchema,
  accent: HexColorSchema,
  accentMuted: HexColorSchema,
  selectionBg: HexColorSchema,
  selectionFg: HexColorSchema,
  surface: HexColorSchema,
  border: HexColorSchema,
  text: HexColorSchema,
  textBright: HexColorSchema,
  textMuted: HexColorSchema,
  success: HexColorSchema,
  successAccent: HexColorSchema,
  error: HexColorSchema,
  errorAccent: HexColorSchema,
  info: HexColorSchema,
  infoAccent: HexColorSchema,
});

export type ThemeColors = z.infer<typeof ThemeColorsSchema>;

export const ThemeSchema = z.object({
  id: ThemeIdSchema,
  name: z.string().min(1),
  description: z.string().min(1),
  colors: ThemeColorsSchema,
});

export type Theme = z.infer<typeof ThemeSchema>;
