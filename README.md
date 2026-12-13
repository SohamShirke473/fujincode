# FujinCode

A fast, bring-your-own-key (BYOK) terminal AI coding agent built with Bun, AI SDK v7, OpenTUI, and SQLite.

## Install

### macOS & Linux (zero dependencies)

```bash
curl -fsSL https://raw.githubusercontent.com/SohamShirke473/fujincode/main/install.sh | sh
```

### Windows (PowerShell, zero dependencies)

```powershell
irm https://raw.githubusercontent.com/SohamShirke473/fujincode/main/install.ps1 | iex
```

Installs `fujin.exe` (+ `fujincode.exe` alias) to `%LOCALAPPDATA%\Programs\Fujin` and adds it to your user PATH — open a new terminal afterwards. Windows Terminal is recommended. The `bash` tool runs via PowerShell 7 (`pwsh`) if installed, otherwise Windows PowerShell; set `FUJIN_SHELL` to a Git Bash `bash.exe` path to use POSIX shell instead.

### Build & install locally from source

Requires [Bun](https://bun.sh) `>= 1.3.14`.

```bash
git clone https://github.com/SohamShirke473/fujincode.git
cd fujincode
bun install
bun run install:local
```

This compiles a standalone `fujin` binary and installs it to `~/.local/bin/fujin` (with a `fujincode` alias).

## Usage

```bash
fujin                                           # Launch in current directory
fujin ./my-project                              # Launch in target directory
fujin --continue                                # Resume latest session for workspace
fujin --model google/gemini-2.5-pro             # Start with a specific model
fujin --version                                 # Print version
```

Configure an API key via `/settings` inside the app, or set any env var (or `.env`):

```bash
export GEMINI_API_KEY="..."      # or GOOGLE_GENERATIVE_AI_API_KEY
export OPENAI_API_KEY="..."
export ANTHROPIC_API_KEY="..."
export OPENROUTER_API_KEY="..."
```

Windows PowerShell: `$env:GEMINI_API_KEY = "..."` (likewise for the others), or just use `/settings` in the app.

## Features

- **BYOK Providers**: OpenAI, Anthropic, Google Gemini, OpenRouter, and custom OpenAI-compatible endpoints, with live model discovery.
- **Coding Tools**: Workspace-bounded `read_file`, `write_file`, `edit_file` (unified diffs), `search_files`, `bash` (with approval prompts), `web_fetch`, and `web_search`.
- **Modes & Persistence**: `build` / `plan` modes (`Tab`), SQLite session history (`/history`), 13 themes (`/theme`), and streaming markdown/diff/code output.

## Commands

| Command     | Action                                            |
| ----------- | ------------------------------------------------- |
| `/model`    | Switch model (`Ctrl+R` refreshes live models)     |
| `/settings` | Add API keys & custom OpenAI-compatible endpoints |
| `/history`  | Resume past workspace sessions                    |
| `/mode`     | Toggle `build` / `plan` mode (`Tab`)              |
| `/theme`    | Change color theme                                |
| `/new`      | Start a new conversation                          |
| `/help`     | Show all commands & shortcuts                     |
| `/exit`     | Quit                                              |

## Development

```bash
bun run dev            # Watch mode
bun run build          # Bundle CLI
bun run build:bin      # Compile standalone binary -> dist/bin/fujin
bun run install:local  # Build & install to ~/.local/bin/fujin
bun test               # Run tests
bun run verify         # Lint + typecheck
```

Cross-compile for Windows from any OS (fetches the Windows OpenTUI native lib once):

```bash
bun install --os="*" --cpu="*" "@opentui/core@0.9.13" --no-save
bun run scripts/build-bin.ts --target windows-x64    # add --target windows-arm64 for ARM64
```

> The `@opentui/core` version must match `packages/cli`'s dependency. CI (`.github/workflows/ci.yml`) runs the full suite on `windows-latest` and uploads a downloadable `fujin.exe` artifact on every push.
