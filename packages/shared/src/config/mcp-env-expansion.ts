/**
 * `${VAR}` expansion in MCP source config, limited to an approved list of variables (issue #17, KR-113).
 *
 * A source's config.json may refer to environment variables of the app's process:
 *
 *   { "mcp": { "transport": "stdio", "command": "${HOME}/bin/server",
 *              "env": { "GITHUB_TOKEN": "${GITHUB_TOKEN}" } } }
 *
 * Only variables on the approved list expand. A reference to any other variable stays as written
 * (the server receives the literal text `${GITHUB_TOKEN}`) and is reported as an issue, so the app
 * can tell the user which variable to approve. An approved variable that is not set also stays as
 * written and is reported, unless the reference carries a fallback: `${VAR:-fallback}`.
 *
 * Expanded fields: stdio `command`, `args` and `env` values; HTTP/SSE `url` and `headers` values.
 * Variable names are not secret, but values can be, so issues name the variable and never a value.
 *
 * Approved-list entries are variable names (`HOME`) or a prefix ending in `*` (`MY_SERVER_*`).
 * Matching ignores case, since Windows treats variable names that way.
 *
 * This module is pure (no Node APIs) so the renderer can use it to show the same warnings.
 */

/**
 * The approved list a fresh install starts with: locations and locale settings that say where
 * things are on this computer, and nothing that is usually a secret.
 */
export const DEFAULT_MCP_APPROVED_ENV_VARS: readonly string[] = [
  'HOME',
  'USER',
  'USERNAME',
  'LOGNAME',
  'PATH',
  'SHELL',
  'LANG',
  'LC_ALL',
  'TMPDIR',
  'TEMP',
  'TMP',
  'XDG_CACHE_HOME',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_RUNTIME_DIR',
  'XDG_STATE_HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMFILES',
  'SYSTEMROOT',
]

/** Where Settings shows the approved list, for messages to the user and the agent. */
export const MCP_ENV_SETTINGS_PATH = 'Settings > Permissions > MCP config variables'

const NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
const ENTRY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*\*?$|^\*$/
/** `${NAME}` or `${NAME:-fallback}`; the fallback cannot contain `}`. */
const REFERENCE_PATTERN = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g

/** The fields of an MCP source config that expansion reads (a subset of McpSourceConfig). */
export interface McpEnvExpandable {
  url?: string
  command?: string
  args?: string[]
  env?: Record<string, string>
  headers?: Record<string, string>
}

export type McpEnvIssueReason = 'not-approved' | 'not-set'

/** A reference that did not expand. */
export interface McpEnvIssue {
  /** The variable name as written in the config. */
  variable: string
  reason: McpEnvIssueReason
  /** The config field holding the reference: `url`, `command`, `args[1]`, `env.API_KEY`, `headers.X-Key`. */
  field: string
}

/** A `${VAR}` reference found in the config, approved or not. */
export interface McpEnvReference {
  variable: string
  field: string
  approved: boolean
}

export interface ExpandOptions {
  /** The approved list (names and `PREFIX_*` entries). */
  approved: readonly string[]
  /** The variables to read values from, usually process.env. */
  env: Record<string, string | undefined>
  /** Look names up ignoring case when there is no exact match (Windows). */
  caseInsensitiveLookup?: boolean
}

/** The approved list as Settings shows it. */
export interface McpApprovedEnvVarSettings {
  /** The list in effect. */
  variables: string[]
  /** True when the user has not changed the list (the default list is in effect). */
  isDefault: boolean
  /** The default list, for a "Reset to defaults" action. */
  defaults: string[]
}

/** Why an approved-list entry is invalid, or null when it is valid. */
export function validateApprovedEnvVarEntry(entry: string): string | null {
  const trimmed = entry.trim()
  if (!trimmed) return 'empty entry'
  if (trimmed === '*') return 'a lone "*" would approve every variable, including secrets; list the variables instead'
  if (!ENTRY_PATTERN.test(trimmed)) {
    return 'use a variable name (letters, digits and _, not starting with a digit), optionally ending in * to match a prefix'
  }
  return null
}

/** Trim, drop blanks and `#` comment lines, and remove duplicates (ignoring case), keeping order. */
export function normalizeApprovedEnvVarList(entries: readonly unknown[] | undefined | null): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of entries ?? []) {
    if (typeof raw !== 'string') continue
    const entry = raw.trim()
    if (!entry || entry.startsWith('#')) continue
    const key = entry.toUpperCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(entry)
  }
  return out
}

/** One entry per line (also accepts commas and spaces), for the Settings text box. */
export function splitApprovedEnvVarText(text: string): string[] {
  return normalizeApprovedEnvVarList(
    text.split('\n').flatMap((line) => (line.trim().startsWith('#') ? [] : line.split(/[\s,]+/))),
  )
}

/** The invalid entries of a list, each with the reason. */
export function findInvalidApprovedEnvVars(entries: readonly string[]): Array<{ entry: string; error: string }> {
  const out: Array<{ entry: string; error: string }> = []
  for (const entry of entries) {
    const error = validateApprovedEnvVarEntry(entry)
    if (error) out.push({ entry, error })
  }
  return out
}

/** Whether the approved list covers this variable name. */
export function isEnvVarApproved(name: string, approved: readonly string[]): boolean {
  const upper = name.toUpperCase()
  for (const raw of approved) {
    const entry = raw.trim().toUpperCase()
    if (!entry || validateApprovedEnvVarEntry(entry)) continue
    if (entry.endsWith('*')) {
      if (upper.startsWith(entry.slice(0, -1))) return true
    } else if (entry === upper) {
      return true
    }
  }
  return false
}

function lookup(name: string, options: ExpandOptions): string | undefined {
  const exact = options.env[name]
  if (exact !== undefined || !options.caseInsensitiveLookup) return exact
  const upper = name.toUpperCase()
  for (const [key, value] of Object.entries(options.env)) {
    if (key.toUpperCase() === upper) return value
  }
  return undefined
}

/** Expand the references in one string. References that do not expand stay as written. */
export function expandEnvString(
  value: string,
  field: string,
  options: ExpandOptions,
  issues: McpEnvIssue[] = [],
): { value: string; issues: McpEnvIssue[] } {
  const expanded = value.replace(REFERENCE_PATTERN, (match, name: string, fallback: string | undefined) => {
    if (!isEnvVarApproved(name, options.approved)) {
      issues.push({ variable: name, reason: 'not-approved', field })
      return match
    }
    const found = lookup(name, options)
    if (found !== undefined && found !== '') return found
    if (fallback !== undefined) return fallback
    if (found === '') return ''
    issues.push({ variable: name, reason: 'not-set', field })
    return match
  })
  return { value: expanded, issues }
}

/**
 * Expand the references in an MCP source config. Returns a copy (the input is not changed) and
 * the references that did not expand.
 */
export function expandMcpConfigEnv<T extends McpEnvExpandable>(
  config: T,
  options: ExpandOptions,
): { config: T; issues: McpEnvIssue[] } {
  const issues: McpEnvIssue[] = []
  const out: T = { ...config }
  const one = (value: string, field: string) => expandEnvString(value, field, options, issues).value

  if (typeof config.url === 'string') out.url = one(config.url, 'url')
  if (typeof config.command === 'string') out.command = one(config.command, 'command')
  if (Array.isArray(config.args)) {
    out.args = config.args.map((arg, i) => (typeof arg === 'string' ? one(arg, `args[${i}]`) : arg))
  }
  if (config.env && typeof config.env === 'object') {
    out.env = Object.fromEntries(
      Object.entries(config.env).map(([key, value]) => [key, typeof value === 'string' ? one(value, `env.${key}`) : value]),
    )
  }
  if (config.headers && typeof config.headers === 'object') {
    out.headers = Object.fromEntries(
      Object.entries(config.headers).map(([key, value]) => [key, typeof value === 'string' ? one(value, `headers.${key}`) : value]),
    )
  }
  return { config: out, issues }
}

/** Every `${VAR}` reference in the config, and whether it is approved (no values needed). */
export function findMcpEnvReferences(config: McpEnvExpandable, approved: readonly string[]): McpEnvReference[] {
  const refs: McpEnvReference[] = []
  const scan = (value: unknown, field: string) => {
    if (typeof value !== 'string') return
    for (const match of value.matchAll(REFERENCE_PATTERN)) {
      const variable = match[1]!
      refs.push({ variable, field, approved: isEnvVarApproved(variable, approved) })
    }
  }
  scan(config.url, 'url')
  scan(config.command, 'command')
  config.args?.forEach((arg, i) => scan(arg, `args[${i}]`))
  for (const [key, value] of Object.entries(config.env ?? {})) scan(value, `env.${key}`)
  for (const [key, value] of Object.entries(config.headers ?? {})) scan(value, `headers.${key}`)
  return refs
}

/** The distinct variable names among the issues with this reason, in order of appearance. */
export function issueVariables(issues: readonly McpEnvIssue[], reason?: McpEnvIssueReason): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const issue of issues) {
    if (reason && issue.reason !== reason) continue
    if (seen.has(issue.variable)) continue
    seen.add(issue.variable)
    out.push(issue.variable)
  }
  return out
}

/**
 * One plain sentence or two for logs, tool results and the agent, e.g.
 * `Source "github" refers to ${GITHUB_TOKEN} (env.GITHUB_TOKEN), which is not on the approved list
 * for MCP config variables, so it was not expanded. To use it, approve GITHUB_TOKEN in Settings >
 * Permissions > MCP config variables.`
 */
export function describeMcpEnvIssues(sourceName: string, issues: readonly McpEnvIssue[]): string {
  const parts: string[] = []
  const fieldsOf = (variable: string, reason: McpEnvIssueReason) =>
    [...new Set(issues.filter((i) => i.variable === variable && i.reason === reason).map((i) => i.field))].join(', ')

  const notApproved = issueVariables(issues, 'not-approved')
  if (notApproved.length > 0) {
    const refs = notApproved.map((v) => `\${${v}} (${fieldsOf(v, 'not-approved')})`).join(', ')
    const verb = notApproved.length > 1 ? 'which are not on the approved list for MCP config variables, so they were' : 'which is not on the approved list for MCP config variables, so it was'
    parts.push(
      `Source "${sourceName}" refers to ${refs}, ${verb} not expanded. ` +
      `To use ${notApproved.length > 1 ? 'them' : 'it'}, approve ${notApproved.join(', ')} in ${MCP_ENV_SETTINGS_PATH}.`,
    )
  }
  const notSet = issueVariables(issues, 'not-set')
  if (notSet.length > 0) {
    const refs = notSet.map((v) => `\${${v}} (${fieldsOf(v, 'not-set')})`).join(', ')
    parts.push(
      `Source "${sourceName}" refers to ${refs}, approved but not set in the app's environment, so ${notSet.length > 1 ? 'they were' : 'it was'} not expanded.`,
    )
  }
  return parts.join(' ')
}

/** A valid variable name (for "approve this variable" actions). */
export function isValidEnvVarName(name: string): boolean {
  return NAME_PATTERN.test(name)
}
