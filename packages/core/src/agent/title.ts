import { generateText, type LanguageModel } from "ai";

const MAX_TITLE_LENGTH = 60;
const TITLE_TIMEOUT_MS = 10_000;

export interface GenerateSessionTitleOptions {
  readonly model: LanguageModel;
  readonly prompt: string;
  readonly abortSignal?: AbortSignal;
}

function cleanTitle(raw: string): string | null {
  const withoutThinking = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<think>[\s\S]*$/gi, "");

  const singleLine = withoutThinking
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  if (!singleLine) return null;

  const cleaned = singleLine
    .replace(/^(title|session)\s*:\s*/i, "")
    .replace(/^["'`#*_\-\s]+|["'`#*_\s.]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return null;
  if (cleaned.length <= MAX_TITLE_LENGTH) return cleaned;
  return `${cleaned.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…`;
}

/**
 * Asks the model to generate a concise 3–6 word session title for the first
 * user prompt. Returns `null` if generation fails or is aborted so callers can
 * safely keep their fallback title.
 */
export async function generateSessionTitle(
  options: GenerateSessionTitleOptions,
): Promise<string | null> {
  const trimmed = options.prompt.trim();
  if (!trimmed) return null;

  const timeoutSignal = AbortSignal.timeout(TITLE_TIMEOUT_MS);
  const abortSignal = options.abortSignal
    ? AbortSignal.any([options.abortSignal, timeoutSignal])
    : timeoutSignal;

  try {
    const { text } = await generateText({
      model: options.model,
      system:
        "Generate a concise 3 to 6 word title summarizing the user's coding request. Output only the plain title with no quotes, markdown, or trailing punctuation.",
      prompt: trimmed.slice(0, 500),
      maxOutputTokens: 256,
      reasoning: "none",
      abortSignal,
    });
    return cleanTitle(text);
  } catch {
    return null;
  }
}
