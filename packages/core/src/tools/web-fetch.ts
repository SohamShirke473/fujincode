import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { tool } from "ai";
import { z } from "zod";

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_LENGTH = 20_000;
const MAX_ALLOWED_LENGTH = 50_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 5;

export type DnsLookupFn = (
  hostname: string,
  options: { all: true },
) => Promise<Array<{ address: string; family: number }>>;

export interface WebFetchToolOptions {
  readonly fetch?: typeof globalThis.fetch;
  readonly lookup?: DnsLookupFn;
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
  "&mdash;": "—",
  "&ndash;": "–",
  "&hellip;": "…",
};

export function decodeHtmlEntities(text: string): string {
  return text.replace(
    /&(amp|lt|gt|quot|#39|apos|nbsp|mdash|ndash|hellip|#\d+|#x[0-9a-f]+);/gi,
    (match, body: string) => {
      const lower = match.toLowerCase();
      if (lower in HTML_ENTITIES) {
        return HTML_ENTITIES[lower] ?? match;
      }
      if (body.startsWith("#x") || body.startsWith("#X")) {
        const cp = Number.parseInt(body.slice(2), 16);
        if (
          Number.isFinite(cp) &&
          cp >= 0 &&
          cp <= 0x10ffff &&
          !(cp >= 0xd800 && cp <= 0xdfff)
        ) {
          return String.fromCodePoint(cp);
        }
        return match;
      }
      if (body.startsWith("#")) {
        const cp = Number.parseInt(body.slice(1), 10);
        if (
          Number.isFinite(cp) &&
          cp >= 0 &&
          cp <= 0x10ffff &&
          !(cp >= 0xd800 && cp <= 0xdfff)
        ) {
          return String.fromCodePoint(cp);
        }
        return match;
      }
      return match;
    },
  );
}

export function htmlToText(html: string): string {
  const stripped = html
    .replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(
      /<\/(p|div|h[1-6]|li|tr|br|section|article|header|footer)\s*>/gi,
      "\n",
    )
    .replace(/<br\b[^>]*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  return decodeHtmlEntities(stripped)
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  const octets = parts.map((p) => Number.parseInt(p, 10));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a = 0, b = 0, c = 0] = octets;

  if (a === 0) return true; // 0.0.0.0/8 ("this" network)
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT / cloud metadata)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / IMDS)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a >= 224) return true; // multicast & reserved

  return false;
}

function parseIpv6Hextets(rawIp: string): number[] | null {
  const ip = rawIp.split("%")[0] ?? rawIp;
  const [leftRaw, rightRaw, extra] = ip.split("::");
  if (extra !== undefined) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const parts = side.split(":");
    const out: number[] = [];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i] ?? "";
      if (part.includes(".")) {
        if (i !== parts.length - 1) return null;
        const v4 = part.split(".").map((n) => Number.parseInt(n, 10));
        if (
          v4.length !== 4 ||
          v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
        ) {
          return null;
        }
        out.push(((v4[0] ?? 0) << 8) | (v4[1] ?? 0));
        out.push(((v4[2] ?? 0) << 8) | (v4[3] ?? 0));
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(part)) return null;
        out.push(Number.parseInt(part, 16));
      }
    }
    return out;
  };

  const left = parseSide(leftRaw ?? "");
  if (!left) return null;
  if (rightRaw === undefined) {
    return left.length === 8 ? left : null;
  }
  const right = parseSide(rightRaw);
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 0) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isBlockedIpv6(rawIp: string): boolean {
  const hextets = parseIpv6Hextets(rawIp);
  if (!hextets) return false;
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] =
    hextets;

  // Unspecified (::) and loopback (::1)
  if (
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0 &&
    g6 === 0 &&
    (g7 === 0 || g7 === 1)
  ) {
    return true;
  }

  // IPv4-mapped (::ffff:0:0/96) and IPv4-compatible (::/96)
  if (
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    (g5 === 0xffff || g5 === 0)
  ) {
    const ipv4 = `${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`;
    return isBlockedIpv4(ipv4);
  }

  // NAT64 (64:ff9b::/96 and 64:ff9b:1::/48)
  if (
    g0 === 0x0064 &&
    g1 === 0xff9b &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0
  ) {
    const ipv4 = `${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`;
    return isBlockedIpv4(ipv4);
  }
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 1) {
    return true;
  }

  // Unique local addresses (fc00::/7, includes AWS fd00:ec2::254)
  if ((g0 & 0xfe00) === 0xfc00) return true;
  // Link-local (fe80::/10)
  if ((g0 & 0xffc0) === 0xfe80) return true;
  // Multicast (ff00::/8)
  if ((g0 & 0xff00) === 0xff00) return true;

  return false;
}

function isBlockedIp(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, "").split("%")[0] ?? "";
  const version = isIP(clean);
  if (version === 4) return isBlockedIpv4(clean);
  if (version === 6) return isBlockedIpv6(clean);
  return isBlockedIpv4(clean) || isBlockedIpv6(clean);
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
]);

async function assertSafeUrl(
  parsed: URL,
  lookupFn: DnsLookupFn | undefined,
): Promise<string | null> {
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return `Unsupported URL protocol: ${parsed.protocol}`;
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) {
    return `Invalid URL hostname: ${parsed.toString()}`;
  }

  if (
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return `Blocked request to local or internal host: ${host}`;
  }

  if (isBlockedIp(host)) {
    return `Blocked request to private or internal IP address: ${host}`;
  }

  if (lookupFn && isIP(host) === 0) {
    const records = await lookupFn(host, { all: true });
    for (const record of records) {
      if (isBlockedIp(record.address)) {
        return `Blocked request to host resolving to private or internal IP (${record.address})`;
      }
    }
  }

  return null;
}

export async function readResponseTextBounded(
  response: Response,
  maxBytes = MAX_RESPONSE_BYTES,
): Promise<{ text: string; truncatedByBytes: boolean }> {
  if (!response.body) {
    const text = await response.text();
    return { text, truncatedByBytes: false };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  let truncatedByBytes = false;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value.byteLength === 0) continue;

      if (totalBytes + value.byteLength > maxBytes) {
        const remaining = maxBytes - totalBytes;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          totalBytes += remaining;
        }
        truncatedByBytes = true;
        await reader.cancel().catch(() => {});
        break;
      }

      chunks.push(value);
      totalBytes += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return {
    text: new TextDecoder("utf-8", { fatal: false }).decode(combined),
    truncatedByBytes,
  };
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
  const lookupFn: DnsLookupFn | undefined =
    options.lookup ?? (options.fetch ? undefined : dnsLookup);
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
      let currentUrl: URL;
      try {
        currentUrl = new URL(url);
      } catch {
        return { error: `Invalid URL: ${url}` };
      }

      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const signal = abortSignal
        ? AbortSignal.any([abortSignal, timeoutSignal])
        : timeoutSignal;

      try {
        let response: Response | undefined;

        for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
          const blockError = await assertSafeUrl(currentUrl, lookupFn);
          if (blockError) {
            return { error: blockError };
          }

          response = await fetchImpl(currentUrl.toString(), {
            signal,
            redirect: "manual",
            headers: {
              Accept:
                "text/markdown, text/plain, text/html;q=0.9, application/json;q=0.8",
              "User-Agent": "FujinCode/0.1",
            },
          });

          if (response.status >= 300 && response.status < 400) {
            const location = response.headers.get("location");
            await response.body?.cancel().catch(() => {});
            if (!location) {
              return {
                error: `HTTP ${response.status} redirect missing Location header`,
                status: response.status,
                url: response.url || currentUrl.toString(),
              };
            }
            if (hop === MAX_REDIRECTS) {
              return { error: `Too many redirects (max ${MAX_REDIRECTS})` };
            }
            try {
              currentUrl = new URL(location, currentUrl);
            } catch {
              return { error: `Invalid redirect URL: ${location}` };
            }
            continue;
          }

          break;
        }

        if (!response) {
          return { error: "Failed to fetch URL: no response received" };
        }

        const finalUrl = response.url || currentUrl.toString();

        if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          return {
            error: `HTTP ${response.status} ${response.statusText}`.trim(),
            status: response.status,
            url: finalUrl,
          };
        }

        const contentType = response.headers.get("content-type") ?? "";
        if (!isReadableContentType(contentType)) {
          await response.body?.cancel().catch(() => {});
          return {
            error: `Unsupported binary content-type: ${contentType}`,
            status: response.status,
            url: finalUrl,
          };
        }

        const { text: rawText, truncatedByBytes } =
          await readResponseTextBounded(response);
        const text = contentType.toLowerCase().includes("html")
          ? htmlToText(rawText)
          : rawText;

        const limit = Math.min(
          maxLength ?? DEFAULT_MAX_LENGTH,
          MAX_ALLOWED_LENGTH,
        );
        const truncated = truncatedByBytes || text.length > limit;

        return {
          url: finalUrl,
          status: response.status,
          contentType,
          content: text.length > limit ? text.slice(0, limit) : text,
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
