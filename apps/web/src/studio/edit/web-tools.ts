/**
 * What an agent may do on the web (CNX-10, docs/agents/web.md), as four switches: search it and read what was found, open a page in a browser, ask
 * a question that Perplexity answers, and find news, pictures and videos with Brave (APP-4). In the files that is a connection to the web, a read
 * for each call, and a policy. All of it is one change, so one undo takes it away again. Switched off, only the agent has it no more: another agent
 * or a workflow may use the same read.
 */
import { rightOf, type Command } from '@nexgile/agent-spec/edit'
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import { filePath, toolOf, WEB_FOUND, WEB_FOUND_INPUT, WEB_READS, type Json } from '@nexgile/agent-spec/schema'
import { idOf, idsOf } from './new-things'
import { ownerOf } from './owner'

export const WEB_TOOLS = ['search', 'ask', 'media', 'browse'] as const
export type WebTool = (typeof WEB_TOOLS)[number]
type Medium = keyof typeof WEB_FOUND
export type WebCall = keyof typeof WEB_READS | Medium
/** Who finds a page wants to read it, so the search has both. The first one says whether the switch is on; of news, pictures and videos, each. */
const CALLS: Record<WebTool, readonly WebCall[]> = { search: ['search', 'page'], ask: ['ask_web'], media: ['news', 'pictures', 'videos'], browse: ['browse'] }
const SAYS: Record<WebTool, readonly WebCall[]> = { ...CALLS, search: ['search'] }
/**
 * Only one service on the internet does each of these, and none does both. So each has a connection of its own: the one with which the package
 * searches already goes on with the service that it has.
 */
const OWN: Partial<Record<WebTool, 'answers' | 'press'>> = { ask: 'answers', media: 'press' }
/** So many pages, or parts of one page, has one answer. */
const LIMIT: Partial<Record<WebCall, number>> = { search: 5, page: 8, news: 5, pictures: 5, videos: 5 }
const ASKS: Record<WebCall, Record<string, string>> = {
  search: { search: '${input.words}' },
  page: { page: '${input.address}', about: '${input.question}' },
  ask_web: { ask_web: '${input.question}', since: '${input.since}' },
  news: { search: '${input.words}', finds: 'news', since: '${input.since}' },
  pictures: { search: '${input.words}', finds: 'pictures' },
  videos: { search: '${input.words}', finds: 'videos', since: '${input.since}' },
  browse: { browse: '${input.address}', steps: '${input.steps}' },
}
const IDS: Record<WebCall, string> = { search: 'search-web', page: 'read-page', ask_web: 'ask-perplexity', news: 'search-news', pictures: 'search-pictures', videos: 'search-videos', browse: 'use-browser' }
const isMedium = (call: WebCall): call is Medium => Object.hasOwn(WEB_FOUND, call)
/** What goes in and what comes out. A picture has no age. */
const shapesOf = (call: WebCall) => (isMedium(call) ? { input: call === 'pictures' ? WEB_READS.search.input : WEB_FOUND_INPUT, output: WEB_FOUND[call] } : WEB_READS[call])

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
    const given = read.call
    const call = (Object.keys(WEB_READS) as Array<keyof typeof WEB_READS>).find((name) => Object.hasOwn(given, name))
    const finds = call === 'search' && typeof given.finds === 'string' && Object.hasOwn(WEB_FOUND, given.finds) ? (given.finds as Medium) : null
    return call ? [{ id, connection: read.connection, call: finds ?? call }] : []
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
    const isOn = all.some(({ call }) => SAYS[tool].includes(call))
    // who only reads pages has no search, and that read stands in the list like any other
    const has = isOn ? all.filter(({ call }) => CALLS[tool].includes(call)) : []
    const goesTo = [...new Set(has.map(({ connection }) => connection))].map((connection) => {
      const { sites } = connections.get(connection)!
      return { connection, sites: Array.isArray(sites) ? sites.filter((site): site is string => typeof site === 'string') : null }
    })
    return { isOn, has: has.map(({ index, id }) => ({ index, id })), goesTo }
  }
  return { search: now('search'), ask: now('ask'), media: now('media'), browse: now('browse') }
}

/** The titles of what is made, in the language of the person. `answers` and `press`: of the connections for a question, and for news. */
export type WebWords = Record<WebCall | 'connection' | 'answers' | 'press', string>

/** Gives it to an agent: with what the package has already, and what is missing is made. */
export function giveWeb(files: PackageFiles, agent: string, tool: WebTool, words: WebWords, day: string): Command[] {
  const connections = webConnections(files)
  const all = webReads(files, connections)
  const tools = toolsIn(files, agent)
  const own = new Set((Array.isArray(tools) ? tools : []).map(readOf))
  const apart = OWN[tool]
  const having = all.filter(({ call }) => SAYS[tool].includes(call))
  /** The one with which this agent works already comes before the others, and one that has the call before one that has not. */
  const near = [...all.filter(({ id }) => own.has(id)), ...having].map((read) => read.connection).concat([...connections.keys()])
  const callsOf = (name: string) => all.flatMap(({ connection: of, call }) => (of === name ? [call] : []))
  /** Made for a question or for news alone: a search goes there only where the package has no other. */
  const isApart = (name: string): boolean => callsOf(name).length > 0 && callsOf(name).every((call) => CALLS.ask.includes(call) || CALLS.media.includes(call))
  const known = apart === undefined ? (near.find((name) => !isApart(name)) ?? near[0]) : (having.find(({ id }) => own.has(id)) ?? having[0])?.connection
  const connection = known ?? idOf(apart ?? 'the-web', 'connections', new Set(idsOf(files, 'connections')))
  // who has named fewer sites for the web of this project means them for each way there
  const sites = near[0] === undefined ? undefined : connections.get(near[0])!.sites
  const commands: Command[] = known === undefined ? [{ do: 'addThing', part: 'connections', id: connection, value: { kind: 'web', title: words[apart ?? 'connection'], access: 'itself', ...(Array.isArray(sites) && { sites: [...sites] as Json[] }) } }] : []
  const owner = ownerOf(files)
  const taken = new Set(idsOf(files, 'reads'))
  const names = CALLS[tool].map((call) => {
    const there = all.filter((read) => read.call === call && read.connection === connection)
    const old = there.find(({ id }) => own.has(id)) ?? there[0]
    if (old) return old.id
    const id = idOf(IDS[call], 'reads', taken)
    taken.add(id)
    const { input, output } = shapesOf(call)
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
