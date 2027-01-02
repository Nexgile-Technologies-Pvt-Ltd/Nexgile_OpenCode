/**
 * Starting the Pi subprocess, its stderr buffer and the proxy tool definitions sent to it.
 *
 * Part of PiAgent, split out of pi-agent.ts (issue #90). Functions that take
 * `this: PiAgent` are the bodies of PiAgent methods; the class delegates to them.
 */

import { isToolOfferedInMode, PI_GROUP_TOOLS, piDisabledToolsForMode } from '../../modes/tool-groups.ts'
import { UPDATE_TODO_LIST_TOOL_NAME } from '../core/todo-checklist.ts'
import { teamToolsOffered } from '../../modes/agent-teams/offer.ts'
import { mcpServerNamesLookup } from '../../sources/server-names.ts'
import { spawn } from 'node:child_process'
import { childStartFailure, wrapChildCommand } from '../../utils/child-command-wrapper.ts'
import { bunStartFlags } from '../../utils/bun-start-flags.ts'
import { readLines } from '../../utils/json-lines.ts'
import { getBackendRuntime } from '../backend/internal/driver-types.ts'
import { getLlmConnection } from '../../config/storage.ts'
import { loadProjectById, buildProjectPromptContext } from '../../projects/storage.ts'
import type { ProjectPromptContext } from '../../projects/types.ts'
import { getCredentialManager } from '../../credentials/manager.ts'
import { getSessionToolProxyDefs } from '../backend/pi/session-tool-defs.ts'
import { PI_TOOLS_NOT_FOR_HELPERS } from '../core/helper-tools.ts'
import { getSessionAsHelper, getSessionHelpers, isPromptOnlySession, isSessionKeptApart, isSpecsAgentSession, isThreadSession, isUnwatchedSession, mistakeLimitOf, sessionTriesOut, threadHasRunSteps, threadLooksIntoAlarm, sessionReadsReviews, threadMeasures, threadTriesOut } from '../session-scoped-tool-callback-registry.ts'
import { SESSION_BACKEND_TOOL_NAMES, type SessionMemoryPolicy } from '@nexgile/session-tools-core'
import type { McpClientPool, ProxyToolDef } from '../../mcp/mcp-pool.ts'
import { proxyToolName } from '../../mcp/proxy-tool-name.ts'
import { isCanonicalBrowserToolName } from '../browser-tool-names.ts'
import { estimateToolDefinitionTokens, getMcpToolSettings, MCP_ALWAYS_LOAD_SHARE, shouldDeferMcpTools, shouldDeferOwnTools, SMALL_WINDOW_TOOLS, type McpToolSettings } from '../../mcp-config/tool-settings.ts'
import { getModelContextWindow } from '../../config/models.ts'
import { connectionModelContextWindow } from '../../config/provider-options.ts'
import { RUN_TOOL_SCRIPT_TOOL_NAME } from '../tool-script/names.ts'
import { describeRunToolScript, RUN_TOOL_SCRIPT_INPUT_SCHEMA, type ScriptTool } from '../tool-script/run-tool-script.ts'
import { join } from 'path'
import { getSessionPath, getSessionPlansPath } from '../../sessions/storage.ts'
import { PI_BACKEND_SESSION_TOOL_NAMES } from './helpers.ts'
import { NO_RULES_TOLD, PiAgent, buildPiSubprocessEnv } from '../pi-agent.ts'
import { directToKeyProxy, getAgentKeyBroker, KEY_PROXY_HOSTS_ENV, KEY_PROXY_PLACEHOLDER_AWS_SECRET, KEY_PROXY_URL_ENV, KeyBrokerRefusal, keyProxyChatGptKey, keyProxyCopilotToken, type AgentKeyGrant } from '../key-broker.ts'
import { bedrockRuntimeEndpoint, type ProviderOptions } from '../../config/provider-options.ts'
import { VERTEX_DEFAULT_REGION, vertexEndpoint } from '../../config/provider-catalog.ts'
import { agentSearch, searchesThroughAgentView } from '../../sandbox/agent-view.ts'
import { COMMAND_ENV_DENY_ENV } from '../../sandbox/command-env.ts'
import { isSandboxForced } from '../../sandbox/settings.ts'
import { closedToFileTools } from '../core/cloud-path-guard.ts'
import { forChat } from '../../rule-sets/in-force.ts'
import { getSecretCommandEnv } from '../extra-env.ts'

/**
 * Look up the bound project (if any) and return a snapshot for system-prompt injection.
 * Mirrors ClaudeAgent.resolveProjectContext — safe to call on every turn since the
 * project config file is small.
 */
export function resolveProjectContext(this: PiAgent, memoryPolicy?: SessionMemoryPolicy): ProjectPromptContext | null {
  const projectId = this.config.session?.projectId;
  // Memory off: the project block keeps its context and assets but no memory.
  const memoryMode = memoryPolicy?.mode ?? 'learn';
  if (!projectId) return null;

  try {
    const root = this.config.workspace.rootPath;
    const project = loadProjectById(root, projectId);
    if (!project) return null;
    return buildProjectPromptContext(root, project, memoryMode);
  } catch (error) {
    this.debug(`[resolveProjectContext] Failed to load project ${projectId}: ${error instanceof Error ? error.message : error}`);
    return null;
  }
}

export function recordStderr(this: PiAgent, chunk: string): void {
  if (!chunk) return;
  // If a single chunk is larger than the cap, keep only its tail so the
  // buffer always holds the most-recent output even in pathological cases.
  const effective = chunk.length > PiAgent.STDERR_BUFFER_MAX_BYTES
    ? chunk.slice(chunk.length - PiAgent.STDERR_BUFFER_MAX_BYTES)
    : chunk;
  this.stderrBuffer.push(effective);
  this.stderrBufferBytes += effective.length;
  // Drop oldest chunks until we're back under the cap, but always keep at
  // least one entry so a single-chunk tail survives.
  while (this.stderrBufferBytes > PiAgent.STDERR_BUFFER_MAX_BYTES && this.stderrBuffer.length > 1) {
    const dropped = this.stderrBuffer.shift()!;
    this.stderrBufferBytes -= dropped.length;
  }
}

/**
 * Guardrail: ensure every backend-mode session tool from core is implemented here.
 * This fails fast in development/CI instead of surfacing as runtime "Unknown session tool".
 */
export function assertBackendSessionToolParity(this: PiAgent): void {
  const missing = [...SESSION_BACKEND_TOOL_NAMES].filter(
    (name) => !PI_BACKEND_SESSION_TOOL_NAMES.has(name),
  );

  if (missing.length > 0) {
    throw new Error(
      `PiAgent missing backend session tool implementations: ${missing.join(', ')}`,
    );
  }
}

// ============================================================
// Subprocess Management
// ============================================================

/**
 * Ensure the subprocess is spawned and ready.
 * Lazy initialization -- spawns on first use.
 */
export async function ensureSubprocess(this: PiAgent): Promise<void> {
  if (this.subprocess && this.subprocessReady) {
    await this.subprocessReady;
    return;
  }
  // A start already under way: wait for it. spawnSubprocess sets `subprocess` only after its
  // awaits (credentials, provider env), so a second caller in that time started a second process:
  // the chat's emoji reaction asks the session's agent just as its turn starts (#561), and the
  // turn's prompt and the reaction went to two processes, one of them left running. (Checked
  // after the process exists: the start's own requests once it is ready come back here.)
  if (this.subprocessStarting) {
    await this.subprocessStarting;
    return;
  }

  const starting = this.spawnSubprocess();
  this.subprocessStarting = starting;
  try {
    await starting;
  } finally {
    if (this.subprocessStarting === starting) this.subprocessStarting = null;
  }
}

/**
 * Spawn the pi-agent-server subprocess and set up JSONL communication.
 */
export async function spawnSubprocess(this: PiAgent): Promise<void> {
  const runtime = getBackendRuntime(this.config);
  const piServerPath = runtime.paths?.piServer;
  if (!piServerPath) {
    throw new Error('piServerPath not configured. Cannot spawn Pi subprocess.');
  }

  const nodePath = runtime.paths?.node || process.execPath;
  const cwd = this.resolvedCwd();
  this.subprocessCwd = cwd;

  this.debug(`Spawning Pi subprocess: ${nodePath} ${piServerPath}`);
  this.resetSubprocessErrorDedup();

  // Set up ready promise before spawning
  this.subprocessReady = new Promise<void>((resolve, reject) => {
    this.subprocessReadyResolve = resolve;
    this.subprocessReadyReject = reject;
  });
  // Callers awaiting it see a failure; an exit nobody waits for must not become an unhandled rejection
  this.subprocessReady.catch(() => {});

  // Build session ID and session dir path upfront (used for spawn env + init command)
  const sessionId = this.config.session?.id || `agent-${Date.now()}`;
  const sessionDir = this.config.session
    ? join(this.config.workspace.rootPath, 'sessions', sessionId)
    : undefined;

  // Build spawn args — optionally preload the network interceptor
  // for tool metadata injection/capture across all API formats.
  const args = [piServerPath];
  const interceptorPath = runtime.paths?.interceptor;
  if (interceptorPath) {
    args.unshift('--require', interceptorPath);
  }
  // The subprocess starts in the session's folder (a checkout an agent writes): Bun must not read its bunfig.toml
  // (a preload would run outside the sandbox, with the session's credentials) nor its .env (RUN-21)
  args.unshift(...bunStartFlags(nodePath));

  // Resolve credentials before spawning so we can derive AWS env vars
  // from the same fetch that produces piAuth (single source of truth).

  // For Copilot OAuth: preemptively refresh the short-lived Copilot token
  // before fetching credentials, so getPiAuth() picks up a fresh token.
  // refreshAndPushTokens guards this.subprocess internally — safe to call pre-spawn.
  if (this.config.authType === 'oauth' && runtime.piAuthProvider === 'github-copilot') {
    const slug = this.config.connectionSlug || 'pi';
    const stored = await getCredentialManager().getLlmOAuth(slug);
    if (stored?.refreshToken && (!stored.expiresAt || stored.expiresAt < Date.now() + 5 * 60_000)) {
      this.debug('Copilot token expired or expiring soon — refreshing before session start');
      await this.refreshAndPushTokens();
    }
  }

  // Retrieve auth credentials for the subprocess.
  // Custom endpoint mode must NOT fall back to global API keys — keyless local endpoints
  // are valid, and non-local endpoints should fail explicitly instead of using unrelated creds.
  // Neither may a connection of another provider: the legacy key is an Anthropic key.
  let piAuth = await this.getPiAuth();
  const isCustomEndpointMode = !!runtime.customEndpoint;
  const mayUseLegacyKey = !runtime.piAuthProvider || runtime.piAuthProvider === 'anthropic';
  let legacyApiKey = (!piAuth && !isCustomEndpointMode && mayUseLegacyKey) ? await this.getApiKey() : undefined;
  if (isCustomEndpointMode && !piAuth) {
    this.debug('Custom endpoint mode: no provider credential configured, sending empty API key');
  }

  // RUN-20: in the cloud runner the subprocess never holds the provider key. It gets a token for this session and the
  // runner's key proxy address; its network interceptor sends the provider's requests there, and the proxy puts the
  // key in place of the token. A credential the proxy cannot stand in for (a sign-in, Google credentials that sign
  // each request) is refused before anything starts.
  // RUN-23: Bedrock's AWS SDK does not go through the interceptor: its endpoint becomes the proxy's address for the
  // connection's runtime endpoint (sent as the VPC endpoint the Pi server registers), and access keys become the
  // token as access key id with a placeholder secret; the proxy signs each request again with the real keys.
  // Gemini on Vertex AI: the token is sent as the client's API key to the project's location (its base URL), and the
  // proxy sends the access token the runner mints from the service account key instead.
  // A ChatGPT sign-in: the client reads the account from its key, so the key is a stand-in JWT naming the account with
  // the token as its last part (`keyProxyChatGptKey`); the runner refreshes the sign-in and the proxy sends it.
  // A GitHub Copilot sign-in: the client reads its API host from its Copilot token, so that is a stand-in naming the
  // grant's host with the token after it (`keyProxyCopilotToken`), never running out; no GitHub token goes with it.
  const connection = this.config.connectionSlug ? getLlmConnection(this.config.connectionSlug) : null;
  const connectionOptions: ProviderOptions | undefined = connection?.providerOptions;
  const vertex = runtime.piAuthProvider === 'google-vertex' && connection?.vertex ? vertexEndpoint(connection.vertex.projectId, connection.vertex.region || VERTEX_DEFAULT_REGION) : null;
  const bedrockEndpoint = runtime.piAuthProvider === 'amazon-bedrock'
    ? bedrockRuntimeEndpoint(connectionOptions?.bedrock, piAuth?.credential.type === 'iam' ? piAuth.credential.region : undefined)
    : null;
  let keyGrant: AgentKeyGrant | null;
  let keyedByGrant = false;
  let providerOptions = connectionOptions;
  let initBaseUrl = runtime.baseUrl;
  try {
    keyGrant = await grantProviderKey.call(this, {
      sessionId,
      piProvider: runtime.piAuthProvider,
      baseUrl: bedrockEndpoint?.url ?? vertex?.locationBase ?? runtime.baseUrl,
      hasCredential: !!piAuth || !!legacyApiKey,
      interceptor: !!interceptorPath,
    });
    if (keyGrant && bedrockEndpoint) {
      const proxied = keyGrant.proxied(bedrockEndpoint.url);
      if (!proxied) {
        keyGrant.revoke();
        throw new KeyBrokerRefusal('The cloud could not route this Amazon Bedrock connection through the runner\'s key proxy.');
      }
      providerOptions = { ...connectionOptions, bedrock: { ...connectionOptions?.bedrock, region: bedrockEndpoint.region, vpcEndpoint: proxied.replace(/\/+$/, '') } };
    }
    if (keyGrant && connection?.vertex && runtime.piAuthProvider === 'google-vertex') {
      if (!vertex) {
        keyGrant.revoke();
        throw new KeyBrokerRefusal('The cloud could not route this Vertex AI connection through the runner\'s key proxy: its project or region is not one Vertex AI has.');
      }
      initBaseUrl = vertex.locationBase;
      piAuth = { provider: runtime.piAuthProvider, credential: { type: 'api_key', key: keyGrant.token } };
    }
    if (keyGrant && runtime.piAuthProvider === 'openai-codex' && piAuth?.credential.type === 'api_key') {
      try {
        piAuth = { ...piAuth, credential: { type: 'api_key', key: keyProxyChatGptKey(piAuth.credential.key, keyGrant.token) } };
      } catch (error) {
        keyGrant.revoke();
        throw error;
      }
      keyedByGrant = true;
    }
    if (keyGrant && runtime.piAuthProvider === 'github-copilot' && piAuth?.credential.type === 'oauth') {
      try {
        if (keyGrant.hosts.length !== 1) throw new KeyBrokerRefusal('The cloud could not route this GitHub Copilot connection through the runner\'s key proxy.');
        piAuth = { ...piAuth, credential: { type: 'oauth', access: keyProxyCopilotToken(keyGrant.hosts[0]!, keyGrant.token), refresh: '', expires: Number.MAX_SAFE_INTEGER } };
      } catch (error) {
        keyGrant.revoke();
        throw error;
      }
      keyedByGrant = true;
    }
    // Any other sign-in would hand the agent its refresh token: none reaches a subprocess in the cloud
    if (keyGrant && piAuth?.credential.type === 'oauth' && !keyedByGrant) {
      keyGrant.revoke();
      throw new KeyBrokerRefusal('This sign-in cannot go through the runner\'s key proxy, so the cloud cannot keep it out of the agent.');
    }
  } catch (error) {
    this.subprocessReadyReject?.(error instanceof Error ? error : new Error(String(error)));
    throw error;
  }
  if (keyGrant) {
    if (piAuth?.credential.type === 'api_key' && !keyedByGrant) piAuth = { ...piAuth, credential: { type: 'api_key', key: keyGrant.token } };
    if (piAuth?.credential.type === 'iam') {
      const { region } = piAuth.credential;
      piAuth = { ...piAuth, credential: { type: 'iam', accessKeyId: keyGrant.token, secretAccessKey: KEY_PROXY_PLACEHOLDER_AWS_SECRET, ...(region ? { region } : {}) } };
    }
    if (legacyApiKey) legacyApiKey = keyGrant.token;
    // An endpoint without a key: the token says whose requests these are, and goes no further than the proxy (CTL-1)
    else if (!piAuth) legacyApiKey = keyGrant.token;
  }

  // Derive AWS env vars from the piAuth credential (single fetch, no race).
  const awsEnv = this.buildAwsEnv(piAuth, runtime);
  const providerEnv = await this.buildProviderEnv(runtime);
  const env = forChat(this.config.session?.id, () => buildPiSubprocessEnv({ envOverrides: this.config.envOverrides, awsEnv, providerEnv, sessionDir }));
  this.secretsGiven = forChat(this.config.session?.id, () => Object.keys(getSecretCommandEnv()));
  if (keyGrant) Object.assign(env, keyProxyEnv(env, keyGrant));
  // In a cloud workspace its file tools go by the file that they have open, and what it starts to search does not see what the runner keeps for others (#2305)
  Object.assign(env, searchesThroughAgentView(sessionId, env.PATH));

  // Ended while the credentials were read: nobody would stop the process
  if (this.isEnded) {
    keyGrant?.revoke();
    const ended = new Error('The agent was ended while its process started');
    this.subprocessReadyReject?.(ended);
    throw ended;
  }

  // Spawn the subprocess (through the cloud runner's process limits for the agent when it set them, RUN-09 and RUN-16)
  const launch = wrapChildCommand(nodePath, args, 'agent');
  let child: ReturnType<typeof spawn>;
  try {
    child = spawn(launch.command, launch.args, {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env,
    });
  } catch (error) {
    keyGrant?.revoke();
    throw new Error(childStartFailure(error, cwd), { cause: error });
  }

  this.subprocess = child;
  // This process has no tools yet. What the one before had was still noted here until the end of the start, so a turn
  // that began meanwhile (a request beside it had started the process) sent none, and its agent worked without them.
  this.sentProxyTools = null;
  this.keyGrant = keyGrant;
  // The token dies with the process
  if (keyGrant) {
    const end = () => {
      keyGrant.revoke();
      if (this.keyGrant === keyGrant) this.keyGrant = null;
    };
    child.once('exit', end);
    child.once('error', end);
  }

  // One JSON message per line
  this.stdoutLines = readLines(child.stdout!, (line) => this.handleLine(line));

  // Always capture stderr into a bounded ring buffer so callers (e.g. the
  // connection-test timeout path in factory.ts) can surface it on failure.
  // Keep the NEXGILE_DEBUG-gated log for interactive dev work.
  child.stderr?.setEncoding('utf8').on('data', (text: string) => {
    this.recordStderr(text);
    const trimmed = text.trim();
    if (trimmed) {
      this.debug(`[subprocess stderr] ${trimmed}`);
    }
  });

  // A line for a process that has just ended, or reads no more. Without a listener the error is one of the whole
  // process here, which in a workspace of the cloud holds everybody's chats. The end of the child refuses what waits;
  // one that stays without reading would leave it waiting, so it is ended.
  child.stdin?.on('error', (error) => {
    this.debug(`Subprocess reads no more: ${error.message}`);
    setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }, 2_000).unref();
  });

  // Handle subprocess exit
  child.on('exit', (code, signal) => {
    this.handleSubprocessExit(code, signal);
  });

  child.on('error', (error) => {
    const reason = childStartFailure(error, cwd);
    this.debug(`Subprocess error: ${error.message}`);
    // e.g. the runtime could not be started at all: nothing will ever report ready
    this.subprocessReadyReject?.(new Error(`The agent could not start: ${reason}`));
    this.resetSubprocessErrorDedup();
    this.eventQueue.enqueue({ type: 'error', message: `The agent could not start: ${reason}` });
    this.eventQueue.complete();
  });

  const sessionPath = this.config.session
    ? getSessionPath(this.config.workspace.rootPath, sessionId)
    : '';
  const plansFolderPath = getSessionPlansPath(this.config.workspace.rootPath, sessionId);
  const workingDirectory = this.config.session?.workingDirectory || cwd;

  // Profile model settings (PRV-04): temperature, verbosity, rate limit, custom model info; and the error limit, which a Specs agent has without a profile
  const ownSettings = this.config.connectionSlug ? getLlmConnection(this.config.connectionSlug)?.modelSettings : undefined;
  const mistakeLimit = mistakeLimitOf(sessionId, ownSettings);
  const modelSettings = mistakeLimit > 0 ? { ...ownSettings, consecutiveMistakeLimit: mistakeLimit } : ownSettings;

  // Send init command (flat structure matching subprocess InboundMessage type)
  this.send({
    type: 'init',
    apiKey: legacyApiKey || '',
    model: this._model,
    cwd,
    thinkingLevel: this._thinkingLevel,
    workspaceRootPath: this.config.workspace.rootPath,
    sessionId,
    sessionPath,
    workingDirectory,
    // Multi-root (E2-10): folders the bash sandbox keeps writable besides the working directory
    additionalDirectories: this.config.session?.additionalDirectories ?? [],
    // A session of the Specs agent: its commands see its own folder of the workspace's, not the other chats'
    keptApart: isSessionKeptApart(sessionId),
    plansFolderPath,
    miniModel: this.config.miniModel,
    providerType: this.config.providerType,
    authType: this.config.authType,
    workspaceId: this.config.workspace.id,
    // The only provider the session may authenticate, also without piAuth (`environment` auth).
    piAuthProvider: runtime.piAuthProvider,
    piAuth,
    baseUrl: initBaseUrl,
    customEndpoint: runtime.customEndpoint,
    customModels: runtime.customModels,
    // Provider-specific options (PRV-02): applied to each request by the subprocess
    providerOptions,
    modelSettings,
    autoCompactWindow: this.config.autoCompactWindow,
    // Default terminal profile (#32): the bash tool runs commands in this shell.
    shellProfile: this.shellProfile ?? undefined,
    ripgrepPath: agentSearch('rg') ?? runtime.paths?.ripgrep,
    ...(isSandboxForced() ? { closedPlaces: closedToFileTools({ sessionId, sessionPath }) } : {}),
    // Branch params for Pi SDK session fork
    branchFromSdkSessionId: this.config.session?.branchFromSdkSessionId,
    branchFromSessionPath: this.config.session?.branchFromSessionPath,
    branchFromSdkTurnId: this.config.session?.branchFromSdkTurnId,
  });

  // Before it is asked for anything: which addresses its commands may reach (CTL-6)
  this.rulesTold = NO_RULES_TOLD;
  this.rulesChanged();

  // Wait for subprocess to report ready
  await this.subprocessReady;
  this.debug('Pi subprocess is ready');

  // Ensure auto-compaction is explicitly enabled for embedded sessions.
  // PI defaults this to enabled, but we set it proactively for clarity and resilience.
  try {
    const enabled = await this.requestSetAutoCompaction(true);
    this.debug(`PI auto-compaction enabled: ${enabled}`);
  } catch (error) {
    this.debug(`Failed to configure PI auto-compaction (continuing): ${error instanceof Error ? error.message : String(error)}`);
  }

  this.assertBackendSessionToolParity();
  this.syncProxyTools();
}

/**
 * The tools the subprocess serves through the main process: the session tools (SubmitPlan,
 * source auth, call_llm, etc., executed here when the model calls them) and the sources' tools
 * from the pool.
 */
export function buildProxyToolDefs(this: PiAgent): ProxyToolDef[] {
  if (isPromptOnlySession(this.config.session?.id)) return [];
  // Same visibility filters as Claude (session-scoped-tools.ts): feature flags, the
  // "Built-in browser" setting and the agent profile (coding mode).
  const sessionToolDefs = getSessionToolProxyDefs({
    profile: this._agentProfile,
    hasEnabledSources: this.sourceManager.getIntendedSlugs().size > 0,
    hasProject: !!this.config.session?.projectId,
    // A project's thread reports with report_to_project (THR-04)
    includeThreadReport: isThreadSession(this.config.session?.id),
    // CWK-2: its cloud run has steps
    includeRunSteps: threadHasRunSteps(this.config.session?.id),
    // AUT-6: it looks into an alarm
    includeIncident: threadLooksIntoAlarm(this.config.session?.id),
    includeMeasure: threadMeasures(this.config.session?.id),
    // #2305: a request's comments at a host without a command line
    includeReviews: sessionReadsReviews(this.config.session?.id),
    // CWK-4: its change can be tried out here; or this is the agent that tries one
    includeTryItOut: threadTriesOut(this.config.session?.id),
    includeTryOut: sessionTriesOut(this.config.session?.id),
    // #346: no one watches a thread: it asks the person with a blocked report, not mid-turn (nor an Ask the agent
    // turn, GRN-2, which asks with the Specs tool ask_questions)
    forThread: isUnwatchedSession(this.config.session?.id),
    // Agent Teams' team_message / team_tasks: a team's members, and chats that can start one
    includeTeamTools: teamToolsOffered(this.config.session?.id, this.getMode()),
    forSpecsAgent: isSpecsAgentSession(this.config.session?.id),
    // LIV-3: helpers of its answer, which only read
    forSpecsHelper: getSessionAsHelper(this.config.session?.id) !== undefined,
    includeHelpers: getSessionHelpers(this.config.session?.id) !== undefined,
    // Memory tools follow the session's live memory policy (Off / Use only / Use and learn).
    memory: this.currentMemoryPolicy(),
  }, this.config.session?.id);

  // Patch call_llm description with provider-specific model hint
  if (this.config.miniModel) {
    const callLlmDef = sessionToolDefs.find(d => d.name === 'mcp__session__call_llm');
    if (callLlmDef) {
      callLlmDef.description += `\n\nDefault fast model for this session: ${this.config.miniModel}. Omit the model parameter to use it automatically.`;
    }
  }

  // The session's mode (MSH-01) offers only its groups' tools
  // (a mode limited to some MCP servers, only theirs: MCP-10)
  const mode = this.getMode();
  const serverNames = mcpServerNamesLookup(this.config.workspace.rootPath);
  return piToolDefsFor(this, sessionToolDefs, chatContextWindow(this.getModel(), this.config), name => isToolOfferedInMode(mode, name, serverNames));
}

/** The context window of the chat's model: the connection's number for it, else the known one; undefined when unknown. */
export function chatContextWindow(model: string, config: PiAgent['config']): number | undefined {
  return connectionModelContextWindow(model, getBackendRuntime(config), getModelContextWindow);
}

/**
 * The session tools and the pool's tools as Pi gets them, after the MCP tool settings (MCP-09),
 * read per call so a change reaches the session at its next prompt:
 * - Call MCP tools as code: the MCP sources' tools give way to one `run_tool_script` tool.
 * - Load tools when needed: the MCP sources' tools and the browser tool are sent `deferred`, for
 *   `tool_search` (the Coding Agent defers MCP and browser tools together).
 * API sources' tools are not MCP tools: both settings leave them as they are.
 */
function piToolDefsFor(agent: PiAgent, sessionToolDefs: ProxyToolDef[], window: number | undefined, offered: (name: string) => boolean): ProxyToolDef[] {
  const pool = agent.mcpPool ?? { getConnectedSlugs: () => [], isMcpSource: () => false, isAlwaysLoaded: () => false, getProxyToolDefs: () => [] };
  return piMcpToolDefs(pool, getMcpToolSettings(), () => agent.toolScriptTools(), window, sessionToolDefs, offered);
}

/**
 * The session tools (`sessionDefs`, first) and the pool's tool defs after the MCP tool settings
 * (see piToolDefsFor) that `offered` keeps (the session's mode). Auto measures the deferrable
 * tools together: the MCP tools (unless a script replaces them) and the browser tool. It measures
 * the tools of a server the session is for (`alwaysLoad`) on their own, with more room. In a small context window the
 * session tools are deferred too, except the few a chat cannot go on without (#1258). Exported for tests.
 */
export function piMcpToolDefs(
  pool: Pick<McpClientPool, 'getConnectedSlugs' | 'isMcpSource' | 'getProxyToolDefs'> & Partial<Pick<McpClientPool, 'isAlwaysLoaded'>>,
  settings: McpToolSettings,
  scriptTools: () => ScriptTool[],
  contextWindow: number | undefined,
  sessionDefs: readonly ProxyToolDef[] = [],
  offered: (name: string) => boolean = () => true,
): ProxyToolDef[] {
  const mcpPrefixes = pool.getConnectedSlugs().filter(slug => pool.isMcpSource(slug)).map(slug => proxyToolName(slug, ''));
  const isMcpTool = (name: string) => mcpPrefixes.some(prefix => name.startsWith(prefix));
  let defs = pool.getProxyToolDefs();
  if (settings.toolScripting) {
    defs = defs.filter(def => !isMcpTool(def.name));
    const tools = scriptTools();
    if (tools.length > 0) {
      defs.push({
        name: RUN_TOOL_SCRIPT_TOOL_NAME,
        description: describeRunToolScript(tools),
        inputSchema: { ...RUN_TOOL_SCRIPT_INPUT_SCHEMA, properties: { ...RUN_TOOL_SCRIPT_INPUT_SCHEMA.properties }, required: [...RUN_TOOL_SCRIPT_INPUT_SCHEMA.required] },
      });
    }
  }
  const all = [...sessionDefs, ...defs].filter(def => offered(def.name));
  const isDeferrable = (name: string) => isMcpTool(name) || isCanonicalBrowserToolName(name);
  const keptPrefixes = pool.getConnectedSlugs().filter(slug => pool.isMcpSource(slug) && pool.isAlwaysLoaded?.(slug)).map(slug => proxyToolName(slug, ''));
  const isKept = (name: string) => keptPrefixes.some(prefix => name.startsWith(prefix));
  const defers = (tools: ProxyToolDef[], share?: number) => shouldDeferMcpTools(settings.toolSearch, estimateToolDefinitionTokens(tools), contextWindow, share);
  const deferKept = defers(all.filter(def => isKept(def.name)), MCP_ALWAYS_LOAD_SHARE);
  const deferOthers = defers(all.filter(def => isDeferrable(def.name) && !isKept(def.name)));
  const sessionNames = new Set(sessionDefs.map(def => def.name));
  const isOwn = (name: string) => sessionNames.has(name) && !isCanonicalBrowserToolName(name) && !SMALL_WINDOW_TOOLS.has(name.replace(/^mcp__session__/, ''));
  const deferOwn = shouldDeferOwnTools(all.filter(def => isOwn(def.name)), contextWindow);
  const isDeferred = (name: string) => isOwn(name) ? deferOwn : isDeferrable(name) && (isKept(name) ? deferKept : deferOthers);
  return all.map(def => (isDeferred(def.name) ? { ...def, deferred: true } : def));
}

/** Every tool the subprocess has of its own. */
const PI_BUILT_IN_TOOLS: readonly string[] = [...Object.values(PI_GROUP_TOOLS).flat(), UPDATE_TODO_LIST_TOOL_NAME]

/**
 * Send the subprocess its proxy tools when they changed since the last send. It replaces its set
 * with them and builds its Pi session again at the next prompt, so a tool that drops out (a
 * source turned off, the Coding profile's source tools once no source is left) is gone from then
 * on: before, the subprocess merged them into what it had, and a call to a turned-off source's
 * tool turned the source back on.
 */
export function syncProxyTools(this: PiAgent): void {
  if (!this.subprocess?.stdin?.writable) return;
  const tools = this.buildProxyToolDefs();
  // Pi's own tools the session's mode leaves out (MSH-01). The Specs agent searches the web with the Specs tools, which
  // keep the organisation's switch and its limits. A session that works from its prompt alone has none.
  const disabledTools = isPromptOnlySession(this.config.session?.id)
    ? PI_BUILT_IN_TOOLS
    : [...new Set([...piDisabledToolsForMode(this.getMode()), ...(isSpecsAgentSession(this.config.session?.id) ? ['web_search', 'web_fetch'] : []), ...(getSessionAsHelper(this.config.session?.id) ? PI_TOOLS_NOT_FOR_HELPERS : [])])];
  const json = JSON.stringify([tools, disabledTools]);
  if (json === this.sentProxyTools) return;
  this.send({ type: 'register_tools', tools, disabledTools });
  this.sentProxyTools = json;
  this.debug(`Sent ${tools.length} proxy tools to the subprocess`);
}

/**
 * RUN-20: the key proxy grant for this subprocess, or null without a broker (the desktop) or without a credential to
 * keep out (a keyless endpoint). Throws `KeyBrokerRefusal` when the connection cannot be used that way.
 */
async function grantProviderKey(this: PiAgent, opts: {
  sessionId: string;
  piProvider?: string;
  baseUrl?: string;
  hasCredential: boolean;
  interceptor: boolean;
}): Promise<AgentKeyGrant | null> {
  const broker = getAgentKeyBroker();
  if (!broker || (!opts.hasCredential && !broker.keyless?.())) return null;
  const slug = this.config.connectionSlug;
  if ((!slug || !opts.interceptor) && !opts.hasCredential) return null;
  if (!slug) throw new KeyBrokerRefusal('The cloud runs agents only with an AI connection whose key it holds.');
  // Without the interceptor nothing would send the provider's requests to the proxy
  if (!opts.interceptor) throw new KeyBrokerRefusal('The cloud cannot start this agent: its network interceptor, which sends provider requests through the key proxy, is missing.');
  const grant = await broker.grant({
    sessionId: opts.sessionId,
    connectionSlug: slug,
    backend: 'pi',
    ...(opts.piProvider ? { piProvider: opts.piProvider } : {}),
    ...(opts.baseUrl ? { baseUrl: opts.baseUrl } : {}),
    pid: () => this.subprocess?.pid,
  });
  if (grant) this.debug(`Provider key held by the runner's key proxy (${grant.hosts.length} host(s))`);
  return grant;
}

/**
 * The subprocess's variables for the proxy: its address, the hosts it stands for, and loopback kept off any HTTP proxy.
 * Its Bash commands do not get the two proxy variables (`COMMAND_ENV_DENY_ENV`): a command has no use for the address.
 */
export function keyProxyEnv(env: NodeJS.ProcessEnv, grant: Pick<AgentKeyGrant, 'proxyUrl' | 'hosts'>): Record<string, string> {
  const list = (value: string | undefined, add: string[]) => [...new Set([...(value ?? '').split(',').map(s => s.trim()).filter(Boolean), ...add])].join(',');
  return {
    [KEY_PROXY_URL_ENV]: grant.proxyUrl,
    [KEY_PROXY_HOSTS_ENV]: grant.hosts.join(','),
    ...directToKeyProxy(env),
    [COMMAND_ENV_DENY_ENV]: list(env[COMMAND_ENV_DENY_ENV], [KEY_PROXY_URL_ENV, KEY_PROXY_HOSTS_ENV]),
  };
}
