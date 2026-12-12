import { tool } from "ai";
import { z } from "zod";
import {
  decodeHtmlEntities,
  htmlToText,
  readResponseTextBounded,
} from "./web-fetch.ts";

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_RESULTS = 5;
const MAX_ALLOWED_RESULTS = 10;

export interface WebSearchResult {
  readonly title: string;
  readonly url: string;
  readonly snippet: string;
}

export type WebSearchAdapter = (params: {
  readonly query: string;
  readonly maxResults: number;
  readonly abortSignal?: AbortSignal;
}) => Promise<WebSearchResult[]>;

export interface WebSearchToolOptions {
  readonly adapter?: WebSearchAdapter;
  readonly fetch?: typeof globalThis.fetch;
  readonly timeoutMs?: number;
}

function unwrapSearchUrl(rawHref: string): string {
  const decodedHref = decodeHtmlEntities(rawHref).trim();
  try {
    const normalized = decodedHref.startsWith("//")
      ? `https:${decodedHref}`
      : decodedHref;
    const parsed = new URL(normalized, "https://html.duckduckgo.com");
    const uddg = parsed.searchParams.get("uddg");
    return uddg || parsed.toString();
  } catch {
    return decodedHref;
  }
}

function extractAttr(attrs: string, name: string): string | undefined {
  const pattern = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const match = attrs.match(pattern);
  return match ? (match[1] ?? match[2] ?? "") : undefined;
}

function hasClass(attrs: string, className: string): boolean {
  const classAttr = extractAttr(attrs, "class");
  if (!classAttr) return false;
  return classAttr.split(/\s+/).includes(className);
}

function parseDuckDuckGoHtml(
  html: string,
  maxResults: number,
): WebSearchResult[] {
  const results: WebSearchResult[] = [];
  const anchorPattern = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  const snippetPattern = /<(a|div|span)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi;

  const resultLinks: Array<{
    readonly index: number;
    readonly endIndex: number;
    readonly href: string;
    readonly innerHtml: string;
  }> = [];

  for (const match of html.matchAll(anchorPattern)) {
    const attrs = match[1] ?? "";
    if (!hasClass(attrs, "result__a")) continue;
    const href = extractAttr(attrs, "href");
    if (!href) continue;
    const index = match.index ?? 0;
    resultLinks.push({
      index,
      endIndex: index + match[0].length,
      href,
      innerHtml: match[2] ?? "",
    });
  }

  for (let i = 0; i < resultLinks.length && results.length < maxResults; i++) {
    const link = resultLinks[i];
    if (!link) continue;

    const nextLinkStart = resultLinks[i + 1]?.index ?? html.length;
    const blockHtml = html.slice(link.endIndex, nextLinkStart);

    let rawSnippet = "";
    for (const snippetMatch of blockHtml.matchAll(snippetPattern)) {
      const attrs = snippetMatch[2] ?? "";
      if (hasClass(attrs, "result__snippet")) {
        rawSnippet = snippetMatch[3] ?? "";
        break;
      }
    }

    const url = unwrapSearchUrl(link.href);
    const title = htmlToText(link.innerHtml);
    const snippet = htmlToText(rawSnippet);

    if (!url || !title) continue;
    results.push({ title, url, snippet });
  }

  return results;
}

function createDefaultSearchAdapter(
  fetchImpl: typeof globalThis.fetch,
  timeoutMs: number,
): WebSearchAdapter {
  return async ({ query, maxResults, abortSignal }) => {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = abortSignal
      ? AbortSignal.any([abortSignal, timeoutSignal])
      : timeoutSignal;

    const endpoint = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    const response = await fetchImpl(endpoint, {
      signal,
      headers: {
        Accept: "text/html",
        "User-Agent": "FujinCode/0.1",
      },
    });

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(
        `Search HTTP ${response.status} ${response.statusText}`.trim(),
      );
    }

    const { text: html } = await readResponseTextBounded(response);
    return parseDuckDuckGoHtml(html, maxResults);
  };
}

export function createWebSearchTool(options: WebSearchToolOptions = {}) {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const adapter =
    options.adapter ?? createDefaultSearchAdapter(fetchImpl, timeoutMs);

  return tool({
    description:
      "Search the web for documentation, references, or current information. Returns a list of titles, URLs, and snippets.",
    inputSchema: z.object({
      query: z.string().min(1).describe("Search query string"),
      maxResults: z
        .number()
        .int()
        .positive()
        .max(MAX_ALLOWED_RESULTS)
        .optional()
        .default(DEFAULT_MAX_RESULTS)
        .describe("Maximum number of results to return (default 5, max 10)"),
    }),
    execute: async ({ query, maxResults }, { abortSignal }) => {
      try {
        const results = await adapter({ query, maxResults, abortSignal });
        return { query, results };
      } catch (err) {
        if (abortSignal?.aborted) {
          return { error: "Search aborted" };
        }
        const message = err instanceof Error ? err.message : String(err);
        return { error: `Web search failed: ${message}` };
      }
    },
  });
}
