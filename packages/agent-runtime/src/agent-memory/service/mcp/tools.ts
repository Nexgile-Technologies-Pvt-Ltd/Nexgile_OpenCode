/** An MCP server as the memory service of an area (REM-2): how it is opened, what it offers an administrator, and how it is tried. */
import type { MemoryCall } from '@nexgile/agent-spec/memory-service'
import type { Clock, Json } from '../../../contracts/index.ts'
import { type MemoryDoor, type OwnServiceOptions, tryOwnService, WRONG_KEY } from '../own-service.ts'
import { ServiceProblem } from '../service.ts'
import type { Trial } from '../trial.ts'
import { doorOf, doorWithKeys, isWhole } from './door.ts'
import { type Join, type JoinWord, kindsOf, withoutOf, wordsFor } from './join.ts'
import { learn } from './learn.ts'
import { fieldsOf, type JoinProposal, problemsAtTools, proposeJoin } from './propose.ts'
import type { McpMemoryServers, ServerPlace } from './server.ts'

export interface ToolsOptions {
  address: string
  header?: string
  join: Join
  key(): Promise<string>
  servers: McpMemoryServers
  clock: Pick<Clock, 'now'>
}

const joined = (door: MemoryDoor, join: Join): OwnServiceOptions => ({ door, without: withoutOf(join), findsWithinOwner: true })
const NOT_WHOLE = 'Nobody has found out yet where the answers of its tools have the entries. An administrator joins its tools again.'

/** For `ownService`: the calls go through its tools. The key is read for each call, so that another one holds at once. */
export const toolsAsService = ({ address, header, join, key, servers, clock }: ToolsOptions): OwnServiceOptions =>
  joined(async (request, signal, how) => {
    if (!isWhole(join)) throw new ServiceProblem('away', NOT_WHOLE)
    return doorOf(servers.of({ address, ...(header !== undefined && { header }), key: await key() }), join, clock)(request, signal, how)
  }, join)

/**
 * Tries it before it is saved, and when somebody asks for it. `mayLearn`: what nobody has said about its answers is found out first, and given back with
 * the trial (`Trial.join`).
 */
export async function tryTools({ address, header, join, key, servers }: ToolsOptions, { waitMs, clock, signal, mayLearn }: { waitMs: number; clock: Clock; signal: AbortSignal; mayLearn: boolean }): Promise<Trial> {
  const at = { address, ...(header !== undefined && { header }) }
  const opened = { right: servers.once({ ...at, key: await key() }), wrong: servers.once({ ...at, key: WRONG_KEY }), none: servers.once({ ...at, key: null }) }
  try {
    const [problem] = problemsAtTools(join, await opened.right.tools(signal))
    if (problem) return { ok: false, problem: 'wrong', message: `${problem.path.join('.')} ${problem.message}.`, at: problem.path }
    const learned = mayLearn ? await learn(opened.right, join, { clock, signal }) : null
    if (learned?.ok === false) return { ok: false, problem: 'wrong', message: `${learned.problem}.`, at: [learned.call, ...(learned.path === undefined ? [] : [learned.path])] }
    const whole = learned?.join ?? join
    if (!isWhole(whole)) return { ok: false, problem: 'wrong', message: NOT_WHOLE, at: ['list', 'entries'] }
    const trial = await tryOwnService(joined(doorWithKeys(opened, whole, clock), whole), { waitMs, clock, signal })
    return trial.ok ? { ...trial, join: whole } : trial
  } catch (error) {
    if (signal.aborted) return { ok: false, problem: 'away', message: 'It did not answer in time.' }
    if (error instanceof ServiceProblem) return { ok: false, problem: error.code, message: error.message }
    throw error
  } finally {
    await Promise.all(Object.values(opened).map((one) => one.end()))
  }
}

/** A tool of a server, for whoever joins it. */
export interface OfferedTool {
  name: string
  title: string | null
  description: string | null
  digest: string | null
  /** Why nobody can use it. Null: it can be used. */
  problem: string | null
  fields: Array<{ name: string; description: string | null; isRequired: boolean; /** What it takes, such as "string" or "integer". */ kinds: string[]; choices: Json[] | null }>
}
export interface OfferedTools {
  server: { name: string | null; version: string | null }
  tools: OfferedTool[]
  proposal: JoinProposal
  /** What can go into the fields of each call. */
  words: Record<MemoryCall, JoinWord[]>
}

const textIn = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)

/** What the server offers, and which of its tools could be the seven calls. Nothing is written there. */
export async function offeredTools(servers: McpMemoryServers, place: ServerPlace, signal: AbortSignal): Promise<OfferedTools> {
  const server = servers.once(place)
  try {
    const tools = [...(await server.tools(signal)).values()]
    const { name, version } = await server.about(signal)
    return {
      server: { name, version },
      tools: tools.map((tool) => ({
        name: tool.definition.name, title: textIn(tool.definition.title), description: textIn(tool.definition.description), digest: tool.digest, problem: tool.problem,
        fields: fieldsOf(tool).map(({ name, isRequired, schema }) => ({ name, isRequired, description: textIn(schema.description), kinds: kindsOf(schema), choices: Array.isArray(schema.enum) ? schema.enum : null })),
      })),
      proposal: proposeJoin(tools),
      words: Object.fromEntries((['write', 'find', 'read', 'change', 'delete', 'list', 'forget'] as const).map((call) => [call, wordsFor(call)])) as Record<MemoryCall, JoinWord[]>,
    }
  } finally {
    await server.end()
  }
}
