import { extname } from "node:path";
import { RGBA, SyntaxStyle } from "@opentui/core";
import type { ThemeColors } from "./types.ts";

type SyntaxStyleOwner = Parameters<typeof SyntaxStyle.fromStyles>[1];

const EXTENSION_FILETYPES: Record<string, string> = {
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".tsx": "typescriptreact",
  ".js": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".jsx": "javascriptreact",
  ".md": "markdown",
  ".mdx": "markdown",
  ".zig": "zig",
  ".json": "json",
  ".jsonc": "json",
  ".sh": "bash",
  ".bash": "bash",
  ".zsh": "bash",
  ".py": "python",
  ".rs": "rust",
  ".go": "go",
  ".css": "css",
  ".html": "html",
  ".sql": "sql",
  ".yaml": "yaml",
  ".yml": "yaml",
  ".toml": "toml",
};

export function inferFiletype(
  filePath: string | undefined,
): string | undefined {
  if (!filePath) return undefined;
  const ext = extname(filePath).toLowerCase();
  return EXTENSION_FILETYPES[ext];
}

/**
 * Builds an OpenTUI `SyntaxStyle` derived from the active FujinCode theme.
 * Callers must destroy the returned style when the theme changes or unmounts.
 */
export function createThemeSyntaxStyle(
  colors: ThemeColors,
  owner: SyntaxStyleOwner,
): SyntaxStyle {
  const primary = RGBA.fromHex(colors.primary);
  const accent = RGBA.fromHex(colors.accent);
  const accentMuted = RGBA.fromHex(colors.accentMuted);
  const text = RGBA.fromHex(colors.text);
  const textBright = RGBA.fromHex(colors.textBright);
  const textMuted = RGBA.fromHex(colors.textMuted);
  const success = RGBA.fromHex(colors.success);
  const info = RGBA.fromHex(colors.info);
  const errorAccent = RGBA.fromHex(colors.errorAccent);

  return SyntaxStyle.fromStyles(
    {
      default: { fg: text },

      // Markdown scopes
      "markup.heading": { fg: primary, bold: true },
      "markup.heading.1": { fg: accent, bold: true },
      "markup.heading.2": { fg: primary, bold: true },
      "markup.heading.3": { fg: info, bold: true },
      "markup.heading.4": { fg: textBright, bold: true },
      "markup.heading.5": { fg: textBright, bold: true },
      "markup.heading.6": { fg: textMuted, bold: true },
      "markup.strong": { fg: textBright, bold: true },
      "markup.italic": { fg: text, italic: true },
      "markup.strikethrough": { fg: textMuted, dim: true },
      "markup.list": { fg: accent },
      "markup.quote": { fg: textMuted, italic: true },
      "markup.raw": { fg: info },
      "markup.raw.inline": { fg: accent },
      "markup.link": { fg: info, underline: true },
      "markup.link.url": { fg: accentMuted, underline: true },

      // Tree-sitter code scopes
      keyword: { fg: primary, bold: true },
      "keyword.import": { fg: primary, bold: true },
      "keyword.operator": { fg: primary },
      string: { fg: success },
      comment: { fg: textMuted, italic: true },
      number: { fg: accent },
      boolean: { fg: accent },
      constant: { fg: accent },
      function: { fg: info },
      "function.call": { fg: info },
      "function.method.call": { fg: info },
      type: { fg: accentMuted },
      constructor: { fg: accentMuted },
      variable: { fg: text },
      "variable.member": { fg: textBright },
      property: { fg: textBright },
      operator: { fg: errorAccent },
      punctuation: { fg: textMuted },
      "punctuation.bracket": { fg: textMuted },
      "punctuation.delimiter": { fg: textMuted },
    },
    owner,
  );
}
