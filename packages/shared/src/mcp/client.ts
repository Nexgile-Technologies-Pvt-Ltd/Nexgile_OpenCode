/**
 * MCP client using official @modelcontextprotocol/sdk
 * Supports both HTTP and stdio transports for remote and local MCP servers
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { getRuntimeManagedSettings } from '../managed-settings/runtime.ts';
import { mcpServerNotAllowedMessage, type McpServerIdentity } from '../managed-settings/match.ts';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { commandOnPath } from '@nexgile/session-tools-core/program-on-path';
import { wrapChildCommand } from '../utils/child-command-wrapper.ts';
import { withoutDeniedEnv } from '../sandbox/command-env.ts';
import { getCommandLauncher } from '../sandbox/command-launcher.ts';
import { isSandboxForced } from '../sandbox/settings.ts';
import { launchStdioServer } from './stdio-launch.ts';
import { getExtraCommandEnv } from '../agent/extra-env.ts';
import type { RequestOptions } from '@modelcontextprotocol/sdk/shared/protocol.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { DEFAULT_REQUEST_TIMEOUT_MSEC } from '@modelcontextprotocol/sdk/shared/protocol.js';
import { ElicitRequestSchema, ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { elicitationRequestOf, type ElicitationAnswer, type ElicitationRequest } from './elicitation.ts';
import { appendOutputLog, createLineSplitter } from '../output-logs/store.ts';
import { redactSecretsInText } from '../utils/redaction.ts';
import type {
  GetPromptResult,
  ListPromptsResult,
  ListResourcesResult,
  ListResourceTemplatesResult,
  ReadResourceResult,
  ServerCapabilities,
  Tool,
} from '@modelcontextprotocol/sdk/types.js';

/**
 * HTTP transport config for remote MCP servers
 */
export interface HttpMcpClientConfig {
  transport: 'http';
  url: string;
  headers?: Record<string, string>;
  /** The fetch the transport uses (HND-03 reads each answer's status and Retry-After through it). */
  fetch?: typeof fetch;
}

/**
 * Stdio transport config for local MCP servers (spawns subprocess)
 */
export interface StdioMcpClientConfig {
  transport: 'stdio';
  command: string;
  args?: string[];
  env?: Record<string, string>;
  /** Where the server runs: the folder whose mcp.json declares it, so its relative paths are found. */
  cwd?: string;
}

/**
 * Unified config supporting both transport types
 */
export type McpClientConfig = HttpMcpClientConfig | StdioMcpClientConfig;

/**
 * Sensitive environment variables that should NOT be passed to MCP subprocesses.
 * These could contain API keys, tokens, or credentials that MCP servers don't need
 * and shouldn't have access to.
 * NOTE: This list is duplicated in packages/session-tools-core/src/handlers/transform-data.ts (BLOCKED_ENV_VARS).
 * If you add a new entry here, update it there too.
 */
const BLOCKED_ENV_VARS = [
  // Craft Agent auth (set by the app itself)
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_TOKEN',

  // AWS credentials
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',

  // Common API keys/tokens
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'OPENAI_API_KEY',
  'GOOGLE_API_KEY',
  'STRIPE_SECRET_KEY',
  'NPM_TOKEN',
];

/**
 * The environment of a stdio MCP server: this process's, without the credentials above and (in the cloud, RUN-16)
 * without what the runner's command env rule denies (`NEXGILE_RUNNER_*`, AI connection credentials), plus the
 * workspace's secrets (RUN-04, empty on the desktop), then the variables the source's own configuration names.
 */
export function stdioServerEnv(configEnv: Record<string, string> | undefined, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const processEnv: Record<string, string> = {};
  for (const [key, value] of Object.entries(withoutDeniedEnv(env))) {
    if (!BLOCKED_ENV_VARS.includes(key)) processEnv[key] = value;
  }
  return { ...processEnv, ...getExtraCommandEnv(), ...configEnv };
}

/**
 * Per-request options for PoolClient calls.
 * Forwarded to the MCP SDK's RequestOptions so aborts become protocol-level
 * cancellation notifications instead of orphaned in-flight requests.
 */
export interface PoolRequestOptions {
  /** Cancels the in-flight request when aborted */
  signal?: AbortSignal;
  /** Request timeout in ms (SDK default applies when omitted) */
  timeoutMs?: number;
}

/** Per-call options for PoolClient.callTool. */
export interface PoolCallToolOptions extends PoolRequestOptions {
  /** The agent's stated intent: steers large-result handling; API tools also receive it as `_intent`. */
  intent?: string;
  /**
   * Give the result back whole, without the large-result guard (a tool script, MCP-09, reads
   * and filters it in code; only the script's own output reaches the model).
   */
  raw?: boolean;
  /**
   * Give back only what the tool answered: the text of its content blocks, or its
   * `structuredContent` as JSON when it has no content, and an empty string for an empty
   * answer, never the JSON of the whole result envelope. Implies `raw`. mcp_tool hooks (MSH-13)
   * read the text as the hook's answer, where an empty answer means "no objection".
   */
  answerOnly?: boolean;
}

/**
 * The SDK keeps an HTTP answer's status beside its message, which then holds the answer's body alone. The status says
 * more than most bodies ("401" is a sign-in, "404" a wrong address), so it goes back into the words.
 */
export function withHttpStatus(error: unknown): unknown {
  const status = (error as { code?: unknown } | null | undefined)?.code;
  if (error instanceof Error && typeof status === 'number' && status >= 400 && status <= 599 && !error.message.includes(String(status))) {
    error.message = `HTTP ${status}: ${error.message}`;
  }
  return error;
}

function toRequestOptions(options?: PoolRequestOptions): RequestOptions {
  return {
    ...(options?.signal ? { signal: options.signal } : {}),
    ...(options?.timeoutMs !== undefined ? { timeout: options.timeoutMs } : {}),
  };
}

/**
 * Interface for clients managed by McpClientPool.
 * Both CraftMcpClient (remote MCP sources) and ApiSourcePoolClient (API sources) implement this.
 *
 * The optional members expose what an MCP server offers beyond tools (resources,
 * prompts, its instructions). Only CraftMcpClient implements them; API sources are
 * tools-only, and the pool reports that instead of calling them.
 */
export interface PoolClient {
  listTools(): Promise<Tool[]>;
  callTool(name: string, args: Record<string, unknown>, options?: PoolCallToolOptions): Promise<unknown>;
  close(): Promise<void>;
  /** Capabilities from the initialize handshake (available once connected) */
  getServerCapabilities?(): ServerCapabilities | undefined;
  /** The server's `instructions` from the initialize handshake, if it sent any */
  getInstructions?(): string | undefined;
  listResources?(cursor?: string, options?: PoolRequestOptions): Promise<ListResourcesResult>;
  listResourceTemplates?(cursor?: string, options?: PoolRequestOptions): Promise<ListResourceTemplatesResult>;
  readResource?(uri: string, options?: PoolRequestOptions): Promise<ReadResourceResult>;
  listPrompts?(cursor?: string, options?: PoolRequestOptions): Promise<ListPromptsResult>;
  getPrompt?(name: string, args?: Record<string, string>, options?: PoolRequestOptions): Promise<GetPromptResult>;
}

/** Command line for a local (stdio) MCP server, after env filtering. */
export interface StdioLaunchSpec {
  command: string;
  args: string[];
  env: Record<string, string>;
  /** Where the server runs, when its config says (`StdioMcpClientConfig.cwd`). */
  cwd?: string;
}

/**
 * Rewrites how a stdio server is started, e.g. to run it in the session
 * sandbox (issue #11). Returns the spec unchanged to run it on the host.
 */
export type StdioLaunchWrapper = (spec: StdioLaunchSpec) => Promise<StdioLaunchSpec>;

/**
 * Answers a server's request for input (`elicitation/create`, MCP-07). `server`
 * in the request is the name the client was given. Resolves `cancel` when the
 * signal aborts: the server withdrew the request.
 */
export type ElicitationHandler = (request: ElicitationRequest, signal: AbortSignal) => Promise<ElicitationAnswer>;

/** The longest timeout a timer takes (about 24.8 days): the SDK's own timeout is set this high when the call keeps its own. */
const UNBOUNDED_REQUEST_TIMEOUT_MS = 2_147_483_647;

/** How long a failed stdio start waits for the command's start-up error (Windows sends it late). */
const SPAWN_ERROR_WAIT_MS = 250;
/** How much of a failed server's stderr its error shows. */
const LAST_WORDS_LINES = 8;
const LAST_WORDS_LINE = 300;
/** A call stack's line (Node, Java, .NET) or an empty one: kept, they push the error itself out of the last lines. */
const STACK_LINE = /^\s*(?:at\s.*|\.\.\. \d+ more)?$/;

/** The structured content `withoutErrorStructuredContent` took off an error result, by the result it gave instead. */
const takenOffStructuredContent = new WeakMap<object, unknown>();

/**
 * KB-1.2: the SDK's `callTool` checks a result's `structuredContent` against the tool's output schema even when the
 * result is an error (its own comment says error results are not checked). A server that answers a refusal as
 * `isError` with `structuredContent: { code, message }` (the Specs MCP server, HND-01) then reached the agent as
 * "MCP error -32602: Structured content does not match the tool's output schema" instead of its own words ("Not
 * found, or you cannot open it."). An error result's structured content is taken off before that check; its text is
 * kept (or, when it has none, the structured content becomes its text). A result that is not an error is checked as
 * before. The structured content taken off is kept beside the result, and `withErrorStructuredContent` gives it back
 * after the check (#805): a caller that reads the error's code (the desktop's work items client, HND-01's
 * `not_found` and `assigned_to_other`) still gets it.
 */
export function withoutErrorStructuredContent(result: unknown): unknown {
  if (!result || typeof result !== 'object') return result;
  const r = result as { isError?: unknown; structuredContent?: unknown; content?: unknown };
  if (r.isError !== true || r.structuredContent === undefined) return result;
  const { structuredContent, ...rest } = r;
  const content = Array.isArray(r.content) ? r.content : [];
  const hasText = content.some((block) => !!block && typeof block === 'object' && (block as { type?: unknown }).type === 'text');
  const unchecked = hasText ? rest : { ...rest, content: [...content, { type: 'text', text: JSON.stringify(structuredContent) }] };
  takenOffStructuredContent.set(unchecked, structuredContent);
  return unchecked;
}

/**
 * #805: gives an error result the structured content `withoutErrorStructuredContent` took off it before the SDK's
 * output schema check (the SDK's `callTool` answers the very result `request` gave it). Any other value comes back
 * as it is.
 */
export function withErrorStructuredContent(result: unknown): unknown {
  if (!result || typeof result !== 'object' || !takenOffStructuredContent.has(result)) return result;
  return { ...result, structuredContent: takenOffStructuredContent.get(result) };
}

/**
 * A tool call's timeout, kept by the client rather than the SDK so it can stop
 * while the server waits on the user (MCP-07, the Coding Agent's
 * `CallDeadline`): a server asking for input is not a slow server. It runs
 * out with the SDK's own timeout error.
 */
export class CallDeadline {
  private readonly controller = new AbortController();
  private remaining: number;
  private startedAt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private holds = 0;

  constructor(private readonly timeoutMs: number) {
    this.remaining = timeoutMs;
    this.start();
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  /** Stops the clock until the returned release is called (holds nest). */
  hold(): () => void {
    if (this.holds++ === 0 && this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
      this.remaining = Math.max(0, this.remaining - (Date.now() - this.startedAt));
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--this.holds === 0 && !this.controller.signal.aborted) this.start();
    };
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private start(): void {
    this.startedAt = Date.now();
    this.timer = setTimeout(() => {
      this.controller.abort(new McpError(ErrorCode.RequestTimeout, 'Request timed out', { timeout: this.timeoutMs }));
    }, this.remaining);
    this.timer.unref?.();
  }
}

export class CraftMcpClient implements PoolClient {
  private client: Client;
  private transport: Transport | null = null;
  private connected = false;
  private readonly stdioSpec: StdioLaunchSpec | null = null;
  private readonly logSource?: string;
  private readonly wrapStdio?: StdioLaunchWrapper;
  private readonly identity: McpServerIdentity;
  private readonly managedCheckDone: boolean;
  /** Tool calls waiting on the server: their timeouts stop while it asks the user for input. */
  private readonly inFlight = new Set<CallDeadline>();
  /**
   * Why a stdio server's command could not be started (`spawn <command> ENOENT`). On Windows it
   * arrives after the SDK has already failed the connect with only "Connection closed", so connect()
   * adds it to that error; that is what lets the app say the command is missing.
   */
  private spawnError: Error | null = null;
  /** The last lines a stdio server wrote to stderr: why it stopped before it was ready. */
  private lastWords: string[] = [];
  private spawnErrorSeen: (() => void) | null = null;

  /**
   * @param options.logSource Name shown in the Output panel's MCP channel (the
   *   source slug). When set, a stdio server's stderr is captured line by line
   *   into that channel instead of being inherited by the app's own stderr.
   * @param options.wrapStdio Changes how a stdio server is started (sandbox). Without one a server
   *   still goes through the cloud runner's launcher (`stdio-launch.ts`), so that no caller starts
   *   one outside the sandbox; on the desktop it starts as it is.
   * @param options.serverName The source's display name, matched against the
   *   organization's MCP allow-list (managed settings, issue #79) with the slug.
   * @param options.managedCheckDone The caller already checked the allow-list
   *   with the source's full identity (the MCP pool: its servers come from
   *   SourceServerBuilder, which skips sources the organization does not allow).
   * @param options.onElicitation Answers the server's requests for input
   *   (MCP-07). With it the client declares the elicitation capability, form
   *   and URL mode; without it the server is told it cannot ask.
   */
  constructor(config: McpClientConfig, options: { logSource?: string; wrapStdio?: StdioLaunchWrapper; serverName?: string; managedCheckDone?: boolean; onElicitation?: ElicitationHandler } = {}) {
    this.client = new Client(
      { name: 'nexgile-code', version: '1.0.0' },
      options.onElicitation ? { capabilities: { elicitation: { form: {}, url: {} } } } : undefined,
    );
    // KB-1.2: an error result's structured content is not checked against the tool's success schema
    // (withoutErrorStructuredContent): the SDK's callTool asks this.request, which answers it without;
    // callTool below gives it back (#805)
    const request = this.client.request.bind(this.client) as (req: { method: string }, ...rest: unknown[]) => Promise<unknown>;
    (this.client as unknown as { request: typeof request }).request = (req, ...rest) => {
      const answer = request(req, ...rest);
      return req.method === 'tools/call' ? answer.then(withoutErrorStructuredContent) : answer;
    };
    const onElicitation = options.onElicitation;
    if (onElicitation) {
      const server = options.serverName ?? options.logSource ?? 'MCP server';
      this.client.setRequestHandler(ElicitRequestSchema, async (request, extra) => {
        const parsed = elicitationRequestOf(server, request.params as Record<string, unknown>);
        // The server is waiting on the user, not slow: no call times out meanwhile
        const releases = [...this.inFlight].map(deadline => deadline.hold());
        let answer: ElicitationAnswer;
        try {
          answer = await onElicitation(parsed, extra.signal);
        } finally {
          for (const release of releases) release();
        }
        return answer.content && answer.action !== 'decline'
          ? { action: answer.action, content: answer.content as Record<string, string | number | boolean | string[]> }
          : { action: answer.action };
      });
    }
    this.logSource = options.logSource;
    this.wrapStdio = options.wrapStdio ?? (getCommandLauncher() || isSandboxForced() ? (spec) => launchStdioServer(spec) : undefined);
    this.managedCheckDone = !!options.managedCheckDone;
    this.identity = config.transport === 'stdio'
      ? { slug: options.logSource, name: options.serverName, command: config.command, args: config.args ?? [] }
      : { slug: options.logSource, name: options.serverName, url: config.url };

    // Create transport based on config type
    if (config.transport === 'stdio') {
      this.stdioSpec = { command: config.command, args: config.args ?? [], env: stdioServerEnv(config.env), ...(config.cwd ? { cwd: config.cwd } : {}) };
      // Without a wrapper the transport is ready now; with one it is built on connect()
      if (!this.wrapStdio) this.transport = this.createStdioTransport(this.stdioSpec);
    } else {
      // HTTP transport for remote MCP servers
      this.transport = new StreamableHTTPClientTransport(
        new URL(config.url),
        {
          requestInit: {
            headers: config.headers,
          },
          ...(config.fetch ? { fetch: config.fetch } : {}),
        }
      );
    }
  }

  private createStdioTransport(spec: StdioLaunchSpec): Transport {
    const logSource = this.logSource;
    // Through the cloud runner's process limits when it set them (RUN-09)
    const launch = wrapChildCommand(spec.command, spec.args);
    const stdio = new StdioClientTransport({
      command: commandOnPath(launch.command, { env: spec.env }),
      args: launch.args,
      env: spec.env,
      ...(spec.cwd ? { cwd: spec.cwd } : {}),
      ...(logSource ? { stderr: 'pipe' as const } : {}),
    });
    if (logSource) {
      this.lastWords = [];
      const splitter = createLineSplitter((line) => {
        appendOutputLog({ channel: 'mcp', level: 'info', source: logSource, message: `[stderr] ${line}` });
        if (STACK_LINE.test(line)) return;
        this.lastWords = [...this.lastWords, redactSecretsInText(line).slice(0, LAST_WORDS_LINE)].slice(-LAST_WORDS_LINES);
      });
      stdio.stderr?.on('data', (chunk: Buffer | string) => splitter.write(chunk));
      stdio.stderr?.on('end', () => splitter.end());
    }
    // The SDK keeps a handler set here and calls it along with its own (Protocol.connect)
    this.spawnError = null;
    stdio.onerror = (error: Error) => {
      if (!String((error as NodeJS.ErrnoException).syscall ?? '').startsWith('spawn')) return;
      this.spawnError = error;
      this.spawnErrorSeen?.();
    };
    return stdio;
  }

  /** A failed connect's error with the command's start-up error added, else with what the command said before it stopped. */
  private async withSpawnError(error: unknown): Promise<unknown> {
    if (!this.stdioSpec || !(error instanceof Error)) return error;
    if (!this.spawnError) {
      // Windows reports it a moment after "Connection closed"; only a failed start waits for it
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, SPAWN_ERROR_WAIT_MS);
        this.spawnErrorSeen = () => { clearTimeout(timer); resolve(); };
      });
      this.spawnErrorSeen = null;
    }
    const spawn = this.spawnError?.message;
    if (spawn && !error.message.includes(spawn)) error.message = `${error.message} (${spawn})`;
    else if (!spawn && this.lastWords.length > 0) error.message = `${error.message}\n${this.lastWords.join('\n')}`;
    return error;
  }

  async connect(): Promise<void> {
    if (this.connected) return;

    // Managed settings (issue #79): never start or reach an MCP server the organization does not allow.
    if (!this.managedCheckDone) {
      const notAllowed = mcpServerNotAllowedMessage(getRuntimeManagedSettings(), this.identity);
      if (notAllowed) throw new Error(notAllowed);
    }

    if (!this.transport && this.stdioSpec) {
      const spec = this.wrapStdio ? await this.wrapStdio(this.stdioSpec) : this.stdioSpec;
      this.transport = this.createStdioTransport(spec);
    }
    try {
      await this.client.connect(this.transport!);
    } catch (error) {
      throw withHttpStatus(await this.withSpawnError(error));
    }

    // Verify connection works by listing tools
    try {
      await this.client.listTools();
    } catch (cause) {
      const error = withHttpStatus(cause);
      await this.client.close();
      throw new Error(
        `MCP connection failed health check: ${error instanceof Error ? error.message : String(error)}`
      );
    }

    this.connected = true;
  }

  async listTools(): Promise<Tool[]> {
    if (!this.connected) {
      await this.connect();
    }

    const result = await this.client.listTools();
    return result.tools;
  }

  /**
   * Returns server name/version reported during the MCP handshake.
   * Available after `connect()` resolves; undefined otherwise.
   */
  getServerInfo(): { name: string; version: string } | undefined {
    const info = this.client.getServerVersion();
    if (!info) return undefined;
    return { name: info.name, version: info.version };
  }

  async callTool(name: string, args: Record<string, unknown>, options?: PoolCallToolOptions): Promise<unknown> {
    if (!this.connected) {
      await this.connect();
    }

    // The timeout is kept here, not by the SDK, so it can stop while the server asks the user for input
    const deadline = new CallDeadline(options?.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MSEC);
    this.inFlight.add(deadline);
    try {
      return withErrorStructuredContent(await this.client.callTool({ name, arguments: args }, undefined, {
        timeout: UNBOUNDED_REQUEST_TIMEOUT_MS,
        signal: options?.signal ? AbortSignal.any([options.signal, deadline.signal]) : deadline.signal,
      }));
    } finally {
      deadline.dispose();
      this.inFlight.delete(deadline);
    }
  }

  getServerCapabilities(): ServerCapabilities | undefined {
    return this.client.getServerCapabilities();
  }

  getInstructions(): string | undefined {
    return this.client.getInstructions();
  }

  async listResources(cursor?: string, options?: PoolRequestOptions): Promise<ListResourcesResult> {
    if (!this.connected) await this.connect();
    return this.client.listResources(cursor ? { cursor } : undefined, toRequestOptions(options));
  }

  async listResourceTemplates(cursor?: string, options?: PoolRequestOptions): Promise<ListResourceTemplatesResult> {
    if (!this.connected) await this.connect();
    return this.client.listResourceTemplates(cursor ? { cursor } : undefined, toRequestOptions(options));
  }

  async readResource(uri: string, options?: PoolRequestOptions): Promise<ReadResourceResult> {
    if (!this.connected) await this.connect();
    return this.client.readResource({ uri }, toRequestOptions(options));
  }

  async listPrompts(cursor?: string, options?: PoolRequestOptions): Promise<ListPromptsResult> {
    if (!this.connected) await this.connect();
    return this.client.listPrompts(cursor ? { cursor } : undefined, toRequestOptions(options));
  }

  async getPrompt(name: string, args?: Record<string, string>, options?: PoolRequestOptions): Promise<GetPromptResult> {
    if (!this.connected) await this.connect();
    return this.client.getPrompt({ name, ...(args ? { arguments: args } : {}) }, toRequestOptions(options));
  }

  async close(): Promise<void> {
    if (this.connected) {
      await this.client.close();
      this.connected = false;
    }
  }
}
