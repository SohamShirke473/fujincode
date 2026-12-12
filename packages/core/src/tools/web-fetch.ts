import { tool } from "ai";
import { z } from "zod";

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_LENGTH = 20_000;
const MAX_ALLOWED_LENGTH = 50_000;

export interface WebFetchToolOptions {
  readonly fetch?: typeof globalThis.fetch;
  readonly timeoutMs?: number;
}

const HTML_ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
};

export function htmlToText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(
      /<\/(p|div|h[1-6]|li|tr|br|section|article|header|footer)>/gi,
      "\n",
    )
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/gi, (match) => {
      return HTML_ENTITIES[match.toLowerCase()] ?? match;
    })
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function isReadableContentType(contentType: string): boolean {
  const lower = contentType.toLowerCase();
  if (!lower) return true;
  return (
    lower.startsWith("text/") ||
    lower.includes("json") ||
    lower.includes("xml") ||
    lower.includes("javascript") ||
    lower.includes("xhtml")
  );
}

export function createWebFetchTool(options: WebFetchToolOptions = {}) {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return tool({
    description:
      "Fetch the contents of a web page (HTTP/HTTPS) and return readable text. Strips HTML boilerplate and truncates large responses.",
    inputSchema: z.object({
      url: z.string().min(1).describe("HTTP or HTTPS URL to fetch"),
      maxLength: z
        .number()
        .int()
        .positive()
        .max(MAX_ALLOWED_LENGTH)
        .optional()
        .describe("Maximum characters to return (default 20000)"),
    }),
    execute: async ({ url, maxLength }, { abortSignal }) => {
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return { error: `Invalid URL: ${url}` };
      }

      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return { error: `Unsupported URL protocol: ${parsed.protocol}` };
      }

      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const signal = abortSignal
        ? AbortSignal.any([abortSignal, timeoutSignal])
        : timeoutSignal;

      try {
        const response = await fetchImpl(parsed.toString(), {
          signal,
          redirect: "follow",
          headers: {
            Accept:
              "text/markdown, text/plain, text/html;q=0.9, application/json;q=0.8",
            "User-Agent": "FujinCode/0.1",
          },
        });

        if (!response.ok) {
          return {
            error: `HTTP ${response.status} ${response.statusText}`.trim(),
            status: response.status,
            url: response.url || parsed.toString(),
          };
        }

        const contentType = response.headers.get("content-type") ?? "";
        if (!isReadableContentType(contentType)) {
          return {
            error: `Unsupported binary content-type: ${contentType}`,
            status: response.status,
            url: response.url || parsed.toString(),
          };
        }

        const rawText = await response.text();
        const text = contentType.toLowerCase().includes("html")
          ? htmlToText(rawText)
          : rawText;

        const limit = Math.min(
          maxLength ?? DEFAULT_MAX_LENGTH,
          MAX_ALLOWED_LENGTH,
        );
        const truncated = text.length > limit;

        return {
          url: response.url || parsed.toString(),
          status: response.status,
          contentType,
          content: truncated ? text.slice(0, limit) : text,
          ...(truncated ? { truncated } : {}),
        };
      } catch (err) {
        if (abortSignal?.aborted) {
          return { error: "Fetch aborted" };
        }
        const message = err instanceof Error ? err.message : String(err);
        return { error: `Failed to fetch URL: ${message}` };
      }
    },
  });
}
