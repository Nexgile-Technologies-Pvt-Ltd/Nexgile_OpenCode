/**
 * A project's `.nexgile/browser.json` (BRW-01, issue #127): its schema and parser.
 *
 * The file is shared through git: sites the agent's browser may open, the environments the app
 * is tested in (local, dev, staging, preview, production) with their test accounts, site
 * sign-ins and client certificates, and vault commands. The schema is the Nexgile Coding Agent's
 * (`packages/types/src/browser-sites.ts`, `src/shared/browserEnvironments.ts`,
 * `src/shared/browserSecretRefs.ts`), so one file works in both apps.
 *
 * What the file ALLOWS applies only once the user approved exactly that content for that folder
 * (`browser-project-approval.ts`); what it BLOCKS applies at once, approved or not, because a
 * block only narrows what the browser may do.
 *
 * Pure and browser-safe: no `fs`, no `crypto`. The Node side reads the file and keeps approvals.
 */

import { z } from 'zod'
import { parseSitePattern } from './browser-site-policy.ts'
import { describeJsonProblem, scanJsonText } from './json-text.ts'

/** The project file, read from `<project>/.nexgile/browser.json`. */
export const BROWSER_PROJECT_FILE_NAME = 'browser.json'
/** Largest project browser.json worth reading; its size is the repository's to choose. */
export const BROWSER_PROJECT_FILE_MAX_BYTES = 262_144
/** Cap on any one list of sites. */
export const BROWSER_SITES_MAX_ENTRIES = 256
export const BROWSER_ENVIRONMENTS_MAX = 32
export const BROWSER_ACCOUNTS_MAX = 32
/** Longest single site pattern: a 253-character host plus scheme, port and `!`. */
export const BROWSER_SITE_MAX_CHARS = 300
/** Longest account field (a ref or a literal email). */
export const BROWSER_ACCOUNT_FIELD_MAX_CHARS = 512
/** Longest start / seed / reset command. */
export const BROWSER_COMMAND_MAX_CHARS = 2_048
/** Environment and account names: what a person types, and what a fill name is built from. */
export const BROWSER_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/

export const browserEnvironmentKinds = ['local', 'dev', 'staging', 'preview', 'production'] as const
export const browserEnvironmentKindSchema = z.enum(browserEnvironmentKinds)
export type BrowserEnvironmentKind = z.infer<typeof browserEnvironmentKindSchema>

export const browserPageLoadModes = ['any', 'listed'] as const
export const browserPageLoadModeSchema = z.enum(browserPageLoadModes)
export type BrowserPageLoadMode = z.infer<typeof browserPageLoadModeSchema>

const siteList = z.array(z.string().max(BROWSER_SITE_MAX_CHARS)).max(BROWSER_SITES_MAX_ENTRIES)

/** One account of an environment. `password` and `authenticator` are refs, never values. */
export const browserAccountSchema = z
  .object({
    email: z.string().max(BROWSER_ACCOUNT_FIELD_MAX_CHARS).optional(),
    username: z.string().max(BROWSER_ACCOUNT_FIELD_MAX_CHARS).optional(),
    password: z.string().max(BROWSER_ACCOUNT_FIELD_MAX_CHARS).optional(),
    authenticator: z.string().max(BROWSER_ACCOUNT_FIELD_MAX_CHARS).optional(),
  })
  .strict()
export type BrowserAccountConfig = z.infer<typeof browserAccountSchema>

/** Per-environment network settings: site sign-in (basic auth) and client certificates. */
export const browserNetworkSchema = z
  .object({
    proxy: z.string().max(BROWSER_SITE_MAX_CHARS).optional(),
    trustCertificates: z.boolean().optional(),
    clientCertificates: z
      .array(
        z
          .object({
            site: z.string().max(BROWSER_SITE_MAX_CHARS),
            cert: z.string().max(1_024).optional(),
            key: z.string().max(1_024).optional(),
            pfx: z.string().max(1_024).optional(),
            passphrase: z.string().max(BROWSER_ACCOUNT_FIELD_MAX_CHARS).optional(),
          })
          .strict(),
      )
      .max(16)
      .optional(),
    basicAuth: z
      .object({
        site: z.string().max(BROWSER_SITE_MAX_CHARS).optional(),
        username: z.string().max(BROWSER_ACCOUNT_FIELD_MAX_CHARS),
        password: z.string().max(BROWSER_ACCOUNT_FIELD_MAX_CHARS),
      })
      .strict()
      .optional(),
  })
  .strict()
export type BrowserNetworkConfig = z.infer<typeof browserNetworkSchema>

/** One environment as the project file writes it. */
export const browserEnvironmentConfigSchema = z
  .object({
    url: z.string().max(2_048).optional(),
    kind: browserEnvironmentKindSchema,
    sites: siteList.optional(),
    groups: z.array(z.string().max(64)).max(32).optional(),
    block: siteList.optional(),
    start: z.string().max(BROWSER_COMMAND_MAX_CHARS).optional(),
    seed: z.string().max(BROWSER_COMMAND_MAX_CHARS).optional(),
    reset: z.string().max(BROWSER_COMMAND_MAX_CHARS).optional(),
    accounts: z.record(z.string(), browserAccountSchema).optional(),
    whileAway: z.boolean().optional(),
    network: browserNetworkSchema.optional(),
  })
  .strict()
export type BrowserEnvironmentConfig = z.infer<typeof browserEnvironmentConfigSchema>

/** A named vault command: an argv array, `{key}` only as a whole argument. */
export const browserVaultCommandSchema = z.array(z.string().max(1_024)).min(1).max(64)

/** `<project>/.nexgile/browser.json`. */
export const browserProjectFileSchema = z
  .object({
    $schema: z.string().optional(),
    environments: z.record(z.string(), browserEnvironmentConfigSchema).optional(),
    sites: siteList.optional(),
    groups: z.array(z.string().max(64)).max(32).optional(),
    block: siteList.optional(),
    pageLoads: browserPageLoadModeSchema.optional(),
    serviceWorkers: z.boolean().optional(),
    vaults: z.record(z.string(), browserVaultCommandSchema).optional(),
  })
  .strict()
export type BrowserProjectFile = z.infer<typeof browserProjectFileSchema>

/** One environment, resolved. */
export interface BrowserEnvironment {
  name: string
  kind: BrowserEnvironmentKind
  url?: string
  sites: string[]
  groups: string[]
  block: string[]
  start?: string
  seed?: string
  reset?: string
  accounts: Record<string, BrowserAccountConfig>
  whileAway: boolean
  network?: BrowserNetworkConfig
}

// ---------------------------------------------------------------------------
// Secret refs: where an account's values come from (never the values)
// ---------------------------------------------------------------------------

export const ACCOUNT_FIELDS = ['email', 'username', 'password', 'authenticator'] as const
export type AccountField = (typeof ACCOUNT_FIELDS)[number]
export type SecretRefField = AccountField | 'network'

export type SecretRef =
  | { kind: 'secret'; key: string }
  | { kind: 'env'; name: string }
  | { kind: 'op'; ref: string; otp: boolean }
  | { kind: 'vault'; vault: string; key: string }
  | { kind: 'seed' }
  | { kind: 'generate' }
  | { kind: 'literal'; value: string }

export type ParsedSecretRef = { ok: true; ref: SecretRef } | { ok: false; message: string }

export const MAX_SECRET_REF_LENGTH = 512

const SECRET_KEY = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/
const OP_SEGMENT = /^[A-Za-z0-9 ._-]{1,128}$/
const VAULT_NAME = /^[A-Za-z0-9_-]{1,64}$/
const VAULT_KEY = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/
const REF_PREFIXES = ['secret:', 'env:', 'op://', 'vault:'] as const
const WRITE_A_REF = 'Use secret:<key>, env:<NAME>, op://<vault>/<item>/<field> or vault:<name>/<key>'

function failRef(message: string): ParsedSecretRef {
  return { ok: false, message }
}

function plainSegments(key: string): boolean {
  return key.split('/').every((segment) => segment !== '.' && segment !== '..')
}

function parseOnePasswordRef(input: string): ParsedSecretRef {
  const body = input.slice('op://'.length)
  const query = body.indexOf('?')
  const path = query === -1 ? body : body.slice(0, query)
  const params = query === -1 ? '' : body.slice(query + 1)
  let otp = false
  if (params) {
    if (params !== 'attribute=otp' && params !== 'attribute=totp') return failRef('op:// accepts only ?attribute=otp after the field.')
    otp = true
  }
  const segments = path.split('/')
  if (segments.length < 3 || segments.length > 4 || !segments.every((segment) => OP_SEGMENT.test(segment))) {
    return failRef('op:// needs op://<vault>/<item>/<field> or op://<vault>/<item>/<section>/<field>.')
  }
  if (!plainSegments(path)) return failRef('op:// segments must not be . or ..')
  return { ok: true, ref: { kind: 'op', ref: input, otp } }
}

/**
 * Read one ref. `field` decides what is allowed: `seed` and `generate` only for a password, a
 * plain literal only for an email or a user name.
 */
export function parseSecretRef(input: unknown, field: SecretRefField): ParsedSecretRef {
  if (typeof input !== 'string') return failRef('Must be text.')
  if (input.length === 0) return failRef('Must not be empty.')
  if (input.length > MAX_SECRET_REF_LENGTH) return failRef(`Must be at most ${MAX_SECRET_REF_LENGTH} characters.`)
  if (CONTROL.test(input)) return failRef('Must not contain line breaks or control characters.')

  if (input === 'seed' || input === 'generate') {
    if (field !== 'password') return failRef(`"${input}" makes a password, so it only works for a password.`)
    return { ok: true, ref: { kind: input } }
  }
  if (input.startsWith('secret:')) {
    const key = input.slice('secret:'.length)
    if (!key || key.length > 128 || !SECRET_KEY.test(key) || !plainSegments(key)) {
      return failRef('secret: needs a key of letters, digits, dot, dash, underscore and slashes, such as secret:staging-admin.')
    }
    return { ok: true, ref: { kind: 'secret', key } }
  }
  if (input.startsWith('env:')) {
    const name = input.slice('env:'.length)
    if (!ENV_NAME.test(name)) return failRef('env: needs a variable name such as env:STAGING_ADMIN_PASSWORD.')
    return { ok: true, ref: { kind: 'env', name } }
  }
  if (input.startsWith('op://')) return parseOnePasswordRef(input)
  if (input.startsWith('vault:')) {
    const rest = input.slice('vault:'.length)
    const slash = rest.indexOf('/')
    const vault = slash === -1 ? rest : rest.slice(0, slash)
    const key = slash === -1 ? '' : rest.slice(slash + 1)
    if (!VAULT_NAME.test(vault)) return failRef('vault: needs the name of a vault command from "vaults", such as vault:azure/staging-admin.')
    if (!key || key.length > 256 || !VAULT_KEY.test(key) || !plainSegments(key)) {
      return failRef('vault: needs a key after the vault name, such as vault:azure/staging-admin.')
    }
    return { ok: true, ref: { kind: 'vault', vault, key } }
  }
  const lower = input.toLowerCase()
  if (REF_PREFIXES.some((prefix) => lower.startsWith(prefix))) return failRef(`Refs are lower case: ${REF_PREFIXES.join(', ')}.`)
  if (field === 'email' || field === 'username') return { ok: true, ref: { kind: 'literal', value: input } }
  if (field === 'password') return failRef(`A password is never written in the project file. ${WRITE_A_REF}, seed or generate.`)
  return failRef(`This value is never written in the project file. ${WRITE_A_REF}.`)
}

/** `staging-eu` → `STAGING_EU`. */
export function nameSegment(text: string): string {
  return text.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')
}

/** The name the agent types to fill a value: `<ENV>_<ACCOUNT>_<FIELD>`, such as `STAGING_ADMIN_PASSWORD`. */
export function fillName(environment: string, account: string, field: AccountField): string {
  const suffix = field === 'authenticator' ? 'OTP' : field.toUpperCase()
  return [nameSegment(environment), nameSegment(account), suffix].filter(Boolean).join('_')
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

export interface ParsedBrowserProjectFile {
  /** Whether the text was a JSON object at all. */
  valid: boolean
  /** The parsed JSON, as written: what the approval digest is computed over. */
  raw?: unknown
  sites: string[]
  groups: string[]
  block: string[]
  pageLoads?: BrowserPageLoadMode
  serviceWorkers?: boolean
  vaults: Record<string, string[]>
  environments: BrowserEnvironment[]
  errors: string[]
  warnings: string[]
}

const TOP_LEVEL_KEYS = new Set(['$schema', 'environments', 'sites', 'groups', 'block', 'pageLoads', 'serviceWorkers', 'vaults'])

function stringArray(value: unknown, label: string, errors: string[]): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    errors.push(`${label} must be a list of strings.`)
    return []
  }
  const out: string[] = []
  for (const item of value) {
    if (typeof item === 'string') out.push(item)
    else errors.push(`${label}: every entry must be a string.`)
  }
  return out.slice(0, BROWSER_SITES_MAX_ENTRIES)
}

function salvageBlocks(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

/** What is wrong with one field, in the words of the file: a misspelt field, a kind that does not exist, else zod's sentence. */
function issueText(issue: z.core.$ZodIssue): string {
  if (issue.code === 'unrecognized_keys') {
    const names = issue.keys.map((key) => `"${key.slice(0, 80)}"`).join(', ')
    const ofAccount = issue.path[0] === 'accounts' && issue.path.length === 2
    return `${names} is not a field here.${ofAccount ? ` An account has ${ACCOUNT_FIELDS.join(', ')}.` : ''}`
  }
  if (issue.code === 'invalid_value') return `must be one of ${issue.values.map(String).join(', ')}.`
  return issue.message
}

function issuesOf(error: z.ZodError, label: string): string[] {
  return error.issues.slice(0, 5).map((issue) => {
    const where = [label, ...issue.path.map(String)].filter(Boolean).join('.')
    return `${where}: ${issueText(issue)}`
  })
}

/** The site pattern of an entry, without its `!`. Null when it is not a valid pattern. */
function sitePatternError(entry: string): string | null {
  const body = entry.trim().replace(/^!/, '').trim()
  if (!body) return 'empty entry'
  const parsed = parseSitePattern(body)
  return parsed.ok ? null : parsed.error
}

function checkSites(entries: string[], label: string, errors: string[]): void {
  for (const entry of entries) {
    const error = sitePatternError(entry)
    if (error) errors.push(`${label}: "${entry.slice(0, 80)}" is not a valid site (${error}).`)
  }
}

/** A base address: http(s), a host, no credentials. */
export function checkEnvironmentUrl(raw: unknown): { ok: true; url: string } | { ok: false; message: string } {
  if (typeof raw !== 'string' || raw.trim() === '') return { ok: false, message: 'url must be an http:// or https:// address.' }
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return { ok: false, message: `"${raw.slice(0, 80)}" is not a valid address.` }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, message: 'url must start with http:// or https://.' }
  if (url.username !== '' || url.password !== '') return { ok: false, message: 'url cannot carry a user name or password. Use an account instead.' }
  if (url.hostname === '169.254.169.254' || url.hostname === 'metadata.google.internal') return { ok: false, message: 'url cannot be a cloud metadata address.' }
  return { ok: true, url: url.href }
}

function checkAccounts(accounts: Record<string, BrowserAccountConfig>, label: string, errors: string[]): Record<string, BrowserAccountConfig> {
  const out: Record<string, BrowserAccountConfig> = {}
  const names = Object.keys(accounts)
  if (names.length > BROWSER_ACCOUNTS_MAX) errors.push(`${label}: at most ${BROWSER_ACCOUNTS_MAX} accounts.`)
  for (const name of names.slice(0, BROWSER_ACCOUNTS_MAX)) {
    if (!BROWSER_NAME_PATTERN.test(name)) {
      errors.push(`${label}.${name}: an account name starts with a letter (A to Z) and has only those letters, digits, - and _ (at most 32).`)
      continue
    }
    const account = accounts[name]!
    let bad = false
    for (const field of ACCOUNT_FIELDS) {
      const value = account[field]
      if (value === undefined) continue
      const parsed = parseSecretRef(value, field)
      if (!parsed.ok) {
        errors.push(`${label}.${name}.${field}: ${parsed.message}`)
        bad = true
      }
    }
    if (!bad) out[name] = account
  }
  return out
}

function toEnvironment(name: string, config: BrowserEnvironmentConfig, errors: string[], warnings: string[]): BrowserEnvironment | undefined {
  const label = `environments.${name}`
  if (!BROWSER_NAME_PATTERN.test(name)) {
    errors.push(`${label}: an environment name starts with a letter (A to Z) and has only those letters, digits, - and _ (at most 32).`)
    return undefined
  }
  let url: string | undefined
  if (config.url !== undefined) {
    const checked = checkEnvironmentUrl(config.url)
    if (!checked.ok) {
      errors.push(`${label}.url: ${checked.message}`)
      return undefined
    }
    url = checked.url
  } else if (config.kind === 'staging' || config.kind === 'production') {
    errors.push(`${label}.url: a ${config.kind} environment needs its address.`)
    return undefined
  } else if (config.kind === 'preview' && (config.sites ?? []).length === 0) {
    errors.push(`${label}: a preview environment needs "sites" its per-run address is checked against, such as ["*.vercel.app"].`)
    return undefined
  }
  if (config.kind === 'production' && config.reset) warnings.push(`${label}.reset: never runs in production.`)
  if ((config.kind === 'staging' || config.kind === 'preview' || config.kind === 'production') && config.seed) {
    warnings.push(`${label}.seed: runs only in local and dev environments.`)
  }
  for (const ref of [config.network?.basicAuth?.password, ...(config.network?.clientCertificates ?? []).map((c) => c.passphrase)]) {
    if (ref === undefined) continue
    const parsed = parseSecretRef(ref, 'network')
    if (!parsed.ok) {
      errors.push(`${label}.network: ${parsed.message}`)
      return undefined
    }
  }
  if (config.network?.basicAuth && config.network.basicAuth.site === undefined && !url) {
    errors.push(`${label}.network.basicAuth.site: name the site the password is for; without a url there is no default.`)
    return undefined
  }
  checkSites(config.sites ?? [], `${label}.sites`, errors)
  if ((config.sites ?? []).some((site) => site.trim() === '*') && Object.keys(config.accounts ?? {}).length > 0) {
    warnings.push(`${label}.sites: "*" is every address, so the browser may type the passwords of this environment's accounts on any page. List the addresses that it needs.`)
  }
  checkSites(config.block ?? [], `${label}.block`, errors)
  return {
    name,
    kind: config.kind,
    ...(url ? { url } : {}),
    sites: config.sites ?? [],
    groups: config.groups ?? [],
    block: config.block ?? [],
    ...(config.start ? { start: config.start } : {}),
    ...(config.seed ? { seed: config.seed } : {}),
    ...(config.reset ? { reset: config.reset } : {}),
    accounts: checkAccounts(config.accounts ?? {}, `${label}.accounts`, errors),
    whileAway: config.whileAway ?? config.kind !== 'production',
    ...(config.network ? { network: config.network } : {}),
  }
}

/** Said after the mistake that drops a whole environment: without it, one misspelt field looks like a small matter and the accounts are just gone. */
const leftOut = (name: string): string => `environments.${name} is left out, with all its accounts, until this is put right.`

/**
 * Parse `.nexgile/browser.json`'s text, keeping every part that is valid and a message for every
 * part that is not. A bad environment drops that environment, not the file; its blocks are kept.
 */
export function parseBrowserProjectFile(text: string | undefined): ParsedBrowserProjectFile {
  const result: ParsedBrowserProjectFile = { valid: false, sites: [], groups: [], block: [], vaults: {}, environments: [], errors: [], warnings: [] }
  if (text === undefined) return result

  const source = text.replace(/^﻿/, '')
  let raw: unknown
  try {
    raw = JSON.parse(source)
  } catch {
    // Not the engine's message: it names no line, and it repeats a word of the file, which can be a password without quotes
    const { problem } = scanJsonText(source)
    result.errors.push(!source.trim() ? '.nexgile/browser.json is empty.' : `.nexgile/browser.json is not valid JSON.${problem ? ` ${describeJsonProblem(problem)}` : ''}`)
    return result
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    result.errors.push('.nexgile/browser.json must hold one JSON object.')
    return result
  }

  result.valid = true
  result.raw = raw
  const file = raw as Record<string, unknown>
  const errors = result.errors

  for (const { path, line } of scanJsonText(source).duplicates) {
    errors.push(`${path}: this name is there twice (again at line ${line}). Only the last one counts; give each a name of its own.`)
  }
  for (const key of Object.keys(file)) {
    if (!TOP_LEVEL_KEYS.has(key)) errors.push(`"${key}" is not a field of .nexgile/browser.json; it is ignored.`)
  }

  result.sites = stringArray(file.sites, 'sites', errors)
  result.groups = stringArray(file.groups, 'groups', errors)
  result.block = stringArray(file.block, 'block', errors)
  checkSites(result.sites, 'sites', errors)
  checkSites(result.block, 'block', errors)
  if (result.groups.length > 0) {
    result.warnings.push(`groups: ready-made site groups (${result.groups.join(', ')}) are not available in this app; list the sites instead.`)
  }

  if (file.pageLoads !== undefined) {
    const parsed = browserPageLoadModeSchema.safeParse(file.pageLoads)
    if (parsed.success) result.pageLoads = parsed.data
    else errors.push('pageLoads must be "any" or "listed".')
  }
  if (file.serviceWorkers !== undefined) {
    if (typeof file.serviceWorkers === 'boolean') result.serviceWorkers = file.serviceWorkers
    else errors.push('serviceWorkers must be true or false.')
  }

  if (file.vaults !== undefined) {
    if (!file.vaults || typeof file.vaults !== 'object' || Array.isArray(file.vaults)) {
      errors.push('vaults must be an object of named commands.')
    } else {
      for (const [name, command] of Object.entries(file.vaults as Record<string, unknown>)) {
        const parsed = browserVaultCommandSchema.safeParse(command)
        if (!BROWSER_NAME_PATTERN.test(name)) errors.push(`vaults.${name}: a vault name starts with a letter (A to Z) and has only those letters, digits, - and _.`)
        else if (!parsed.success) errors.push(`vaults.${name}: a vault command is a list of strings, such as ["bw", "get", "password", "{key}"].`)
        else result.vaults[name] = parsed.data
      }
    }
  }

  if (file.environments !== undefined) {
    if (!file.environments || typeof file.environments !== 'object' || Array.isArray(file.environments)) {
      errors.push('environments must be an object, one entry per environment.')
    } else {
      const entries = Object.entries(file.environments as Record<string, unknown>)
      if (entries.length > BROWSER_ENVIRONMENTS_MAX) errors.push(`environments: at most ${BROWSER_ENVIRONMENTS_MAX}.`)
      for (const [name, value] of entries.slice(0, BROWSER_ENVIRONMENTS_MAX)) {
        const parsed = browserEnvironmentConfigSchema.safeParse(value)
        if (!parsed.success) {
          errors.push(...issuesOf(parsed.error, `environments.${name}`), leftOut(name))
          // Its blocks still apply: a typo in an account must not reopen a blocked site.
          result.block.push(...salvageBlocks((value as { block?: unknown } | null)?.block))
          continue
        }
        const environment = toEnvironment(name, parsed.data, errors, result.warnings)
        if (environment) result.environments.push(environment)
        else {
          errors.push(leftOut(name))
          result.block.push(...(parsed.data.block ?? []))
        }
      }
    }
  }

  for (const environment of result.environments) {
    for (const [account, fields] of Object.entries(environment.accounts)) {
      for (const [field, value] of Object.entries(fields)) {
        const vault = typeof value === 'string' ? /^vault:([^/]+)\//.exec(value)?.[1] : undefined
        if (vault && !(vault in result.vaults)) {
          result.warnings.push(`environments.${environment.name}.accounts.${account}.${field}: no vault named "${vault}" in this file's "vaults".`)
        }
      }
    }
  }
  return result
}

/**
 * Whether the file allows anything: a site, an environment, a vault command, service workers.
 * A file of blocks alone needs no approval: everything in it already applies.
 */
export function browserProjectFileGrants(parsed: ParsedBrowserProjectFile): boolean {
  return (
    parsed.sites.some((entry) => !entry.trim().startsWith('!')) ||
    parsed.environments.length > 0 ||
    Object.keys(parsed.vaults).length > 0 ||
    parsed.serviceWorkers === true
  )
}

/** What applies from a file the user has not approved: its blocks, wherever in the file they are written. */
export function unapprovedBlocks(parsed: ParsedBrowserProjectFile): string[] {
  const strip = (entry: string) => entry.trim().replace(/^!/, '').trim()
  return [
    ...parsed.block.map(strip),
    ...parsed.sites.filter((entry) => entry.trim().startsWith('!')).map(strip),
    ...parsed.environments.flatMap((environment) => environment.block.map(strip)),
  ].filter((entry) => entry && sitePatternError(entry) === null)
}

/** What an approved file allows: its sites, and each environment's address and sites. */
export function approvedAllows(parsed: ParsedBrowserProjectFile): string[] {
  const out: string[] = []
  for (const entry of parsed.sites) {
    if (!entry.trim().startsWith('!')) out.push(entry.trim())
  }
  for (const environment of parsed.environments) {
    if (environment.url) {
      try {
        out.push(new URL(environment.url).host)
      } catch {
        // checked when parsed
      }
    }
    out.push(...environment.sites.filter((entry) => !entry.trim().startsWith('!')).map((entry) => entry.trim()))
  }
  return out.filter((entry) => entry && sitePatternError(entry) === null)
}

/** The commands an approval would let run: each environment's start / seed / reset, and every vault command. */
export function browserProjectCommands(parsed: ParsedBrowserProjectFile): string[] {
  const commands: string[] = []
  for (const environment of parsed.environments) {
    for (const field of ['start', 'seed', 'reset'] as const) {
      const command = environment[field]
      if (command) commands.push(`${environment.name}.${field}: ${command}`)
    }
  }
  for (const [name, argv] of Object.entries(parsed.vaults)) commands.push(`vaults.${name}: ${JSON.stringify(argv)}`)
  return commands
}

/** Key order and formatting are not a change; any value is. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.keys(value as Record<string, unknown>).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`)
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

// ---------------------------------------------------------------------------
// What Settings shows
// ---------------------------------------------------------------------------

/**
 * The approval state of a folder's file, as Settings → Browser → Sites names it.
 * - `none`: no file.
 * - `trusted`: approved; its sites, environments and commands apply.
 * - `untrusted`: not approved yet; its blocks apply.
 * - `stale`: changed since it was approved; its blocks apply.
 * - `not-applicable`: it allows nothing, so it needs no approval.
 * - `folder-untrusted`: the folder itself is not a trusted folder (#15), so nothing it allows applies.
 */
export type BrowserProjectFileState = 'none' | 'trusted' | 'untrusted' | 'stale' | 'not-applicable' | 'folder-untrusted'

export interface BrowserProjectAccountField {
  field: AccountField
  /** The ref as written (a literal email or user name is shown as is). */
  ref: string
  source: SecretRef['kind'] | 'invalid'
  /** The name the agent types to fill it. */
  fillName: string
}

/** One of the folders whose browser file Settings > Browser can show: a cloud workspace holds several repositories. */
export interface BrowserProjectPlace {
  /** The repository's name with its owner; `.` is the workspace's own folder. */
  id: string
  state: BrowserProjectFileState
}

/** The id of the workspace's own folder among the places. */
export const BROWSER_PROJECT_WORKSPACE_PLACE = '.'

export interface BrowserProjectFileInfo {
  /** The folder the file belongs to. */
  folder: string
  /** Which of `places` this is; left out where a workspace has one folder (the desktop app). */
  place?: string
  /** The folders to choose from, only when there are at least two. */
  places?: BrowserProjectPlace[]
  path: string
  exists: boolean
  state: BrowserProjectFileState
  digest?: string
  errors: string[]
  warnings: string[]
  sites: string[]
  block: string[]
  groups: string[]
  environments: Array<{
    name: string
    kind: BrowserEnvironmentKind
    url?: string
    sites: string[]
    accounts: Array<{ name: string; fields: BrowserProjectAccountField[] }>
    siteSignIn: boolean
  }>
  commands: string[]
}

export function describeAccountFields(environment: string, account: string, config: BrowserAccountConfig): BrowserProjectAccountField[] {
  const fields: BrowserProjectAccountField[] = []
  for (const field of ACCOUNT_FIELDS) {
    const ref = config[field]
    if (ref === undefined) continue
    const parsed = parseSecretRef(ref, field)
    fields.push({ field, ref, source: parsed.ok ? parsed.ref.kind : 'invalid', fillName: fillName(environment, account, field) })
  }
  return fields
}
