import { tool } from "ai";
import { z } from "zod";
import { htmlToText } from "./web-fetch.ts";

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
  try {
    const normalized = rawHref.startsWith("//") ? `https:${rawHref}` : rawHref;
    const parsed = new URL(normalized, "https://html.duckduckgo.com");
    const uddg = parsed.searchParams.get("uddg");
    return uddg ? decodeURIComponent(uddg) : parsed.toString();
  } catch {
    return rawHref;
  }
}

function parseDuckDuckGoHtml(
  html: string,
  maxResults: number,
): WebSearchResult[] {
  const results: WebSearchResult[] = [];
  const linkPattern =
    /<a\b[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const snippetPattern =
    /<(?:a|div|span)\b[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/gi;

  const links = [...html.matchAll(linkPattern)];
  const snippets = [...html.matchAll(snippetPattern)];

  for (let i = 0; i < links.length && results.length < maxResults; i++) {
    const linkMatch = links[i];
    if (!linkMatch) continue;

    const rawHref = linkMatch[1] ?? "";
    const rawTitle = linkMatch[2] ?? "";
    const rawSnippet = snippets[i]?.[1] ?? "";

    const url = unwrapSearchUrl(rawHref);
    const title = htmlToText(rawTitle);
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
      throw new Error(
        `Search HTTP ${response.status} ${response.statusText}`.trim(),
      );
    }

    const html = await response.text();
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
