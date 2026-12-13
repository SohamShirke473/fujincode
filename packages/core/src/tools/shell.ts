export type ShellKind = "sh" | "powershell";

export interface ShellInvocation {
  readonly argv: readonly string[];
  readonly shellName: string;
  readonly kind: ShellKind;
}

export interface ResolveShellOptions {
  readonly platform?: string;
  readonly env?: Record<string, string | undefined>;
  /** Overrides the `FUJIN_SHELL` env var (sh-style `-c` invocation). */
  readonly shell?: string;
  /** Resolves an executable name to a path, if available. Injectable for tests. */
  readonly which?: (name: string) => string | null;
}

function defaultWhich(name: string): string | null {
  const which = (
    globalThis as { Bun?: { which?: (n: string) => string | null } }
  ).Bun?.which;
  return typeof which === "function" ? which(name) : null;
}

/**
 * Resolves how to run a shell command string on this platform.
 *
 * - `FUJIN_SHELL` (or `options.shell`): sh-style executables (`sh`, `bash`,
 *   Git Bash) invoked as `[shell, "-c", command]`.
 * - Windows: PowerShell 7 (`pwsh`) when present, otherwise the inbox
 *   `powershell.exe`, invoked with `-NoProfile -NonInteractive -Command`.
 * - Everywhere else: `sh -c`.
 */
export function resolveShellInvocation(
  command: string,
  options: ResolveShellOptions = {},
): ShellInvocation {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const configured = options.shell ?? env.FUJIN_SHELL;

  if (configured?.trim()) {
    const shellPath = configured.trim();
    const shellName = shellPath.split(/[\\/]/).pop() ?? shellPath;
    return { argv: [shellPath, "-c", command], shellName, kind: "sh" };
  }

  if (platform === "win32") {
    const which = options.which ?? defaultWhich;
    const pwsh = which("pwsh");
    if (pwsh) {
      return {
        argv: [pwsh, "-NoProfile", "-NonInteractive", "-Command", command],
        shellName: "pwsh",
        kind: "powershell",
      };
    }
    return {
      argv: [
        "powershell.exe",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        command,
      ],
      shellName: "powershell",
      kind: "powershell",
    };
  }

  return { argv: ["sh", "-c", command], shellName: "sh", kind: "sh" };
}

/** One-line shell description for system prompts / tool descriptions. */
export function describeShell(
  options: Omit<ResolveShellOptions, "shell"> & {
    readonly shell?: string;
  } = {},
): string {
  const invocation = resolveShellInvocation("", options);
  if (invocation.kind === "powershell") {
    return "Windows PowerShell (run via `powershell -Command`; chain commands with `;`, use cmdlets like Get-ChildItem/Get-Content/Select-String, `$env:VAR` for environment variables, and backslash paths)";
  }
  return "POSIX shell (run via `sh -c`; use `&&`/`;` to chain, `$VAR` for environment variables, and forward-slash paths)";
}
