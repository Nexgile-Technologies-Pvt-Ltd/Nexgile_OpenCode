/**
 * Centralized MCP Client Pool
 *
 * Owns all MCP source connections in the main Electron process.
 * All backends (Claude, Pi) receive proxy tool definitions
 * and route tool calls through this pool instead of managing MCP connections
 * themselves.
 *
 * Benefits:
 * - One MCP code path for all backends
 * - Shared clients across sessions (e.g., same Linear connection)
 * - No credential cache files — main process has direct access
 * - Runtime source switching without session restart
 */

import { isAbsolute, relative } from 'node:path';
import {
  CraftMcpClient,
  type McpClientConfig,
  type PoolCallToolOptions,
  type PoolClient,
  type PoolRequestOptions,
  type StdioLaunchSpec,
  type StdioLaunchWrapper,
  type ElicitationHandler,
  type HttpMcpClientConfig,
} from './client.ts';
import type { ElicitationAnswer, ElicitationRequest } from './elicitation.ts';
import { SessionSandbox } from '../sandbox/session-sandbox.ts';
import { applyForcedSandboxSettings, isSandboxForced, readSandboxSettings, type SandboxSettings } from '../sandbox/settings.ts';
import { getCommandLauncher } from '../sandbox/command-launcher.ts';
import { forChat } from '../rule-sets/in-force.ts';
import { launchStdioServer } from './stdio-launch.ts';
import type { SandboxBackendInfo } from '../sandbox/backends.ts';

/** How the pool runs stdio servers in the session sandbox (issue #11). */
export interface McpPoolSandboxOptions {
  sessionId: string;
  /** The session's working directory (writable inside the sandbox). */
  workingDirectory?: () => string | undefined;
  loadSettings?: () => SandboxSettings;
  detectBackend?: () => Promise<SandboxBackendInfo>;
}
import { ApiSourcePoolClient } from './api-source-pool-client.ts';
import { proxyToolName } from './proxy-tool-name.ts';
import { noteToolsThatChange, saysItChanges } from '../agent/tools-that-change.ts';
import { isNameOfOwnServer, ownServerNameRefusal } from './own-server-names.ts';
import { appendOutputLog } from '../output-logs/store.ts';
import type { OutputLogLevel } from '../output-logs/types.ts';
import type { SdkMcpServerConfig } from '../agent/backend/types.ts';
import type { ContentBlock, Prompt, Resource, ResourceTemplate, Tool } from '@modelcontextprotocol/sdk/types.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { isLocalMcpEnabled } from '../workspaces/storage.ts';
import { guardLargeResult } from '../utils/large-response.ts';
import { readMcpServerSettings } from '../mcp-config/server-settings.ts';
import { MCP_TIMEOUT_MESSAGE } from '../mcp-config/servers.ts';
import type { McpServerSettings } from '../sources/types.ts';
import {
  saveBinaryResponse,
  detectExtensionFromMagic,
  getMimeExtension,
  sanitizeFilename,
} from '../utils/binary-detection.ts';

/**
 * Configuration for an in-process API source server.
 * Used by sync() to connect API sources alongside MCP sources.
 */
export interface ApiServerConfig {
  type: 'sdk';
  instance: McpServer;
  /** With another key it takes the place of the connected one. Without one a server stays as long as it is asked for. */
  key?: string;
}

/**
 * Proxy tool definition — the format passed to backends for registration.
 * Uses mcp__{slug}__{toolName} naming convention.
 */
export interface ProxyToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /**
   * Load tools when needed (MCP-09): Pi registers the tool `deferred`, left out of requests
   * until its `tool_search` tool loads it.
   */
  deferred?: boolean;
}

/**
 * Result of an MCP tool call, matching the subprocess protocol format.
 */
export interface McpToolResult {
  content: string;
  isError: boolean;
  /** Source slug for error attribution (set on failure) */
  sourceSlug?: string;
  /**
   * The result's image content (KB-1: the Specs server's `view_knowledge_image`), for a backend to pass on to a model
   * that takes images (`mcpResultImagesFor`). Each is also saved to the session's downloads and named in `content`.
   */
  images?: McpResultImage[];
}

/** An image of an MCP tool result: base64 data and its type. */
export interface McpResultImage {
  data: string;
  mimeType: string;
}

/** The image types a model is given from a tool result. */
export const MCP_RESULT_IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
/** Images of one result passed on, at most; and the base64 length of one (5 MB, the smallest provider limit). */
export const MCP_RESULT_IMAGES_MAX = 4;
export const MCP_RESULT_IMAGE_MAX_BASE64 = 5_000_000;

/**
 * What a model is given of a result's images (KB-1): the images for a model that takes them; for one that does not,
 * none, and a line in the text saying the image was not shown (the saved file's line stays).
 */
export function mcpResultImagesFor(result: McpToolResult, seesImages: boolean): { content: string; images: McpResultImage[] } {
  const images = result.images ?? [];
  if (images.length === 0 || result.isError) return { content: result.content, images: [] };
  if (seesImages) return { content: result.content, images };
  return { content: `${result.content}\n\n${MCP_TEXT_ONLY_IMAGE}`, images: [] };
}

/** Said under a tool result's image to a model that cannot see images. */
export const MCP_TEXT_ONLY_IMAGE = 'Your model cannot see images: the image of this result was not shown to you. Use its name, size and description instead.';

/** Item count from the first page of an MCP list call. */
export interface McpListCount {
  count: number;
  /** The server returned a next-page cursor, so `count` is a lower bound */
  more: boolean;
}

/**
 * What a connected MCP server offers beyond tools, recorded when it connects so
 * the per-turn source state can point the agent at it. A count is absent when
 * the server did not declare the capability or the list call failed.
 */
export interface McpSourceFeatures {
  /** The server's `instructions` from the initialize handshake */
  instructions?: string;
  resources?: McpListCount;
  resourceTemplates?: McpListCount;
  prompts?: McpListCount;
}

/** Resources and resource templates a source publishes. */
export interface McpResourceListing {
  resources: Resource[];
  resourceTemplates: ResourceTemplate[];
  /** Listing stopped at the page cap while the server still had pages */
  truncated: boolean;
}

/** Prompts a source publishes. */
export interface McpPromptListing {
  prompts: Prompt[];
  /** Listing stopped at the page cap while the server still had pages */
  truncated: boolean;
}

/** Pages read per list call: a server that keeps paginating must not stall the turn. */
const MAX_LIST_PAGES = 10;

/** Timeout for each connect-time feature probe request (best effort). */
const FEATURE_PROBE_TIMEOUT_MS = 3_000;

/** Pool client methods each feature needs; API source clients have none of them. */
const FEATURE_METHODS = {
  resources: ['getServerCapabilities', 'listResources', 'listResourceTemplates', 'readResource'],
  prompts: ['getServerCapabilities', 'listPrompts', 'getPrompt'],
} as const satisfies Record<'resources' | 'prompts', ReadonlyArray<keyof PoolClient>>;

interface ListPage<T> {
  items: T[];
  nextCursor?: string;
}

// Page readers per list kind; callers check that the client has the method.
const resourcePages = (client: PoolClient, options?: PoolRequestOptions) =>
  async (cursor?: string): Promise<ListPage<Resource>> => {
    const page = await client.listResources!(cursor, options);
    return { items: page.resources, nextCursor: page.nextCursor };
  };
const resourceTemplatePages = (client: PoolClient, options?: PoolRequestOptions) =>
  async (cursor?: string): Promise<ListPage<ResourceTemplate>> => {
    const page = await client.listResourceTemplates!(cursor, options);
    return { items: page.resourceTemplates, nextCursor: page.nextCursor };
  };
const promptPages = (client: PoolClient, options?: PoolRequestOptions) =>
  async (cursor?: string): Promise<ListPage<Prompt>> => {
    const page = await client.listPrompts!(cursor, options);
    return { items: page.prompts, nextCursor: page.nextCursor };
  };

/**
 * Follow `nextCursor` up to MAX_LIST_PAGES. A cursor the server already returned
 * ends the walk: following it would only repeat pages.
 */
async function readAllPages<T>(readPage: (cursor?: string) => Promise<ListPage<T>>): Promise<{ items: T[]; truncated: boolean }> {
  const items: T[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const result = await readPage(cursor);
    items.push(...result.items);
    if (!result.nextCursor || seen.has(result.nextCursor)) return { items, truncated: false };
    seen.add(result.nextCursor);
    cursor = result.nextCursor;
  }
  return { items, truncated: true };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Convert SdkMcpServerConfig (used by backend types) to CraftMcpClient config.
 */
function sdkConfigToClientConfig(config: SdkMcpServerConfig): McpClientConfig | null {
  if (config.type === 'http' || config.type === 'sse') {
    return {
      transport: 'http',
      url: config.url,
      headers: config.headers,
      ...(config.fetch ? { fetch: config.fetch } : {}),
    };
  }
  if (config.type === 'stdio') {
    return {
      transport: 'stdio',
      command: config.command,
      args: config.args,
      env: config.env,
      ...(config.cwd ? { cwd: config.cwd } : {}),
    };
  }
  return null;
}

/**
 * Where a session's server runs: the session's folder, or the folder whose mcp.json declares the server when the
 * session is in a folder below it. A thread in a worktree of its own keeps to its worktree: the server never gets
 * the checkout it came from.
 */
export function serverFolder(declaredIn: string | undefined, session: string | undefined): string | undefined {
  if (!declaredIn || !session) return session ?? declaredIn;
  const path = relative(declaredIn, session);
  return path.startsWith('..') || isAbsolute(path) ? session : declaredIn;
}

/**
 * Whether a source's config differs from the one its running server was started with, so that the server must be
 * started again: a new address or header (a refreshed token), another command, or another variable (one the user
 * just approved, a secret that changed). Without this a chat keeps the old server until it is opened anew.
 */
function mcpConfigChanged(oldConfig: SdkMcpServerConfig, newConfig: SdkMcpServerConfig): boolean {
  if (oldConfig.type !== newConfig.type) return true;

  if (
    (oldConfig.type === 'http' || oldConfig.type === 'sse') &&
    (newConfig.type === 'http' || newConfig.type === 'sse')
  ) {
    return oldConfig.url !== newConfig.url || oldConfig.key !== newConfig.key || !sameEntries(oldConfig.headers, newConfig.headers);
  }

  if (oldConfig.type === 'stdio' && newConfig.type === 'stdio') {
    return oldConfig.command !== newConfig.command
      || oldConfig.cwd !== newConfig.cwd
      || !sameEntries(oldConfig.env, newConfig.env)
      || JSON.stringify(oldConfig.args ?? []) !== JSON.stringify(newConfig.args ?? []);
  }

  return false;
}

function sameEntries(a: Record<string, string> = {}, b: Record<string, string> = {}): boolean {
  const names = Object.keys(a);
  return names.length === Object.keys(b).length && names.every(name => a[name] === b[name]);
}

/**
 * Watches every pool's MCP server connections (MCP-04): the MCP Servers page shows a
 * server as connected while any session (or the page itself) has it running, caches the
 * tools it listed, and keeps its last failure. In-process API sources are not reported.
 */
export interface McpPoolObserver {
  connected?(event: { pool: McpClientPool; workspaceRootPath?: string; slug: string; tools: Tool[] }): void;
  /** What the server offers beyond tools, once the background probe finished. */
  features?(event: { pool: McpClientPool; workspaceRootPath?: string; slug: string; features?: McpSourceFeatures }): void;
  disconnected?(event: { pool: McpClientPool; workspaceRootPath?: string; slug: string }): void;
  failed?(event: { pool: McpClientPool; workspaceRootPath?: string; slug: string; error: string }): void;
}

let poolObserver: McpPoolObserver | null = null;

/** Install the process-wide observer (null removes it). Returns the previous one. */
export function setMcpPoolObserver(observer: McpPoolObserver | null): McpPoolObserver | null {
  const previous = poolObserver;
  poolObserver = observer;
  return previous;
}

/** The MCP SDK's own request timeout, used when nothing sets one. */
const DEFAULT_MCP_REQUEST_TIMEOUT_MS = 60_000;

/** After so long, `sync()` tells which servers it still waits for (`onWaiting`). */
const WAITING_NOTICE_MS = 2_000;

/** A request the MCP SDK gave up on (`RequestTimeout`, -32001) or a transport that timed out. */
function isTimeoutError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === -32001 || code === 'ETIMEDOUT') return true;
  return /\b(timed out|timeout)\b/i.test(errorMessage(error));
}

function formatSeconds(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return seconds === 1 ? '1 second' : `${seconds} seconds`;
  const minutes = Math.round(seconds / 60);
  return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}

function notifyObserver(run: (observer: McpPoolObserver) => void): void {
  if (!poolObserver) return;
  try {
    run(poolObserver);
  } catch (error) {
    console.warn(`[McpClientPool] Observer failed: ${errorMessage(error)}`);
  }
}

export class McpClientPool {
  /** Active MCP clients keyed by source slug */
  private clients = new Map<string, PoolClient>();

  /** Configs used for active MCP connections (for change detection during sync) */
  protected activeConfigs = new Map<string, SdkMcpServerConfig>();

  /** The in-process servers that are connected, with the key each was given */
  private inProcess = new Map<string, string | undefined>();

  /** Cached tool lists keyed by source slug */
  private toolCache = new Map<string, Tool[]>();

  /** What each MCP server offers beyond tools, recorded at connect (keyed by source slug) */
  private features = new Map<string, McpSourceFeatures>();

  /** In-flight feature probes (keyed by source slug); they run after the connection is usable. */
  private featureProbes = new Map<string, Promise<void>>();

  /** Proxy tool name → { slug, originalName } (e.g., "mcp__linear__createIssue" → { slug: "linear", originalName: "createIssue" }) */
  private proxyTools = new Map<string, { slug: string; originalName: string }>();

  /** Optional debug logger */
  private debugFn: ((msg: string) => void) | undefined;

  /** Workspace root path for local MCP filtering */
  private workspaceRootPath?: string;

  /** Session storage path for saving large responses */
  private sessionPath?: string;

  /** Summarize callback for large response handling */
  private summarizeCallback?: (prompt: string) => Promise<string | null>;

  /** Called after sync() connects/disconnects sources, so clients can be notified */
  onToolsChanged?: () => void;

  /**
   * Checked before every tool call: a reason the source may no longer run (e.g. its project's MCP
   * approval was withdrawn, MCP-03) refuses the call and stops the server.
   */
  callGuard?: (slug: string) => string | null;

  /**
   * A server's MCP Servers page settings (MCP-05): tools left out of the prompt and the Network
   * Timeout. Defaults to the source's `mcpSettings` in its workspace, read when needed so a change
   * reaches the next listing and call.
   */
  serverSettings: (slug: string) => McpServerSettings | null = (slug) =>
    this.workspaceRootPath ? readMcpServerSettings(this.workspaceRootPath, slug) : null;

  /**
   * Answers a server's request for input (MCP-07). Set before servers connect: a
   * server connected without it is told the client cannot be asked.
   */
  onElicitation?: ElicitationHandler;

  /** Runs stdio servers in the session sandbox when Settings > Sandbox says so (issue #11). */
  private sandboxOptions?: McpPoolSandboxOptions;
  private sandbox: SessionSandbox | null = null;

  constructor(options?: { debug?: (msg: string) => void; workspaceRootPath?: string; sessionPath?: string; sandbox?: McpPoolSandboxOptions }) {
    this.debugFn = options?.debug;
    this.workspaceRootPath = options?.workspaceRootPath;
    this.sessionPath = options?.sessionPath;
    this.sandboxOptions = options?.sandbox;
  }

  /** Start a stdio server in the session sandbox when MCP sandboxing is on; otherwise unchanged. */
  private wrapStdioFor(slug: string): StdioLaunchWrapper | undefined {
    const options = this.sandboxOptions;
    // RUN-16: a pool with no session sandbox (Settings' MCP servers, pages) starts its servers through the cloud
    // runner's launcher; on the desktop there is none and the server starts as before.
    if (!options) return getCommandLauncher() || isSandboxForced() ? (spec) => this.launchWithoutSession(slug, spec) : undefined;
    return async (spec) => {
      // The cloud's forced mode (RUN-16) applies whoever supplies the settings
      const settings = applyForcedSandboxSettings((options.loadSettings ?? readSandboxSettings)());
      const cwd = serverFolder(spec.cwd, options.workingDirectory?.()) || this.sessionPath || this.workspaceRootPath;
      const here = spec.cwd ? { ...spec, cwd } : spec;
      if (!settings.enabled || !settings.mcpServers) return here;
      this.sandbox ??= new SessionSandbox({
        sessionId: options.sessionId,
        sessionPath: this.sessionPath,
        workspaceRootPath: this.workspaceRootPath,
        loadSettings: options.loadSettings,
        detectBackend: options.detectBackend,
        log: (msg) => this.outputLog(slug, 'warn', msg),
      });
      if (!cwd) return isSandboxForced() ? this.launchWithoutSession(slug, spec) : spec;
      const wrapped = await this.sandbox.wrapSpawn(spec.command, spec.args, cwd);
      if (!wrapped.sandboxed) {
        this.outputLog(slug, 'warn', 'MCP sandboxing is on, but no sandbox is available here; the server runs on this computer.');
        return here;
      }
      this.outputLog(slug, 'info', `Running in the session sandbox (network: ${wrapped.env.NEXGILE_SANDBOX_NETWORK ?? settings.network})`);
      return { command: wrapped.file, args: wrapped.args, env: { ...spec.env, ...wrapped.env } };
    };
  }

  /** A server with no session sandbox, through the cloud runner's launcher (`stdio-launch.ts`). */
  private async launchWithoutSession(slug: string, spec: StdioLaunchSpec): Promise<StdioLaunchSpec> {
    try {
      const launched = await launchStdioServer(spec, this.sessionPath ? { cwd: this.sessionPath } : {});
      if (launched !== spec) this.outputLog(slug, 'info', 'Running in the cloud sandbox');
      return launched;
    } catch (error) {
      this.outputLog(slug, 'error', errorMessage(error));
      throw error;
    }
  }

  /**
   * Set the summarize callback for large response handling.
   * Typically called after agent creation: pool.setSummarizeCallback(agent.getSummarizeCallback())
   */
  setSummarizeCallback(fn: (prompt: string) => Promise<string | null>): void {
    this.summarizeCallback = fn;
  }

  private debug(msg: string): void {
    this.debugFn?.(`[McpClientPool] ${msg}`);
  }

  /** A line in the Output panel's MCP channel, attributed to a source. */
  private outputLog(slug: string, level: OutputLogLevel, message: string): void {
    if (this.ownServers.has(slug)) return;
    appendOutputLog({ channel: 'mcp', level, source: slug, message });
  }

  // ============================================================
  // Connection Lifecycle
  // ============================================================

  /**
   * Register a client: connect, cache tools, build proxy mappings.
   * Shared logic for both remote MCP and in-process API sources.
   */
  protected async registerClient(slug: string, client: PoolClient, stillWanted?: () => boolean): Promise<boolean> {
    // listTools() triggers connect() internally for both CraftMcpClient and ApiSourcePoolClient
    const tools = await client.listTools();
    if (stillWanted && !stillWanted()) {
      await client.close().catch(() => {});
      return false;
    }
    this.clients.set(slug, client);
    this.toolCache.set(slug, tools);
    noteToolsThatChange(tools.filter(saysItChanges).map(tool => proxyToolName(slug, tool.name)));

    for (const tool of tools) {
      const proxyName = proxyToolName(slug, tool.name);
      const existing = this.proxyTools.get(proxyName);
      if (existing && existing.originalName !== tool.name) {
        // Two distinct MCP tool names sanitized to the same proxy name (e.g.
        // `pat.batch` and `pat_batch`). Keep the first; a silent overwrite would
        // route later calls to the wrong original tool (#864). Known limitation:
        // the skipped tool is not callable this session — deterministic
        // disambiguation (suffixing) is a possible follow-up if this ever hits
        // a real server. Warn loudly so a "missing" tool is diagnosable.
        console.warn(`[McpClientPool] Proxy name collision on ${proxyName} (source ${slug}): keeping ${existing.originalName}, skipping ${tool.name} — the skipped tool will not be callable`);
        this.debug(`Proxy name collision on ${proxyName}: keeping ${existing.originalName}, skipping ${tool.name}`);
        continue;
      }
      this.proxyTools.set(proxyName, { slug, originalName: tool.name });
    }

    // In the background: a slow server must not hold up the source's tools (the probe can
    // take its full timeout). The <sources> block shows the features once they are known.
    const probe = this.probeFeatures(slug, client).then((features) => {
      // A disconnect or reconnect during the probe wins: record nothing for a client that is gone.
      if (this.clients.get(slug) !== client) return;
      if (features) this.features.set(slug, features);
      else this.features.delete(slug);
    }).finally(() => {
      if (this.featureProbes.get(slug) === probe) this.featureProbes.delete(slug);
    });
    this.featureProbes.set(slug, probe);

    this.debug(`Connected source ${slug}: ${tools.length} tools`);
    return true;
  }

  /** Resolves once the source's feature probe (started at connect) has finished. */
  async whenFeaturesProbed(slug: string): Promise<void> {
    await this.featureProbes.get(slug);
  }

  /**
   * Record what an MCP server offers beyond tools: its instructions (free, from
   * the handshake) and how many resources, resource templates and prompts it
   * lists. Counts rather than capabilities, because common server frameworks
   * (e.g. Python FastMCP) declare resources and prompts even when they publish
   * none. Reads one page per list, in parallel, with a short timeout; best
   * effort, it never fails the connection.
   */
  private async probeFeatures(slug: string, client: PoolClient): Promise<McpSourceFeatures | undefined> {
    const capabilities = client.getServerCapabilities?.();
    if (!capabilities) return undefined;

    const options: PoolRequestOptions = { timeoutMs: FEATURE_PROBE_TIMEOUT_MS };
    const countFirstPage = async (label: string, readPage: (() => Promise<ListPage<unknown>>) | undefined): Promise<McpListCount | undefined> => {
      if (!readPage) return undefined;
      try {
        const page = await readPage();
        return { count: page.items.length, more: !!page.nextCursor };
      } catch (error) {
        this.debug(`Could not list ${label} of ${slug}: ${errorMessage(error)}`);
        return undefined;
      }
    };
    const [resources, resourceTemplates, prompts] = await Promise.all([
      countFirstPage('resources', capabilities.resources && client.listResources ? resourcePages(client, options) : undefined),
      countFirstPage('resource templates', capabilities.resources && client.listResourceTemplates ? resourceTemplatePages(client, options) : undefined),
      countFirstPage('prompts', capabilities.prompts && client.listPrompts ? promptPages(client, options) : undefined),
    ]);
    const instructions = client.getInstructions?.()?.trim() || undefined;

    return {
      ...(instructions ? { instructions } : {}),
      ...(resources ? { resources } : {}),
      ...(resourceTemplates ? { resourceTemplates } : {}),
      ...(prompts ? { prompts } : {}),
    };
  }

  /**
   * Connect to an MCP source server (remote HTTP/SSE/stdio).
   * If already connected, this is a no-op. With `stillWanted`, a server that has started when
   * nobody wants it any more is closed again.
   */
  async connect(slug: string, config: SdkMcpServerConfig, stillWanted?: () => boolean): Promise<void> {
    if (this.clients.has(slug)) return;
    const clientConfig = sdkConfigToClientConfig(config);
    if (!clientConfig) {
      this.debug(`Unknown MCP server type for ${slug}: ${(config as { type: string }).type}`);
      return;
    }
    this.outputLog(slug, 'info', `Connecting (${describeTransport(clientConfig)})`);
    const startedAt = Date.now();
    try {
      if (isNameOfOwnServer(slug)) throw new Error(ownServerNameRefusal(slug));
      // The environment of its process is that of the chat (CTL-6)
      const client = forChat(this.sandboxOptions?.sessionId, () => new CraftMcpClient(clientConfig, {
        logSource: slug,
        wrapStdio: this.wrapStdioFor(slug),
        managedCheckDone: true,
        ...(this.onElicitation ? { onElicitation: (request, signal) => this.answerElicitation(slug, request, signal) } : {}),
      }));
      const registered = await this.registerClient(slug, client, stillWanted);
      if (!registered) {
        this.outputLog(slug, 'info', 'Stopped: it started when it was no longer wanted');
        return;
      }
    } catch (error) {
      // The first line: the server's own last words, if any, are in this log already
      this.outputLog(slug, 'error', `Connection failed: ${errorMessage(error).split('\n')[0]}`);
      notifyObserver(o => o.failed?.({ pool: this, workspaceRootPath: this.workspaceRootPath, slug, error: errorMessage(error) }));
      throw error;
    }
    this.activeConfigs.set(slug, config);
    this.outputLog(slug, 'info', `Connected in ${Date.now() - startedAt} ms: ${this.toolCache.get(slug)?.length ?? 0} tools`);
    const client = this.clients.get(slug);
    notifyObserver(o => o.connected?.({ pool: this, workspaceRootPath: this.workspaceRootPath, slug, tools: this.toolCache.get(slug) ?? [] }));
    void this.whenFeaturesProbed(slug).then(() => {
      if (this.clients.get(slug) !== client) return;
      notifyObserver(o => o.features?.({ pool: this, workspaceRootPath: this.workspaceRootPath, slug, features: this.features.get(slug) }));
    });
  }

  /** A server's request for input, logged to its Output channel (the action only, never the values). */
  private async answerElicitation(slug: string, request: ElicitationRequest, signal: AbortSignal): Promise<ElicitationAnswer> {
    this.outputLog(slug, 'info', `Asks for input (${request.mode} mode)`);
    const answer = this.onElicitation ? await this.onElicitation(request, signal) : { action: 'cancel' as const };
    this.outputLog(slug, 'info', `Request for input answered: ${answer.action}`);
    return answer;
  }

  /**
   * Connect to an in-process MCP server (API source) via in-memory transport.
   */
  async connectInProcess(slug: string, mcpServer: McpServer, key?: string): Promise<void> {
    if (this.clients.has(slug)) return;
    if (isNameOfOwnServer(slug)) throw new Error(ownServerNameRefusal(slug));
    await this.registerClient(slug, new ApiSourcePoolClient(mcpServer));
    this.inProcess.set(slug, key);
  }

  /**
   * Ensure one source is connected with the given config, without touching
   * other pool members (unlike sync(), which reconciles the full set).
   * Reconnects when the config changed (e.g. refreshed OAuth token), and
   * applies the same local-MCP gate as sync(): stdio configs are refused
   * when local MCP is disabled for this workspace.
   *
   * @throws Error for stdio configs while local MCP is disabled, and on
   *   connection failure (propagated from connect()).
   */
  async ensureConnected(slug: string, config: SdkMcpServerConfig): Promise<void> {
    if (config.type === 'stdio' && this.workspaceRootPath && !isLocalMcpEnabled(this.workspaceRootPath)) {
      throw new Error(`Local MCP is disabled for this workspace — cannot connect stdio source "${slug}"`);
    }

    if (this.clients.has(slug)) {
      const oldConfig = this.activeConfigs.get(slug);
      if (!oldConfig || !mcpConfigChanged(oldConfig, config)) return;
      this.debug(`Config changed for ${slug}, reconnecting with fresh credentials`);
      this.outputLog(slug, 'info', 'Configuration changed, reconnecting');
      await this.disconnect(slug);
    }

    await this.connect(slug, config);
  }

  // ============================================================
  // Servers started by skills (MCP-11), and those of the person's editor (CLI-3)
  // ============================================================

  /** Servers of this session alone, which a skill or the editor brought: kept by `sync()`, which only knows sources. */
  private broughtServers = new Map<string, { config: SdkMcpServerConfig; by: 'skill' | 'editor'; isGoing?: boolean }>();

  private async bring(slug: string, config: SdkMcpServerConfig, by: 'skill' | 'editor'): Promise<void> {
    const entry: { config: SdkMcpServerConfig; by: 'skill' | 'editor'; isGoing?: boolean } = { config, by };
    this.broughtServers.set(slug, entry);
    const isWanted = () => this.broughtServers.get(slug) === entry && !entry.isGoing;
    try {
      await this.connect(slug, config, isWanted);
    } catch (error) {
      if (isWanted()) this.broughtServers.delete(slug);
      throw error;
    }
    this.onToolsChanged?.();
  }

  private async takeBack(slug: string, by: 'skill' | 'editor'): Promise<void> {
    const entry = this.broughtServers.get(slug);
    if (entry?.by !== by) return;
    // One that is still starting is stopped when it is there. Until it is gone it is known for what it is
    entry.isGoing = true;
    await this.disconnect(slug);
    if (this.broughtServers.get(slug) === entry) this.broughtServers.delete(slug);
    this.onToolsChanged?.();
  }

  /** Whether `slug` is a server that a skill or the editor brought to this session, and no source. */
  isBroughtServer(slug: string): boolean {
    return this.broughtServers.has(slug);
  }

  /**
   * Start a server a skill brings, in this pool only (so for this session only). It stays
   * through every `sync()` until `removeSkillServer` or `disconnectAll`.
   */
  addSkillServer(slug: string, config: SdkMcpServerConfig): Promise<void> {
    return this.bring(slug, config, 'skill');
  }

  /** Stop a server a skill started. */
  removeSkillServer(slug: string): Promise<void> {
    return this.takeBack(slug, 'skill');
  }

  /** Whether `slug` is a server a skill started (not a source). */
  isSkillServer(slug: string): boolean {
    return this.broughtServers.get(slug)?.by === 'skill';
  }

  /** Connect a server that the editor brought, in this pool only. It stays through every `sync()` until `removeEditorServer` or `disconnectAll`. */
  addEditorServer(slug: string, config: SdkMcpServerConfig): Promise<void> {
    return this.bring(slug, config, 'editor');
  }

  removeEditorServer(slug: string): Promise<void> {
    return this.takeBack(slug, 'editor');
  }

  /** The servers of the editor that are connected, or are about to be. */
  editorServers(): ReadonlyMap<string, SdkMcpServerConfig> {
    return new Map([...this.broughtServers].filter(([, { by }]) => by === 'editor').map(([slug, { config }]) => [slug, config]));
  }

  // ============================================================
  // Servers of the app itself (CWK-1)
  // ============================================================

  /** Servers the app connected by itself, by slug: no source and of no skill, and kept by `sync()` too. */
  private ownServers = new Set<string>();

  /**
   * Connect a server of the app itself, in this pool only (so for this session only): the specs of a Cowork workspace's
   * repositories. Its `fetch` signs each request, so no config, folder or log ever holds the access. It stays through every
   * `sync()` until `removeOwnServer` or `disconnectAll`, and the Output panel, which everybody of the workspace reads, does
   * not name it. False when a source or a skill's server of this name is connected: that one stays.
   */
  async addOwnServer(slug: string, config: HttpMcpClientConfig): Promise<boolean> {
    if (this.clients.has(slug)) return this.ownServers.has(slug);
    this.ownServers.add(slug);
    try {
      const registered = await this.registerClient(slug, new CraftMcpClient(config, { managedCheckDone: true }), () => this.ownServers.has(slug) && !this.clients.has(slug));
      if (!registered) this.ownServers.delete(slug);
      if (!registered) return false;
    } catch (error) {
      this.ownServers.delete(slug);
      throw error;
    }
    this.onToolsChanged?.();
    return true;
  }

  /** Take a server of the app itself away, with its tools. */
  async removeOwnServer(slug: string): Promise<void> {
    if (!this.ownServers.delete(slug)) return;
    await this.disconnect(slug);
    this.onToolsChanged?.();
  }

  /** Whether `slug` is a server the app connected by itself (not a source). */
  isOwnServer(slug: string): boolean {
    return this.ownServers.has(slug);
  }

  /**
   * Disconnect a source and remove its tools from the pool.
   */
  async disconnect(slug: string): Promise<void> {
    const client = this.clients.get(slug);
    if (client) {
      await client.close().catch(() => {});
      this.clients.delete(slug);
      if (this.activeConfigs.has(slug)) {
        this.outputLog(slug, 'info', 'Disconnected');
        notifyObserver(o => o.disconnected?.({ pool: this, workspaceRootPath: this.workspaceRootPath, slug }));
      }
    }

    // Remove proxy tool entries for this slug
    for (const [proxyName, info] of this.proxyTools) {
      if (info.slug === slug) this.proxyTools.delete(proxyName);
    }
    this.toolCache.delete(slug);
    this.features.delete(slug);
    this.activeConfigs.delete(slug);
    this.inProcess.delete(slug);
    this.debug(`Disconnected source: ${slug}`);
  }

  /**
   * Ends the programs on this computer that run for the sources, when nobody came back to the chat for hours. `sync()` starts them again before its
   * next message. What is far away stays connected, and so does what the editor or a skill brought: `sync()` would not bring it back. Returns their names.
   */
  async restPrograms(): Promise<string[]> {
    const slugs = [...this.activeConfigs].filter(([slug, { type }]) => type === 'stdio' && this.wantedServers.has(slug) && !this.broughtServers.has(slug) && !this.ownServers.has(slug)).map(([slug]) => slug);
    // one that still starts beside the messages is not wanted either
    for (const [slug, { type }] of this.wantedServers) if (type === 'stdio') this.wantedServers.delete(slug);
    await Promise.all(slugs.map(slug => this.disconnect(slug)));
    return slugs;
  }

  /**
   * Disconnect all sources and clear all state.
   */
  async disconnectAll(): Promise<void> {
    const closePromises = Array.from(this.clients.values()).map(c => c.close().catch(() => {}));
    await Promise.all(closePromises);
    for (const slug of this.activeConfigs.keys()) {
      if (this.clients.has(slug)) {
        this.outputLog(slug, 'info', 'Disconnected');
        notifyObserver(o => o.disconnected?.({ pool: this, workspaceRootPath: this.workspaceRootPath, slug }));
      }
    }
    this.clients.clear();
    this.wantedServers.clear();
    this.silentServers.clear();
    this.broughtServers.clear();
    this.ownServers.clear();
    this.toolCache.clear();
    this.features.clear();
    this.proxyTools.clear();
    this.activeConfigs.clear();
    this.inProcess.clear();
    const sandbox = this.sandbox;
    this.sandbox = null;
    await sandbox?.dispose();
    this.debug('Disconnected all MCP clients');
  }

  // ============================================================
  // Sync: Reconcile active sources
  // ============================================================

  /**
   * Told while `sync()` waits for servers to start: the ones still missing, first after a moment,
   * then each time one is there, and an empty list at the end. A message waits for its servers, so
   * the chat can say so.
   */
  onWaiting?: (slugs: string[]) => void;
  protected waitingNoticeMs = WAITING_NOTICE_MS;

  /** The MCP servers the last `sync()` asked for. */
  private wantedServers = new Map<string, SdkMcpServerConfig>();

  /**
   * Servers that did not answer in time, with the configuration that was tried. The person waited
   * for them once; from then on they start beside the messages and join the first one after they answer.
   */
  private silentServers = new Map<string, SdkMcpServerConfig>();
  private startingBeside = new Set<string>();

  private startBeside(slug: string, config: SdkMcpServerConfig): void {
    if (this.startingBeside.has(slug)) return;
    this.startingBeside.add(slug);
    const stillWanted = () => {
      const wanted = this.wantedServers.get(slug);
      return !this.clients.has(slug) && wanted !== undefined && !mcpConfigChanged(wanted, config);
    };
    void this.connect(slug, config, stillWanted).then(() => {
      if (!this.clients.has(slug)) return;
      this.silentServers.delete(slug);
      this.onToolsChanged?.();
    }).catch((error) => {
      this.debug(`Source ${slug} still does not start: ${errorMessage(error)}`);
    }).finally(() => this.startingBeside.delete(slug));
  }

  /**
   * Sync the pool to match a desired set of MCP + API sources.
   * Connects new sources, disconnects removed ones, keeps existing ones.
   *
   * @param mcpServers - Map of slug → config for desired MCP sources
   * @param apiServers - Map of slug → config for desired API sources
   * @returns List of slugs that failed to connect
   */
  async sync(
    mcpServers: Record<string, SdkMcpServerConfig>,
    apiServers: Record<string, ApiServerConfig> = {}
  ): Promise<string[]> {
    // Filter out stdio sources when local MCP is disabled for this workspace.
    const localEnabled = !this.workspaceRootPath || isLocalMcpEnabled(this.workspaceRootPath);
    const filteredMcp: Record<string, SdkMcpServerConfig> = {};
    for (const [slug, config] of Object.entries(mcpServers)) {
      if (config.type === 'stdio' && !localEnabled) {
        this.debug(`Filtering out stdio source "${slug}" (local MCP disabled)`);
        this.outputLog(slug, 'warn', 'Not started: local MCP servers are turned off for this workspace');
        continue;
      }
      filteredMcp[slug] = config;
    }

    // Extract McpServer instances from API configs
    const apiSlugs = new Map<string, ApiServerConfig>();
    for (const [slug, config] of Object.entries(apiServers)) {
      if (config?.type === 'sdk' && config.instance) {
        apiSlugs.set(slug, config);
      }
    }

    // A source of that name comes first: it takes the place of the app's own server
    for (const slug of [...Object.keys(filteredMcp), ...apiSlugs.keys()]) await this.removeOwnServer(slug);

    // Servers that skills (MCP-11) or the editor (CLI-3) brought and the app's own (CWK-1) are this session's: a sources change never stops them
    const desiredSlugs = new Set([...Object.keys(filteredMcp), ...apiSlugs.keys(), ...this.broughtServers.keys(), ...this.ownServers]);
    const currentSlugs = new Set(this.clients.keys());
    const failures: string[] = [];
    this.wantedServers = new Map(Object.entries(filteredMcp));

    // Disconnect sources no longer desired — run in parallel, failures are non-fatal.
    await Promise.all(
      [...currentSlugs].filter(slug => !desiredSlugs.has(slug)).map(slug => this.disconnect(slug))
    );

    // Build a list of (slug, connectFn) pairs for sources that need to come up.
    // Changed sources (token refresh, URL change) are disconnected first, then
    // queued alongside new sources so all connections run concurrently.
    const toConnect: Array<{ slug: string; connectFn: () => Promise<void> }> = [];

    for (const [slug, config] of Object.entries(filteredMcp)) {
      if (!currentSlugs.has(slug)) {
        const silent = this.silentServers.get(slug);
        if (silent && !mcpConfigChanged(silent, config)) {
          // It did not answer before: no message waits a whole timeout for it again
          this.startBeside(slug, config);
          failures.push(slug);
          continue;
        }
        toConnect.push({ slug, connectFn: () => this.connect(slug, config) });
      } else {
        const oldConfig = this.activeConfigs.get(slug);
        if (this.inProcess.has(slug) || (oldConfig && mcpConfigChanged(oldConfig, config))) {
          this.debug(`Config changed for ${slug}, reconnecting with fresh credentials`);
          this.outputLog(slug, 'info', 'Configuration changed, reconnecting');
          await this.disconnect(slug);
          toConnect.push({ slug, connectFn: () => this.connect(slug, config) });
        }
      }
    }

    for (const [slug, { instance, key }] of apiSlugs) {
      const isAnother = !this.broughtServers.has(slug) && (this.activeConfigs.has(slug) || this.inProcess.get(slug) !== key);
      if (currentSlugs.has(slug) && !isAnother) continue;
      await this.disconnect(slug);
      toConnect.push({ slug, connectFn: () => this.connectInProcess(slug, instance, key) });
    }

    // Connect all new/reconnected sources in parallel and collect failures.
    const missing = new Set(toConnect.map(({ slug }) => slug));
    let toldWaiting = false;
    const tellWaiting = () => {
      toldWaiting = true;
      this.onWaiting?.([...missing]);
    };
    const waitingTimer = missing.size > 0 && this.onWaiting ? setTimeout(tellWaiting, this.waitingNoticeMs) : undefined;
    const connectResults = await Promise.allSettled(toConnect.map(({ slug, connectFn }) => connectFn().finally(() => {
      missing.delete(slug);
      if (toldWaiting) tellWaiting();
    })));
    clearTimeout(waitingTimer);
    connectResults.forEach((result, i) => {
      const slug = toConnect[i]!.slug;
      this.silentServers.delete(slug);
      if (result.status === 'rejected') {
        const config = filteredMcp[slug];
        if (config && isTimeoutError(result.reason)) this.silentServers.set(slug, config);
        const msg = result.reason instanceof Error ? (result.reason as Error).message : String(result.reason);
        console.warn(`[McpClientPool] Failed to connect source "${slug}": ${msg}`);
        this.debug(`Failed to connect source ${slug}: ${msg}`);
        failures.push(slug);
      }
    });

    this.onToolsChanged?.();
    return failures;
  }

  // ============================================================
  // Tool Discovery
  // ============================================================

  /**
   * Get cached tools for a source. Returns empty array if not connected.
   */
  getTools(slug: string): Tool[] {
    return this.toolCache.get(slug) || [];
  }

  /** Whether a tool is offered to the model (not left out of the prompt, MCP-05). */
  isToolOffered(slug: string, toolName: string): boolean {
    return !this.serverSettings(slug)?.disabledTools?.includes(toolName);
  }

  /** The tools of a source that are offered to the model (`getTools` less the excluded ones). */
  getOfferedTools(slug: string): Tool[] {
    const disabled = this.serverSettings(slug)?.disabledTools;
    const tools = this.getTools(slug);
    return disabled?.length ? tools.filter(t => !disabled.includes(t.name)) : tools;
  }

  /** Whether a source's tools stay declared while Load tools when needed is on Auto (`McpServerSettings.alwaysLoad`). */
  isAlwaysLoaded(slug: string): boolean {
    return this.serverSettings(slug)?.alwaysLoad === true;
  }

  /** Whether a connected source is an MCP server (not an API source served through the pool). */
  isMcpSource(slug: string): boolean {
    const client = this.clients.get(slug);
    return !!client && !(client instanceof ApiSourcePoolClient);
  }

  /**
   * Get all connected source slugs.
   */
  getConnectedSlugs(): string[] {
    return Array.from(this.clients.keys());
  }

  /**
   * Check if a source is connected.
   */
  isConnected(slug: string): boolean {
    return this.clients.has(slug);
  }

  /**
   * What a connected MCP source offers beyond tools (instructions, resource and
   * prompt counts), recorded when it connected. Undefined for API sources and
   * sources that are not connected.
   */
  getSourceFeatures(slug: string): McpSourceFeatures | undefined {
    return this.features.get(slug);
  }

  /**
   * Generate proxy tool definitions for all connected sources (or a subset).
   * These are passed to backends for tool registration.
   */
  getProxyToolDefs(slugs?: string[]): ProxyToolDef[] {
    const targetSlugs = slugs || Array.from(this.toolCache.keys());
    const defs: ProxyToolDef[] = [];
    const seen = new Set<string>();

    for (const slug of targetSlugs) {
      const tools = this.toolCache.has(slug) ? this.getOfferedTools(slug) : [];
      for (const tool of tools) {
        const name = proxyToolName(slug, tool.name);
        // Skip a name that collided after sanitization — keep the first, matching
        // registerClient so the emitted defs and the dispatch map stay in sync (#864).
        if (seen.has(name)) continue;
        seen.add(name);
        // Strip $schema — AJV (Pi agent) fails on unregistered meta-schema URIs.
        // Same pattern as getToolDefsAsJsonSchema() in tool-defs.ts.
        const { $schema, ...cleanSchema } = (tool.inputSchema as Record<string, unknown>) || {};
        defs.push({
          name,
          description: tool.description || `Tool from ${slug}`,
          inputSchema: Object.keys(cleanSchema).length > 0 ? cleanSchema : { type: 'object', properties: {} },
        });
      }
    }

    return defs;
  }

  // ============================================================
  // Tool Execution
  // ============================================================

  /**
   * Execute an MCP tool by its proxy name (mcp__{slug}__{toolName}).
   * Returns a result matching the subprocess protocol format.
   */
  async callTool(proxyName: string, args: Record<string, unknown>, options?: PoolCallToolOptions): Promise<McpToolResult> {
    const info = this.proxyTools.get(proxyName);
    if (!info) {
      return {
        content: `Unknown MCP proxy tool: ${proxyName}`,
        isError: true,
      };
    }

    const { slug, originalName } = info;

    const refused = this.callGuard?.(slug);
    if (refused) {
      this.outputLog(slug, 'warn', `Stopped: ${refused}`);
      await this.disconnect(slug).catch(() => {});
      this.onToolsChanged?.();
      return { content: refused, isError: true, sourceSlug: slug };
    }

    const client = this.clients.get(slug);
    if (!client) {
      return {
        content: `MCP client for source "${slug}" is not connected.`,
        isError: true,
        sourceSlug: slug,
      };
    }

    // Left out of the prompt on the MCP Servers page (MCP-05): a call made anyway is refused
    const settings = this.serverSettings(slug);
    if (settings?.disabledTools?.includes(originalName)) {
      this.outputLog(slug, 'warn', `Refused ${originalName}: it is left out of the prompt`);
      return {
        content: `The tool "${originalName}" of "${slug}" is turned off (Settings → MCP Servers → ${slug} → Tools). It cannot be called.`,
        isError: true,
        sourceSlug: slug,
      };
    }
    const config = this.activeConfigs.get(slug);
    const tool = config && config.type !== 'stdio' && config.mayCall ? this.getTools(slug).find(t => t.name === originalName) : undefined;
    const notNow = tool && config && config.type !== 'stdio' ? config.mayCall!(tool) : null;
    if (notNow) {
      this.outputLog(slug, 'info', `Did not call ${originalName}`);
      return { content: notNow, isError: true, sourceSlug: slug };
    }
    // Network Timeout (MCP-05): the server's own setting unless the caller set one
    const timeoutMs = options?.timeoutMs ?? (settings?.timeoutSeconds ? settings.timeoutSeconds * 1000 : undefined);
    const callOptions = timeoutMs !== undefined ? { ...options, timeoutMs } : options;

    const callStartedAt = Date.now();
    try {
      const result = await client.callTool(originalName, args, callOptions) as {
        content?: Array<{ type: string; text?: unknown; data?: string; mimeType?: string }>;
        structuredContent?: unknown;
        isError?: boolean;
      };

      const contentBlocks = result.content || [];
      const parts: string[] = [];
      const images: McpResultImage[] = [];

      // 1. Process each content block — handle text, image, audio
      for (const block of contentBlocks) {
        if (block.type === 'text') {
          // Handle non-string text fields (e.g., objects from non-conforming servers)
          if (typeof block.text === 'string') {
            parts.push(block.text);
          } else if (block.text !== undefined && block.text !== null) {
            parts.push(JSON.stringify(block.text, null, 2));
          }
        } else if ((block.type === 'image' || block.type === 'audio') && block.data) {
          // Decode base64 binary content and save to downloads/ (skipped when it can't be saved)
          const saved = this.saveBase64(proxyName, block.type === 'image' ? 'Image' : 'Audio', block.data, block.mimeType);
          if (saved) parts.push(saved);
          // KB-1: an image a model can be given goes on with the result (the backend decides for its model)
          if (
            block.type === 'image' && typeof block.data === 'string' && typeof block.mimeType === 'string'
            && MCP_RESULT_IMAGE_TYPES.includes(block.mimeType) && block.data.length <= MCP_RESULT_IMAGE_MAX_BASE64
            && images.length < MCP_RESULT_IMAGES_MAX
          ) {
            images.push({ data: block.data, mimeType: block.mimeType });
          }
        }
      }

      // 2. Combine parts (fallback to JSON.stringify if no content extracted). A caller that
      //    wants only the tool's answer (mcp_tool hooks) gets its structured content or nothing.
      const text = parts.join('\n')
        || (options?.answerOnly ? (result.structuredContent !== undefined ? JSON.stringify(result.structuredContent) : '') : JSON.stringify(result));
      if (result.isError) {
        this.outputLog(slug, 'warn', `Tool ${originalName} returned an error after ${Date.now() - callStartedAt} ms: ${text.slice(0, 500)}`);
      }

      // 3. Centralized binary + large response handling (error results pass through as-is)
      return {
        content: result.isError || options?.raw || options?.answerOnly ? text : await this.guardText(text, proxyName, args, options?.intent),
        isError: !!result.isError,
        ...(images.length > 0 && !result.isError && !options?.answerOnly ? { images } : {}),
      };
    } catch (err) {
      this.outputLog(slug, 'error', `Tool ${originalName} failed after ${Date.now() - callStartedAt} ms: ${errorMessage(err)}`);
      if (isTimeoutError(err)) {
        const limit = timeoutMs ?? DEFAULT_MCP_REQUEST_TIMEOUT_MS;
        return {
          content: `${MCP_TIMEOUT_MESSAGE} MCP tool "${originalName}" (source: ${slug}) gave no answer within ${formatSeconds(limit)} (Network Timeout in Settings → MCP Servers). Details: ${errorMessage(err)}`,
          isError: true,
          sourceSlug: slug,
        };
      }
      return {
        content: `MCP tool "${originalName}" (source: ${slug}) failed: ${err instanceof Error ? err.message : String(err)}`,
        isError: true,
        sourceSlug: slug,
      };
    }
  }

  /**
   * Check if a tool name is an MCP proxy tool managed by this pool.
   */
  isProxyTool(toolName: string): boolean {
    return this.proxyTools.has(toolName);
  }

  // ============================================================
  // Resources & Prompts
  // ============================================================

  /**
   * The client for a resources/prompts call on a connected source. Throws an
   * error the agent can act on when the source is not connected, is an API
   * source, or its server did not declare the capability (the SDK only checks
   * capabilities in strict mode, so the call would otherwise fail with a vaguer
   * protocol error).
   */
  private requireFeature(slug: string, feature: 'resources' | 'prompts'): PoolClient {
    const client = this.clients.get(slug);
    if (!client) {
      throw new Error(`Source "${slug}" is not connected (it may need authentication or have failed to connect).`);
    }
    if (FEATURE_METHODS[feature].some(method => typeof client[method] !== 'function')) {
      throw new Error(`Source "${slug}" is an API source; only MCP sources offer resources and prompts.`);
    }
    if (!client.getServerCapabilities!()?.[feature]) {
      throw new Error(`Source "${slug}" does not offer ${feature}: its MCP server did not declare the ${feature} capability.`);
    }
    return client;
  }

  /**
   * List a source's resources and resource templates, following pagination up
   * to MAX_LIST_PAGES. Templates are optional within the resources capability
   * (servers without any often answer "method not found"), so a failed template
   * list yields none instead of failing the call.
   */
  async listResources(slug: string): Promise<McpResourceListing> {
    const client = this.requireFeature(slug, 'resources');
    const [resources, templates] = await Promise.allSettled([
      readAllPages(resourcePages(client)),
      readAllPages(resourceTemplatePages(client)),
    ]);
    if (resources.status === 'rejected') throw resources.reason;
    if (templates.status === 'rejected') {
      this.debug(`Could not list resource templates of ${slug}: ${errorMessage(templates.reason)}`);
    }
    const templateItems = templates.status === 'fulfilled' ? templates.value : { items: [], truncated: false };
    return {
      resources: resources.value.items,
      resourceTemplates: templateItems.items,
      truncated: resources.value.truncated || templateItems.truncated,
    };
  }

  /**
   * Read a resource as agent-ready text: text contents joined (with a header per
   * item when there are several), blob contents saved to downloads/ like tool
   * blobs, and the large-result guard tool results get.
   */
  async readResource(slug: string, uri: string): Promise<string> {
    const client = this.requireFeature(slug, 'resources');
    const { contents = [] } = await client.readResource!(uri);
    const parts = contents.map(item => {
      const body = 'text' in item && typeof item.text === 'string'
        ? item.text
        : 'blob' in item && typeof item.blob === 'string'
          ? this.saveBase64(`${slug}_resource`, 'Resource', item.blob, item.mimeType)
            ?? `[Binary content (${item.mimeType ?? 'unknown type'}) could not be saved]`
          : '';
      return contents.length > 1 ? `--- ${item.uri}${item.mimeType ? ` (${item.mimeType})` : ''} ---\n${body}` : body;
    });
    const text = parts.join('\n\n') || `Resource ${uri} has no content.`;
    return this.guardText(text, 'source_read_resource', { sourceSlug: slug, uri });
  }

  /** List a source's prompts, following pagination up to MAX_LIST_PAGES. */
  async listPrompts(slug: string): Promise<McpPromptListing> {
    const client = this.requireFeature(slug, 'prompts');
    const { items, truncated } = await readAllPages(promptPages(client));
    return { prompts: items, truncated };
  }

  /**
   * Get a prompt with its arguments filled in, rendered as text: a role header
   * per message, text as-is, embedded text resources inlined, binary parts saved
   * to downloads/, and the large-result guard tool results get.
   */
  async getPrompt(slug: string, name: string, args?: Record<string, string>): Promise<string> {
    const client = this.requireFeature(slug, 'prompts');
    const result = await client.getPrompt!(name, args);
    const sections = (result.messages ?? []).map(message => `[${message.role}]\n${this.renderPromptContent(slug, message.content)}`);
    if (sections.length === 0) return `Prompt "${name}" returned no messages.`;
    const text = [...(result.description ? [`Description: ${result.description}`] : []), ...sections].join('\n\n');
    return this.guardText(text, 'source_get_prompt', { sourceSlug: slug, name, ...(args ? { arguments: args } : {}) });
  }

  private renderPromptContent(slug: string, content: ContentBlock): string {
    switch (content.type) {
      case 'text':
        return content.text;
      case 'resource': {
        const { resource } = content;
        const label = `${resource.uri}${resource.mimeType ? ` (${resource.mimeType})` : ''}`;
        if ('text' in resource && typeof resource.text === 'string') return `[Resource ${label}]\n${resource.text}`;
        if ('blob' in resource && typeof resource.blob === 'string') {
          return this.saveBase64(`${slug}_resource`, 'Resource', resource.blob, resource.mimeType)
            ?? `[Binary resource ${label} could not be saved]`;
        }
        return `[Resource ${label}]`;
      }
      case 'image':
      case 'audio': {
        const kind = content.type === 'image' ? 'Image' : 'Audio';
        return this.saveBase64(`${slug}_prompt`, kind, content.data, content.mimeType)
          ?? `[${kind} (${content.mimeType}) could not be saved]`;
      }
      case 'resource_link':
        return `[Resource link: ${content.uri}${content.name ? ` (${content.name})` : ''}. Read it with source_read_resource.]`;
      default:
        return `[${(content as { type?: string }).type ?? 'Unknown'} content omitted]`;
    }
  }

  // ============================================================
  // Content handling (shared by tool, resource and prompt results)
  // ============================================================

  /**
   * Decode base64 MCP content (image/audio blocks, resource blobs) into the
   * session's downloads/ folder and describe it for the agent. Null when there
   * is no session folder or the save failed.
   */
  private saveBase64(label: string, kind: string, data: string, mimeType?: string): string | null {
    if (!this.sessionPath) return null;
    try {
      const buffer = Buffer.from(data, 'base64');
      const ext = detectExtensionFromMagic(buffer) || getMimeExtension(mimeType ?? null) || '.bin';
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const filename = `${sanitizeFilename(label)}_${timestamp}${ext}`;
      const saved = saveBinaryResponse(this.sessionPath, filename, buffer, mimeType ?? null);
      return saved.type === 'file_download' ? `[${kind} saved: ${saved.path} (${saved.sizeHuman})]` : null;
    } catch {
      // Base64 decode failed
      return null;
    }
  }

  /** Large results are saved to long_responses/ and replaced by a summary or preview. */
  private async guardText(text: string, toolName: string, input: Record<string, unknown>, intent?: string): Promise<string> {
    if (!this.sessionPath) return text;
    const guarded = await guardLargeResult(text, {
      sessionPath: this.sessionPath,
      toolName,
      input,
      intent,
      summarize: this.summarizeCallback,
    });
    return guarded ?? text;
  }
}

/** Short transport description for the Output panel (no headers, env or args: they may hold secrets). */
function describeTransport(config: McpClientConfig): string {
  if (config.transport === 'stdio') return `stdio: ${config.command}`;
  try {
    const url = new URL(config.url);
    return `http: ${url.origin}${url.pathname}`;
  } catch {
    return 'http';
  }
}
