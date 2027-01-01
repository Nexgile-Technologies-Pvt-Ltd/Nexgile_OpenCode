/**
 * Runs the checks of a map and writes what they said beside each entry (ONT-5, docs/agents/map-checks.md).
 *
 * No check changes data: the questions about rows only read, a rule or a number only calculates, and an example is only held against the map. A check that could not run, for whatever reason, is
 * written down as such, and an entry with one is not `tested`.
 */
import type { PastFile } from '@nexgile/agent-spec/make-tests'
import { lacksSource, recordChecks } from '../entry/change.ts'
import { entryDigest } from '../entry/canonical.ts'
import { keyOf, type Actor, type BusinessMap, type EntryContent, type MapEntry } from '../entry/entry.ts'
import { ConnectionLost } from '../from-sql/describe.ts'
import { askableMap, checkExampleEntry } from './examples.ts'
import { checkLink, type LinkLook, type LinkNumbers } from './links.ts'
import { failed, fieldsAt, namesThing, notRun, objectOfSide, passed, type Checked } from './look.ts'
import { checkObject, NO_NUMBERS, type ObjectLook, type ObjectNumbers } from './objects.ts'
import { pastCases } from './past.ts'
import { databasesOf, tablesOf, type DatabaseToCheck, type TableAt } from './places.ts'
import { withPersonalMarks } from './private.ts'
import { recordTable, type AnsweredRecords } from './records.ts'
import { withoutExamples, type RowQuestions } from './rows.ts'
import { checkThing, partsIn, type PartEnd, type PartNumbers, type ThingLook } from './things.ts'
import { checkNumberEntry, type NumberLook, type NumberNumbers } from './numbers.ts'
import { ruleChecks, type RuleNumbers } from './rules.ts'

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
  rule?: RuleNumbers
  number?: NumberNumbers
  /** By the name of each part of a thing. */
  thing?: Record<string, PartNumbers | null>
}
/** What the checks said, by the key of the entry (`object/invoice`). */
export type Looks = Map<string, EntryLook>

export interface CheckOptions {
  map: BusinessMap
  /** By the name that the sources of the entries have for them. Without any, nobody looks at objects and links. */
  databases: ReadonlyMap<string, DatabaseToCheck>
  /** Settled cases of the past. Without them, nobody looks at rules. */
  cases?: PastFile
  /** What reads have answered, by the id of the object. For the objects of a service, which have no database. */
  records?: ReadonlyMap<string, readonly AnsweredRecords[]>
  /** Year-month-day, in the time zone of whoever asks. */
  today: string
  /** `false`: the results name no key and no value of a row of a database, and no decision of a past case. For a history that many can read. */
  examples?: boolean
  /** Only these entries. The others are still read, because a link needs its objects. */
  only?: (entry: MapEntry) => boolean
  timeoutMs?: number
  /** Before each entry: how many are done, and how many there are. */
  report?: (done: number, all: number) => void
  signal?: AbortSignal
}

/** The check that says why nobody could look. */
const FIRST: Partial<Record<MapEntry['kind'], string>> = { object: 'table', link: 'partner', number: 'formula', thing: 'common key' }
const SLOW = 'It took too long, so nobody knows.'
const LOST = 'The database does not answer any more.'
/** DynamoDB has no sums, no groups and no joins, and every item that a question looks at is paid for. */
export const ONLY_FIXED_READS = 'Agents cannot answer questions out of DynamoDB: it finds an item by its key, and has no sums, groups or joins, so each question would read a whole table and be paid for. Read it with fixed reads, or let agents ask a copy of the table in a warehouse. Then take "questions" out of this object, or name the connection of the copy.'
const NO_DATABASE = 'Nobody said where its database is.'
const ACROSS = 'It names a thing, whose parts lie in several sources. This check looks at one of them.'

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
  const { map, today, timeoutMs = CHECK_MS, signal } = options
  const shown = (rows: RowQuestions) => (options.examples === false ? withoutExamples(rows) : rows)
  const databases = new Map([...options.databases].map(([name, { reader, rows, zone }]) => [name, { reader, rows: shown(rows), zone: zone ?? 'UTC' }]))
  const rules = map.entries.filter(({ kind }) => kind === 'rule' || kind === 'variant')
  const isPossible = ({ kind, content }: MapEntry) => (kind === 'object' && options.records?.has(content.id)) || (databases.size > 0 && (kind === 'object' || kind === 'link' || kind === 'number' || kind === 'example' || kind === 'thing'))
  const entries = [...map.entries.filter(isPossible), ...(options.cases ? rules : [])]
  const wanted = entries.filter((entry) => options.only?.(entry) ?? true)
  const written = new Map(map.entries.filter(({ kind }) => kind === 'object').map(({ content }) => [content.id, content]))
  // a link needs the tables of its two objects, and a number the one of its rows, also when nobody asks about those
  const objectsOf = ({ kind, content }: MapEntry) => (kind === 'example' ? [] : kind === 'thing' ? partsIn(content).map(([, { object }]) => object) : kind === 'object' ? [content.id] : kind === 'number' ? [content.object] : [objectOfSide(content, 'from'), objectOfSide(content, 'to')])
  const needed = new Set<unknown>(wanted.flatMap(objectsOf))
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
    if (name === undefined) return await lookAtRecords(object)
    const { result, table } = tables.get(name)!.get(id)!
    if (!table) return { results: [result], numbers: NO_NUMBERS }
    const look = await checkObject(object, table, databases.get(name)!.rows, today, options.examples)
    const { engine } = databases.get(name)!.reader
    const cannotBeAsked = engine === 'dynamodb' && object.questions !== undefined ? [failed('query', [], ONLY_FIXED_READS)] : []
    return { ...look, results: [result, ...cannotBeAsked, ...look.results] }
  }
  const lookAtRecords = async (object: EntryContent): Promise<ObjectLook> => {
    const answers = options.records?.get(object.id)
    if (!answers) return { results: [notRun('table', NO_DATABASE)], numbers: NO_NUMBERS }
    const found = recordTable(object, answers)
    if (!found) return { results: [notRun('records', 'No read gave a record of it with its key.')], numbers: NO_NUMBERS }
    const look = await checkObject(found.object, found.table, shown(found.rows), today, options.examples)
    return { ...look, results: [passed('records'), ...look.results] }
  }
  const lookAtLink = async ({ content }: MapEntry): Promise<LinkLook> => {
    const none = (result: Checked): LinkLook => ({ results: [result], numbers: { rows: null, found: 0, several: 0 } })
    if (namesThing(content)) return none(notRun('partner', ACROSS))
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

  const lookAtNumber = async ({ content }: MapEntry): Promise<NumberLook> => {
    const none = (result: Checked): NumberLook => ({ results: [result], numbers: { value: null } })
    if (namesThing(content)) return none(notRun('formula', ACROSS))
    const object = typeof content.object === 'string' ? written.get(content.object) : undefined
    if (!object) return none(failed('formula', [], 'The object over whose rows it goes is not in the map.'))
    const name = databasesOf(object).find((one) => databases.has(one))
    if (name === undefined) return none(notRun('formula', NO_DATABASE))
    const { result, table } = tables.get(name)!.get(object.id)!
    if (!table) return none({ ...result, name: 'formula', note: `"${object.title}" cannot be looked at. ${result.note ?? ''}`.trim() })
    const { rows, zone } = databases.get(name)!
    const personal = new Set(fieldsAt(objects.get(object.id)!).filter((field) => field.personal).map(({ field }) => field))
    return checkNumberEntry(content, { object, personal, table, rows, zone }, today, options.examples)
  }

  /** One part lies in one source: the one that its name says, or the one that it names. */
  const lookAtThing = ({ content }: MapEntry): Promise<ThingLook> => checkThing(content, partsIn(content).map(([name, part]): PartEnd => {
    const object = typeof part.object === 'string' ? (objects.get(part.object) ?? null) : null
    const source = typeof part.source === 'string' ? part.source : name
    const none = (why: string, isWrong?: true): PartEnd => ({ name, part, object, at: { why, ...(isWrong && { isWrong }) } })
    if (!object) return none('Its object is not in the map.', true)
    if (!databases.has(source)) return none(NO_DATABASE)
    const at = tables.get(source)?.get(object.id)
    if (!at) return none(`Its object does not say that it lies in "${source}".`, true)
    return at.table ? { name, part, object, at: { table: at.table, rows: databases.get(source)!.rows } } : none(`"${object.title}" cannot be looked at. ${at.result.note ?? ''}`.trim(), ...(at.result.outcome === 'failed' ? [true as const] : []))
  }))

  let asked: ReturnType<typeof askableMap> | undefined
  const lookAtRule = options.cases && ruleChecks(rules, pastCases(options.cases), today, options.examples)

  const looks = new Map<MapEntry, EntryLook>()
  const waiting = [...wanted]
  let [done, lost] = [0, 0]
  const work = async () => {
    for (let entry = waiting.shift(); entry; entry = waiting.shift()) {
      if (signal?.aborted) return
      options.report?.(done, wanted.length)
      const { kind, content } = entry
      const digest = await entryDigest(entry)
      const without = (note: string): EntryLook => ({ digest, results: [notRun(FIRST[kind] ?? kind, note)] })
      let look: EntryLook
      try {
        if (kind === 'rule' || kind === 'variant') { const { results, numbers } = lookAtRule!(entry); look = { digest, results, rule: numbers } }
        else if (kind === 'example') look = { digest, results: checkExampleEntry(content, (asked ??= askableMap(map.entries)), today) }
        else if (lost >= GIVE_UP_AFTER) look = without(LOST)
        else {
          look = await within(timeoutMs, async (): Promise<EntryLook> => {
            if (kind === 'object') { const { results, numbers } = await lookAtObject(content.id); return { digest, results, object: numbers } }
            if (kind === 'number') { const { results, numbers } = await lookAtNumber(entry); return { digest, results, number: numbers } }
            if (kind === 'thing') { const { results, numbers } = await lookAtThing(entry); return { digest, results, thing: numbers } }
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
      looks.set(entry, look)
      done++
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, work))
  options.report?.(done, wanted.length)
  // in the order of the map, whichever answer came first
  return new Map(wanted.flatMap((entry) => { const look = looks.get(entry); return look ? [[keyOf(entry), look] as const] : [] }))
}

/** The map with the results beside its entries. An entry that was changed meanwhile keeps what it had. */
export async function withResults(map: BusinessMap, looks: Looks, by: Actor, at: string): Promise<BusinessMap> {
  const entries = await Promise.all(map.entries.map(async (entry) => {
    const look = looks.get(keyOf(entry))
    if (!look) return entry
    const results = !lacksSource(entry) ? look.results : [failed('source', [], 'This entry does not say where it comes from.'), ...look.results]
    const changed = await recordChecks(entry, { digest: look.digest, by, at, results: results.map(({ name, outcome, note }) => ({ name, outcome, ...(note === undefined ? {} : { note }) })) })
    return changed.ok ? changed.entry : entry
  }))
  return { ...map, entries }
}
