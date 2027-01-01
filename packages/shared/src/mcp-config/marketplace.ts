/**
 * Installing MCP servers from the marketplace (MCP-02, #167).
 *
 * A server is installed **to** a file:
 * - Global: the user mcp.json (`~/.nexgile-opencode/mcp.json`, #69), so every workspace has it;
 * - This project: the project folder's `.nexgile/mcp.json` (MCP-03). The app wrote that
 *   change itself, so the folder's approval carries over (as for edits in the app).
 *
 * Values the server needs (`inputs`: environment variables of local servers, headers of
 * remote ones) are asked for at install. Plain values go into the file; secret values go
 * into the credential store (`mcp_server_secrets::{installId}`) and never into a file. They
 * are added to the server's environment or headers when it starts (`marketplaceSecretsFor`).
 *
 * Installs are remembered in `{config}/mcp-marketplace-installs.json`, so the marketplace can
 * show Installed, list them, offer Update when the registry has a newer version, and
 * uninstall from the right file.
 */

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from '../utils/guarded-fs.ts'
import { dirname, join } from 'node:path'
import { resolveConfigDir } from '../config/paths.ts'
import type { CredentialId, StoredCredential } from '../credentials/types.ts'
import type { McpCatalogEntry, McpEntryInput, McpInstallScope } from '../catalog/types.ts'
import type { PluginMcpServerEntry } from '../plugins/types.ts'
import { headerValueProblem } from '../sources/header-value.ts'
import { readSetupRecord } from '../setup-import/record.ts'
import type { FolderSourceConfig } from '../sources/types.ts'
import { addServerToMcpConfig, getUserMcpConfigPath, readMcpConfig, readRawServerEntry, removeServerFromMcpConfig } from './index.ts'
import { carryProjectMcpApproval, getProjectMcpConfigPath, mainCheckoutFolder, readProjectMcpState } from './project-files.ts'

export type { McpInstallScope }

export interface McpMarketplaceInstall {
  id: string
  registryId: string
  entryId: string
  /** The server's name in its live registry, to look up newer versions */
  sourceName?: string
  /** Display name of the entry */
  displayName: string
  /** Its key under `mcpServers` in the file */
  serverName: string
  scope: McpInstallScope
  /** The mcp.json it was written to */
  configPath: string
  /** Project installs: the project folder */
  projectRoot?: string
  version?: string
  runtime?: McpCatalogEntry['runtime']
  /** Names of the values kept in the credential store */
  secretNames: string[]
  installedAt: number
  updatedAt: number
}

interface InstallsFile {
  version: 1
  installs: McpMarketplaceInstall[]
}

export const MCP_MARKETPLACE_INSTALLS_FILE = 'mcp-marketplace-installs.json'

function installsPath(configDir: string = resolveConfigDir()): string {
  return join(configDir, MCP_MARKETPLACE_INSTALLS_FILE)
}

export function readMarketplaceInstalls(configDir?: string): McpMarketplaceInstall[] {
  try {
    const raw = JSON.parse(readFileSync(installsPath(configDir), 'utf-8')) as Partial<InstallsFile>
    return Array.isArray(raw.installs)
      ? raw.installs.filter((i): i is McpMarketplaceInstall => !!i && typeof i.id === 'string' && typeof i.configPath === 'string' && typeof i.serverName === 'string')
      : []
  } catch {
    return []
  }
}

function writeMarketplaceInstalls(installs: McpMarketplaceInstall[], configDir?: string): void {
  const path = installsPath(configDir)
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify({ version: 1, installs } satisfies InstallsFile, null, 2))
  renameSync(tmp, path)
}

/** Installs whose server is still in its file (a server removed by hand no longer counts) */
export function listMarketplaceInstalls(configDir?: string): McpMarketplaceInstall[] {
  return readMarketplaceInstalls(configDir).filter(install =>
    readMcpConfig(install.configPath).servers.some(server => server.name === install.serverName))
}

// ============================================================
// Secrets
// ============================================================

/** The part of the credential manager installs need (a fake in tests) */
export interface McpSecretStore {
  get(id: CredentialId): Promise<StoredCredential | null>
  set(id: CredentialId, credential: StoredCredential): Promise<void>
  delete(id: CredentialId): Promise<boolean>
}

export function mcpServerSecretsCredentialId(installId: string): CredentialId {
  return { type: 'mcp_server_secrets', name: installId }
}

/** Stored secrets: `{ env: { NAME: value }, headers: { Name: value } }` */
/** What finding a source's install needs: the file its server comes from */
export interface McpSourceOrigin {
  mcpJson?: Pick<NonNullable<FolderSourceConfig['mcpJson']>, 'scope' | 'name'>
  projectMcp?: { projectRoot: string; file: string; name: string }
}

export interface McpServerSecrets {
  env: Record<string, string>
  headers: Record<string, string>
  /** `{{NAME}}` in the address, the command and its arguments (a setup that was taken over, CLI-9) */
  fill?: Record<string, string>
}

export async function readMcpServerSecrets(store: McpSecretStore, installId: string): Promise<McpServerSecrets> {
  const empty: McpServerSecrets = { env: {}, headers: {} }
  const stored = await store.get(mcpServerSecretsCredentialId(installId))
  if (!stored?.value) return empty
  try {
    const raw = JSON.parse(stored.value) as Partial<McpServerSecrets>
    const strings = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'))
      : {}
    return { env: strings(raw.env), headers: strings(raw.headers), ...(raw.fill ? { fill: strings(raw.fill) } : {}) }
  } catch {
    return empty
  }
}

export async function writeMcpServerSecrets(store: McpSecretStore, installId: string, secrets: McpServerSecrets): Promise<void> {
  const id = mcpServerSecretsCredentialId(installId)
  if (Object.keys(secrets.env).length + Object.keys(secrets.headers).length + Object.keys(secrets.fill ?? {}).length === 0) await store.delete(id)
  else await store.set(id, { value: JSON.stringify(secrets) })
}

/** The file a source's server comes from: the user mcp.json or a project file */
export function mcpFileOfSource(config: McpSourceOrigin, configDir?: string): { path: string; name: string } | null {
  if (config.projectMcp) return { path: join(config.projectMcp.projectRoot, ...config.projectMcp.file.split('/')), name: config.projectMcp.name }
  if (config.mcpJson?.scope === 'user') return { path: getUserMcpConfigPath(configDir ?? resolveConfigDir()), name: config.mcpJson.name }
  return null
}

/**
 * The secret values of a marketplace-installed server, for the source being started.
 * Null when the source does not come from a marketplace install or has no secrets.
 */
export async function marketplaceSecretsFor(
  store: McpSecretStore,
  config: McpSourceOrigin,
  configDir?: string,
): Promise<McpServerSecrets | null> {
  const file = mcpFileOfSource(config, configDir)
  if (!file) return null
  const installs = readMarketplaceInstalls(configDir).filter(i => i.serverName === file.name)
  const at = (path: string) => installs.find(i => samePath(i.configPath, path))
  let install = at(file.path)
  if (!install && installs.length > 0 && config.projectMcp) {
    // A thread's worktree: the server was installed into the repository's main checkout
    const main = mainCheckoutFolder(config.projectMcp.projectRoot)
    if (main) install = at(join(main, ...config.projectMcp.file.split('/')))
  }
  if (!install) return setupSecretsFor(store, file, config, configDir)
  if (install.secretNames.length === 0) return null
  return readMcpServerSecrets(store, install.id)
}

/** The same for a source that was taken over from another tool (`setup-import/`, CLI-9), whose keys a person typed */
async function setupSecretsFor(store: McpSecretStore, file: { path: string; name: string }, config: McpSourceOrigin, configDir?: string): Promise<McpServerSecrets | null> {
  const taken = Object.entries(readSetupRecord(configDir ?? resolveConfigDir()).sources).filter(([, source]) => source.name === file.name)
  let id = taken.find(([, source]) => samePath(source.file, file.path))?.[0]
  if (!id && taken.length > 0 && config.projectMcp) {
    const main = mainCheckoutFolder(config.projectMcp.projectRoot)
    if (main) id = taken.find(([, source]) => samePath(source.file, join(main, ...config.projectMcp!.file.split('/'))))?.[0]
  }
  return id ? readMcpServerSecrets(store, id) : null
}

function samePath(a: string, b: string): boolean {
  return process.platform === 'win32' || process.platform === 'darwin' ? a.toLowerCase() === b.toLowerCase() : a === b
}

// ============================================================
// Building the entry
// ============================================================

/** The inputs an entry asks for (secret first-class: they never reach the file) */
export function marketplaceInputs(entry: McpCatalogEntry): McpEntryInput[] {
  return entry.inputs ?? []
}

/**
 * The mcp.json entry for a catalog entry and the values the user gave. Plain values go into
 * the entry (`env` or `headers`), secret ones into the returned secrets. Throws when a
 * required value is missing, or when a header's value holds a character that no header can hold.
 */
export function buildMarketplaceEntry(entry: McpCatalogEntry, values: Record<string, string>): { entry: PluginMcpServerEntry; secrets: McpServerSecrets } {
  const env: Record<string, string> = { ...(entry.mcp.env ?? {}) }
  const headers: Record<string, string> = { ...(entry.mcp.headers ?? {}) }
  const secrets: McpServerSecrets = { env: {}, headers: {} }
  for (const input of marketplaceInputs(entry)) {
    const given = values[input.name]
    const value = typeof given === 'string' && given.length > 0 ? given : input.isSecret ? undefined : input.default
    if (value === undefined || value === '') {
      if (input.isRequired) throw new Error(`${input.name} is required`)
      continue
    }
    if (input.kind === 'env') {
      if (input.isSecret) secrets.env[input.name] = value
      else env[input.name] = value
      continue
    }
    // Said here: the server would only be "not reachable", with an error that names no value (#1803)
    const problem = headerValueProblem(value)
    if (problem) throw new Error(`${input.name}: ${problem}`)
    if (input.isSecret) {
      secrets.headers[input.name] = value
    } else {
      headers[input.name] = value
    }
  }
  const mcp = entry.mcp
  const built: PluginMcpServerEntry = mcp.command
    ? { type: 'stdio', command: mcp.command, ...(mcp.args?.length ? { args: [...mcp.args] } : {}), ...(Object.keys(env).length ? { env } : {}) }
    : { type: mcp.type === 'sse' ? 'sse' : 'http', url: mcp.url, ...(Object.keys(headers).length ? { headers } : {}), ...(mcp.authType ? { authType: mcp.authType } : {}) }
  return { entry: built, secrets }
}

function serverNameFor(entry: McpCatalogEntry, path: string, own?: string): string {
  if (own) return own
  const taken = new Set(readMcpConfig(path).servers.map(s => s.name))
  // A readable key (it is the server's name in Sources): the display name, else the entry id
  const slug = entry.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  const base = (slug || entry.id).slice(0, 60)
  let name = base
  for (let n = 2; taken.has(name); n++) name = `${base}-${n}`
  return name
}

// ============================================================
// Install, update, uninstall
// ============================================================

export interface InstallMarketplaceServerOptions {
  registryId: string
  entry: McpCatalogEntry
  scope: McpInstallScope
  /** Required for scope 'project' */
  projectRoot?: string
  /** Values for the entry's inputs, by name */
  values?: Record<string, string>
  store: McpSecretStore
  configDir?: string
}

export interface MarketplaceInstallResult {
  install: McpMarketplaceInstall
  /** An install of the same entry to the same file was replaced */
  replaced: boolean
}

/**
 * Installs, updates and uninstalls run one at a time: each reads the installs file, awaits the
 * credential store and writes the file back, so two at once (two Install clicks) would
 * otherwise drop one record (MCP-02-31).
 */
let installQueue: Promise<unknown> = Promise.resolve()
function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const run = installQueue.then(work, work)
  installQueue = run.catch(() => undefined)
  return run
}

function writeEntry(install: Pick<McpMarketplaceInstall, 'scope' | 'projectRoot' | 'configPath' | 'serverName'>, entry: PluginMcpServerEntry): boolean {
  // The app writes the project file itself, so the folder's approval carries over (MCP-03)
  const before = install.scope === 'project' && install.projectRoot ? readProjectMcpState(install.projectRoot) : null
  const { replaced } = addServerToMcpConfig(install.configPath, { name: install.serverName, entry })
  if (before && install.projectRoot) carryProjectMcpApproval(install.projectRoot, before)
  return replaced
}

export function installMarketplaceServer(options: InstallMarketplaceServerOptions): Promise<MarketplaceInstallResult> {
  return oneAtATime(() => installServer(options))
}

async function installServer(options: InstallMarketplaceServerOptions): Promise<MarketplaceInstallResult> {
  const { entry, scope, store } = options
  if (scope === 'project' && !options.projectRoot) throw new Error('No project folder: open a session in a folder first')
  const configPath = scope === 'global'
    ? getUserMcpConfigPath(options.configDir ?? resolveConfigDir())
    : getProjectMcpConfigPath(options.projectRoot!)
  const built = buildMarketplaceEntry(entry, options.values ?? {})
  const installs = readMarketplaceInstalls(options.configDir)
  const previous = installs.find(i => i.registryId === options.registryId && i.entryId === entry.id && samePath(i.configPath, configPath))
  const now = Date.now()
  const install: McpMarketplaceInstall = {
    id: previous?.id ?? randomUUID(),
    registryId: options.registryId,
    entryId: entry.id,
    ...(entry.sourceName ? { sourceName: entry.sourceName } : {}),
    displayName: entry.name,
    serverName: serverNameFor(entry, configPath, previous?.serverName),
    scope,
    configPath,
    ...(scope === 'project' ? { projectRoot: options.projectRoot } : {}),
    ...(entry.version ? { version: entry.version } : {}),
    ...(entry.runtime ? { runtime: entry.runtime } : {}),
    secretNames: [...Object.keys(built.secrets.env), ...Object.keys(built.secrets.headers)],
    installedAt: previous?.installedAt ?? now,
    updatedAt: now,
  }
  // Secrets first: the file change starts the server, which then finds them
  const before = previous ? await readMcpServerSecrets(store, install.id) : null
  await writeMcpServerSecrets(store, install.id, built.secrets)
  try {
    writeEntry(install, built.entry)
  } catch (e) {
    // The file could not be written (MCP-02-17): leave no secret behind for an install that did not happen
    await writeMcpServerSecrets(store, install.id, before ?? { env: {}, headers: {} }).catch(() => undefined)
    throw e
  }
  writeMarketplaceInstalls([...installs.filter(i => i.id !== install.id), install], options.configDir)
  return { install, replaced: !!previous }
}

/** The values a server was installed with that are in its file (to keep them on Update) */
function currentFileValues(install: McpMarketplaceInstall): Record<string, string> {
  const raw = readRawServerEntry(install.configPath, install.serverName)
  const values: Record<string, string> = {}
  for (const key of ['env', 'headers'] as const) {
    const record = raw?.[key]
    if (record && typeof record === 'object' && !Array.isArray(record)) {
      for (const [name, value] of Object.entries(record as Record<string, unknown>)) if (typeof value === 'string') values[name] = value
    }
  }
  return values
}

/**
 * Update an install to a newer registry entry: the new command (package version) or URL,
 * the same plain values as before, and the stored secrets (new secret inputs need a value).
 */
export function updateMarketplaceServer(installId: string, latest: McpCatalogEntry, options: { store: McpSecretStore; values?: Record<string, string>; configDir?: string }): Promise<McpMarketplaceInstall> {
  return oneAtATime(() => updateServer(installId, latest, options))
}

async function updateServer(installId: string, latest: McpCatalogEntry, options: { store: McpSecretStore; values?: Record<string, string>; configDir?: string }): Promise<McpMarketplaceInstall> {
  const installs = readMarketplaceInstalls(options.configDir)
  const install = installs.find(i => i.id === installId)
  if (!install) throw new Error('This server was not installed from the marketplace')
  const secrets = await readMcpServerSecrets(options.store, install.id)
  const values = { ...currentFileValues(install), ...secrets.env, ...secrets.headers, ...(options.values ?? {}) }
  const built = buildMarketplaceEntry(latest, values)
  // Values added to the file by hand (not inputs of the entry) stay
  const secretNames = new Set([...Object.keys(built.secrets.env), ...Object.keys(built.secrets.headers)])
  const raw = readRawServerEntry(install.configPath, install.serverName)
  const key = built.entry.command ? 'env' : 'headers'
  const kept = raw?.[key] && typeof raw[key] === 'object' && !Array.isArray(raw[key])
    ? Object.fromEntries(Object.entries(raw[key] as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string' && !secretNames.has(e[0])))
    : {}
  const merged = { ...kept, ...(built.entry[key] ?? {}) }
  const entry: PluginMcpServerEntry = Object.keys(merged).length ? { ...built.entry, [key]: merged } : built.entry
  await writeMcpServerSecrets(options.store, install.id, built.secrets)
  try {
    writeEntry(install, entry)
  } catch (e) {
    await writeMcpServerSecrets(options.store, install.id, secrets).catch(() => undefined)
    throw e
  }
  const next: McpMarketplaceInstall = {
    ...install,
    displayName: latest.name,
    ...(latest.version ? { version: latest.version } : {}),
    ...(latest.runtime ? { runtime: latest.runtime } : {}),
    secretNames: [...Object.keys(built.secrets.env), ...Object.keys(built.secrets.headers)],
    updatedAt: Date.now(),
  }
  writeMarketplaceInstalls(installs.map(i => i.id === installId ? next : i), options.configDir)
  return next
}

/** Remove an install from the file it was written to, with its secrets */
export function uninstallMarketplaceServer(installId: string, options: { store: McpSecretStore; configDir?: string }): Promise<McpMarketplaceInstall> {
  return oneAtATime(() => uninstallServer(installId, options))
}

async function uninstallServer(installId: string, options: { store: McpSecretStore; configDir?: string }): Promise<McpMarketplaceInstall> {
  const installs = readMarketplaceInstalls(options.configDir)
  const install = installs.find(i => i.id === installId)
  if (!install) throw new Error('This server was not installed from the marketplace')
  const before = install.scope === 'project' && install.projectRoot ? readProjectMcpState(install.projectRoot) : null
  if (existsSync(install.configPath)) removeServerFromMcpConfig(install.configPath, install.serverName)
  if (before && install.projectRoot) carryProjectMcpApproval(install.projectRoot, before)
  await options.store.delete(mcpServerSecretsCredentialId(install.id))
  writeMarketplaceInstalls(installs.filter(i => i.id !== installId), options.configDir)
  return install
}

// ============================================================
// Versions
// ============================================================

/** Whether `candidate` is a newer version than `current` (dotted numbers; pre-releases sort first) */
export function isNewerVersion(candidate: string | undefined, current: string | undefined): boolean {
  if (!candidate || !current || candidate === current) return false
  const parse = (v: string) => {
    const [main, pre] = v.replace(/^v/i, '').split('-', 2)
    return { parts: main!.split('.').map(p => Number.parseInt(p, 10)), pre }
  }
  const a = parse(candidate)
  const b = parse(current)
  if (a.parts.some(Number.isNaN) || b.parts.some(Number.isNaN)) return false
  for (let i = 0; i < Math.max(a.parts.length, b.parts.length); i++) {
    const x = a.parts[i] ?? 0
    const y = b.parts[i] ?? 0
    if (x !== y) return x > y
  }
  if (a.pre && !b.pre) return false
  if (!a.pre && b.pre) return true
  return (a.pre ?? '') > (b.pre ?? '')
}

// ============================================================
// Starting a server
// ============================================================

/**
 * A source's MCP config with the secret values of its marketplace install added (stdio:
 * environment, remote: headers). Used in memory only, where a server is started or tested;
 * the config is returned as it is when the source has none.
 */
export async function withMarketplaceSecrets<T extends { env?: Record<string, string>; headers?: Record<string, string>; transport?: string; command?: string; args?: string[]; url?: string }>(
  store: McpSecretStore,
  source: McpSourceOrigin,
  mcp: T,
  configDir?: string,
): Promise<T> {
  let secrets: McpServerSecrets | null
  try {
    secrets = await marketplaceSecretsFor(store, source, configDir)
  } catch {
    return mcp
  }
  if (!secrets) return mcp
  const hasEnv = Object.keys(secrets.env).length > 0
  const hasHeaders = Object.keys(secrets.headers).length > 0
  const fill = secrets.fill ?? {}
  const filled = (text: string) => text.replace(/\{\{(\w+)\}\}/g, (whole, name: string) => fill[name] ?? whole)
  return {
    ...mcp,
    ...(Object.keys(fill).length > 0 ? {
      ...(mcp.command ? { command: filled(mcp.command) } : {}),
      ...(mcp.args ? { args: mcp.args.map(filled) } : {}),
      ...(mcp.url ? { url: filled(mcp.url) } : {}),
    } : {}),
    ...(hasEnv ? { env: { ...(mcp.env ?? {}), ...secrets.env } } : {}),
    ...(hasHeaders ? { headers: { ...(mcp.headers ?? {}), ...secrets.headers } } : {}),
  }
}
