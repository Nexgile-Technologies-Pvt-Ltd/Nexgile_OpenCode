/**
 * What a trusted folder brings that runs on this computer by itself: hooks, servers of its files, and servers of skills that the agent
 * used. None of it runs before a person allowed it as it is now. The desktop app asks the same with "Review hooks" and "Review MCP
 * servers", and both know each other's answers.
 */
import { isEnvVarApproved } from '@nexgile/shared/config/mcp-env-expansion'
import { RPC_CHANNELS, type FolderParts, type HookTrustItem } from '@nexgile/shared/protocol'
import type { ProjectMcpReviewServer } from '@nexgile/shared/mcp-config/types'
import type { SkillMcpServerEntry } from '@nexgile/shared/skills/skill-mcp-types'
import type { EngineApi, EngineConnection } from '../engine/connection'
import { cleanVisibly, plain, wrap, type Line } from '../screen/text'

export interface Parts {
  /** The folder as the engine names it for its hooks, and for the files with its servers */
  root: string
  serversRoot: string
  hooks: HookTrustItem[]
  servers: ProjectMcpReviewServer[]
  skills: SkillMcpServerEntry[]
}

export interface FolderState {
  all: FolderParts
  /** What waits for a yes. Nothing where the person said never, or where hooks are off */
  waiting: Parts
}

const QUIET = { tone: 'quiet' } as const

export const count = ({ hooks, servers, skills }: Parts): number => hooks.length + servers.length + skills.length

/** The same parts have the same words, so nobody is asked twice about what did not change. */
export const signature = (parts: Parts): string => JSON.stringify(parts)

export async function folderState(engine: EngineConnection, workspaceId: string, folder: string, chatId?: string): Promise<FolderState> {
  const [all, skills] = await Promise.all([
    engine.invoke(RPC_CHANNELS.terminalProgram.FOLDER_PARTS, workspaceId, folder) as Promise<FolderParts>,
    chatId ? engine.api.listSkillMcpServers(workspaceId) : [],
  ])
  const { hooks, servers } = all
  const root = hooks.projectRoot
  const serversRoot = servers?.projectRoot ?? root
  if (!hooks.folderTrusted) return { all, waiting: { root, serversRoot, hooks: [], servers: [], skills: [] } }
  const byKey = new Map(skills.filter((one) => one.state === 'pending-approval' && one.sessionId === chatId).map((one) => [one.key, one]))
  return {
    all,
    waiting: {
      root,
      serversRoot,
      hooks: all.areHooksOn && !hooks.never ? hooks.hooks.filter((one) => one.enabled && one.state === 'pending') : [],
      servers: servers?.status === 'pending' ? servers.servers.filter((one) => !one.disabled) : [],
      skills: [...byKey.values()],
    },
  }
}

const several = (n: number, one: string, more = `${one}s`): string[] => (n ? [`${n} ${n === 1 ? one : more}`] : [])

/** `2 hooks and 1 source` */
export function partsWords({ hooks, servers, skills }: Parts): string {
  return [...several(hooks.length, 'hook'), ...several(servers.length + skills.length, 'source')].join(' and ')
}

const word = (text: string): string => (text === '' || /[\s"'\\]/.test(text) ? JSON.stringify(text) : text)

function hookRuns(hook: HookTrustItem): string {
  switch (hook.actionType) {
    case 'shell': return [hook.executable ?? '', ...(hook.args ?? [])].map(word).join(' ')
    case 'http': return `sends it to ${hook.url}${hook.headerNames?.length ? `, with ${hook.headerNames.join(', ')}` : ''}`
    case 'mcp_tool': return `${hook.server} → ${hook.tool}${hook.input ? ` ${hook.input}` : ''}`
    default: return `asks the model: ${hook.prompt ?? ''}`
  }
}

/** Each of them with all that it runs, also the signs that nobody sees. */
export function partLines({ hooks, servers, skills }: Parts, cells: number): Line[] {
  const row = (what: string, runs: string, detail: string): Line[] => [
    ...wrap([{ text: what, style: { bold: true } }, ...(detail ? [{ text: `  ${cleanVisibly(detail)}`, style: QUIET }] : [])], cells, [{ text: '  ' }], [{ text: '    ' }]),
    ...cleanVisibly(runs).split('\n').flatMap((line) => wrap([{ text: line }], cells, [{ text: '    ' }], [{ text: '      ' }])),
  ]
  return [
    ...hooks.flatMap((hook) => row(`Hook ${cleanVisibly(hook.event ?? hook.trigger ?? hook.name)}`, hookRuns(hook), [hook.changed ? 'changed since you allowed it' : '', hook.cwd ? `in ${hook.cwd}` : ''].filter(Boolean).join(' · '))),
    ...servers.flatMap((one) => row(`Source ${cleanVisibly(one.name)}`, one.url ?? [one.command ?? '', ...(one.args ?? [])].map(word).join(' '), [one.file, one.variables?.length ? `reads ${one.variables.join(', ')}` : '', one.alwaysAllow?.length ? `runs without asking: ${one.alwaysAllow.join(', ')}` : ''].filter(Boolean).join(' · '))),
    ...skills.flatMap((one) => row(`Source ${cleanVisibly(one.server)}`, one.commandLine, [`of the skill ${one.skillName}`, one.env.length ? `gets ${one.env.join(', ')}` : ''].filter(Boolean).join(' · '))),
  ]
}

export const partsText = (parts: Parts): string => partLines(parts, 100).map(plain).join('\n')

/** Allows exactly these, as they are now. */
export async function allow(api: EngineApi, workspaceId: string, { root, serversRoot, hooks, servers, skills }: Parts): Promise<void> {
  if (hooks.length) await api.approveHooks(workspaceId, root, hooks.map((one) => one.id))
  if (servers.length) await api.decideProjectMcp(workspaceId, serversRoot, 'approve')
  for (const one of skills) await api.decideSkillMcp({ key: one.key, approve: true })
}

/** Keeps them off, and nobody is asked again: the hooks of this folder for good, a source until what it runs is changed. */
export async function refuse(api: EngineApi, workspaceId: string, { root, serversRoot, hooks, servers, skills }: Parts): Promise<void> {
  if (hooks.length) await api.setHooksNever(workspaceId, root)
  if (servers.length) await api.decideProjectMcp(workspaceId, serversRoot, 'disable')
  for (const one of skills) await api.decideSkillMcp({ key: one.key, approve: false })
}

/** Variables of this computer that these servers name and that nobody allowed yet: their place stays empty until then. */
export async function variablesWaiting(api: EngineApi, servers: ProjectMcpReviewServer[]): Promise<string[]> {
  const named = [...new Set(servers.flatMap((one) => one.variables ?? []))]
  if (!named.length) return []
  const { variables } = await api.getMcpApprovedEnvVars()
  return named.filter((name) => !isEnvVarApproved(name, variables))
}

export async function allowVariables(api: EngineApi, names: string[]): Promise<void> {
  const { variables } = await api.getMcpApprovedEnvVars()
  await api.setMcpApprovedEnvVars([...variables, ...names])
}

/**
 * A person trusts the folder with a word on the command line (`--trust`, `nexgile config trust yes`), where nobody can be asked: all that it
 * brings now is allowed with it. What changes afterwards waits for a new yes. Returns what was allowed.
 */
export async function trustAsItIs(engine: EngineConnection, workspaceId: string, folder: string): Promise<Parts> {
  const answer = await engine.api.addTrustedFolder(folder)
  if (!answer.success) throw new Error(answer.error ?? 'This folder cannot be trusted.')
  const { waiting } = await folderState(engine, workspaceId, folder)
  await allow(engine.api, workspaceId, waiting)
  return waiting
}

/** What does not run yet, or null when nothing waits. */
export function waitingWords(waiting: Parts): string | null {
  const n = count(waiting)
  return n ? `${partsWords(waiting)} of this folder ${n === 1 ? 'waits' : 'wait'} for your yes` : null
}
