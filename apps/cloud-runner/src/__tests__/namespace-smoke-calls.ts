/**
 * RUN-10 step 9: the calls that show each offered area of the runner answers (parity with the desktop).
 *
 * One entry per `RPC_CHANNELS` namespace that has at least one `runner` + `available` + `invoke` channel
 * in the cloud table. Each lists one read a viewer may make and, where the namespace has writes, one
 * write on the fixture. A call runs with its channel's `minRole` from the table, never a higher role,
 * so the call also shows that role is enough. `namespace-smoke.test.ts` runs them against a running
 * runner and fails on any error answer.
 *
 * An issue that turns `planned` entries into `available` adds its namespace's calls here. A namespace
 * whose writes all need an outside service (a git host, a registry, an AI provider) names why in
 * `NO_WRITE_SMOKE` instead of a write.
 */

/** What the test makes before the calls run, inside the workspace's own folder. */
export interface SmokeFixture {
  wsId: string
  /** The workspace's folder (the engine workspace's rootPath). */
  root: string
  /** A git repository with one commit, inside `root`. */
  repo: string
  /** A file in the workspace's uploads folder, as WEB-02's upload will place it. */
  upload: string
  sessionId: string
  projectId: string
  projectSlug: string
  pageSlug: string
  /** A doc artifact. */
  docId: string
  /** A sheet artifact. */
  sheetId: string
}

export interface SmokeCall {
  channel: string
  /** The arguments; `earlier` holds the results of the namespace's calls before this one, in order. */
  args?: (fx: SmokeFixture, earlier: unknown[]) => unknown[]
  /**
   * The call starts the runner's sealed Chromium (RUN-15), which always asks for its sandbox. Where the
   * sandbox cannot start for the runner's user (GitHub's Ubuntu, a test that drops root), the answer is the
   * job's "The browser did not start: …": the smoke prints that and counts the call as reaching the runner's
   * sealed pages (without them the answer is CAPABILITY_UNAVAILABLE). The image's artifacts smoke prints for real.
   */
  startsChromium?: true
  /**
   * The call starts a terminal's shell in the runner's pty host (RUN-07), which needs Node.js 22 and node-pty.
   * Where the host cannot start for the runner's user, the answer is "The terminal is not available: …": the smoke
   * prints that and counts the call as reaching the runner's terminals (without them the answer is
   * CAPABILITY_UNAVAILABLE). terminal.integration.test.ts and the image's terminal smoke open shells for real.
   */
  startsPty?: true
}

const ws = (fx: SmokeFixture) => [fx.wsId]
const none = () => []

/** The smoke calls of each namespace (keys are `RPC_CHANNELS` namespace keys), run in order. */
export const SMOKE_CALLS: Readonly<Record<string, readonly SmokeCall[]>> = {
  screen: [{ channel: 'screen:state', args: none }],
  phone: [{ channel: 'phone:state', args: none }],
  containers: [{ channel: 'containers:state', args: none }],
  sideServices: [{ channel: 'side-services:state', args: none }],
  server: [{ channel: 'server:getStatus', args: none }],
  sessions: [
    { channel: 'sessions:get', args: none },
    { channel: 'sessions:getNotes', args: fx => [fx.sessionId] },
    { channel: 'sessions:setNotes', args: fx => [fx.sessionId, 'Smoke notes'] },
  ],
  tasks: [
    { channel: 'tasks:list', args: ws },
    { channel: 'tasks:validate', args: fx => [fx.wsId, 'name: smoke\n'] },
  ],
  workspaces: [{ channel: 'workspaces:get', args: none }],
  window: [{ channel: 'window:getMode', args: none }],
  file: [
    { channel: 'file:exists', args: fx => [`${fx.root}/notes.md`] },
    { channel: 'file:readUserAttachment', args: fx => [fx.upload] },
  ],
  fs: [{ channel: 'fs:listDirectory', args: fx => [fx.root] }],
  theme: [
    { channel: 'theme:getApp', args: none },
    { channel: 'theme:setWorkspaceColorTheme', args: fx => [fx.wsId, null] },
  ],
  system: [{ channel: 'system:versions', args: none }],
  shell: [{ channel: 'shell:openUrl', args: () => ['https://example.com/docs'] }],
  privacy: [{ channel: 'privacy:getCredentialStorage', args: none }],
  // RUN-12: the customer's own OpenTelemetry export (kept off here: no collector), and the MCP and hook output
  telemetry: [
    { channel: 'telemetry:getOtelSettings', args: none },
    { channel: 'telemetry:setOtelSettings', args: () => [{ enabled: false, protocol: 'http/protobuf', includeContent: false }] },
  ],
  output: [
    { channel: 'output:list', args: () => ['mcp'] },
    { channel: 'output:clear', args: () => ['hooks'] },
  ],
  sandbox: [
    { channel: 'sandbox:getSettings', args: none },
    { channel: 'sandbox:getStatus', args: none },
    { channel: 'sandbox:setSettings', args: () => [{ network: 'limited' }] },
  ],
  auth: [{ channel: 'auth:showDeleteSessionConfirmation', args: () => ['Smoke'] }],
  credentials: [{ channel: 'credentials:healthCheck', args: none }],
  onboarding: [
    { channel: 'onboarding:getAuthState', args: none },
    { channel: 'onboarding:deferSetup', args: none },
  ],
  llmConnections: [
    { channel: 'LLM_Connection:list', args: none },
    {
      channel: 'LLM_Connection:save',
      args: () => [{ slug: 'smoke', name: 'Smoke', providerType: 'pi_compat', authType: 'api_key_with_endpoint', createdAt: Date.now() }],
    },
  ],
  settings: [
    { channel: 'settings:getAutoCompactWindow', args: none },
    { channel: 'settings:setAutoCompactWindow', args: () => [null] },
  ],
  pi: [{ channel: 'pi:getApiKeyProviders', args: none }],
  preferences: [
    { channel: 'preferences:read', args: none },
    { channel: 'preferences:write', args: () => ['{}'] },
  ],
  drafts: [
    { channel: 'drafts:getAll', args: none },
    { channel: 'drafts:set', args: fx => [fx.sessionId, { text: 'A draft' }] },
  ],
  sources: [
    { channel: 'sources:get', args: ws },
    {
      channel: 'sources:create',
      args: fx => [fx.wsId, { name: 'Smoke API', provider: 'custom', type: 'api', api: { baseUrl: 'https://example.com', authType: 'none' } }],
    },
  ],
  // WEB-16: a sign-in's status (none is running); starting one needs the hosted callback and platform-api, which
  // source-oauth.integration.test.ts sets up to start and complete one
  oauth: [{ channel: 'oauth:status', args: () => [{ flowId: 'smoke-flow' }] }],
  workspace: [
    { channel: 'workspaceSettings:get', args: ws },
    { channel: 'workspaceSettings:update', args: fx => [fx.wsId, 'name', 'Workspace'] },
  ],
  permissions: [
    { channel: 'permissions:getDefaults', args: none },
    { channel: 'permissions:setPreset', args: fx => [fx.wsId, null] },
  ],
  skills: [
    { channel: 'skills:get', args: fx => [fx.wsId, fx.root] },
    { channel: 'skills:setSuggestionsEnabled', args: () => [true] },
  ],
  plugins: [
    { channel: 'plugins:list', args: ws },
    { channel: 'plugins:commandsSetRunSlashCommand', args: () => [true] },
  ],
  mcpConfig: [
    { channel: 'mcpConfig:serversList', args: ws },
    { channel: 'mcpConfig:serversSetEnabled', args: fx => [fx.wsId, true] },
  ],
  catalog: [{ channel: 'catalog:getSettings', args: none }],
  marketplaces: [{ channel: 'marketplaces:list', args: none }],
  specs: [
    { channel: 'specs:list', args: fx => [fx.wsId, fx.root] },
    { channel: 'specs:create', args: fx => [fx.wsId, { type: 'feature', name: 'smoke-spec', workingDirectory: fx.root }] },
  ],
  steering: [
    { channel: 'steering:list', args: fx => [fx.wsId, fx.root] },
    { channel: 'steering:create', args: fx => [fx.wsId, fx.root, 'workspace', { name: 'smoke', inclusion: 'always', body: 'Answer briefly.' }] },
  ],
  setupImport: [
    { channel: 'setupImport:look', args: fx => [fx.wsId, fx.root] },
    { channel: 'setupImport:take', args: fx => [fx.wsId, fx.root, []] },
  ],
  steeringDocs: [{ channel: 'steeringDocs:generate', args: fx => [fx.wsId, fx.root] }],
  customAgents: [
    { channel: 'customAgents:list', args: fx => [fx.wsId, fx.root] },
    { channel: 'customAgents:create', args: fx => [fx.wsId, fx.root, { scope: 'workspace', id: 'smoke-agent', name: 'Smoke agent', prompt: 'Be brief.' }] },
  ],
  modes: [
    { channel: 'modes:list', args: fx => [fx.wsId, fx.root] },
    { channel: 'modes:setInstructions', args: () => [''] },
  ],
  statuses: [
    { channel: 'statuses:list', args: ws },
    { channel: 'statuses:reorder', args: (fx, [list]) => [fx.wsId, (list as Array<{ id: string }>).map(s => s.id)] },
  ],
  labels: [
    { channel: 'labels:list', args: ws },
    { channel: 'labels:create', args: fx => [fx.wsId, { name: 'Smoke' }] },
  ],
  views: [
    { channel: 'views:list', args: ws },
    { channel: 'views:save', args: (fx, [list]) => [fx.wsId, list] },
  ],
  toolIcons: [{ channel: 'toolIcons:getMappings', args: none }],
  logo: [{ channel: 'logo:getUrl', args: () => ['https://github.com'] }],
  input: [
    { channel: 'input:getPromptSuggestions', args: none },
    { channel: 'input:setPromptSuggestions', args: () => [false] },
  ],
  appearance: [
    { channel: 'appearance:getRichToolDescriptions', args: none },
    { channel: 'appearance:setRichToolDescriptions', args: () => [true] },
  ],
  tools: [
    { channel: 'tools:getBrowserToolEnabled', args: none },
    { channel: 'tools:setBrowserToolEnabled', args: () => [true] },
    { channel: 'tools:getCodeGraphSettings', args: none },
    { channel: 'tools:setCodeGraphEnabled', args: () => [true] },
  ],
  lookBack: [
    { channel: 'lookBack:get', args: fx => [fx.wsId, fx.sessionId] },
    { channel: 'lookBack:getWorkstream', args: fx => [fx.wsId, fx.projectId] },
    { channel: 'lookBack:getState', args: ws },
  ],
  memory: [
    { channel: 'memory:getOverview', args: ws },
    { channel: 'memory:setSettings', args: fx => [fx.wsId, {}] },
  ],
  caching: [
    { channel: 'caching:getExtendedPromptCache', args: none },
    { channel: 'caching:setExtendedPromptCache', args: () => [false] },
  ],
  agentIgnore: [
    { channel: 'agentIgnore:getSettings', args: none },
    { channel: 'agentIgnore:setSettings', args: () => [{}] },
  ],
  rtk: [
    { channel: 'rtk:getEnabled', args: none },
    { channel: 'rtk:setEnabled', args: () => [false] },
  ],
  decisions: [
    { channel: 'decisions:getSettings', args: none },
    { channel: 'decisions:setSettings', args: () => [{}] },
  ],
  git: [
    { channel: 'git:getBranch', args: fx => [fx.repo] },
    { channel: 'git:createWorktree', args: fx => [fx.wsId, { gitDir: `${fx.repo}/.git`, branch: 'smoke-worktree' }, []] },
  ],
  chatContext: [
    { channel: 'chatContext:status', args: fx => [{ provider: 'folder', workingDirectory: fx.root }] },
    // An editor's (the composer's) call: it changes nothing, but needs the editor role
    { channel: 'chatContext:resolve', args: fx => [{ sessionId: fx.sessionId, provider: 'folder', argument: fx.root }] },
  ],
  workbench: [
    { channel: 'workbench:listFiles', args: fx => [fx.root] },
    { channel: 'workbench:writeTextFile', args: fx => [`${fx.root}/notes.md`, 'Smoke notes\n'] },
  ],
  sourceControl: [
    { channel: 'sourceControl:status', args: fx => [fx.repo] },
    { channel: 'sourceControl:createBranch', args: fx => [fx.repo, 'smoke-branch'] },
  ],
  prWatch: [
    { channel: 'prWatch:refresh', args: fx => [fx.sessionId] },
    { channel: 'prWatch:subscribe', args: fx => [fx.sessionId] },
  ],
  automations: [
    { channel: 'automations:get', args: ws },
    { channel: 'automations:createSchedule', args: fx => [{ workspaceId: fx.wsId, name: 'Smoke schedule', prompt: 'Say hello.', cron: '0 9 1 1 *' }] },
  ],
  hooks: [
    { channel: 'hooks:list', args: fx => [fx.wsId, fx.root] },
    { channel: 'hooks:setSettings', args: () => [{ verboseLogging: false }] },
  ],
  resources: [{ channel: 'resources:export', args: fx => [fx.wsId, { sources: 'all', skills: 'all', automations: 'all' }] }],
  review: [
    { channel: 'review:getTurn', args: fx => [fx.sessionId, []] },
    { channel: 'review:apply', args: fx => [fx.sessionId, [], { type: 'accept', scope: 'all' }] },
  ],
  projects: [
    { channel: 'projects:get', args: ws },
    { channel: 'projects:update', args: fx => [fx.wsId, fx.projectSlug, { description: 'Smoke project' }] },
  ],
  threads: [
    { channel: 'threads:getSettings', args: none },
    { channel: 'threads:setSettings', args: () => [{}] },
  ],
  pages: [
    { channel: 'pages:get', args: ws },
    { channel: 'pages:setContent', args: fx => [fx.wsId, fx.pageSlug, '<!doctype html><title>Smoke</title><p>Smoke page</p>'] },
  ],
  artifacts: [
    { channel: 'artifacts:list', args: ws },
    { channel: 'artifacts:get', args: fx => [fx.wsId, fx.sheetId] },
    { channel: 'artifacts:rename', args: fx => [fx.wsId, fx.docId, 'Smoke doc'] },
    { channel: 'artifacts:export', args: fx => [fx.wsId, { id: fx.docId, format: 'md', destination: 'download' }] },
  ],
  managedSettings: [{ channel: 'managedSettings:get', args: none }],
  designSystem: [
    { channel: 'designSystem:get', args: fx => [fx.root] },
    { channel: 'designSystem:edit', args: fx => [fx.root] },
  ],
  // RUN-03: the runner's own channels; with no repository connected the sync reads the list and clones nothing
  cloudWorkspace: [
    { channel: 'cloud-workspace:get-status', args: none },
    { channel: 'cloud-workspace:sync-repositories', args: none },
    // RUN-11: what the provider setup reads (no sign-in is offered until the terms review allows one)
    { channel: 'cloud-workspace:get-provider-policy', args: none },
    // WEB-16: the workspace's sources for SAG-04's picker, and which hosts the egress gateway lets through
    { channel: 'cloud-workspace:list-sources', args: none },
    { channel: 'cloud-workspace:check-egress', args: () => [{ hosts: ['api.github.com', 'example.invalid'] }] },
  ],
  // RUN-11: a sign-in's status reads the workspace's stored tokens (none on a new runner)
  chatgpt: [{ channel: 'chatgpt:getAuthStatus', args: () => ['chatgpt-plus'] }],
  copilot: [{ channel: 'copilot:getAuthStatus', args: () => ['github-copilot'] }],
  // RUN-05: the trusted checkouts and one folder's trust
  trust: [
    { channel: 'trust:list', args: none },
    { channel: 'trust:check', args: fx => [fx.repo] },
    { channel: 'trust:refusal', args: fx => [fx.repo] },
  ],
  // RUN-15: a person's HTML printed to PDF on the runner's sealed pages
  export: [
    { channel: 'export:printHtmlToPdf', args: () => ['<!doctype html><title>Smoke</title><h1>Smoke print</h1>', { cssPageSize: false }], startsChromium: true },
  ],
  // RUN-07: the session's shell opens and closes (a viewer lists the session's terminals)
  terminal: [
    { channel: 'terminal:list', args: fx => [fx.sessionId] },
    { channel: 'terminal:open', args: fx => [fx.sessionId, { cols: 80, rows: 24 }], startsPty: true },
    { channel: 'terminal:close', args: fx => [fx.sessionId] },
  ],
  // RUN-13: a folder's language servers (a viewer reads them); a Markdown file opens and closes without starting one
  lsp: [
    { channel: 'lsp:getState', args: fx => [fx.repo] },
    { channel: 'lsp:didOpen', args: fx => [{ root: fx.repo, path: `${fx.repo}/README.md`, languageId: 'markdown', version: 1, text: '# Smoke\n' }] },
    { channel: 'lsp:ask', args: fx => [{ root: fx.repo, path: `${fx.repo}/README.md`, feature: 'definition', line: 1, column: 3 }] },
    { channel: 'lsp:didSave', args: fx => [fx.repo, [`${fx.repo}/README.md`]] },
    { channel: 'lsp:didClose', args: fx => [fx.repo, `${fx.repo}/README.md`] },
  ],
  // RUN-13: the debugger (every channel needs editor); breakpoints set with no session running start nothing
  debug: [
    { channel: 'debug:launchConfigs', args: fx => [fx.repo] },
    { channel: 'debug:getState', args: fx => [fx.sessionId] },
    { channel: 'debug:setBreakpoints', args: fx => [fx.sessionId, `${fx.repo}/app.js`, [{ line: 1 }]] },
  ],
  // CWK-1: whether a chat knows the specs of its repositories, off and on again for the workspace, and what "@" finds
  coworkSpecs: [
    { channel: 'coworkSpecs:getStatus', args: fx => [fx.wsId, fx.sessionId] },
    { channel: 'coworkSpecs:setEnabled', args: fx => [fx.wsId, false, fx.sessionId] },
    { channel: 'coworkSpecs:setEnabled', args: fx => [fx.wsId, true, null] },
    { channel: 'coworkSpecs:find', args: fx => [fx.wsId, fx.sessionId, 'baskets'] },
  ],
  // RUN-14: the runner's browsers; a manual one opens and closes without a page (Chromium starts on a page)
  browserPane: [
    { channel: 'browser-pane:list', args: none },
    { channel: 'browser-pane:create', args: none },
    { channel: 'browser-pane:destroy', args: (_fx, earlier) => [earlier[1]] },
  ],
  // RUN-18: Settings > Browser; a test account's value saved in the cloud credential store, listed by key name, deleted
  browserSettings: [
    { channel: 'browser-settings:get', args: none },
    { channel: 'browser-settings:check-browser', args: none },
    { channel: 'browser-settings:set-secret', args: () => ['smoke-account', 'Smoke-Value-1'] },
    { channel: 'browser-settings:get-saved-secrets', args: () => [['smoke-account']] },
    { channel: 'browser-settings:delete-secret', args: () => ['smoke-account'] },
  ],
  // RUN-18: recorded workflows; Stop with nothing recording answers no steps, and a recorded journey is saved in the
  // chat's folder (recording itself needs a page: browser-features.integration.test.ts and the image's smoke)
  browserWorkflow: [
    { channel: 'browser-workflow:status', args: none },
    { channel: 'browser-workflow:stop', args: none },
    { channel: 'browser-workflow:save-test', args: fx => [{ sessionId: fx.sessionId, name: 'Smoke journey', steps: [{ type: 'navigate', url: 'https://example.com/', at: 0 }] }] },
  ],
}

/** Namespaces with writes whose smoke has none, and why. */
export const NO_WRITE_SMOKE: Readonly<Record<string, string>> = {
  catalog: 'Its writes install from, or add, an MCP registry on the internet.',
  marketplaces: 'Its writes add or refresh a plugin marketplace from a git host; none is set up on a new runner.',
  trust: 'Its writes take only a connected repository\'s checkout, cloned from a git host; trust-threads.test.ts trusts and untrusts one.',
  screen: 'Its writes start or use the screen, whose programs only the image has, behind cloud.desktop_screen, which is off here; the tests in src/screen drive it.',
  phone: 'Its writes start or use a phone, which takes a machine with virtualisation, behind cloud.phone_emulator, which is off here; the tests in src/phone drive it.',
  containers: 'Its writes start, end or change Docker, whose programs only the image has and which this runner does not have here; the tests in src/containers drive it.',
  sideServices: 'Its writes start, end or empty the databases beside a workspace, whose programs only their images have; the tests in src/side-services drive it.',
  lookBack: 'Its writes are refused without cloud.look_back, which is off here; look-back.test.ts of packages/server-core and apps/web/e2e/look-back.e2e.ts make them.',
  chatgpt: 'Its writes sign in with OpenAI, and the sign-in is not offered in the cloud until the terms review allows it; provider-channels.test.ts and providers-run.test.ts check the refusal.',
  copilot: 'Its writes sign in with GitHub, and the sign-in is not offered in the cloud until the terms review allows it; provider-channels.test.ts and providers-run.test.ts check the refusal.',
}
