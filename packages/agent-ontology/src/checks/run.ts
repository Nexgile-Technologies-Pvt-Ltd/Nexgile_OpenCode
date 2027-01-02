/**
 * Runs the checks of a map and writes what they said beside each entry (ONT-5, docs/agents/map-checks.md).
 *
 * No check changes data: the questions about rows only read, a rule or a number only calculates, and an example is only held against the map. A check that could not run, for whatever reason, is
 * written down as such, and an entry with one is not `tested`.
 */
import type { PastFile } from '@nexgile/agent-spec/make-tests'
import { lacksSource, recordChecks } from '../entry/change.ts'
import { entryDigest } from '../entry/canonical.ts'
import { heard } from '../across/heard.ts'
import { WHY_NOT_HEARD } from '../across/say.ts'
import { objectsOf as tablesIn } from '@nexgile/agent-spec/asked'
import { commonNames, ownField, type KeyReading, type MapThing } from '@nexgile/agent-spec/schema'
import { workingDaysIn } from '@nexgile/agent-spec/working-days'
import { keyOf, type Actor, type BusinessMap, type EntryContent, type MapEntry } from '../entry/entry.ts'
import { ConnectionLost, type TableName } from '../from-sql/describe.ts'
import { askableMap, checkExampleEntry, wordsOfDays } from './examples.ts'
import { foundInThing, type Found, type KeyAt } from './found.ts'
import { checkLink, type LinkLook, type LinkNumbers } from './links.ts'
import { checkLinkAcross, ruleAt, type PlaceNow } from './links-across.ts'
import { failed, fieldsAt, namesThing, notRun, objectOfSide, passed, sideOf, type Checked } from './look.ts'
import { checkObject, NO_NUMBERS, type ObjectLook, type ObjectNumbers } from './objects.ts'
import { pastCases } from './past.ts'
import { databasesOf, tablesOf, type DatabaseToCheck, type TableAt } from './places.ts'
import { withPersonalMarks } from './private.ts'
import { recordTable, type AnsweredRecords } from './records.ts'
import { withoutExamples, type RowQuestions } from './rows.ts'
import { listed } from './say.ts'
import { checkThing, keyOfPart, leadOf, partsIn, type PartEnd, type PartNumbers, type ThingLook } from './things.ts'
import { checkNumberEntry, noNumber, type NumberLook, type NumberNumbers } from './numbers.ts'
import { type AskSeveral, checkNumberAcross, readyAcross, type ReadyAcross, type TableThere } from './numbers-across.ts'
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
  /** Of a thing, and of a link to one: how many keys find their partner in another source. Without what nobody could look at. */
  found?: Found[]
}
/** What the checks said, by the key of the entry (`object/invoice`). */
export type Looks = Map<string, EntryLook>

export interface CheckOptions {
  map: BusinessMap
  /** By the name that the sources of the entries have for them. Without any, nobody looks at objects and links. */
  databases: ReadonlyMap<string, DatabaseToCheck>
  /** Settled cases of the past. Without them, nobody looks at rules. */
  cases?: PastFile
  /** Asks several databases in one question, for the numbers over things. Without it, nobody looks at those. */
  several?: AskSeveral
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
const NO_THING: EntryContent = { id: '', title: '' }
const NO_DATABASE = 'Nobody said where its database is.'
const NO_KEYS = 'Its keys cannot be looked at yet: it is not asked in SQL.'
const ALONE = 'It is counted over several sources, and this program asks only one at a time. The command "check-map" of the Runtime asks all of them.'

const keyAt = (source: string, { table: { schema, name }, columns }: { table: TableName; columns: readonly string[] }): KeyAt => ({ source, table: { schema, name }, columns: [...columns] })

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
  const things = new Map<unknown, EntryContent>(map.entries.filter(({ kind }) => kind === 'thing').map(({ content }) => [content.id, content]))
  const thingOfSide = (link: EntryContent, side: string) => (link[side] as { thing?: unknown } | undefined)?.thing
  let asked: ReturnType<typeof askableMap> | undefined
  const askable = () => (asked ??= askableMap(map.entries))
  const days = workingDaysIn(wordsOfDays(map.entries))
  /** What a number over a thing needs. */
  const across = new Map<EntryContent, ReadyAcross>(options.several ? wanted.filter(({ kind, content }) => kind === 'number' && namesThing(content)).map(({ content }) => [content, readyAcross(content, askable(), (id) => databasesOf(written.get(id)!).some((one) => databases.get(one)?.rows.lines !== undefined))]) : [])
  const tablesOfNumber = (ready: ReadyAcross | undefined): string[] => (ready ? [ready, ...ready.splits].flatMap(({ objects: ids }) => ids) : [])
  // a link needs the tables of its two sides, and a number the one of its rows, also when nobody asks about those
  const objectsOf = ({ kind, content }: MapEntry) => (kind === 'example' ? [] : kind === 'thing' ? partsIn(content).map(([, { object }]) => object) : kind === 'object' ? [content.id] : kind === 'number' ? [content.object, ...tablesOfNumber(across.get(content))] : [objectOfSide(content, 'from'), objectOfSide(content, 'to'), ...['from', 'to'].flatMap((side) => partsIn(things.get(thingOfSide(content, side)) ?? NO_THING).map(([, { object }]) => object))])
  const needed = new Set<unknown>(wanted.flatMap(objectsOf))
  const tables = new Map<string, Map<string, TableAt>>()
  for (const [name, { reader }] of databases) {
    const here = [...written.values()].filter((object) => needed.has(object.id) && databasesOf(object).includes(name))
    if (here.length === 0) continue
    // one source that is away is no reason to know nothing about the others
    const found = databases.size === 1 ? { ok: true as const, value: await tablesOf(reader, here) } : await heard<Map<string, TableAt>>(tablesOf(reader, here).then((value) => ({ ok: true, value })))
    tables.set(name, found.ok ? found.value : new Map(here.map(({ id }) => [id, { result: notRun('table', WHY_NOT_HEARD[found.why]), table: null }])))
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
  /** Where the key of one side of a link lies: these fields of an object in this source, by this rule. `called`: what the sentences call it. */
  const placeIn = (source: string, id: string, names: readonly string[], rule: KeyReading, called: string, movedTo?: string): PlaceNow => {
    const object = written.get(id)
    const why = (result: Checked): PlaceNow => ({ ok: false, why: result })
    if (!object) return why(failed('partner', [], `The object "${id}" is not in the map.`))
    const database = databases.get(source)
    if (!database) return why(notRun('partner', `Nobody said where the database "${source}" is.`))
    if (!database.rows.keys) return why(notRun('partner', NO_KEYS))
    const at = tables.get(source)?.get(id)
    if (!at) return why(failed('partner', [], `"${object.title}" does not say that it lies in "${source}".`))
    if (!at.table) return why({ ...at.result, note: `"${object.title}" cannot be looked at. ${at.result.note ?? ''}`.trim() })
    const columns = names.map((name) => fieldsAt(object).find(({ field }) => field === name)?.column)
    const moved = movedTo === undefined ? undefined : fieldsAt(object).find(({ field }) => field === movedTo)
    const missing = [...names.filter((_, place) => columns[place] === undefined), ...(movedTo !== undefined && !moved ? [movedTo] : [])]
    if (missing.length > 0) return why(failed('partner', [], `${listed(missing)} ${missing.length === 1 ? 'is no field' : 'are no fields'} of "${object.title}".`))
    const place = { table: at.table, fields: names.map((field, at) => ({ field, column: columns[at]! })), reading: rule, ...(moved && { moved }) }
    return { ok: true, at: source, ask: database.rows.keys, place, end: { source: called, ask: database.rows.keys, table: at.table, columns: columns as string[], rule: ruleAt(names, rule) } }
  }
  /** One side of a link that names a thing. */
  const placeOfSide = (link: EntryContent, side: 'from' | 'to'): PlaceNow => {
    const { object, thing: id, key_rule: rule = {} } = link[side] as { object?: string; thing?: string; key_rule?: KeyReading }
    const names = sideOf(link, side)
    if (object !== undefined) {
      const own = databasesOf(written.get(object) ?? NO_THING)
      return placeIn(own.find((name) => databases.has(name)) ?? own[0] ?? object, object, names, rule, object)
    }
    const thing = things.get(id)
    if (!thing) return { ok: false, why: failed('partner', [], `The thing "${id}" is not in the map.`) }
    const parts = new Map(partsIn(thing) as [string, MapThing['in'][string]][])
    const inPart = (name: string, fields: readonly string[], by: KeyReading, movedTo?: string): PlaceNow => { const part = parts.get(name)!; return placeIn(part.source ?? name, part.object, fields, by, name, movedTo) }
    const leading = leadOf(thing)
    if (names.length === 0) return leading !== undefined && parts.has(leading) ? inPart(leading, keyOfPart(parts.get(leading)!), parts.get(leading)!, parts.get(leading)!.moved_to) : { ok: false, why: failed('partner', [], `"${thing.title}" has no part that leads.`) }
    // the fields of a thing are those of its objects: of the part that counts for them, or of the one that has all of them
    const has = (part: string) => { const common = commonNames(parts.get(part)!); const own = new Set(fieldsAt(written.get(parts.get(part)!.object) ?? NO_THING).map(({ field }) => common(field))); return names.every((name) => own.has(name)) }
    const counts = (thing.leads as Record<string, string> | undefined)?.[names[0]!]
    const part = [counts, ...parts.keys()].find((name) => name !== undefined && parts.has(name) && has(name))
    if (part === undefined) return { ok: false, why: failed('partner', [], `No part of "${thing.title}" has ${listed(names)}.`) }
    const own = (name: string) => ownField(parts.get(part)!, name)
    return inPart(part, names.map(own), { ...rule, ...(rule.by_field === undefined ? {} : { by_field: Object.fromEntries(Object.entries(rule.by_field).map(([name, one]) => [own(name), one])) }) })
  }
  const lookAtLink = async ({ content }: MapEntry): Promise<LinkLook & { found?: Found[] }> => {
    const none = (result: Checked): LinkLook => ({ results: [result], numbers: { rows: null, found: 0, several: 0 } })
    if (namesThing(content)) {
      const from = placeOfSide(content, 'from')
      const when = content.when as { field?: unknown; equals?: unknown } | undefined
      const holds = when && from.ok ? fieldsAt(written.get(objectOfSide(content, 'from') ?? '') ?? NO_THING).find(({ field }) => field === when.field) : undefined
      if (when && from.ok && !holds) return none(failed('partner', [], 'The field after "when" is no field of its object any more.'))
      const to = placeOfSide(content, 'to')
      const look = await checkLinkAcross(content, holds && from.ok ? { ...from, end: { ...from.end, when: { column: holds.column, equals: String(when!.equals) } } } : from, to)
      const { rows, found } = look.numbers
      if (look.holds === undefined || !rows || !from.ok || !to.ok) return look
      const [own, other] = look.holds === 'to' ? [to, from] : [from, to]
      return { ...look, found: [{ part: null, from: keyAt(own.at!, own.end), to: keyAt(other.at!, other.end), keys: rows, share: found / rows }] }
    }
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
    if (namesThing(content)) return options.several ? await lookAcross(content, across.get(content)!, options.several) : none(notRun('formula', ALONE))
    const object = typeof content.object === 'string' ? written.get(content.object) : undefined
    if (!object) return none(failed('formula', [], 'The object over whose rows it goes is not in the map.'))
    const name = databasesOf(object).find((one) => databases.has(one))
    if (name === undefined) return none(notRun('formula', NO_DATABASE))
    const { result, table } = tables.get(name)!.get(object.id)!
    if (!table) return none({ ...result, name: 'formula', note: `"${object.title}" cannot be looked at. ${result.note ?? ''}`.trim() })
    const { rows, zone } = databases.get(name)!
    const personal = new Set(fieldsAt(objects.get(object.id)!).filter((field) => field.personal).map(({ field }) => field))
    return checkNumberEntry(content, { object, personal, table, rows, zone, days }, today, options.examples)
  }

  const lookAtThing = async ({ content }: MapEntry): Promise<ThingLook & { found: Found[] }> => {
    const parts = partsIn(content).map(partAt)
    const look = await checkThing(content, parts)
    const places = new Map(parts.flatMap(({ name, part, object, at }) => {
      if (!object || !('table' in at)) return []
      const columns = new Map(fieldsAt(object).map(({ field, column }) => [field, column]))
      return [[name, keyAt(typeof part.source === 'string' ? part.source : name, { table: at.table, columns: keyOfPart(part).map((field) => columns.get(field) ?? field) })] as const]
    }))
    return { ...look, found: foundInThing(look.numbers, leadOf(content), places) }
  }
  /** A number over a thing: every table that it goes over is asked where it lies. */
  const lookAcross = async (content: EntryContent, ready: ReadyAcross, several: AskSeveral): Promise<NumberLook> => {
    const { number, no, splits } = ready
    if (number === null) return noNumber(content, no!)
    const described = tablesIn(askable().tables)
    const at = new Map<string, TableThere | Checked>()
    for (const id of new Set(tablesOfNumber(ready))) {
      const object = written.get(id)!
      const name = databasesOf(object).find((one) => databases.has(one))
      if (name === undefined) { at.set(id, notRun('formula', `Nobody said where the database of "${object.title}" is.`)); continue }
      const { result, table } = tables.get(name)!.get(id)!
      const { reader, rows, zone } = databases.get(name)!
      if (!table) at.set(id, { ...result, name: 'formula', note: `"${object.title}" cannot be looked at. ${result.note ?? ''}`.trim() })
      else if (!rows.lines) at.set(id, notRun('formula', `"${object.title}" cannot be asked together with others yet: it is not asked in SQL.`))
      // the known answer is one for all rows, whatever the rows of a role are
      else at.set(id, { asked: { ...described.get(id)!, connection: name, seen: { where: null } }, engine: reader.engine, table, clock: zone, lines: rows.lines })
    }
    const isThere = (one: TableThere | Checked): one is TableThere => 'asked' in one
    for (const id of ready.objects) { const one = at.get(id)!; if (!isThere(one)) return noNumber(content, one) }
    // a little less than the whole entry has, so that what is known by then is still said
    const late = AbortSignal.timeout(timeoutMs * 0.9)
    const ask = several({ map: askable().overThings!.map, tables: [...at.values()].filter(isThere), today, signal: signal ? AbortSignal.any([signal, late]) : late })
    const personal = new Map([...at.keys()].map((id) => [id, new Set(fieldsAt(objects.get(id)!).filter((field) => field.personal).map(({ field }) => field))]))
    // a split by something in a source that is away is left out, and the number is there all the same
    const possible = splits.filter((split) => split.objects.every((id) => isThere(at.get(id)!)))
    try {
      return await checkNumberAcross({ ...ready, number, splits: possible }, { askable: askable(), ask, isPersonal: (object, field) => personal.get(object)?.has(field) ?? false, examples: options.examples !== false, isOver: () => late.aborted && !signal?.aborted })
    } catch (error) {
      // the sources are told to stop when the time of the entry is over, and what comes back then is the word of the signal. It says nothing about the number
      if (late.aborted && !signal?.aborted) return noNumber(content, notRun('formula', SLOW))
      throw error
    }
  }

  /** One part lies in one source: the one that its name says, or the one that it names. */
  const partAt = ([name, part]: [string, Record<string, unknown>]): PartEnd => {
    const object = typeof part.object === 'string' ? (objects.get(part.object) ?? null) : null
    const source = typeof part.source === 'string' ? part.source : name
    const none = (why: string, isWrong?: true): PartEnd => ({ name, part, object, at: { why, ...(isWrong && { isWrong }) } })
    if (!object) return none('Its object is not in the map.', true)
    if (!databases.has(source)) return none(NO_DATABASE)
    const at = tables.get(source)?.get(object.id)
    if (!at) return none(`Its object does not say that it lies in "${source}".`, true)
    return at.table ? { name, part, object, at: { table: at.table, rows: databases.get(source)!.rows } } : none(`"${object.title}" cannot be looked at. ${at.result.note ?? ''}`.trim(), ...(at.result.outcome === 'failed' ? [true as const] : []))
  }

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
        else if (kind === 'example') look = { digest, results: checkExampleEntry(content, askable(), today) }
        else if (lost >= GIVE_UP_AFTER) look = without(LOST)
        else {
          look = await within(timeoutMs, async (): Promise<EntryLook> => {
            if (kind === 'object') { const { results, numbers } = await lookAtObject(content.id); return { digest, results, object: numbers } }
            if (kind === 'number') { const { results, numbers } = await lookAtNumber(entry); return { digest, results, number: numbers } }
            if (kind === 'thing') { const { results, numbers, found } = await lookAtThing(entry); return { digest, results, thing: numbers, found } }
            const { results, numbers, found } = await lookAtLink(entry)
            return { digest, results, link: numbers, ...(found && { found }) }
          }, without(SLOW))
          lost = 0
        }
      } catch (error) {
        // somebody stopped the check: nothing is said about the entry that was being looked at
        if (signal?.aborted) return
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
