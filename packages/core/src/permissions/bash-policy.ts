export type BashPermissionMode = "ask" | "allow-safe" | "allow-all";

export type BashPermissionDecision =
  | { readonly type: "approved"; readonly reason?: string }
  | { readonly type: "denied"; readonly reason: string }
  | { readonly type: "user-approval"; readonly reason?: string };

export interface BashPermissionPolicyOptions {
  readonly mode?: BashPermissionMode;
  readonly allowPrefixes?: readonly string[];
  readonly denyPatterns?: readonly RegExp[];
}

export interface BashPermissionPolicy {
  readonly mode: BashPermissionMode;
  evaluate(command: string): BashPermissionDecision;
  allowForSession(commandOrPrefix: string): void;
  denyForSession(commandOrPrefix: string): void;
  clearSessionRules(): void;
}

const DESTRUCTIVE_PATTERNS: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly reason: string;
}> = [
  {
    pattern:
      /\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r)\s+(\/|~|\$HOME)(\s|$|\*)/,
    reason:
      "Blocked destructive recursive delete targeting root or home directory",
  },
  {
    pattern: /\bmkfs(\.[a-z0-9]+)?\b/,
    reason: "Blocked filesystem formatting command (mkfs)",
  },
  {
    pattern: /\bdd\b[^\n]*\bof=\/dev\//,
    reason: "Blocked raw device write (dd to /dev/*)",
  },
  {
    pattern: /:\(\)\s*\{\s*:\|:&\s*\}\s*;?\s*:/,
    reason: "Blocked fork bomb pattern",
  },
  {
    pattern: /\b(shutdown|reboot|poweroff|halt)\b/,
    reason: "Blocked system power control command",
  },
  {
    pattern: /\bchmod\s+(-[a-zA-Z]*R[a-zA-Z]*\s+)?777\s+\/(\s|$)/,
    reason: "Blocked recursive chmod 777 on root directory",
  },
];

const SAFE_READONLY_PREFIXES = [
  "ls",
  "pwd",
  "cat",
  "head",
  "tail",
  "wc",
  "which",
  "echo",
  "git status",
  "git diff",
  "git log",
  "git branch",
  "bun test",
  "bun run typecheck",
  "bun run verify",
] as const;

// Rejects chaining, pipes, command substitution, and redirection from matching prefix allowlists
const SHELL_OPERATOR_PATTERN = /(?:&&|\|\||[;|`\n<>]|\$\()/;

function normalizeCommand(command: string): string {
  return command.trim().replace(/\s+/g, " ");
}

function matchesPrefix(command: string, prefix: string): boolean {
  const normalizedPrefix = normalizeCommand(prefix);
  if (!normalizedPrefix) return false;
  return (
    command === normalizedPrefix || command.startsWith(`${normalizedPrefix} `)
  );
}

export function hasShellOperators(command: string): boolean {
  return SHELL_OPERATOR_PATTERN.test(command);
}

/**
 * Creates a bash command permission policy compatible with AI SDK v7 `toolApproval`.
 * Destructive commands are always denied. Shell chaining/redirection cannot bypass prefix allowlists.
 */
export function createBashPermissionPolicy(
  options: BashPermissionPolicyOptions = {},
): BashPermissionPolicy {
  const mode: BashPermissionMode = options.mode ?? "ask";
  const staticAllowPrefixes = (options.allowPrefixes ?? [])
    .map(normalizeCommand)
    .filter(Boolean);
  const customDenyPatterns = options.denyPatterns ?? [];

  const sessionAllowed = new Set<string>();
  const sessionDenied = new Set<string>();

  return {
    mode,

    evaluate(rawCommand: string): BashPermissionDecision {
      const command = normalizeCommand(rawCommand);
      if (!command) {
        return { type: "denied", reason: "Command cannot be empty" };
      }

      for (const rule of DESTRUCTIVE_PATTERNS) {
        if (rule.pattern.test(command)) {
          return { type: "denied", reason: rule.reason };
        }
      }

      for (const pattern of customDenyPatterns) {
        if (pattern.test(command)) {
          return { type: "denied", reason: "Command blocked by deny policy" };
        }
      }

      for (const denied of sessionDenied) {
        if (matchesPrefix(command, denied)) {
          return {
            type: "denied",
            reason: `Command denied for this session (${denied})`,
          };
        }
      }

      if (sessionAllowed.has(command)) {
        return { type: "approved", reason: "Allowed for this session" };
      }

      const compound = hasShellOperators(rawCommand);
      if (!compound) {
        for (const allowed of sessionAllowed) {
          if (matchesPrefix(command, allowed)) {
            return {
              type: "approved",
              reason: `Allowed for this session (${allowed})`,
            };
          }
        }

        for (const prefix of staticAllowPrefixes) {
          if (matchesPrefix(command, prefix)) {
            return {
              type: "approved",
              reason: `Allowed by policy (${prefix})`,
            };
          }
        }

        if (mode === "allow-safe") {
          for (const safePrefix of SAFE_READONLY_PREFIXES) {
            if (matchesPrefix(command, safePrefix)) {
              return { type: "approved", reason: "Safe read-only command" };
            }
          }
        }
      }

      if (mode === "allow-all") {
        return { type: "approved" };
      }

      return {
        type: "user-approval",
        reason: "Shell command requires user approval",
      };
    },

    allowForSession(commandOrPrefix: string): void {
      const normalized = normalizeCommand(commandOrPrefix);
      if (!normalized) return;
      sessionDenied.delete(normalized);
      sessionAllowed.add(normalized);
    },

    denyForSession(commandOrPrefix: string): void {
      const normalized = normalizeCommand(commandOrPrefix);
      if (!normalized) return;
      sessionAllowed.delete(normalized);
      sessionDenied.add(normalized);
    },

    clearSessionRules(): void {
      sessionAllowed.clear();
      sessionDenied.clear();
    },
  };
}
