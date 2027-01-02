/**
 * Servers started by skills (MCP-11, port of the Coding Agent's `skillMcp.ts`, SK-25).
 *
 * A skill may declare MCP servers of its own in `<skill folder>/mcp.json`, in the format of
 * `.nexgile/mcp.json` (`mcpServers`), with `${NEXGILE_SKILL_DIR}` filled in `command` and
 * `args`. Nothing starts until a session loads the skill (a mention, `/name`, a read of its
 * SKILL.md or the Skill tool), and then only in that session's own MCP pool, so no other
 * session is offered its tools. The person approves each server's exact definition once:
 * per machine for a skill of yours, per folder for a skill of the working folder, as a
 * folder's `.nexgile/mcp.json` is approved (MCP-03). A changed definition asks again.
 *
 * The organisation's skills policy `allowSkillMcp: false` and Enable MCP Servers off keep
 * every skill's server from starting.
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from '../utils/guarded-fs.ts'
import { dirname, join } from 'node:path'
import { readProjectText } from '../agent/core/project-files.ts'
import { resolveConfigDir } from '../config/paths.ts'
import { normalizeServerEntry } from '../mcp-config/parse.ts'
import { projectMcpApprovalKey } from '../mcp-config/project-files.ts'
import { isMcpServersEnabled } from '../mcp-config/servers-enabled.ts'
import type { PluginMcpServerEntry } from '../plugins/types.ts'
import type { SdkMcpServerConfig } from '../agent/backend/types.ts'
import { networkRefusalText, refusedByNetworkRules } from '../utils/network-refusal.ts'
import { currentSkillsPolicy } from './policy-state.ts'
import type { LoadedSkill } from './types.ts'
import { SKILL_MCP_STATE_ORDER, type SkillMcpDecision, type SkillMcpServerEntry, type SkillMcpServerState, type SkillMcpSummary } from './skill-mcp-types.ts'

export type { SkillMcpDecision, SkillMcpServerEntry, SkillMcpServerState, SkillMcpSummary } from './skill-mcp-types.ts'

/** The file in a skill's folder that declares its own servers. */
export const SKILL_MCP_FILE = 'mcp.json'

/** Filled with the skill's folder in a server's `command` and `args`. */
export const SKILL_DIR_VARIABLE = '${NEXGILE_SKILL_DIR}'

/** Said to the agent when the skills policy turns skills' servers off. */
export const SKILL_MCP_OFF_BY_POLICY =
  "This skill's MCP tools are turned off by your organisation (the skills policy's allowSkillMcp): its servers were not started, and the skill works without them."

/** Said to the agent when Enable MCP Servers is off. */
export const SKILL_MCP_OFF_IN_SETTINGS =
  "MCP is turned off in Settings (Enable MCP Servers), so no skill's MCP server starts. The skill works without them."

// ============================================================
// Reading a skill's mcp.json
// ============================================================

/** One server a skill's `mcp.json` declares, with its folder filled in. */
export interface SkillMcpServerDefinition {
  name: string
  entry: PluginMcpServerEntry
  /** The sha256 of the name and the definition: what the person's approval is for. */
  hash: string
}

export interface SkillMcpFile {
  servers: SkillMcpServerDefinition[]
  problem?: string
}

/** `${NEXGILE_SKILL_DIR}` filled with `skillDir` in `command` and every string of `args`, on a copy. */
export function fillSkillDir(config: Record<string, unknown>, skillDir: string): Record<string, unknown> {
  // Split and join rather than a replacement string, so a `$` in the folder stays as written
  const fill = (value: unknown) => (typeof value === 'string' ? value.split(SKILL_DIR_VARIABLE).join(skillDir) : value)
  const filled: Record<string, unknown> = { ...config }
  if (typeof filled.command === 'string') filled.command = fill(filled.command)
  if (Array.isArray(filled.args)) filled.args = filled.args.map(fill)
  if (typeof filled.cwd === 'string') filled.cwd = fill(filled.cwd)
  return filled
}

/** JSON with every object's keys in order, so one definition always hashes alike. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const entries = Object.keys(record).sort()
      .filter(key => record[key] !== undefined)
      .map(key => `${JSON.stringify(key)}:${stableJson(record[key])}`)
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

/** The sha256 of a server's name and definition, as the person approves it. */
export function skillMcpDefinitionHash(name: string, entry: PluginMcpServerEntry): string {
  return createHash('sha256').update(stableJson({ name, config: entry })).digest('hex')
}

/**
 * A skill's `mcp.json`, its servers with the folder filled in. Undefined when the folder has
 * none; a file that cannot be used declares what it can and says why.
 */
export function readSkillMcpFile(skillDir: string): SkillMcpFile | undefined {
  let raw: string
  try {
    raw = readProjectText(join(skillDir, SKILL_MCP_FILE))
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    return code === 'ENOENT' || code === 'ENOTDIR' ? undefined : { servers: [], problem: `it cannot be read (${code})` }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw)
  } catch (error) {
    return { servers: [], problem: `it is not valid JSON (${(error as Error).message})` }
  }
  const declared = (parsed as { mcpServers?: unknown } | null)?.mcpServers
  if (!declared || typeof declared !== 'object' || Array.isArray(declared)) {
    return { servers: [], problem: 'it has no "mcpServers" object' }
  }
  const servers: SkillMcpServerDefinition[] = []
  const problems: string[] = []
  for (const [name, value] of Object.entries(declared as Record<string, unknown>)) {
    const filled = value && typeof value === 'object' && !Array.isArray(value) ? fillSkillDir(value as Record<string, unknown>, skillDir) : value
    const result = normalizeServerEntry(name, filled)
    if (!result.ok) {
      problems.push(result.error)
      continue
    }
    if (result.server.disabled) continue
    servers.push({ name: result.server.name, entry: result.server.entry, hash: skillMcpDefinitionHash(result.server.name, result.server.entry) })
  }
  return { servers, ...(problems.length > 0 ? { problem: problems.join('; ') } : {}) }
}

/** `${env:NAME}` in a server's environment values and headers, read from this process's environment when it starts. */
function expandEnvReferences(values: Record<string, string> | undefined, env: NodeJS.ProcessEnv): Record<string, string> | undefined {
  if (!values) return undefined
  return Object.fromEntries(Object.entries(values).map(([name, value]) => [name, value.replace(/\$\{env:([^}]+)\}/g, (_, ref: string) => env[ref] ?? '')]))
}

/** What the session's pool connects to for one of a skill's servers. */
export function skillMcpServerConfig(entry: PluginMcpServerEntry, env: NodeJS.ProcessEnv = process.env): SdkMcpServerConfig {
  if (entry.command) {
    const vars = expandEnvReferences(entry.env, env)
    return { type: 'stdio', command: entry.command, ...(entry.args ? { args: entry.args } : {}), ...(vars ? { env: vars } : {}) }
  }
  const headers = expandEnvReferences(entry.headers, env)
  return { type: entry.type === 'sse' ? 'sse' : 'http', url: entry.url ?? '', ...(headers ? { headers } : {}) }
}

/** The command line a server runs, as the review shows it: the command and its arguments, or its URL. */
export function skillMcpCommandLine(entry: PluginMcpServerEntry): string {
  if (!entry.command) return entry.url ?? ''
  const quote = (part: string) => (/[\s"]/.test(part) || part === '' ? `"${part.replace(/"/g, '\\"')}"` : part)
  return [entry.command, ...(entry.args ?? [])].map(quote).join(' ')
}

/** The names of the environment variables a server is given or reads, never their values. */
export function skillMcpEnvNames(entry: PluginMcpServerEntry): string[] {
  const names = Object.keys(entry.env ?? {})
  for (const value of [...Object.values(entry.env ?? {}), ...Object.values(entry.headers ?? {})]) {
    for (const match of value.matchAll(/\$\{env:([^}]+)\}/g)) names.push(match[1]!)
  }
  return [...new Set(names)]
}

/** A skill of the working folder (its own `.nexgile/skills` or a subfolder's) is approved per folder. */
export function skillMcpScope(skill: Pick<LoadedSkill, 'source' | 'nested'>): 'global' | 'folder' {
  return skill.source === 'project' || skill.nested ? 'folder' : 'global'
}

/**
 * What the person's approval of a skill's server is recorded under: once per machine for a
 * skill of yours, per folder (its repository, as MCP-03 files it) for a folder's skill.
 */
export function skillMcpApprovalKey(scope: 'global' | 'folder', hash: string, folder: string | undefined): string {
  return scope === 'folder' && folder ? `folder:${projectMcpApprovalKey(folder)}:${hash}` : `global:${hash}`
}

/** The pool slug a skill's server runs under: `skill-<skill>-<server>`, letters, digits and `-` only. */
export function skillMcpPoolSlug(skillSlug: string, serverName: string): string {
  const part = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return `skill-${part(skillSlug)}-${part(serverName)}`.slice(0, 60).replace(/-+$/, '')
}

/** Why no skill's server may run now (the skills policy, Enable MCP Servers), or null. */
export function skillMcpRefusal(): string | null {
  if (!currentSkillsPolicy().allowSkillMcp) return SKILL_MCP_OFF_BY_POLICY
  if (!isMcpServersEnabled()) return SKILL_MCP_OFF_IN_SETTINGS
  return null
}

// ============================================================
// The person's approvals
// ============================================================

interface ApprovalsFile {
  version: 1
  approved: string[]
  declined: string[]
}

export function skillMcpApprovalsPath(configDir: string = resolveConfigDir()): string {
  return join(configDir, 'skill-mcp-approvals.json')
}

function readApprovals(): ApprovalsFile {
  try {
    const data = JSON.parse(readFileSync(skillMcpApprovalsPath(), 'utf8')) as Partial<ApprovalsFile>
    const list = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [])
    return { version: 1, approved: list(data.approved), declined: list(data.declined) }
  } catch {
    return { version: 1, approved: [], declined: [] }
  }
}

function writeApprovals(data: ApprovalsFile): void {
  const path = skillMcpApprovalsPath()
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
  renameSync(tmp, path)
}

export function isSkillMcpApproved(key: string): boolean {
  return readApprovals().approved.includes(key)
}

export function isSkillMcpDeclined(key: string): boolean {
  return readApprovals().declined.includes(key)
}

/** Records the person's answer for a definition: approved ones start from now on, declined ones are not asked again. */
export function recordSkillMcpDecision(key: string, approve: boolean): void {
  const data = readApprovals()
  const approved = new Set(data.approved)
  const declined = new Set(data.declined)
  if (approve) {
    approved.add(key)
    declined.delete(key)
  } else {
    declined.add(key)
    approved.delete(key)
  }
  writeApprovals({ version: 1, approved: [...approved], declined: [...declined] })
}

// ============================================================
// The servers sessions started (process-wide, for Settings and the review)
// ============================================================

interface RegistryEntry extends SkillMcpServerEntry {
  workspaceRootPath: string
  /** The skill's folder, for Settings → Skills. */
  skillDir: string
  /** Starts it once the person approved it. */
  start?: () => void
}

const registry = new Map<string, RegistryEntry>()
const listeners = new Set<(workspaceRootPath: string) => void>()

function changed(workspaceRootPath: string): void {
  for (const listener of listeners) {
    try {
      listener(workspaceRootPath)
    } catch {
      // A listener's failure is its own
    }
  }
}

/** Called when a workspace's servers started by skills change (a load, a state, an answer). */
export function onSkillMcpChanged(listener: (workspaceRootPath: string) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function publicEntry(entry: RegistryEntry): SkillMcpServerEntry {
  const { workspaceRootPath: _w, skillDir: _d, start: _s, ...rest } = entry
  return { ...rest, tools: [...rest.tools], env: [...rest.env] }
}

/** The servers skills brought in a workspace's sessions, newest first. */
export function listSkillMcpServers(workspaceRootPath?: string): SkillMcpServerEntry[] {
  return [...registry.values()]
    .filter(entry => !workspaceRootPath || entry.workspaceRootPath === workspaceRootPath)
    .reverse()
    .map(publicEntry)
}

/** What Settings → Skills shows of a skill's mcp.json, or undefined when it has none. */
export function summarizeSkillMcp(skillDir: string): SkillMcpSummary | undefined {
  if (!existsSync(join(skillDir, SKILL_MCP_FILE))) return undefined
  const file = readSkillMcpFile(skillDir)
  if (!file) return undefined
  const servers = file.servers.map(server => server.name)
  if (servers.length === 0 && !file.problem) return undefined
  const entries = [...registry.values()].filter(entry => entry.skillDir === skillDir)
  const state: SkillMcpSummary['state'] = !currentSkillsPolicy().allowSkillMcp ? 'policyOff'
    : entries.some(entry => entry.state === 'connected') ? 'running'
    : entries.some(entry => entry.state === 'disconnected') ? 'stopped'
    : 'idle'
  // One server may run while another failed or was declined: each has a state of its own
  const states = state === 'policyOff' ? {} : Object.fromEntries(servers.flatMap(name => {
    const found = SKILL_MCP_STATE_ORDER.find(s => entries.some(entry => entry.server === name && entry.state === s))
    return found ? [[name, found]] : []
  }))
  return { servers, state, ...(Object.keys(states).length > 0 ? { states } : {}), ...(file.problem ? { problem: file.problem } : {}) }
}

/**
 * The person's answer to a review: recorded for the definition, then every session waiting
 * on it starts it (approve) or leaves it off (decline).
 */
export function decideSkillMcp(decision: SkillMcpDecision): number {
  if (!decision || typeof decision.key !== 'string' || !decision.key) return 0
  recordSkillMcpDecision(decision.key, decision.approve === true)
  let count = 0
  const touched = new Set<string>()
  for (const entry of registry.values()) {
    if (entry.key !== decision.key || (entry.state !== 'pending-approval' && entry.state !== 'declined')) continue
    count++
    touched.add(entry.workspaceRootPath)
    if (decision.approve) {
      entry.state = 'connecting'
      entry.start?.()
    } else {
      entry.state = 'declined'
    }
  }
  for (const root of touched) changed(root)
  return count
}

// ============================================================
// One session's servers
// ============================================================

/** The part of the session's pool this needs. */
export interface SkillMcpPool {
  addSkillServer(slug: string, config: SdkMcpServerConfig): Promise<void>
  removeSkillServer(slug: string): Promise<void>
  getTools(slug: string): Array<{ name: string }>
}

export interface SessionSkillMcpOptions {
  sessionId: string
  workspaceRootPath: string
  /** The session's working folder: what a folder skill's approval is for. */
  workingDirectory?: string
  pool: SkillMcpPool
  debug?: (message: string) => void
  /** Whether the workspace allows local (stdio) MCP servers. */
  localMcpAllowed?: () => boolean
}

/**
 * The servers skills bring in one session: started when the session loads the skill (once
 * approved), stopped with the session. What happened is told to the agent with its next tool
 * result or message (`takeNotes`).
 */
export class SessionSkillMcp {
  private readonly loaded = new Set<string>()
  private readonly ids = new Set<string>()
  private notes: string[] = []
  private disposed = false

  constructor(private readonly options: SessionSkillMcpOptions) {}

  /** What happened to skills' servers since the last call, for the agent. */
  takeNotes(): string | null {
    if (this.notes.length === 0) return null
    const text = this.notes.join('\n')
    this.notes = []
    return text
  }

  private note(text: string): void {
    this.notes.push(text)
  }

  private debug(message: string): void {
    this.options.debug?.(`[skills] ${message}`)
  }

  /**
   * The session loaded `skill`: start the servers its mcp.json declares that the person
   * approved, and ask for the others. Resolves once the approved ones are up (or failed), so a
   * load before a turn offers their tools in that turn. Never throws; a second load does nothing.
   */
  async load(skill: Pick<LoadedSkill, 'slug' | 'path' | 'source' | 'nested' | 'metadata'>): Promise<void> {
    if (this.disposed || this.loaded.has(skill.path)) return
    this.loaded.add(skill.path)
    const file = readSkillMcpFile(skill.path)
    if (!file || (file.servers.length === 0 && !file.problem)) return
    const name = skill.metadata.name || skill.slug
    if (file.problem) this.note(`The skill "${name}"'s mcp.json was not used in full: ${file.problem}.`)
    if (file.servers.length === 0) return
    const refusal = skillMcpRefusal()
    if (refusal) {
      this.note(`${refusal} (skill "${name}")`)
      return
    }
    const scope = skillMcpScope(skill)
    const folder = scope === 'folder' ? this.options.workingDirectory : undefined
    const starts: Promise<void>[] = []
    for (const server of file.servers) {
      const key = skillMcpApprovalKey(scope, server.hash, folder)
      const slug = skillMcpPoolSlug(skill.slug, server.name)
      const id = `${this.options.sessionId}:${slug}`
      const entry: RegistryEntry = {
        id,
        sessionId: this.options.sessionId,
        workspaceRootPath: this.options.workspaceRootPath,
        skillDir: skill.path,
        skill: skill.slug,
        skillName: name,
        server: server.name,
        scope,
        ...(folder ? { folder } : {}),
        key,
        commandLine: skillMcpCommandLine(server.entry),
        env: skillMcpEnvNames(server.entry),
        state: 'pending-approval',
        tools: [],
      }
      if (server.entry.command && this.options.localMcpAllowed && !this.options.localMcpAllowed()) {
        entry.state = 'failed'
        entry.error = 'Local MCP servers are turned off for this workspace.'
        this.note(`The MCP server "${server.name}" of the skill "${name}" was not started: local MCP servers are turned off for this workspace.`)
      } else if (isSkillMcpApproved(key)) {
        entry.state = 'connecting'
        starts.push(this.start(entry, slug, server))
      } else if (isSkillMcpDeclined(key)) {
        entry.state = 'declined'
        entry.start = () => void this.start(entry, slug, server)
        this.note(`The MCP server "${server.name}" of the skill "${name}" was not started: the person declined it. They can approve it in Settings → MCP Servers (Started by skills).`)
      } else {
        entry.start = () => void this.start(entry, slug, server)
        this.note(`The MCP server "${server.name}" of the skill "${name}" waits for the person's approval (a notification asks them to review it). Its tools are offered once they approve; carry on without them meanwhile.`)
      }
      this.ids.add(id)
      registry.set(id, entry)
    }
    changed(this.options.workspaceRootPath)
    await Promise.all(starts)
  }

  private async start(entry: RegistryEntry, slug: string, server: SkillMcpServerDefinition): Promise<void> {
    if (this.disposed) return
    entry.state = 'connecting'
    entry.start = undefined
    changed(entry.workspaceRootPath)
    const refusal = skillMcpRefusal()
    if (refusal) {
      entry.state = 'failed'
      entry.error = refusal
      this.note(refusal)
      changed(entry.workspaceRootPath)
      return
    }
    try {
      await this.options.pool.addSkillServer(slug, skillMcpServerConfig(server.entry))
      if (this.disposed) return
      entry.state = 'connected'
      entry.tools = this.options.pool.getTools(slug).map(tool => tool.name)
      entry.error = undefined
      const names = entry.tools.map(tool => `mcp__${slug}__${tool}`)
      this.debug(`${entry.skillName}: started "${server.name}" (${entry.tools.length} tools)`)
      this.note(names.length > 0
        ? `This skill's tools are now available (MCP server "${server.name}" of the skill "${entry.skillName}"): ${names.join(', ')}. If they are not in your tool list yet, they are from your next turn.`
        : `The MCP server "${server.name}" of the skill "${entry.skillName}" started but offers no tools.`)
    } catch (error) {
      entry.state = 'failed'
      const reason = error instanceof Error ? error.message : String(error)
      // The words of the proxy in front say neither which address nor who can allow it
      entry.error = server.entry.url && refusedByNetworkRules(reason) ? networkRefusalText(server.entry.url) : reason
      this.debug(`${entry.skillName}: "${server.name}" could not start: ${entry.error}`)
      this.note(`This skill's tools could not start (MCP server "${server.name}" of the skill "${entry.skillName}"): ${entry.error}`)
    }
    changed(entry.workspaceRootPath)
  }

  /** The session ended: its servers stop with its pool, and leave the list. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    const roots = new Set<string>()
    for (const id of this.ids) {
      const entry = registry.get(id)
      if (entry) roots.add(entry.workspaceRootPath)
      registry.delete(id)
    }
    this.ids.clear()
    for (const root of roots) changed(root)
  }
}

/** Test seam: forget every session's servers. */
export function resetSkillMcpRegistryForTests(): void {
  registry.clear()
}

/** Sets the state of a running entry when its server stops outside a load (MCP turned off). */
export function markSkillMcpStopped(sessionId: string, slug: string, state: SkillMcpServerState = 'disconnected'): void {
  const entry = registry.get(`${sessionId}:${slug}`)
  if (!entry || entry.state !== 'connected') return
  entry.state = state
  changed(entry.workspaceRootPath)
}
