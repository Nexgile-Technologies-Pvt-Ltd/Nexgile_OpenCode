# nexgile-test-client: the test client (internal test tool)

> **Internal only.** The program for the terminal that people install is `nexgile`
> ([its guide](terminal/README.md)). This test client and the headless
> server it talks to (`packages/server`) are private packages kept for
> developer testing (`--validate-server`). They are not part of any release.

Client for the internal headless server, for tests. Connects over WebSocket (`ws://` or `wss://`) to a running headless server.

## Prerequisites

- [Bun](https://bun.sh/) runtime installed
- For `run` and `--validate-server`: an API key via `--api-key`, `$LLM_API_KEY`, or a provider-specific env var (e.g., `$ANTHROPIC_API_KEY`)
- For all other commands: a running Nexgile Code headless server (`bun run server:dev`) with URL and token

## Installation

```bash
# Clone the repository
git clone https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode.git
cd Nexgile_OpenCode

# Install dependencies
bun install

# Run directly from the repository
bun run apps/test-client/src/index.ts <command>
```

Nothing installs a `nexgile-test-client` command (the package is private and has no `bin`). In this guide
`nexgile-test-client` stands for `bun run apps/test-client/src/index.ts`. To type it as a command, add an alias:

```bash
# bash / zsh, from the repository root
alias nexgile-test-client="bun run $PWD/apps/test-client/src/index.ts"
```

```powershell
# PowerShell, from the repository root
$client = "$PWD\apps\test-client\src\index.ts"; function nexgile-test-client { bun run $client @args }
```

### Quick Start

The fastest way to try it out — no server setup needed:

```bash
# Self-contained run (spawns a server automatically)
ANTHROPIC_API_KEY=sk-... bun run apps/test-client/src/index.ts run "Hello, world!"
```

## Connection Options

| Flag | Env var | Default | Description |
|------|---------|---------|-------------|
| `--url <ws[s]://...>` | `NEXGILE_SERVER_URL` | — | Server WebSocket URL |
| `--token <secret>` | `NEXGILE_SERVER_TOKEN` | — | Authentication token |
| `--workspace <id>` | — | auto-detect | Workspace ID |
| `--timeout <ms>` | — | `10000` | Request timeout |
| `--tls-ca <path>` | `NEXGILE_TLS_CA` | — | Custom CA cert for self-signed TLS |
| `--json` | — | `false` | Raw JSON output for scripting |
| `--send-timeout <ms>` | — | `300000` | Timeout for `send` command (5 min) |

Flags take precedence over environment variables. If `--workspace` is omitted, the CLI auto-detects the first available workspace.

## Commands

### Info & Health

```bash
nexgile-test-client ping              # Verify connectivity (clientId + latency)
nexgile-test-client health            # Check credential store health
nexgile-test-client versions          # Show server runtime versions
```

### Resource Listing

```bash
nexgile-test-client workspaces        # List all workspaces
nexgile-test-client sessions          # List sessions in workspace
nexgile-test-client connections       # List LLM connections
nexgile-test-client sources           # List configured sources
```

### Session Operations

```bash
nexgile-test-client session create [--name <n>] [--mode <m>]  # Create session
nexgile-test-client session messages <id>                       # Print message history
nexgile-test-client session delete <id>                         # Delete session
nexgile-test-client cancel <id>                                 # Cancel processing
```

### Send Message (Streaming)

```bash
# Send a message and stream the AI response in real time
nexgile-test-client send <session-id> <message>

# Pipe text from stdin
echo "Summarize this file" | nexgile-test-client send <session-id>

# Read from stdin explicitly
cat document.txt | nexgile-test-client send <session-id> --stdin
```

The `send` command subscribes to session events and streams them to stdout. The server pushes a session's events only to clients bound to its workspace, so without `--workspace` `send` binds the workspace the session belongs to (not the first one):
- `text_delta` — text streamed inline
- `tool_start` — `[tool: name]` marker
- `tool_result` — tool output (truncated to 200 chars)
- `error` — printed to stderr, exit code 1
- `complete` — exit code 0
- `interrupted` — exit code 130

### Power User

```bash
# Raw RPC call — send any channel with JSON args
nexgile-test-client invoke <channel> [json-args...]

# Subscribe to push events (Ctrl+C to stop)
nexgile-test-client listen <channel>
```

Examples:
```bash
nexgile-test-client invoke system:homeDir
nexgile-test-client invoke sessions:get '"workspace-123"'
nexgile-test-client listen session:event
```

### Run (Self-Contained)

```bash
nexgile-test-client run <prompt>
nexgile-test-client run --workspace-dir ./project --source github "List open PRs"
```

The `run` command is fully self-contained — it spawns a headless server, creates a session, sends the prompt, streams the response, and exits. No separate server setup needed. An API key is resolved from `--api-key`, `$LLM_API_KEY`, or a provider-specific env var (e.g., `$ANTHROPIC_API_KEY`, `$OPENAI_API_KEY`).

| Flag | Default | Description |
|------|---------|-------------|
| `--workspace-dir <path>` | — | Register a workspace directory before running |
| `--source <slug>` | — | Enable a source (repeatable) |
| `--output-format <fmt>` | `text` | Output format: `text` or `stream-json` |
| `--mode <mode>` | `allow-all` | Permission mode for the session |
| `--no-cleanup` | `false` | Skip session deletion on exit |
| `--server-entry <path>` | — | Custom server entry point |

**LLM Configuration:**

| Flag | Env Fallback | Default | Description |
|------|-------------|---------|-------------|
| `--provider <name>` | `LLM_PROVIDER` | `anthropic` | Provider: `anthropic`, `openai`, `google`, `openrouter`, `groq`, `mistral`, `xai`, etc. |
| `--model <id>` | `LLM_MODEL` | (provider default) | Model ID (e.g., `claude-sonnet-5-6`, `gpt-6.2-sol`, `gemini-helium`) |
| `--api-key <key>` | `LLM_API_KEY` | (provider env) | API key — also checks provider-specific vars like `$OPENAI_API_KEY` |
| `--base-url <url>` | `LLM_BASE_URL` | — | Custom endpoint for proxies, OpenRouter, or self-hosted models |

```bash
# Multi-provider examples
nexgile-test-client run --provider openai --model gpt-6.2-sol "Summarize this repo"
GOOGLE_API_KEY=... nexgile-test-client run --provider google --model gemini-helium "Hello"
nexgile-test-client run --provider anthropic --base-url https://openrouter.ai/api/v1 --api-key $OR_KEY "Hello"
```

Prompt can also be piped via stdin:
```bash
echo "Summarize this file" | nexgile-test-client run
cat error.log | nexgile-test-client run "What's causing these errors?"
```

### Validate Server

```bash
# Against a running server
nexgile-test-client --validate-server --url ws://127.0.0.1:9100 --token <token>

# Self-contained (auto-spawns a server)
nexgile-test-client --validate-server
```

When no `--url` is provided, `--validate-server` automatically spawns a local headless server (same as the `run` command), runs the validation, and shuts it down.

Runs a 21-step integration test covering the full server lifecycle including source and skill creation:

1. Connect + handshake
2. `credentials:healthCheck`
3. `system:versions`
4. `system:homeDir`
5. `workspaces:get`
6. `sessions:get`
7. `LLM_Connection:list`
8. `sources:get`
9. `sessions:create` (temporary `__cli-validate-*` session)
10. `sessions:getMessages`
11. Send message + stream (text response)
12. Send message + tool use (Bash tool)
13. `sources:create` (temporary Cat Facts API source)
14. Send + source mention (uses the created source)
15. Send + skill create (writes SKILL.md via Bash)
16. `skills:get` (verify skill appears)
17. Send + skill mention (invokes the created skill)
18. `skills:delete` (cleanup)
19. `sources:delete` (cleanup)
20. `sessions:delete` (cleanup)
21. Disconnect

**Note:** This test mutates workspace state — it creates and deletes a temporary session, source, and skill. All resources are cleaned up on completion. Continues on failure and reports a summary. Use `--json` for machine-readable output.

## Scripting Patterns

```bash
# Get workspace IDs
WORKSPACES=$(nexgile-test-client --json workspaces | jq -r '.[].id')

# Count sessions per workspace
for ws in $WORKSPACES; do
  COUNT=$(nexgile-test-client --json --workspace "$ws" sessions | jq length)
  echo "$ws: $COUNT sessions"
done

# Create a session and capture its ID
SESSION_ID=$(nexgile-test-client --json session create --name "CI Run" | jq -r '.id')

# Send a message and wait for completion
nexgile-test-client send "$SESSION_ID" "Run the test suite and report results"

# Clean up
nexgile-test-client session delete "$SESSION_ID"
```

## TLS / wss://

For remote servers with TLS:

```bash
# Trusted certificate (Let's Encrypt, etc.)
nexgile-test-client --url wss://server.example.com:9100 ping

# Self-signed certificate
nexgile-test-client --url wss://server.example.com:9100 --tls-ca /path/to/ca.pem ping
```

The `--tls-ca` flag sets `NODE_EXTRA_CA_CERTS` before connecting. You can also set `NEXGILE_TLS_CA` in your environment.

## Troubleshooting

| Symptom | Cause | Fix |
|---------|-------|-----|
| `Connection timeout` | Server not running or unreachable | Check server is started, verify URL |
| `AUTH_FAILED` | Wrong token | Check `NEXGILE_SERVER_TOKEN` matches server |
| `PROTOCOL_VERSION_UNSUPPORTED` | Version mismatch | Update CLI and server to same version |
| `WebSocket connection error` | Network issue or TLS problem | For self-signed certs, use `--tls-ca` |
| `No workspace available` | Workspace not yet created | Create one via desktop app or API |
