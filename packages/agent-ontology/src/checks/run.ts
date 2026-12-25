/**
 * Runs the checks of a map and writes what they said beside each entry (ONT-5, docs/agents/map-checks.md).
 *
 * No check changes data: the questions about rows only read. A check that could not run, for whatever reason, is written down as such, and
 * an entry with one is not `tested`.
 */
import { hasSource, recordChecks } from '../entry/change.ts'
import { entryDigest } from '../entry/canonical.ts'
import { keyOf, type Actor, type BusinessMap, type MapEntry } from '../entry/entry.ts'
import { ConnectionLost } from '../from-sql/describe.ts'
import { checkLink, type LinkLook, type LinkNumbers } from './links.ts'
import { failed, notRun, objectOfSide, type Checked } from './look.ts'
import { checkObject, NO_NUMBERS, type ObjectLook, type ObjectNumbers } from './objects.ts'
import { databasesOf, tablesOf, type DatabaseToCheck, type TableAt } from './places.ts'
import { withPersonalMarks } from './private.ts'

/** The longest time for the checks of one entry. */
export const CHECK_MS = 30_000
/** The database of a customer has other work to do. */
const AT_ONCE = 2
/** After so many entries in a row without a connection, nobody asks for the rest. */
const GIVE_UP_AFTER = 3

export interface EntryLook {
  /** Of the content that was checked. */
  digest: string
  results: Checked[]
  object?: ObjectNumbers
  link?: LinkNumbers
}
/** What the checks said, by the key of the entry (`object/invoice`). */
export type Looks = Map<string, EntryLook>

export interface CheckOptions {
  map: BusinessMap
  /** By the name that the sources of the entries have for them. */
  databases: ReadonlyMap<string, DatabaseToCheck>
  /** Year-month-day, in the time zone of whoever asks. */
  today: string
  /** Only these entries. The others are still read, because a link needs its objects. */
  only?: (entry: MapEntry) => boolean
  timeoutMs?: number
  /** Before each entry: how many are done, and how many there are. */
  report?: (done: number, all: number) => void
  signal?: AbortSignal
}

const SLOW = 'It took too long, so nobody knows.'
const LOST = 'The database does not answer any more.'
const NO_DATABASE = 'Nobody said where its database is.'

/** The answer of `work`, or `otherwise` after the time. The database ends its query by itself. */
export async function within<T>(ms: number, work: () => Promise<T>, otherwise: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([work(), new Promise<T>((resolve) => { timer = setTimeout(() => resolve(otherwise), ms) })])
  } finally {
    clearTimeout(timer)
  }
}

export async function checkMap(options: CheckOptions): Promise<Looks> {
  const { map, databases, today, timeoutMs = CHECK_MS, signal } = options
  const entries = map.entries.filter(({ kind }) => kind === 'object' || kind === 'link')
  const wanted = entries.filter((entry) => options.only?.(entry) ?? true)
  const written = new Map(map.entries.filter(({ kind }) => kind === 'object').map(({ content }) => [content.id, content]))
  // a link needs the tables of its two objects, also when nobody asks about those
  const needed = new Set(wanted.flatMap(({ kind, content }) => (kind === 'object' ? [content.id] : [objectOfSide(content, 'from'), objectOfSide(content, 'to')])))
  const tables = new Map<string, Map<string, TableAt>>()
  for (const [name, { reader }] of databases) {
    const here = [...written.values()].filter((object) => needed.has(object.id) && databasesOf(object).includes(name))
    if (here.length > 0) tables.set(name, await tablesOf(reader, here))
  }
  const tableOf = (id: string) => databasesOf(written.get(id)!).map((name) => tables.get(name)?.get(id)?.table).find((table) => table) ?? null
  const objects = withPersonalMarks(written, map.entries.filter(({ kind }) => kind === 'link').map(({ content }) => content), tableOf)

  const lookAtObject = async (id: string): Promise<ObjectLook> => {
    const object = objects.get(id)!
    const name = databasesOf(object).find((one) => databases.has(one))
    if (name === undefined) return { results: [notRun('table', NO_DATABASE)], numbers: NO_NUMBERS }
    const { result, table } = tables.get(name)!.get(id)!
    if (!table) return { results: [result], numbers: NO_NUMBERS }
    const look = await checkObject(object, table, databases.get(name)!.rows, today)
    return { ...look, results: [result, ...look.results] }
  }
  const lookAtLink = async ({ content }: MapEntry): Promise<LinkLook> => {
    const none = (result: Checked): LinkLook => ({ results: [result], numbers: { rows: null, found: 0, several: 0 } })
    const [from, to] = [objects.get(objectOfSide(content, 'from') ?? ''), objects.get(objectOfSide(content, 'to') ?? '')]
    if (!from || !to) return none(failed('partner', [], 'One of its two objects is not in the map.'))
    const here = databasesOf(from).filter((one) => databasesOf(to).includes(one))
    if (here.length === 0) return none(notRun('partner', 'Its two objects do not lie in one database, and no check compares two of them.'))
    const name = here.find((one) => databases.has(one))
    if (name === undefined) return none(notRun('partner', NO_DATABASE))
    const [left, right] = [tables.get(name)!.get(from.id)!, tables.get(name)!.get(to.id)!]
    for (const [object, { result, table }] of [[from, left], [to, right]] as const) if (!table) return none({ ...result, name: 'partner', note: `"${object.title}" cannot be looked at. ${result.note ?? ''}`.trim() })
    return checkLink(content, { object: from, table: left.table! }, { object: to, table: right.table! }, databases.get(name)!.rows)
  }

  const looks: Looks = new Map()
  const waiting = [...wanted]
  let [done, lost] = [0, 0]
  const work = async () => {
    for (let entry = waiting.shift(); entry; entry = waiting.shift()) {
      if (signal?.aborted) return
      options.report?.(done, wanted.length)
      const { kind, content } = entry
      const digest = await entryDigest(entry)
      const without = (note: string): EntryLook => ({ digest, results: [notRun(kind === 'object' ? 'table' : 'partner', note)] })
      let look: EntryLook
      try {
        if (lost >= GIVE_UP_AFTER) look = without(LOST)
        else {
          look = await within(timeoutMs, async (): Promise<EntryLook> => {
            if (kind === 'object') { const { results, numbers } = await lookAtObject(content.id); return { digest, results, object: numbers } }
            const { results, numbers } = await lookAtLink(entry)
            return { digest, results, link: numbers }
          }, without(SLOW))
          lost = 0
        }
      } catch (error) {
        if (!(error instanceof ConnectionLost)) throw error
        lost++
        look = without(LOST)
      }
      looks.set(keyOf(entry), look)
      done++
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, work))
  options.report?.(done, wanted.length)
  return looks
}

/** The map with the results beside its entries. An entry that was changed meanwhile keeps what it had. */
export async function withResults(map: BusinessMap, looks: Looks, by: Actor, at: string): Promise<BusinessMap> {
  const entries = await Promise.all(map.entries.map(async (entry) => {
    const look = looks.get(keyOf(entry))
    if (!look) return entry
    const results = hasSource(entry.content) ? look.results : [failed('source', [], 'This entry does not say where it comes from.'), ...look.results]
    const changed = await recordChecks(entry, { digest: look.digest, by, at, results: results.map(({ name, outcome, note }) => ({ name, outcome, ...(note === undefined ? {} : { note }) })) })
    return changed.ok ? changed.entry : entry
  }))
  return { ...map, entries }
}
