/**
 * How each coding agent connects to the Specs MCP endpoint (HND-04): the one source of the setup snippets that
 * `docs/specs/connect-coding-agents.md` shows (a doc test compares them) and the web app's Connect a coding agent page
 * renders with the organisation's own cloud address. Browser-safe: no Node API.
 *
 * Every snippet names the server `nexgile-specs` and the person's `<PLATFORM_PUBLIC_URL>/mcp`. The OAuth form has no
 * secret at all: the client signs in through HND-06 (dynamic registration or its client ID metadata document). The
 * token form reads a personal API token (PLT-14, scopes `specs:read` and `specs:write`) from the environment variable
 * `NEXGILE_TOKEN` (`tokenEnv`; Cursor's is `NEXGILE_MCP_AUTH`) in the client's own syntax, never a literal token; a
 * client whose documentation shows no way to read a header from the environment has no token form.
 *
 * Each client's snippet was written from its documentation page (`docsUrl`) as read on `DOCS_READ_ON`. A client stays
 * `proposed` (the "Proposed" marker of the issue) until a row of the verification record
 * (`connect-snippets.verified.json`, the guide's "Verified setups") passes with the client itself; `verified` names
 * the newest passing row of the last `VERIFIED_FRESH_DAYS` days, so an old check reads "Not verified yet" again.
 */
import verifiedRows from './connect-snippets.verified.json' with { type: 'json' }

/** The clients with a setup, required ones first (HND-04's acceptance needs a passing row for each of those four). */
export const CODING_CLIENTS = ['claude-code', 'cursor', 'vscode-copilot', 'codex-cli', 'windsurf', 'kiro', 'gemini-cli', 'zed', 'jetbrains', 'cline'] as const
export type CodingClient = (typeof CODING_CLIENTS)[number]

export const REQUIRED_CODING_CLIENTS: readonly CodingClient[] = ['claude-code', 'cursor', 'vscode-copilot', 'codex-cli']

/** The server's name in every snippet. */
export const CONNECT_SERVER_NAME = 'nexgile-specs'

/** The environment variable the token forms read (`ConnectSnippet.tokenEnv`), except Cursor's. */
export const CONNECT_TOKEN_ENV = 'NEXGILE_TOKEN'

/**
 * Cursor's token form reads this one instead: Cursor leaves `${env:NAME}` unresolved in `mcp.json` when NAME ends in
 * `_TOKEN`, `_KEY` or `_SECRET` (a known issue its staff confirmed on 2026-12-04 for the Agents Window on macOS and
 * Linux; "any name that doesn't end in one of those three suffixes resolves").
 */
export const CURSOR_TOKEN_ENV = 'NEXGILE_MCP_AUTH'

/** When the documentation pages below were read. */
export const DOCS_READ_ON = '2026-12-03'

/** A passing row older than this no longer counts as verified on the page. */
export const VERIFIED_FRESH_DAYS = 90

/** The test prompt of the guide and the page. */
export const CONNECT_TEST_PROMPT = 'List my Nexgile work items'

export type ConnectAuth = 'oauth' | 'token'

export interface ConnectPlacement {
  /** `project`: a file at the top of the person's repository; `user`: the person's own settings; `command`: run in a terminal. */
  scope: 'project' | 'user' | 'command'
  /** The file (or, for a client set up in its settings screen, where in the settings), when the scope has one. */
  path?: string
}

/** One row of the verification record (the guide's "Verified setups" table). */
export interface ConnectVerification {
  client: CodingClient
  version: string
  os: string
  /** `YYYY-MM-DD`. */
  date: string
  signIn: ConnectAuth
  /** `pass`, `fail` or `not tried`, for sign-in, tools listed, `list_work_items` and `update_work_item_status`. */
  steps: { signIn: ConnectStepResult; toolsListed: ConnectStepResult; listWorkItems: ConnectStepResult; updateStatus: ConnectStepResult }
  /** What the item history showed for the change (for example `MCP`, or `via <client name>`). */
  historyShows: string
  checkedBy: string
  notes: string
}

export type ConnectStepResult = 'pass' | 'fail' | 'not tried'

export interface ConnectSnippet {
  client: CodingClient
  displayName: string
  required: boolean
  placement: ConnectPlacement
  format: 'json' | 'toml' | 'shell'
  /** With the cloud's MCP URL and the server name filled in. */
  text: string
  signIn: ConnectAuth
  /** en.json keys under `specs.connectAgent.steps.*` (named in full, for the i18n lints), in order; `{{path}}` is the placement's path. */
  steps: string[]
  /** The client's documentation page the snippet follows. */
  docsUrl: string
  /** The environment variable the token form reads (`{{env}}` of its steps); absent for OAuth. */
  tokenEnv?: string
  /** True until a passing row of the verification record exists for the client. */
  proposed: boolean
  /** The newest passing row for the client and this sign-in in the last `VERIFIED_FRESH_DAYS` days, if any. */
  verified?: { version: string; os: string; date: string }
}

interface ClientSetup {
  displayName: string
  docsUrl: string
  oauth: (url: string, name: string) => Pick<ConnectSnippet, 'placement' | 'format' | 'text' | 'steps'>
  /** Absent when the client's documentation shows no way to read a header from the environment. */
  token?: (url: string, name: string) => Pick<ConnectSnippet, 'placement' | 'format' | 'text' | 'steps'>
  /** The variable the token form reads, when not `CONNECT_TOKEN_ENV`. */
  tokenEnv?: string
}

const json = (value: unknown): string => JSON.stringify(value, null, 2)
const bearer = (syntax: string) => ({ Authorization: `Bearer ${syntax}` })
const PROJECT_FILE = 'specs.connectAgent.steps.saveProjectFile'
const USER_FILE = 'specs.connectAgent.steps.saveUserFile'
const RUN_COMMAND = 'specs.connectAgent.steps.runCommand'
const EXPORT_TOKEN = 'specs.connectAgent.steps.exportToken'
const TEST_PROMPT = 'specs.connectAgent.steps.testPrompt'

const SETUPS: Record<CodingClient, ClientSetup> = {
  // Verified with 2.1.341, both forms (connect-snippets.verified.json). Claude Code signs in as its client ID metadata
  // document; `claude mcp login <name>` signs in without starting a session.
  'claude-code': {
    displayName: 'Claude Code',
    docsUrl: 'https://code.claude.com/docs/en/mcp',
    oauth: (url, name) => ({
      placement: { scope: 'command' },
      format: 'shell',
      text: `claude mcp add --transport http --scope user ${name} ${url}`,
      steps: [RUN_COMMAND, 'specs.connectAgent.steps.claudeCode.signIn', TEST_PROMPT],
    }),
    token: (url, name) => ({
      placement: { scope: 'project', path: '.mcp.json' },
      format: 'json',
      text: json({ mcpServers: { [name]: { type: 'http', url, headers: bearer(`\${${CONNECT_TOKEN_ENV}}`) } } }),
      steps: [EXPORT_TOKEN, PROJECT_FILE, 'specs.connectAgent.steps.claudeCode.start', TEST_PROMPT],
    }),
  },
  // Proposed until its verification row passes (moved to #580: no Cursor account). cursor.com/docs/mcp redirects to
  // docs.grok.com/build/agents-window/mcp, read again on 2026-12-10: `.cursor/mcp.json`, `mcpServers`, a remote server's
  // `url` and `headers`, `${env:NAME}` in `headers`; names ending in _TOKEN, _KEY or _SECRET are not passed
  // (CURSOR_TOKEN_ENV). test/connect-snippets.format.test.ts checks the snippets against that page.
  cursor: {
    displayName: 'Cursor',
    docsUrl: 'https://cursor.com/docs/mcp',
    tokenEnv: CURSOR_TOKEN_ENV,
    oauth: (url, name) => ({
      placement: { scope: 'project', path: '.cursor/mcp.json' },
      format: 'json',
      text: json({ mcpServers: { [name]: { url } } }),
      steps: [PROJECT_FILE, 'specs.connectAgent.steps.cursor.signIn', TEST_PROMPT],
    }),
    token: (url, name) => ({
      placement: { scope: 'project', path: '.cursor/mcp.json' },
      format: 'json',
      text: json({ mcpServers: { [name]: { url, headers: bearer(`\${env:${CURSOR_TOKEN_ENV}}`) } } }),
      steps: ['specs.connectAgent.steps.cursor.exportToken', PROJECT_FILE, 'specs.connectAgent.steps.cursor.start', TEST_PROMPT],
    }),
  },
  // Proposed until its verification row passes (moved to #580: no Copilot seat). VS Code's Copilot reads the portable
  // `.mcp.json` (`mcpServers`), with `${NAME}` for a variable; the editor's own `.vscode/mcp.json` (`servers`,
  // `${env:NAME}`, `${input:…}`) is its older format. Read again on 2026-12-10; test/connect-snippets.format.test.ts
  // checks the snippets against that page.
  'vscode-copilot': {
    displayName: 'VS Code with GitHub Copilot',
    docsUrl: 'https://code.visualstudio.com/docs/agents/reference/mcp-configuration',
    oauth: (url, name) => ({
      placement: { scope: 'project', path: '.mcp.json' },
      format: 'json',
      text: json({ mcpServers: { [name]: { type: 'http', url } } }),
      steps: [PROJECT_FILE, 'specs.connectAgent.steps.vscodeCopilot.signIn', TEST_PROMPT],
    }),
    token: (url, name) => ({
      placement: { scope: 'project', path: '.mcp.json' },
      format: 'json',
      text: json({ mcpServers: { [name]: { type: 'http', url, headers: bearer(`\${${CONNECT_TOKEN_ENV}}`) } } }),
      steps: [EXPORT_TOKEN, PROJECT_FILE, 'specs.connectAgent.steps.vscodeCopilot.start', TEST_PROMPT],
    }),
  },
  // Verified with 0.175.0, both forms (connect-snippets.verified.json). Codex signs in as its client ID metadata
  // document. `oauth_resource` makes the login send the resource HND-06 requires; 0.173.0 sends it without the line too.
  'codex-cli': {
    displayName: 'OpenAI Codex CLI',
    docsUrl: 'https://learn.chatgpt.com/docs/extend/mcp?surface=cli',
    oauth: (url, name) => ({
      placement: { scope: 'user', path: '~/.codex/config.toml' },
      format: 'toml',
      text: `[mcp_servers.${name}]\nurl = ${tomlString(url)}\noauth_resource = ${tomlString(url)}\n`,
      steps: [USER_FILE, 'specs.connectAgent.steps.codexCli.signIn', TEST_PROMPT],
    }),
    token: (url, name) => ({
      placement: { scope: 'user', path: '~/.codex/config.toml' },
      format: 'toml',
      text: `[mcp_servers.${name}]\nurl = ${tomlString(url)}\nbearer_token_env_var = ${tomlString(CONNECT_TOKEN_ENV)}\n`,
      steps: [EXPORT_TOKEN, USER_FILE, 'specs.connectAgent.steps.codexCli.start', TEST_PROMPT],
    }),
  },
  windsurf: {
    displayName: 'Windsurf',
    docsUrl: 'https://docs.windsurf.com/plugins/cascade/mcp',
    oauth: (url, name) => ({
      placement: { scope: 'user', path: '~/.codeium/windsurf/mcp_config.json' },
      format: 'json',
      text: json({ mcpServers: { [name]: { serverUrl: url } } }),
      steps: [USER_FILE, 'specs.connectAgent.steps.windsurf.signIn', TEST_PROMPT],
    }),
    token: (url, name) => ({
      placement: { scope: 'user', path: '~/.codeium/windsurf/mcp_config.json' },
      format: 'json',
      text: json({ mcpServers: { [name]: { serverUrl: url, headers: bearer(`\${env:${CONNECT_TOKEN_ENV}}`) } } }),
      steps: [EXPORT_TOKEN, USER_FILE, 'specs.connectAgent.steps.windsurf.start', TEST_PROMPT],
    }),
  },
  kiro: {
    displayName: 'Kiro',
    docsUrl: 'https://kiro.dev/docs/mcp/configuration/',
    oauth: (url, name) => ({
      placement: { scope: 'project', path: '.kiro/settings/mcp.json' },
      format: 'json',
      text: json({ mcpServers: { [name]: { url } } }),
      steps: [PROJECT_FILE, 'specs.connectAgent.steps.kiro.signIn', TEST_PROMPT],
    }),
    token: (url, name) => ({
      placement: { scope: 'project', path: '.kiro/settings/mcp.json' },
      format: 'json',
      text: json({ mcpServers: { [name]: { url, headers: bearer(`\${${CONNECT_TOKEN_ENV}}`) } } }),
      steps: [EXPORT_TOKEN, 'specs.connectAgent.steps.kiro.approveEnv', PROJECT_FILE, 'specs.connectAgent.steps.kiro.start', TEST_PROMPT],
    }),
  },
  'gemini-cli': {
    displayName: 'Gemini CLI',
    docsUrl: 'https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md',
    oauth: (url, name) => ({
      placement: { scope: 'command' },
      format: 'shell',
      text: `gemini mcp add --scope user --transport http ${name} ${url}`,
      steps: [RUN_COMMAND, 'specs.connectAgent.steps.geminiCli.signIn', TEST_PROMPT],
    }),
  },
  zed: {
    displayName: 'Zed',
    docsUrl: 'https://zed.dev/docs/ai/mcp.html',
    oauth: (url, name) => ({
      placement: { scope: 'user', path: 'settings.json (zed: open settings file)' },
      format: 'json',
      text: json({ context_servers: { [name]: { url } } }),
      steps: [USER_FILE, 'specs.connectAgent.steps.zed.signIn', TEST_PROMPT],
    }),
  },
  jetbrains: {
    displayName: 'JetBrains AI Assistant',
    docsUrl: 'https://www.jetbrains.com/help/ai-assistant/mcp.html',
    oauth: (url, name) => ({
      placement: { scope: 'user', path: 'Settings | Tools | AI Assistant | Model Context Protocol (MCP)' },
      format: 'json',
      text: json({ mcpServers: { [name]: { url } } }),
      steps: ['specs.connectAgent.steps.jetbrains.addServer', 'specs.connectAgent.steps.jetbrains.signIn', TEST_PROMPT],
    }),
  },
  cline: {
    displayName: 'Cline',
    docsUrl: 'https://docs.cline.bot/mcp/connecting-to-a-remote-server',
    oauth: (url, name) => ({
      placement: { scope: 'user', path: 'cline_mcp_settings.json (Configure MCP Servers)' },
      format: 'json',
      text: json({ mcpServers: { [name]: { type: 'streamableHttp', url } } }),
      steps: [USER_FILE, 'specs.connectAgent.steps.cline.signIn', TEST_PROMPT],
    }),
  },
}

/** A TOML basic string: JSON's escaping is valid TOML for the characters a URL or a variable name holds. */
function tomlString(value: string): string {
  return JSON.stringify(value)
}

/** Why `mcpUrl` cannot go in a snippet, or null: an absolute http(s) URL whose path ends in `/mcp`, no credentials. */
export function mcpUrlProblem(mcpUrl: string): string | null {
  let u: URL
  try {
    u = new URL(mcpUrl)
  } catch {
    return 'not a URL'
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'not http(s)'
  if (u.username || u.password) return 'holds credentials'
  if (!u.pathname.endsWith('/mcp') || u.search || u.hash) return 'does not end in /mcp'
  if (u.href !== mcpUrl) return 'not in its normal form'
  if (/[\s"'\\`$]/.test(mcpUrl)) return 'holds a character a snippet cannot carry'
  return null
}

/** The verification record (its test checks every row with `verificationProblems` and compares it with the guide's table). */
export const CONNECT_VERIFICATIONS: readonly ConnectVerification[] = verifiedRows as ConnectVerification[]

const STEP_RESULTS: readonly ConnectStepResult[] = ['pass', 'fail', 'not tried']
const STEP_NAMES = ['signIn', 'toolsListed', 'listWorkItems', 'updateStatus'] as const

/** What is wrong with each row of a verification record, as `row <n>: <problem>` lines (none when every row is whole). */
export function verificationProblems(rows: readonly unknown[]): string[] {
  const problems: string[] = []
  rows.forEach((value, i) => {
    const say = (problem: string) => problems.push(`row ${i + 1}: ${problem}`)
    if (typeof value !== 'object' || value === null) return say('not an object')
    const row = value as Record<string, unknown>
    const fields = ['client', 'version', 'os', 'date', 'signIn', 'steps', 'historyShows', 'checkedBy', 'notes']
    for (const key of Object.keys(row)) if (!fields.includes(key)) say(`unknown field ${key}`)
    if (!CODING_CLIENTS.includes(row.client as CodingClient)) say(`unknown client ${JSON.stringify(row.client)}`)
    for (const key of ['version', 'os', 'checkedBy'] as const) if (typeof row[key] !== 'string' || !(row[key] as string).trim()) say(`${key} is empty`)
    for (const key of ['historyShows', 'notes'] as const) if (typeof row[key] !== 'string') say(`${key} is not text`)
    if (typeof row.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || Number.isNaN(Date.parse(`${row.date}T00:00:00Z`))) say('date is not YYYY-MM-DD')
    if (row.signIn !== 'oauth' && row.signIn !== 'token') say('signIn is neither oauth nor token')
    const steps = row.steps as Record<string, unknown> | undefined
    if (typeof steps !== 'object' || steps === null) return say('steps is missing')
    for (const name of STEP_NAMES) if (!STEP_RESULTS.includes(steps[name] as ConnectStepResult)) say(`steps.${name} is not pass, fail or not tried`)
    for (const key of Object.keys(steps)) if (!(STEP_NAMES as readonly string[]).includes(key)) say(`unknown step ${key}`)
  })
  return problems
}

const passed = (row: ConnectVerification): boolean => Object.values(row.steps).every((r) => r === 'pass')

/** The newest passing row of `client` (for `signIn`, or either when not given). */
export function latestVerification(client: CodingClient, signIn?: ConnectAuth, rows: readonly ConnectVerification[] = CONNECT_VERIFICATIONS): ConnectVerification | null {
  const ok = rows.filter((r) => r.client === client && (signIn === undefined || r.signIn === signIn) && passed(r))
  return ok.sort((a, b) => b.date.localeCompare(a.date))[0] ?? null
}

/** `YYYY-MM-DD`, `days` before `today` (a `YYYY-MM-DD` date, read as UTC). */
function daysBefore(today: string, days: number): string {
  return new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)
}

/**
 * The snippets for `mcpUrl` with `auth`, required clients first. A client without a token form is left out of the
 * token snippets. Throws on a URL that cannot go in a snippet (`mcpUrlProblem`). `today` (`YYYY-MM-DD`, default the
 * current UTC date) decides which passing rows are recent enough to show as verified.
 */
export function connectSnippets(opts: { mcpUrl: string; serverName?: string; auth: ConnectAuth; today?: string; rows?: readonly ConnectVerification[] }): ConnectSnippet[] {
  const problem = mcpUrlProblem(opts.mcpUrl)
  if (problem) throw new Error(`The MCP URL ${JSON.stringify(opts.mcpUrl.slice(0, 200))} ${problem}.`)
  const name = opts.serverName ?? CONNECT_SERVER_NAME
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(name)) throw new Error('The server name must be lower-case letters, digits and dashes.')
  const rows = opts.rows ?? CONNECT_VERIFICATIONS
  const since = daysBefore(opts.today ?? new Date().toISOString().slice(0, 10), VERIFIED_FRESH_DAYS)
  const out: ConnectSnippet[] = []
  for (const client of CODING_CLIENTS) {
    const setup = SETUPS[client]
    const form = opts.auth === 'oauth' ? setup.oauth : setup.token
    if (!form) continue
    const latest = latestVerification(client, opts.auth, rows)
    const row = latest && latest.date >= since ? latest : null
    out.push({
      client,
      displayName: setup.displayName,
      required: REQUIRED_CODING_CLIENTS.includes(client),
      ...form(opts.mcpUrl, name),
      signIn: opts.auth,
      docsUrl: setup.docsUrl,
      ...(opts.auth === 'token' ? { tokenEnv: setup.tokenEnv ?? CONNECT_TOKEN_ENV } : {}),
      proposed: latestVerification(client, undefined, rows) === null,
      ...(row ? { verified: { version: row.version, os: row.os, date: row.date } } : {}),
    })
  }
  return out
}

/** Whether `client` has a token form. */
export function hasTokenForm(client: CodingClient): boolean {
  return SETUPS[client].token !== undefined
}

// ---------------------------------------------------------------------------------------------------------------
// CAG-2: the `nexgile-work-item` skill, downloaded from the page and put where each client reads skill folders

/** The skill the page offers (`@nexgile/spec-model`'s `WORK_ITEM_SKILL_NAME`; this package does not depend on it). */
export const WORK_ITEM_SKILL_FOLDER = 'nexgile-work-item'
/** The download's file name: a zip holding the folder `nexgile-work-item/`. */
export const WORK_ITEM_SKILL_ZIP = `${WORK_ITEM_SKILL_FOLDER}.zip`
/** When each client's skills documentation (`docsUrl`) was read for the folders below. */
export const SKILL_DOCS_READ_ON = '2026-12-19'
/** The item key the example prompts use. */
export const SKILL_EXAMPLE_KEY = 'SPD-12'

export interface SkillInstall {
  client: CodingClient
  displayName: string
  /** The folder, relative to the top of the repository, that the skill folder goes in, so everyone in the repository gets it. */
  projectDir: string
  /** The folder for every repository of the person, or null where the client documents none. */
  personalDir: string | null
  /** What the person types to start it on an item (the client's own syntax), or null where the client starts a skill only on its own. */
  invoke: string | null
  /** en.json keys under `specs.connectAgent.skill.steps.*` (named in full, for the i18n lints), in order. */
  steps: string[]
  /** The client's documentation page on skills. */
  docsUrl: string
}

const SKILL_UNZIP = 'specs.connectAgent.skill.steps.unzip'
const SKILL_PROJECT = 'specs.connectAgent.skill.steps.project'
const SKILL_PERSONAL = 'specs.connectAgent.skill.steps.personal'
const SKILL_CONNECTED = 'specs.connectAgent.skill.steps.connected'
const SKILL_INVOKE = 'specs.connectAgent.skill.steps.invoke'
const SLASH = `/${WORK_ITEM_SKILL_FOLDER} ${SKILL_EXAMPLE_KEY}`
const DOLLAR = `$${WORK_ITEM_SKILL_FOLDER} ${SKILL_EXAMPLE_KEY}`
const COMMON = [SKILL_UNZIP, SKILL_PROJECT, SKILL_PERSONAL, SKILL_CONNECTED, SKILL_INVOKE]

/**
 * Where each client reads skill folders (a folder with SKILL.md, the Agent Skills format), from its documentation as
 * read on `SKILL_DOCS_READ_ON`. The project folder is the client's own where it has one; `.agents/skills/` is the
 * shared one that Codex, Zed and JetBrains AI Assistant read.
 */
const SKILL_SETUPS: Record<CodingClient, Omit<SkillInstall, 'client' | 'displayName'>> = {
  'claude-code': { projectDir: '.claude/skills/', personalDir: '~/.claude/skills/', invoke: SLASH, steps: COMMON, docsUrl: 'https://code.claude.com/docs/en/skills' },
  // cursor.com/docs/skills redirects to Cursor's Agents Window documentation on docs.grok.com
  cursor: { projectDir: '.cursor/skills/', personalDir: '~/.cursor/skills/', invoke: SLASH, steps: COMMON, docsUrl: 'https://docs.grok.com/build/agents-window/skills' },
  'vscode-copilot': { projectDir: '.github/skills/', personalDir: '~/.copilot/skills/', invoke: SLASH, steps: COMMON, docsUrl: 'https://code.visualstudio.com/docs/agent-customization/agent-skills' },
  'codex-cli': { projectDir: '.agents/skills/', personalDir: '~/.agents/skills/', invoke: DOLLAR, steps: COMMON, docsUrl: 'https://developers.openai.com/codex/skills' },
  // Windsurf's skills page now redirects to Devin Local's, which still reads `.windsurf/skills/` and `~/.agents/skills/`
  windsurf: { projectDir: '.windsurf/skills/', personalDir: '~/.agents/skills/', invoke: SLASH, steps: COMMON, docsUrl: 'https://docs.windsurf.com/windsurf/cascade/skills' },
  kiro: {
    projectDir: '.kiro/skills/',
    personalDir: '~/.kiro/skills/',
    invoke: SLASH,
    steps: [SKILL_UNZIP, SKILL_PROJECT, SKILL_PERSONAL, 'specs.connectAgent.skill.steps.kiroImport', SKILL_CONNECTED, SKILL_INVOKE],
    docsUrl: 'https://kiro.dev/docs/skills/',
  },
  // Gemini CLI starts a skill itself when a request matches it (`activate_skill`), after asking the person
  'gemini-cli': {
    projectDir: '.gemini/skills/',
    personalDir: '~/.gemini/skills/',
    invoke: null,
    steps: [SKILL_UNZIP, SKILL_PROJECT, SKILL_PERSONAL, SKILL_CONNECTED, 'specs.connectAgent.skill.steps.geminiAsk'],
    docsUrl: 'https://geminicli.com/docs/cli/skills/',
  },
  zed: {
    projectDir: '.agents/skills/',
    personalDir: '~/.agents/skills/',
    invoke: SLASH,
    steps: [SKILL_UNZIP, SKILL_PROJECT, SKILL_PERSONAL, 'specs.connectAgent.skill.steps.zedTrust', SKILL_CONNECTED, SKILL_INVOKE],
    docsUrl: 'https://zed.dev/docs/ai/skills',
  },
  // AI Assistant reads the project's `.agents/skills/`; a folder of the person's own is added in its Skills settings
  jetbrains: {
    projectDir: '.agents/skills/',
    personalDir: null,
    invoke: DOLLAR,
    steps: [SKILL_UNZIP, SKILL_PROJECT, 'specs.connectAgent.skill.steps.jetbrainsSettings', SKILL_CONNECTED, SKILL_INVOKE],
    docsUrl: 'https://www.jetbrains.com/help/ai-assistant/agent-skills.html',
  },
  cline: { projectDir: '.cline/skills/', personalDir: '~/.cline/skills/', invoke: SLASH, steps: COMMON, docsUrl: 'https://docs.cline.bot/customization/skills' },
}

/** One client's install steps for the skill. */
export function skillInstall(client: CodingClient): SkillInstall {
  return { client, displayName: SETUPS[client].displayName, ...SKILL_SETUPS[client] }
}

/** Every client's install steps for the skill, in picker order (required clients first). */
export function skillInstalls(): SkillInstall[] {
  return CODING_CLIENTS.map(skillInstall)
}
