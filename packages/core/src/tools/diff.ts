const DEFAULT_CONTEXT_LINES = 3;
const MAX_DIFF_CHARS = 12_000;
const MAX_DP_CELLS = 1_500_000;

export interface UnifiedDiffResult {
  readonly diff: string;
  readonly additions: number;
  readonly deletions: number;
  readonly truncated: boolean;
}

type DiffOp =
  | {
      readonly type: "context";
      readonly line: string;
      readonly oldLine: number;
      readonly newLine: number;
    }
  | { readonly type: "remove"; readonly line: string; readonly oldLine: number }
  | { readonly type: "add"; readonly line: string; readonly newLine: number };

export function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  // Drop trailing empty element caused by a standard final newline
  if (lines.at(-1) === "") {
    lines.pop();
  }
  return lines;
}

function computeLineOps(oldLines: string[], newLines: string[]): DiffOp[] {
  const m = oldLines.length;
  const n = newLines.length;

  // Trim common prefix and suffix to keep the DP table small even on large files
  let prefix = 0;
  while (prefix < m && prefix < n && oldLines[prefix] === newLines[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < m - prefix &&
    suffix < n - prefix &&
    oldLines[m - 1 - suffix] === newLines[n - 1 - suffix]
  ) {
    suffix++;
  }

  const midOld = oldLines.slice(prefix, m - suffix);
  const midNew = newLines.slice(prefix, n - suffix);

  const ops: DiffOp[] = [];
  for (let i = 0; i < prefix; i++) {
    ops.push({
      type: "context",
      line: oldLines[i] ?? "",
      oldLine: i + 1,
      newLine: i + 1,
    });
  }

  if (midOld.length === 0) {
    for (let j = 0; j < midNew.length; j++) {
      ops.push({
        type: "add",
        line: midNew[j] ?? "",
        newLine: prefix + j + 1,
      });
    }
  } else if (midNew.length === 0) {
    for (let i = 0; i < midOld.length; i++) {
      ops.push({
        type: "remove",
        line: midOld[i] ?? "",
        oldLine: prefix + i + 1,
      });
    }
  } else if (midOld.length * midNew.length > MAX_DP_CELLS) {
    // Fallback for massive changed regions: emit replace block without O(N*M) memory
    for (let i = 0; i < midOld.length; i++) {
      ops.push({
        type: "remove",
        line: midOld[i] ?? "",
        oldLine: prefix + i + 1,
      });
    }
    for (let j = 0; j < midNew.length; j++) {
      ops.push({
        type: "add",
        line: midNew[j] ?? "",
        newLine: prefix + j + 1,
      });
    }
  } else {
    const rows = midOld.length;
    const cols = midNew.length;
    const stride = cols + 1;
    const dp = new Uint32Array((rows + 1) * stride);

    for (let i = rows - 1; i >= 0; i--) {
      for (let j = cols - 1; j >= 0; j--) {
        if (midOld[i] === midNew[j]) {
          dp[i * stride + j] = (dp[(i + 1) * stride + (j + 1)] ?? 0) + 1;
        } else {
          const down = dp[(i + 1) * stride + j] ?? 0;
          const right = dp[i * stride + (j + 1)] ?? 0;
          dp[i * stride + j] = Math.max(down, right);
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < rows && j < cols) {
      if (midOld[i] === midNew[j]) {
        ops.push({
          type: "context",
          line: midOld[i] ?? "",
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1,
        });
        i++;
        j++;
      } else if (
        (dp[(i + 1) * stride + j] ?? 0) >= (dp[i * stride + (j + 1)] ?? 0)
      ) {
        ops.push({
          type: "remove",
          line: midOld[i] ?? "",
          oldLine: prefix + i + 1,
        });
        i++;
      } else {
        ops.push({
          type: "add",
          line: midNew[j] ?? "",
          newLine: prefix + j + 1,
        });
        j++;
      }
    }

    while (i < rows) {
      ops.push({
        type: "remove",
        line: midOld[i] ?? "",
        oldLine: prefix + i + 1,
      });
      i++;
    }
    while (j < cols) {
      ops.push({
        type: "add",
        line: midNew[j] ?? "",
        newLine: prefix + j + 1,
      });
      j++;
    }
  }

  for (let k = 0; k < suffix; k++) {
    const oldIdx = m - suffix + k;
    const newIdx = n - suffix + k;
    ops.push({
      type: "context",
      line: oldLines[oldIdx] ?? "",
      oldLine: oldIdx + 1,
      newLine: newIdx + 1,
    });
  }

  return ops;
}

/**
 * Generates a standard unified diff patch between `before` and `after`,
 * along with line addition/deletion counts.
 */
export function createUnifiedDiff(
  filePath: string,
  before: string,
  after: string,
  contextLines = DEFAULT_CONTEXT_LINES,
): UnifiedDiffResult {
  const oldLines = splitLines(before);
  const newLines = splitLines(after);
  const ops = computeLineOps(oldLines, newLines);

  let additions = 0;
  let deletions = 0;
  const changedIndices: number[] = [];

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (!op || op.type === "context") continue;
    changedIndices.push(i);
    if (op.type === "add") additions++;
    else deletions++;
  }

  if (changedIndices.length === 0) {
    return { diff: "", additions: 0, deletions: 0, truncated: false };
  }

  // Group nearby changed ops into unified hunks
  const effectiveContext = Math.max(0, Math.floor(contextLines));
  const ranges: Array<{ start: number; end: number }> = [];
  for (const idx of changedIndices) {
    const start = Math.max(0, idx - effectiveContext);
    const end = Math.min(ops.length - 1, idx + effectiveContext);
    const prev = ranges.at(-1);
    if (prev && start <= prev.end + 1) {
      prev.end = Math.max(prev.end, end);
    } else {
      ranges.push({ start, end });
    }
  }

  const normalizedPath = filePath.replaceAll("\\", "/");
  const lines: string[] = [
    `--- a/${normalizedPath}`,
    `+++ b/${normalizedPath}`,
  ];

  let cursor = 0;
  let oldLineBefore = 0;
  let newLineBefore = 0;

  for (const range of ranges) {
    while (cursor < range.start) {
      const op = ops[cursor];
      if (op) {
        if (op.type === "context" || op.type === "remove") oldLineBefore++;
        if (op.type === "context" || op.type === "add") newLineBefore++;
      }
      cursor++;
    }

    const slice = ops.slice(range.start, range.end + 1);
    let oldCount = 0;
    let newCount = 0;
    let oldStart: number | undefined;
    let newStart: number | undefined;

    for (const op of slice) {
      if (op.type === "context") {
        oldStart ??= op.oldLine;
        newStart ??= op.newLine;
        oldCount++;
        newCount++;
      } else if (op.type === "remove") {
        oldStart ??= op.oldLine;
        oldCount++;
      } else {
        newStart ??= op.newLine;
        newCount++;
      }
    }

    const effectiveOldStart = oldCount === 0 ? oldLineBefore : (oldStart ?? 1);
    const effectiveNewStart = newCount === 0 ? newLineBefore : (newStart ?? 1);

    lines.push(
      `@@ -${Math.max(0, effectiveOldStart)},${oldCount} +${Math.max(0, effectiveNewStart)},${newCount} @@`,
    );

    for (const op of slice) {
      if (op.type === "context") lines.push(` ${op.line}`);
      else if (op.type === "remove") lines.push(`-${op.line}`);
      else lines.push(`+${op.line}`);
    }

    oldLineBefore += oldCount;
    newLineBefore += newCount;
    cursor = range.end + 1;
  }

  const fullDiff = `${lines.join("\n")}\n`;
  if (fullDiff.length <= MAX_DIFF_CHARS) {
    return { diff: fullDiff, additions, deletions, truncated: false };
  }

  const cutoff = fullDiff.lastIndexOf("\n", MAX_DIFF_CHARS);
  const sliced =
    cutoff > 0
      ? fullDiff.slice(0, cutoff + 1)
      : fullDiff.slice(0, MAX_DIFF_CHARS);
  return { diff: sliced, additions, deletions, truncated: true };
}
