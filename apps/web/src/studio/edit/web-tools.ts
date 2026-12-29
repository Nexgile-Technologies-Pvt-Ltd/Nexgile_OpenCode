/**
 * What an agent may do on the web (CNX-10, docs/agents/web.md), as two switches: search it and read what was found, and open a page in a
 * browser. In the files that is a connection to the web, a read for each of the three calls, and a policy. All of it is one change, so one undo
 * takes it away again. Switched off, only the agent has it no more: another agent or a workflow may use the same read.
 */
import { rightOf, type Command } from '@nexgile/agent-spec/edit'
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import { filePath, toolOf, WEB_READS, type Json } from '@nexgile/agent-spec/schema'
import { idOf, idsOf, ownerOf } from './new-things'

export type WebTool = 'search' | 'browse'
type WebCall = keyof typeof WEB_READS
/** Who finds a page wants to read it, so the search has both. */
const CALLS: Record<WebTool, readonly WebCall[]> = { search: ['search', 'page'], browse: ['browse'] }
/** So many pages, or parts of one page, has one answer. */
const LIMIT: Partial<Record<WebCall, number>> = { search: 5, page: 8 }
const ASKS: Record<WebCall, Record<string, string>> = {
  search: { search: '${input.words}' },
  page: { page: '${input.address}', about: '${input.question}' },
  browse: { browse: '${input.address}', steps: '${input.steps}' },
}

interface WebRead {
  id: string
  connection: string
  call: WebCall
}
type Fields = Record<string, unknown>
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

function webConnections(files: PackageFiles): Map<string, Fields> {
  const all = (lookAt(files, filePath('connections'))?.value as Fields | null | undefined)?.connections
  return new Map(isFields(all) ? Object.entries(all).filter((entry): entry is [string, Fields] => isFields(entry[1]) && entry[1].kind === 'web') : [])
}

function webReads(files: PackageFiles, connections: ReadonlyMap<string, Fields>): WebRead[] {
  if (connections.size === 0) return []
  return idsOf(files, 'reads').flatMap((id): WebRead[] => {
    const read = lookAt(files, filePath('reads', id))?.value
    if (!isFields(read) || typeof read.connection !== 'string' || !connections.has(read.connection) || !isFields(read.call)) return []
    const call = (Object.keys(WEB_READS) as WebCall[]).find((name) => Object.hasOwn(read.call as Fields, name))
    return call ? [{ id, connection: read.connection, call }] : []
  })
}

const toolsIn = (files: PackageFiles, agent: string): unknown => (lookAt(files, filePath('agents', agent))?.value as { tools?: unknown } | null | undefined)?.tools
const readOf = (tool: unknown): string | null => {
  if (typeof tool !== 'string') return null
  const { kind, id } = toolOf(tool)
  return kind === 'read' ? id : null
}

export interface WebToolNow {
  isOn: boolean
  /** The places in the list of its tools for which the switch stands, with their reads. */
  has: { index: number; id: string }[]
  /** Its connections in this package, with the sites that they name. Null: every site that the area allows. */
  goesTo: { connection: string; sites: string[] | null }[]
}

/** What an agent has of the web now. The file may be half written. */
export function webToolsOf(files: PackageFiles, agent: string): Record<WebTool, WebToolNow> {
  const connections = webConnections(files)
  const reads = new Map(webReads(files, connections).map((read) => [read.id, read]))
  const tools = toolsIn(files, agent)
  const all = (Array.isArray(tools) ? tools : []).flatMap((tool, index) => {
    const read = reads.get(readOf(tool) ?? '')
    return read ? [{ ...read, index }] : []
  })
  const now = (tool: WebTool): WebToolNow => {
    const isOn = all.some(({ call }) => call === tool)
    // who only reads pages has no search, and that read stands in the list like any other
    const has = isOn ? all.filter(({ call }) => CALLS[tool].includes(call)) : []
    const goesTo = [...new Set(has.map(({ connection }) => connection))].map((connection) => {
      const { sites } = connections.get(connection)!
      return { connection, sites: Array.isArray(sites) ? sites.filter((site): site is string => typeof site === 'string') : null }
    })
    return { isOn, has: has.map(({ index, id }) => ({ index, id })), goesTo }
  }
  return { search: now('search'), browse: now('browse') }
}

/** The titles of what is made, in the language of the person. */
export type WebWords = Record<WebCall | 'connection', string>

/** Gives it to an agent: with what the package has already, and what is missing is made. */
export function giveWeb(files: PackageFiles, agent: string, tool: WebTool, words: WebWords, day: string): Command[] {
  const connections = webConnections(files)
  const all = webReads(files, connections)
  const tools = toolsIn(files, agent)
  const own = new Set((Array.isArray(tools) ? tools : []).map(readOf))
  // the one with which this agent works already comes before the others
  const known = all.find(({ id }) => own.has(id))?.connection ?? all.find(({ call }) => call === tool)?.connection ?? [...connections.keys()][0]
  const connection = known ?? idOf('the-web', 'connections', new Set(idsOf(files, 'connections')))
  const commands: Command[] = known === undefined ? [{ do: 'addThing', part: 'connections', id: connection, value: { kind: 'web', title: words.connection, access: 'itself' } }] : []
  const owner = ownerOf(files)
  const taken = new Set(idsOf(files, 'reads'))
  const names = CALLS[tool].map((call) => {
    const there = all.filter((read) => read.call === call && read.connection === connection)
    const old = there.find(({ id }) => own.has(id)) ?? there[0]
    if (old) return old.id
    const id = idOf({ search: 'search-web', page: 'read-page', browse: 'use-browser' }[call], 'reads', taken)
    taken.add(id)
    const { input, output } = WEB_READS[call]
    const limit = LIMIT[call]
    const value = {
      title: words[call], connection, call: { ...ASKS[call], ...(limit !== undefined && { limit }) }, input, output: limit === undefined ? output : { ...output, maxItems: limit },
      state: 'draft', source: { kind: 'service', ref: connection, place: call }, ...(owner !== undefined && { owner }), valid: { from: day, until: null },
    }
    commands.push({ do: 'addThing', part: 'reads', id, value: structuredClone(value) as unknown as Json })
    return id
  })
  const missing = names.filter((id) => !own.has(id)).map((id) => `read:${id}`)
  const file = filePath('agents', agent)
  if (Array.isArray(tools)) missing.forEach((ref, index) => commands.push({ do: 'setField', file, path: ['tools', tools.length + index], value: ref }))
  else if (missing.length > 0) commands.push({ do: 'setField', file, path: ['tools'], value: missing })
  // What a policy forbids is not changed here: the page says it, and somebody decides about that policy
  for (const id of names) if (rightOf(files, { part: 'agents', id: agent }, id) === 'nobody') commands.push({ do: 'allow', who: { part: 'agents', id: agent }, id })
  return commands
}

export const takeWeb = (agent: string, { has }: WebToolNow): Command[] =>
  [...has].reverse().map(({ index }) => ({ do: 'setField', file: filePath('agents', agent), path: ['tools', index] }))
