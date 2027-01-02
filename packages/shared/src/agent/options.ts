import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { getMcpToolSettings } from '../mcp-config/tool-settings.ts';
import { getRuntimeManagedSettings } from '../managed-settings/runtime.ts';
import { join } from "path";
import { homedir } from "os";
import { existsSync, readFileSync, writeFileSync, unlinkSync, readdirSync } from "fs";
import { debug } from "../utils/debug";
import { getProxyEnvVars } from "../config/proxy-env.ts";
import { getExtraCommandEnv } from "./extra-env.ts";
import { SECRET_ENV_NAMES_ENV } from "./secret-output.ts";
import { withoutDeniedEnv } from "../sandbox/command-env.ts";
import { SANDBOX_BASH_ENV_ENV } from "../sandbox/settings.ts";
import { SANDBOX_SYSTEMS_ENV, systemsFiles } from "../sandbox/systems.ts";
import { MANAGED_ANTHROPIC_AUTH_ENV_KEYS } from "../config/llm-connections.ts";
import { CLAUDE_AUTH_ENV_KEYS } from "./connection-env-keys.ts";
import { getGitBashPath } from "../config/storage.ts";
import { DISABLE_FILE_MENTIONS_ENV, withoutOwnFiles } from "./claude-agent/own-files.ts";
import { withoutOwnPlugins } from "./claude-agent/own-plugins.ts";
import { keepsRecords } from "./claude-agent/own-records.ts";
import { assertNoClaudeProviderCredential, directToKeyProxy, upstreamOfKeyProxyUrl } from "./key-broker.ts";

declare const NEXGILE_AGENT_CLI_VERSION: string | undefined;

let customPathToClaudeCodeExecutable: string | null = null;
let claudeConfigChecked = false;

// UTF-8 BOM character — Windows editors/processes sometimes prepend this to files.
// JSON parsers reject BOM, but the file content after BOM may be valid JSON.
const UTF8_BOM = '\uFEFF';

/**
 * Ensure ~/.claude.json exists and contains valid, BOM-free JSON before
 * the SDK subprocess starts.
 *
 * Background: The SDK's Claude Code executable reads this file on startup. If it's missing
 * (with a .backup file present), empty, BOM-prefixed, or contains invalid JSON,
 * the executable writes plain-text error/recovery messages to process.stdout.
 * The SDK transport expects only JSON on stdout, so any plain text causes:
 *   "CLI output was not valid JSON"
 *
 * Known causes of corruption (from claude-code GitHub issues):
 *   - UTF-8 BOM encoding on Windows (#14442) — editors/auth writes add BOM prefix
 *   - Empty file from crash during write (#2593) — CLI truncates before writing
 *   - Race condition with concurrent sessions (#18998) — no file locking
 *   - Missing file with stale .backup — CLI writes recovery instructions to stdout
 *
 * This runs once per process lifetime (not on every message), unless
 * resetClaudeConfigCheck() is called to force a re-check after error recovery.
 */
function ensureClaudeConfig(): void {
    if (claudeConfigChecked) return;
    claudeConfigChecked = true;

    const configPath = join(homedir(), '.claude.json');

    // Clean up stale .backup file — if present and .claude.json is missing,
    // the Claude Code executable writes "A backup file exists at..." to stdout, crashing the SDK.
    // We remove it so the executable sees a clean "missing file" state (which it handles silently).
    const backupPath = `${configPath}.backup`;
    if (existsSync(backupPath)) {
        try {
            unlinkSync(backupPath);
            debug('[options] Removed stale ~/.claude.json.backup');
        } catch (err) {
            debug(`[options] Failed to remove ~/.claude.json.backup: ${err}`);
        }
    }

    // Clean up .corrupted.* files — these accumulate on Windows and signal
    // to Claude Code that a previous corruption was detected, altering its stdout output.
    try {
        const homeDir = homedir();
        const files = readdirSync(homeDir);
        for (const file of files) {
            if (file.startsWith('.claude.json.corrupted.')) {
                try {
                    unlinkSync(join(homeDir, file));
                    debug(`[options] Removed stale ${file}`);
                } catch { /* best effort */ }
            }
        }
    } catch {
        // If we can't read homedir, we'll still try the main repair below
    }

    // If file doesn't exist, create it with minimal valid JSON.
    // The CLI handles truly missing files (no backup) silently, but creating
    // the file is safer — it prevents any future backup-related stdout pollution.
    if (!existsSync(configPath)) {
        debug('[options] ~/.claude.json missing, creating with {}');
        writeConfigSafe(configPath, '{}');
        return;
    }

    // File exists — read and validate
    try {
        const raw = readFileSync(configPath, 'utf-8');

        // Strip UTF-8 BOM if present (common on Windows — see claude-code#14442).
        // The BOM is valid UTF-8 but invalid as a JSON start character, so the CLI
        // rejects the file and writes an error to stdout.
        const content = raw.startsWith(UTF8_BOM) ? raw.slice(1) : raw;
        const hasBom = raw !== content;

        if (content.trim().length === 0) {
            // Empty file (or BOM-only) — write minimal valid JSON
            debug(`[options] ~/.claude.json is empty${hasBom ? ' (had BOM)' : ''}, resetting to {}`);
            writeConfigSafe(configPath, '{}');
            return;
        }

        // Try to parse the (BOM-stripped) content
        JSON.parse(content);

        if (hasBom) {
            // Valid JSON but had BOM prefix — rewrite without BOM to prevent
            // the CLI from rejecting it. Preserves all existing config data.
            debug('[options] ~/.claude.json had UTF-8 BOM, rewriting without BOM');
            writeConfigSafe(configPath, content);
        }
        // else: valid JSON, no BOM — nothing to do
    } catch {
        // File exists but contains invalid JSON — reset to minimal valid state.
        // This loses user's CLI config but prevents the subprocess crash.
        debug('[options] ~/.claude.json is corrupted, resetting to {}');
        writeConfigSafe(configPath, '{}');
    }
}

/**
 * Write content to a config file with retry logic for Windows.
 * On Windows, files can be temporarily locked by antivirus scanners,
 * Windows Search indexer, or other processes — retry once after a brief delay.
 */
function writeConfigSafe(configPath: string, content: string): void {
    try {
        writeFileSync(configPath, content, 'utf-8');
    } catch (err: unknown) {
        const code = (err as NodeJS.ErrnoException)?.code;
        // EBUSY = file in use, EPERM = permission denied (often transient on Windows)
        if (process.platform === 'win32' && (code === 'EBUSY' || code === 'EPERM')) {
            debug(`[options] Write failed with ${code}, retrying after 100ms...`);
            // Synchronous sleep — acceptable here since this runs once at startup
            const start = Date.now();
            while (Date.now() - start < 100) { /* busy wait */ }
            try {
                writeFileSync(configPath, content, 'utf-8');
                debug('[options] Retry succeeded');
            } catch (retryErr) {
                debug(`[options] Retry also failed: ${retryErr}`);
            }
        } else {
            debug(`[options] Failed to write ~/.claude.json: ${err}`);
        }
    }
}

/**
 * Reset the once-per-process guard so ensureClaudeConfig() runs again.
 * Called from the error handler when a config corruption crash is detected
 * at runtime — allows auto-repair before retrying the session.
 */
export function resetClaudeConfigCheck(): void {
    claudeConfigChecked = false;
}

/**
 * Override the path to the Claude Code executable.
 *
 * Since SDK 0.2.113 this is the **native** `claude` binary shipped via the
 * platform-specific optional dependency (`@anthropic-ai/claude-agent-sdk-{platform}-{arch}`),
 * not a JS file. Override is only needed when the SDK can't auto-discover the
 * binary — typically packaged Electron builds where module resolution from
 * `sdk.mjs` doesn't find the per-platform package.
 */
export function setPathToClaudeCodeExecutable(path: string) {
    customPathToClaudeCodeExecutable = path;
}

/**
 * Read the currently-configured custom path (set via setPathToClaudeCodeExecutable).
 *
 * Returns `undefined` (not `null`) so callers can pass it directly into SDK option
 * fields typed `string | undefined`. The CLI/dev-runtime path that doesn't go
 * through the custom setter is captured at SDK options-build time in claude-agent.ts.
 */
export function getPathToClaudeCodeExecutable(): string | undefined {
    return customPathToClaudeCodeExecutable ?? undefined;
}

/** Env vars that carry Claude credentials or API routing (defined in `connection-env-keys.ts`, which the browser can import too). */
export { CLAUDE_AUTH_ENV_KEYS };

/** Every variable a Claude connection may give the CLI (RUN-16: kept for the CLI, denied to its commands). */
export const CLI_CONNECTION_ENV_KEYS: ReadonlySet<string> = new Set<string>([...CLAUDE_AUTH_ENV_KEYS, ...MANAGED_ANTHROPIC_AUTH_ENV_KEYS]);

/**
 * Get default SDK options for spawning the Claude Code subprocess.
 *
 * @param envOverrides - Per-session environment variable overrides.
 *   These are spread AFTER process.env so they take precedence.
 *   Used to pass per-session config like ANTHROPIC_BASE_URL that would
 *   otherwise be clobbered by concurrent sessions mutating process.env.
 * @param connectionEnv - The session's own connection variables (`resolveAuthEnvVars`). When
 *   given, they replace every {@link CLAUDE_AUTH_ENV_KEYS} variable, so the CLI never starts
 *   with another session's credentials or endpoint left in process.env, or the shell's.
 */
export function buildClaudeSubprocessEnv(
    envOverrides?: Record<string, string>,
    connectionEnv?: Record<string, string>,
): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {
        // In the cloud (RUN-16) without the runner's own variables; the connection's stay for the CLI, and the
        // SDK sandbox keeps them from its Bash commands (claude-sdk.ts). As is on the desktop.
        ...withoutDeniedEnv(process.env, name => CLI_CONNECTION_ENV_KEYS.has(name)),
        ...getProxyEnvVars(),
        // The cloud runner's workspace secrets (RUN-04); empty on the desktop
        ...getExtraCommandEnv(),
        ...envOverrides,
        // Propagate debug mode from argv flag OR existing env var
        NEXGILE_DEBUG: (process.argv.includes('--debug') || process.env.NEXGILE_DEBUG === '1') ? '1' : '0',
    };
    // For this process, which masks the secrets in the tools' answers (`maskSecretsInToolOutput`)
    delete env[SECRET_ENV_NAMES_ENV];
    // The cloud runner's start file of a command's bash (PATH of the tools in the home folder, Java's proxy). The CLI
    // reads it before each command of its Bash tool, inside the sandbox; BASH_ENV would reach what it starts outside too.
    const commandsFile = process.env[SANDBOX_BASH_ENV_ENV];
    if (commandsFile && env.CLAUDE_ENV_FILE === undefined) env.CLAUDE_ENV_FILE = commandsFile;
    // The CLI makes its commands' sandbox itself, with the first `bwrap` on its PATH. In the cloud ours comes first: it
    // adds the systems of the company's network while there are any (MCH-12, sandbox/systems.ts)
    const systemsFolder = process.env[SANDBOX_SYSTEMS_ENV];
    if (systemsFolder) env.PATH = `${systemsFiles(systemsFolder).bin}:${env.PATH ?? ''}`;
    if (connectionEnv) {
        for (const key of CLAUDE_AUTH_ENV_KEYS) delete env[key];
        Object.assign(env, connectionEnv);
    }

    // SDK 0.3.268 (Claude Code 2.1.268) stopped offering the task-tracking tools
    // (TodoWrite and the Task* family) by default on Opus ≤4.7, Sonnet ≤4.6 and
    // Haiku 4.5. Craft renders TodoWrite in the transcript regardless of model, so
    // keep the tools available everywhere. No-op on models that still get them.
    if (env.CLAUDE_CODE_ENABLE_TODO_TOOLS === undefined) {
        env.CLAUDE_CODE_ENABLE_TODO_TOOLS = '1';
    }
    // and as TodoWrite: the list in the chat and the plan on a thread's card are made of it, and the Task* family, which the
    // program offers in its place since then, showed neither
    env.CLAUDE_CODE_ENABLE_TASKS ??= '0';

    // How much the program reads back of what a command printed, in characters (the most that it takes). Of a failed command it shows the two ends of this
    // part alone, and no hook can change that: at its usual 30,000 the end of a longer output, where a build says what went wrong, was missing.
    env.BASH_MAX_OUTPUT_LENGTH ??= '150000';

    // Claude Code asks a model for a title with the first message of each chat, as its own request beside the answer. The app
    // makes the title that people see by itself, so that one was paid for and never shown.
    env.CLAUDE_CODE_DISABLE_TERMINAL_TITLE ??= '1';

    // Nobody's variable turns it back on (claude-agent/own-files.ts)
    env[DISABLE_FILE_MENTIONS_ENV] = '1';

    // Claude Code 2.1.304 turned tool search on behind a custom ANTHROPIC_BASE_URL: every MCP tool
    // (the session and source tools) goes behind ToolSearch, and the model loads their schemas through
    // `tool_reference` blocks. A gateway that refuses that costs three refused requests per CLI process
    // before it retries without (measured on 2.1.316); one that passes the fields on without supporting
    // them may never give the model those tools. Keep it off there, as before. An explicit value wins.
    //
    // Load tools when needed (Settings → MCP Servers, MCP-09): Always and Never set it, also behind a
    // third-party endpoint (the user chose it); Auto keeps Claude Code's own choice there and the
    // rule above. Read when the CLI process starts, so a change applies to the next query.
    const toolSearch = getMcpToolSettings().toolSearch;
    if (toolSearch === 'on') {
        env.ENABLE_TOOL_SEARCH = 'true';
    } else if (toolSearch === 'off') {
        env.ENABLE_TOOL_SEARCH = 'false';
    } else if (env.ENABLE_TOOL_SEARCH === undefined && isThirdPartyBaseUrl(env.ANTHROPIC_BASE_URL)) {
        env.ENABLE_TOOL_SEARCH = 'false';
    }

    // When the model's safeguards keep stopping a reply, Claude Code answers it again on a fallback
    // model and keeps the session on it. Behind a third-party endpoint that model is
    // `ANTHROPIC_DEFAULT_OPUS_MODEL` or else `claude-opus-4-8` (Claude Code 2.1.316), whatever the
    // connection's own model is called, and the endpoint may not serve it: every turn after the switch
    // would fail. There the refusal ends the turn with its explanation instead. An explicit value wins.
    // On Microsoft Foundry (COW-03) models are deployment names, so that model is no deployment either.
    if (env.CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK === undefined
        && (isThirdPartyBaseUrl(env.ANTHROPIC_BASE_URL) || env.CLAUDE_CODE_USE_FOUNDRY === '1')) {
        env.CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK = '1';
    }
    // An organization model allow-list (managed settings, issue #79) must hold for that fallback
    // too: it is a model nobody picked, so the refusal ends the turn instead. Always, not only when unset.
    if (getRuntimeManagedSettings().allowedModels) {
        env.CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK = '1';
    }

    // Windows: point the SDK's Bash tool at the user-configured Git Bash if set.
    // The SDK otherwise falls back to a hardcoded Program Files search that misses
    // per-user installs (e.g. AppData\Local\Programs\Git) → "No bash shell found"
    // (#935). Only fill when unset so a live-validated value (startup/CHECK) wins.
    if (process.platform === 'win32' && !env.CLAUDE_CODE_GIT_BASH_PATH) {
        const gitBash = getGitBashPath()?.trim();
        if (gitBash) env.CLAUDE_CODE_GIT_BASH_PATH = gitBash;
    }

    // Bedrock must never be routed through the Claude SDK path.
    // Strip only Claude-specific Bedrock routing vars here; keep generic AWS_*
    // untouched so user shell/tooling behavior inside the subprocess remains intact.
    delete env.CLAUDE_CODE_USE_BEDROCK;
    delete env.AWS_BEARER_TOKEN_BEDROCK;
    delete env.ANTHROPIC_BEDROCK_BASE_URL;

    // The runner's key proxy (RUN-20) is reached directly, never through the runner's HTTP proxy.
    if ([env.ANTHROPIC_BASE_URL, env.ANTHROPIC_VERTEX_BASE_URL, env.ANTHROPIC_FOUNDRY_BASE_URL].some(url => upstreamOfKeyProxyUrl(url) !== null)) {
        Object.assign(env, directToKeyProxy(env));
    }

    // In the cloud runner (RUN-20) no CLI starts with a provider credential: its connection's key
    // is a key proxy token (ClaudeAgent.postInit, the one-off tasks), and anything else fails here.
    assertNoClaudeProviderCredential(env);

    return env;
}

/**
 * A base URL that is not Anthropic's own API (an Anthropic-compatible gateway or local runtime).
 * The runner's key proxy address is judged by the endpoint it stands for (RUN-20).
 */
function isThirdPartyBaseUrl(baseUrl: string | undefined): boolean {
    if (!baseUrl?.trim()) return false;
    try {
        const host = new URL(upstreamOfKeyProxyUrl(baseUrl) ?? baseUrl.trim()).hostname.toLowerCase();
        return host !== 'anthropic.com' && !host.endsWith('.anthropic.com');
    } catch {
        return true;
    }
}

/** Filename of the per-platform native Claude binary inside its npm package. */
function nativeBinaryName(): string {
    return process.platform === 'win32' ? 'claude.exe' : 'claude';
}

/** `workspaceRoot`: where the chat works, whose organisation may say which plugins are used (inside `forChat`). */
export function getDefaultOptions(envOverrides?: Record<string, string>, connectionEnv?: Record<string, string>, workspaceRoot?: string, cwd?: string): Partial<Options> {
    // Repair corrupted ~/.claude.json before the SDK subprocess reads it
    ensureClaudeConfig();

    const env = buildClaudeSubprocessEnv(envOverrides, connectionEnv);
    const ownPlugins = withoutOwnPlugins(workspaceRoot, cwd);
    const ownFiles = withoutOwnFiles(cwd);
    const ruled = { ...ownFiles, ...ownPlugins, settings: { ...keepsRecords(), ...ownFiles.settings, ...ownPlugins.settings } };

    // If custom path is set (e.g., for Electron packaged build), point the SDK at it.
    // This is the native `claude` binary, not a JS file.
    if (customPathToClaudeCodeExecutable) {
        return {
            pathToClaudeCodeExecutable: customPathToClaudeCodeExecutable,
            env,
            ...ruled,
        };
    }

    // Standalone CLI distribution (`scripts/install.sh`) lays the per-version
    // SDK out at ~/.local/share/craft/versions/<version>/claude-agent-sdk/<binary>
    if (typeof NEXGILE_AGENT_CLI_VERSION !== 'undefined' && NEXGILE_AGENT_CLI_VERSION != null) {
        const baseDir = join(homedir(), '.local', 'share', 'craft', 'versions', NEXGILE_AGENT_CLI_VERSION);
        return {
            pathToClaudeCodeExecutable: join(baseDir, 'claude-agent-sdk', nativeBinaryName()),
            env,
            ...ruled,
        };
    }

    // Default: let the SDK auto-discover the native binary via standard
    // node_modules resolution from `sdk.mjs`. The matching platform package
    // (e.g. `@anthropic-ai/claude-agent-sdk-darwin-arm64`) is installed via
    // optionalDependencies.
    return { env, ...ruled };
}

/**
 * Options for tool-less text completions (titles, summaries, `call_llm`,
 * connection and URL validation probes).
 *
 * - `tools: []` drops every built-in tool. Omitting `tools` hands these
 *   one-shot queries the full Claude Code tool set (Bash, Write, Edit, …),
 *   which costs input tokens on every call. `outputFormat` keeps working: the
 *   SDK still registers its `StructuredOutput` tool (verified on 0.3.302). Since
 *   0.3.302 a refused response is an error result with no `structured_output`
 *   (`consumeLlmQueryMessages` reports it as a warning).
 * - `permissionMode: 'default'` pins the mode. Since SDK 0.3.286 an omitted
 *   mode is no longer forced to `'default'`; Claude Code picks the user's
 *   `permissions.defaultMode` from the settings it loads, else `'auto'`.
 * - `persistSession: false`: nobody goes on with a title. Each one left a record
 *   in Claude Code's folder, beside the person's own chats.
 * - `CLAUDE_CODE_MAX_RETRIES`: somebody waits for the words or for what is decided with them. Claude Code asks a provider that is
 *   busy ten times more, which takes three minutes; four times more take about eight seconds, as with our own engine.
 */
export function getTextCompletionOptions(envOverrides?: Record<string, string>, connectionEnv?: Record<string, string>, workspaceRoot?: string): Partial<Options> {
    const options = getDefaultOptions(envOverrides, connectionEnv, workspaceRoot);
    return {
        ...options,
        env: { ...options.env, CLAUDE_CODE_MAX_RETRIES: options.env?.CLAUDE_CODE_MAX_RETRIES ?? '4' },
        tools: [],
        permissionMode: 'default',
        persistSession: false,
    };
}
