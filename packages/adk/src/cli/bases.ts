/** The knowledge bases of an area, as the commands bring documents of a package there (docs/agents/knowledge-bases.md). */
import { setTimeout as sleep } from 'node:timers/promises'
import { comparableFields, type DocumentFields, partsOfDocument, valuesOf } from '@nexgile/agent-spec/documents'
import type { PackageDocument } from '@nexgile/agent-spec/schema'
import { CommandError, EXIT } from './exit.ts'
import type { Runtime } from './runtime.ts'

export interface Base {
  id: string
  title: string
  owner: string
  /** The packages whose agents search in it. `*`: all of the area. */
  agents: string[]
  /** With them a package can search in several bases as in one. A Runtime of before says none. */
  labels?: string[]
  needsApproval: boolean
  /** The version that answers, and the newest one. 0: there is none yet. */
  inUse: number
  latest: number
  may: { search: boolean; change: boolean; set: boolean; approve: boolean }
}
interface Change {
  number: number
  endedAt: string | null
  version: number | null
  put: number
  same: number
  unreadable: number
  waiting: number
}
type Api = Pick<Runtime, 'call'>

const BASES = '/api/v1/areas/:area/knowledge-bases'
const ONE = `${BASES}/:base`
/** What the Runtime takes in one change, and a little less than it takes in one body. */
const MOST_IN_A_CHANGE = 200
const MOST_BYTES = 6 * 1024 * 1024
const LOOK_AGAIN_MS = 500
/** Nothing more was read for so long. */
const QUIET_MS = 120_000
const AT_ONCE = 8

const isNotFound = (err: unknown): boolean => err instanceof CommandError && err.code === 'not_found'

/** The bases that this key or person sees. Null: they are switched off in this area. */
export async function basesOf(api: Api): Promise<Base[] | null> {
  try {
    return (await api.call<{ bases: Base[] }>(BASES)).bases
  } catch (err) {
    if (isNotFound(err)) return null
    throw err
  }
}
export const makeBase = (api: Api, base: { id: string; title: string; about?: string; owner: string; editors?: string[]; searchers?: string[]; agents: string[]; needsApproval?: boolean; labels?: string[] }): Promise<Base> => api.call(BASES, { method: 'POST', body: base })
export const setBase = (api: Api, base: string, changes: Partial<Pick<Base, 'agents'>>): Promise<Base> => api.call(ONE, { method: 'PATCH', params: { base }, body: changes })
/** Lets a version answer, for a year, and agents may decide by it. Only a person can: what an access key says is not enough. */
export const approveBase = (api: Api, base: string, version: number): Promise<void> => api.call(`${ONE}/approve`, { method: 'POST', params: { base }, body: { version } })
export const isOpenTo = ({ agents }: Pick<Base, 'agents'>, name: string): boolean => agents.includes('*') || agents.includes(name)

/** The name of a document in the package names it in the base too, so the same one can be brought again. */
const asSent = ({ id, title, source, date, fields, body }: PackageDocument) => ({
  name: id, title, text: body, ...(fields && { fields }),
  ...(source !== undefined && /^https?:\/\/\S+$/.test(source) && URL.canParse(source) ? { address: source } : {}),
  ...(date === undefined ? {} : { changedOn: `${date}T00:00:00Z` }),
})

/** In as few changes as they fit into: each one makes a version. */
export function inChanges<T>(documents: readonly T[], most = { count: MOST_IN_A_CHANGE, bytes: MOST_BYTES }): T[][] {
  const changes: T[][] = []
  let bytes = Infinity
  for (const one of documents) {
    const size = Buffer.byteLength(JSON.stringify(one))
    if (bytes + size > most.bytes || changes.at(-1)!.length >= most.count) {
      changes.push([])
      bytes = 0
    }
    changes.at(-1)!.push(one)
    bytes += size
  }
  return changes
}

export interface Brought {
  /** The newest version afterwards. */
  version: number
  /** Whether it answers now. If not, it waits for the owner. */
  answers: boolean
  /** The names of those in which nobody could read anything. */
  unreadable: string[]
}

/** Brings documents and takes others out, and comes back when all of them are read. */
export async function bring(api: Api, id: string, documents: readonly PackageDocument[], remove: readonly string[] = [], times = { lookAgain: LOOK_AGAIN_MS, quiet: QUIET_MS }): Promise<Brought> {
  const changes = inChanges(documents.map(asSent)).map((put) => ({ put, remove: [] as string[] }))
  for (const names of inChanges(remove)) {
    const last = changes.at(-1)
    if (last && last.put.length + names.length <= MOST_IN_A_CHANGE && last.remove.length === 0) last.remove = names
    else changes.push({ put: [], remove: names })
  }
  let unreadable = 0
  for (const body of changes) {
    let change = await api.call<Change>(`${ONE}/changes`, { method: 'POST', params: { base: id }, query: { wait: '20' }, body })
    let since = performance.now()
    while (change.endedAt === null) {
      if (performance.now() - since > times.quiet) throw new CommandError(EXIT.notReachable, 'still_reading', `The Runtime has not read ${change.waiting} of the documents yet. It goes on by itself, and nothing of the package was changed. Give the same command again in a few minutes.`)
      await sleep(times.lookAgain)
      const now = await api.call<Change>(`${ONE}/changes/:change`, { params: { base: id, change: String(change.number) } })
      if (now.waiting < change.waiting) since = performance.now()
      change = now
    }
    unreadable += change.unreadable
  }
  const names = new Set(documents.map((one) => one.id))
  const notRead = unreadable === 0 ? [] : (await api.call<{ documents: Array<{ name: string }> }>(`${ONE}/unreadable`, { params: { base: id }, query: { limit: '200' } })).documents.map(({ name }) => name).filter((name) => names.has(name))
  const { inUse, latest } = await api.call<Base>(ONE, { params: { base: id } })
  return { version: latest, answers: inUse === latest, unreadable: notRead }
}

/**
 * Documents of a package whose names are in the base already, and that do not say the same there: somebody may have corrected them. Those that
 * this key may not read count too, because nobody knows.
 */
export async function saidOtherwise(api: Api, { id, latest, may }: Base, documents: readonly PackageDocument[]): Promise<string[]> {
  if (latest === 0) return []
  const other: string[] = []
  const params = { base: id }
  const version = String(latest)
  const inOrder = (fields: DocumentFields): string => JSON.stringify(Object.entries(comparableFields(fields)).map(([name, values]) => [name, [...values].sort()] as const).sort(([a], [b]) => (a < b ? -1 : 1)))
  const says = async ({ id: name, fields, body }: PackageDocument): Promise<void> => {
    const { documents: found } = await api.call<{ documents: Array<{ name: string }> }>(`${ONE}/documents`, { params, query: { search: name, version, limit: '200' } })
    if (!found.some((one) => one.name === name)) return
    const { texts: there, fields: known = {} } = may.search ? await api.call<{ texts: Array<{ place: string; text: string }>; fields?: DocumentFields }>(`${ONE}/document`, { params, query: { name, version } }) : { texts: null }
    const here = partsOfDocument({ body }).parts
    if (there === null || there.length !== here.length || here.some(({ place, text }, at) => there[at]!.place !== place || there[at]!.text !== text) || (fields !== undefined && inOrder(Object.fromEntries(Object.entries(fields).map(([field, value]) => [field, valuesOf(value) ?? []]))) !== inOrder(known))) other.push(name)
  }
  for (let from = 0; from < documents.length; from += AT_ONCE) await Promise.all(documents.slice(from, from + AT_ONCE).map(says))
  return other.sort()
}
