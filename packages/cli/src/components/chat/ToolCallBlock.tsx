import { TextAttributes } from "@opentui/core";
import type { MessagePart } from "../../chat/types.ts";
import { useTheme } from "../../providers/index.ts";
import { inferFiletype } from "../../theme/index.ts";

const MAX_INLINE_SUMMARY = 64;
const MAX_CODE_PREVIEW_LINES = 25;
const MAX_DIFF_PREVIEW_LINES = 32;
const MAX_BASH_STDOUT_LINES = 12;
const MAX_BASH_STDERR_LINES = 8;

type ToolCallPart = Extract<MessagePart, { type: "tool-call" }>;
type ToolResultPart = Extract<MessagePart, { type: "tool-result" }>;

export interface ToolCallBlockProps {
  call: ToolCallPart;
  result?: ToolResultPart;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

function truncateInline(value: string, maxLength = MAX_INLINE_SUMMARY): string {
  const singleLine = value.replace(/\s+/g, " ").trim();
  if (singleLine.length <= maxLength) {
    return singleLine;
  }
  return `${singleLine.slice(0, maxLength - 1).trimEnd()}…`;
}

function clipLines(
  text: string,
  maxLines: number,
): { text: string; hiddenLines: number } {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\n+$/, "");
  if (!normalized) {
    return { text: "", hiddenLines: 0 };
  }
  const lines = normalized.split("\n");
  if (lines.length <= maxLines) {
    return { text: normalized, hiddenLines: 0 };
  }
  return {
    text: lines.slice(0, maxLines).join("\n"),
    hiddenLines: lines.length - maxLines,
  };
}

function clipUnifiedDiff(
  diff: string,
  maxBodyLines: number,
): { diff: string; hiddenLines: number } | null {
  const lines = diff.replace(/\r\n/g, "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();

  const fileHeaders: string[] = [];
  const hunkLines: string[] = [];
  let inHunks = false;

  for (const line of lines) {
    if (line.startsWith("@@ ")) {
      inHunks = true;
    }
    if (!inHunks) {
      if (
        line.startsWith("--- ") ||
        line.startsWith("+++ ") ||
        line.startsWith("diff --git ") ||
        line.startsWith("index ")
      ) {
        fileHeaders.push(line);
      }
      continue;
    }
    hunkLines.push(line);
  }

  const hunkHeaderPattern = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;
  const keptHunks: string[] = [];
  let bodyCount = 0;
  let hiddenLines = 0;

  let i = 0;
  while (i < hunkLines.length) {
    const headerLine = hunkLines[i] ?? "";
    const match = hunkHeaderPattern.exec(headerLine);
    if (!match) {
      i++;
      continue;
    }

    const origOldStart = Number(match[1]);
    const origOldLines = match[2] === undefined ? 1 : Number(match[2]);
    const origNewStart = Number(match[3]);
    const origNewLines = match[4] === undefined ? 1 : Number(match[4]);
    const suffix = match[5] ?? "";
    i++;

    const keptBody: string[] = [];
    let keptOld = 0;
    let keptNew = 0;

    while (i < hunkLines.length && !(hunkLines[i] ?? "").startsWith("@@ ")) {
      const bodyLine = hunkLines[i] ?? "";
      i++;
      const prefix = bodyLine[0];
      if (
        prefix !== " " &&
        prefix !== "-" &&
        prefix !== "+" &&
        prefix !== "\\"
      ) {
        continue;
      }
      if (bodyCount < maxBodyLines) {
        keptBody.push(bodyLine);
        bodyCount++;
        if (prefix === " ") {
          keptOld++;
          keptNew++;
        } else if (prefix === "-") {
          keptOld++;
        } else if (prefix === "+") {
          keptNew++;
        }
      } else {
        hiddenLines++;
      }
    }

    if (keptBody.length > 0 && (keptOld > 0 || keptNew > 0)) {
      const effectiveOldStart =
        keptOld === 0 && origOldLines !== 0
          ? Math.max(0, origOldStart - 1)
          : origOldStart;
      const effectiveNewStart =
        keptNew === 0 && origNewLines !== 0
          ? Math.max(0, origNewStart - 1)
          : origNewStart;
      keptHunks.push(
        `@@ -${effectiveOldStart},${keptOld} +${effectiveNewStart},${keptNew} @@${suffix}`,
        ...keptBody,
      );
    }
  }

  if (keptHunks.length === 0) {
    return null;
  }

  return {
    diff: `${[...fileHeaders, ...keptHunks].join("\n")}\n`,
    hiddenLines,
  };
}

export function extractShortToolError(output: unknown): string {
  if (typeof output === "string") {
    return truncateInline(output);
  }
  const record = asRecord(output);
  if (record) {
    if (typeof record.error === "string") {
      return truncateInline(record.error);
    }
    if (record.denied === true) {
      return "denied";
    }
  }
  return "failed";
}

function summarizeToolInput(toolName: string, input: unknown): string {
  const record = asRecord(input);
  if (!record) {
    return typeof input === "string" ? truncateInline(input) : "";
  }

  switch (toolName) {
    case "read_file":
    case "write_file":
    case "edit_file":
      return typeof record.path === "string" ? truncateInline(record.path) : "";
    case "bash":
      return typeof record.command === "string"
        ? truncateInline(record.command)
        : "";
    case "search_files": {
      const target = record.query ?? record.glob ?? record.path;
      return typeof target === "string" ? truncateInline(target) : "";
    }
    case "web_fetch":
      return typeof record.url === "string" ? truncateInline(record.url) : "";
    case "web_search":
      return typeof record.query === "string"
        ? truncateInline(record.query)
        : "";
    default: {
      for (const value of Object.values(record)) {
        if (typeof value === "string" && value.trim().length > 0) {
          return truncateInline(value);
        }
      }
      return "";
    }
  }
}

function summarizeReadOnlyResult(toolName: string, output: unknown): string {
  const record = asRecord(output);
  if (!record) return "";

  if (toolName === "search_files") {
    if (Array.isArray(record.matches)) {
      const count = record.matches.length;
      return `(${count} ${count === 1 ? "match" : "matches"})`;
    }
    if (Array.isArray(record.files)) {
      const count = record.files.length;
      return `(${count} ${count === 1 ? "file" : "files"})`;
    }
  }
  if (toolName === "web_search" && Array.isArray(record.results)) {
    const count = record.results.length;
    return `(${count} ${count === 1 ? "result" : "results"})`;
  }
  return "";
}

export function ToolCallBlock({ call, result }: ToolCallBlockProps) {
  const { colors, syntaxStyle } = useTheme();

  const input = asRecord(call.input);
  const output = asRecord(result?.output);
  const isError = Boolean(result?.isError) || call.state === "output-error";
  const isDone =
    Boolean(result) ||
    call.state === "output-available" ||
    call.state === "output-error";
  const errorDetail = isError ? extractShortToolError(result?.output) : "";

  // Rich view for edit_file and write_file (unified diff or written code)
  if (call.toolName === "edit_file" || call.toolName === "write_file") {
    const filePath = typeof input?.path === "string" ? input.path : "";
    const filetype = inferFiletype(filePath);
    const additions =
      typeof output?.additions === "number" ? output.additions : undefined;
    const deletions =
      typeof output?.deletions === "number" ? output.deletions : undefined;
    const rawDiff = typeof output?.diff === "string" ? output.diff : "";
    const isCreated = output?.created === true;
    const writtenContent =
      typeof input?.content === "string" ? input.content : "";

    const diffPreview = rawDiff
      ? clipUnifiedDiff(rawDiff, MAX_DIFF_PREVIEW_LINES)
      : null;
    const rawDiffFallback =
      rawDiff && !diffPreview
        ? clipLines(rawDiff, MAX_DIFF_PREVIEW_LINES)
        : null;
    const codePreview =
      !rawDiff && call.toolName === "write_file" && writtenContent
        ? clipLines(writtenContent, MAX_CODE_PREVIEW_LINES)
        : null;

    const hasBody =
      !isError &&
      Boolean(diffPreview || rawDiffFallback?.text || codePreview?.text);

    return (
      <box flexDirection="column" width="100%" marginBottom={hasBody ? 1 : 0}>
        <text>
          <span fg={colors.accentMuted}>{"› "}</span>
          <span fg={colors.textMuted} attributes={TextAttributes.BOLD}>
            {call.toolName}
          </span>
          {filePath ? (
            <span fg={colors.textBright}>{` ${filePath}`}</span>
          ) : null}
          {isCreated ? (
            <span fg={colors.info} attributes={TextAttributes.DIM}>
              {" (new)"}
            </span>
          ) : null}
          {additions !== undefined && additions > 0 ? (
            <span fg={colors.success}>{` +${additions}`}</span>
          ) : null}
          {deletions !== undefined && deletions > 0 ? (
            <span fg={colors.error}>{` -${deletions}`}</span>
          ) : null}{" "}
          {isDone ? (
            isError ? (
              <span fg={colors.error}>
                {errorDetail ? `✕ ${errorDetail}` : "✕"}
              </span>
            ) : (
              <span fg={colors.success}>{"✓"}</span>
            )
          ) : (
            <span fg={colors.info}>{"…"}</span>
          )}
        </text>

        {hasBody ? (
          <box
            width="100%"
            backgroundColor={colors.surface}
            paddingX={2}
            flexDirection="column"
          >
            {diffPreview ? (
              <>
                <diff
                  width="100%"
                  diff={diffPreview.diff}
                  view="unified"
                  filetype={filetype}
                  syntaxStyle={syntaxStyle}
                  showLineNumbers
                  addedSignColor={colors.success}
                  removedSignColor={colors.error}
                  lineNumberFg={colors.textMuted}
                />
                {diffPreview.hiddenLines > 0 ||
                output?.diffTruncated === true ? (
                  <text fg={colors.textMuted} attributes={TextAttributes.DIM}>
                    {diffPreview.hiddenLines > 0
                      ? `… (+${diffPreview.hiddenLines} more diff lines)`
                      : "… (diff truncated)"}
                  </text>
                ) : null}
              </>
            ) : rawDiffFallback?.text ? (
              <>
                <text fg={colors.text}>{rawDiffFallback.text}</text>
                {rawDiffFallback.hiddenLines > 0 ||
                output?.diffTruncated === true ? (
                  <text fg={colors.textMuted} attributes={TextAttributes.DIM}>
                    {rawDiffFallback.hiddenLines > 0
                      ? `… (+${rawDiffFallback.hiddenLines} more diff lines)`
                      : "… (diff truncated)"}
                  </text>
                ) : null}
              </>
            ) : codePreview?.text ? (
              <>
                <code
                  width="100%"
                  content={codePreview.text}
                  filetype={filetype}
                  syntaxStyle={syntaxStyle}
                  conceal={false}
                />
                {codePreview.hiddenLines > 0 ? (
                  <text fg={colors.textMuted} attributes={TextAttributes.DIM}>
                    {`… (+${codePreview.hiddenLines} more lines)`}
                  </text>
                ) : null}
              </>
            ) : null}
          </box>
        ) : null}
      </box>
    );
  }

  // Rich view for bash commands + stdout/stderr
  if (call.toolName === "bash") {
    const command = typeof input?.command === "string" ? input.command : "";
    const cwd = typeof input?.cwd === "string" ? input.cwd : "";
    const exitCode =
      typeof output?.exitCode === "number" ? output.exitCode : undefined;
    const timedOut = output?.timedOut === true;
    const truncated = output?.truncated === true;
    const stdout =
      typeof output?.stdout === "string"
        ? clipLines(output.stdout, MAX_BASH_STDOUT_LINES)
        : { text: "", hiddenLines: 0 };
    const stderr =
      typeof output?.stderr === "string"
        ? clipLines(output.stderr, MAX_BASH_STDERR_LINES)
        : { text: "", hiddenLines: 0 };

    const cmdFailed =
      isError || timedOut || (exitCode !== undefined && exitCode !== 0);

    return (
      <box flexDirection="column" width="100%" marginBottom={1}>
        <text>
          <span fg={colors.accentMuted}>{"› "}</span>
          <span fg={colors.textMuted} attributes={TextAttributes.BOLD}>
            bash
          </span>
          {cwd ? (
            <span fg={colors.textMuted} attributes={TextAttributes.DIM}>
              {` (${cwd})`}
            </span>
          ) : null}
          {exitCode !== undefined ? (
            <span fg={exitCode === 0 ? colors.textMuted : colors.error}>
              {` exit ${exitCode}`}
            </span>
          ) : null}
          {timedOut ? <span fg={colors.error}>{" (timed out)"}</span> : null}{" "}
          {isDone ? (
            cmdFailed ? (
              <span fg={colors.error}>
                {isError && errorDetail ? `✕ ${errorDetail}` : "✕"}
              </span>
            ) : (
              <span fg={colors.success}>{"✓"}</span>
            )
          ) : (
            <span fg={colors.info}>{"…"}</span>
          )}
        </text>

        <box
          width="100%"
          backgroundColor={colors.surface}
          paddingX={2}
          flexDirection="column"
        >
          {command ? (
            <text fg={colors.textBright}>
              <span fg={colors.accent} attributes={TextAttributes.BOLD}>
                {"$ "}
              </span>
              {command}
            </text>
          ) : null}
          {stdout.text ? <text fg={colors.text}>{stdout.text}</text> : null}
          {stdout.hiddenLines > 0 ? (
            <text fg={colors.textMuted} attributes={TextAttributes.DIM}>
              {`… (+${stdout.hiddenLines} more stdout lines)`}
            </text>
          ) : null}
          {stderr.text ? <text fg={colors.error}>{stderr.text}</text> : null}
          {stderr.hiddenLines > 0 ? (
            <text fg={colors.textMuted} attributes={TextAttributes.DIM}>
              {`… (+${stderr.hiddenLines} more stderr lines)`}
            </text>
          ) : null}
          {truncated ? (
            <text fg={colors.textMuted} attributes={TextAttributes.DIM}>
              {"(output truncated)"}
            </text>
          ) : null}
        </box>
      </box>
    );
  }

  // Compact single-line summary for read-only & other tools
  const summary = summarizeToolInput(call.toolName, call.input);
  const resultNote =
    isDone && !isError
      ? summarizeReadOnlyResult(call.toolName, result?.output)
      : "";

  return (
    <text>
      <span fg={colors.accentMuted}>{"› "}</span>
      <span fg={colors.textMuted} attributes={TextAttributes.BOLD}>
        {call.toolName}
      </span>
      {summary ? <span fg={colors.textMuted}>{` ${summary}`}</span> : null}
      {resultNote ? (
        <span fg={colors.textMuted} attributes={TextAttributes.DIM}>
          {` ${resultNote}`}
        </span>
      ) : null}{" "}
      {isDone ? (
        isError ? (
          <span fg={colors.error}>
            {errorDetail ? `✕ ${errorDetail}` : "✕"}
          </span>
        ) : (
          <span fg={colors.success}>{"✓"}</span>
        )
      ) : (
        <span fg={colors.info}>{"…"}</span>
      )}
    </text>
  );
}
