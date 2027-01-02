/**
 * One side of a comparison, for a number over things (ACR-7 #2462; docs/cloud/company-map-versions.md): the map as it counted at a moment, or as it would count with what somebody has written.
 *
 * Such a number is asked as every question over several sources (across/ask.ts), by the same rules, with the rights, limits and the record of the person who looks. Only the map is another one
 * than that of today: a number is made of other numbers, things, links and tables, and each of them can have changed.
 */
import type { OrgTx } from '@nexgile/db'
import { fieldsAt, withPersonalMarks } from '@nexgile/agent-ontology/checks'
import type { TableDescription } from '@nexgile/agent-ontology/from-sql'
import { checkQuestion, type Days, objectsOfNumber } from '@nexgile/agent-spec/asked'
import { type AcrossNumber, checkAcross, countsWorkingDays, type MapForNumbers, partsOf } from '@nexgile/agent-spec/meanings'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import type { CompanyMapKey, CompanyMapNoValue, CompanyMapValueOf, DataAcrossReason } from '@nexgile/platform-client'
import { notReady } from '../../data-connections/ask.ts'
import { seesWhole } from '../../data-connections/rows-of-person.ts'
import { digestOf } from '../../studio/ontology/store.ts'
import { type AskedAcross, askAcross, placeFor } from '../across/ask.ts'
import { partWithout } from '../across/asked.ts'
import { ASKED_KINDS, type EntryToAsk, mapOf, mistakesIn, objectsOf, type OpenMap, restsOn } from '../across/map.ts'
import { describeTable, type Reader } from '../across/source.ts'
import { openSources, type Viewer } from '../access.ts'
import { countingEntries, type SeenEntry, seenEntries } from '../counting.ts'
import { tableOf } from '../matches/lists.ts'
import { isGroup, keyOfName, nameOf, namesIn } from '../needs.ts'
import { questionFor } from '../numbers/offers.ts'
import { NO_TABLE, NoNumber, type NumberEnv, OFF, TOO_LONG, whyNoValue } from '../numbers/value.ts'
import { readHead, wordsOfDays } from '../store.ts'

// ── the map of a side ────────────────────────────────────────────────────────

interface Side {
  /** Null: no version has all of these texts, so nobody can work it out again with one. */
  version: OpenMap['version']
  entries: readonly EntryToAsk[]
}
/** `at`: what counted then, whether or not it still holds today. `revision`: what counts, with this number as it is written now. Nobody gets an entry that is not for them. */
async function entriesOfSide(tx: OrgTx, viewer: Viewer, id: string, of: CompanyMapValueOf): Promise<Side> {
  const at = 'at' in of ? of.at : (await readHead(tx)).versionAt?.toISOString()
  const counted: Side = at === undefined ? { version: null, entries: [] } : await countingEntries(tx, viewer, { now: null, at, kinds: ASKED_KINDS })
  if ('at' in of) return counted
  const entries = await withWordsOfDays(tx, viewer, await withWritten(tx, viewer, { kind: 'number', id }, of.revision, counted.entries))
  const isMade = (all: readonly EntryToAsk[]): boolean => mapOf(viewer, { version: null, entries: all }).askable.overThings!.numbers.some((one) => one.id === id)
  if (isMade(entries)) return { version: null, entries }
  // no number names the links that it goes over, or a table that it only passes on its way. In a map that somebody has just written those wait as well: first the links between what is there, and then whatever waits
  const seen = (await seenEntries(tx, viewer)).filter((one) => ON_THE_WAY.has(one.kind) && mayCome(one))
  const withLinks = await also(entries, seen.filter(({ kind }) => kind === 'link'))
  if (isMade(withLinks)) return { version: null, entries: withLinks }
  const withAll = await also(withLinks, seen)
  return { version: null, entries: isMade(withAll) ? withAll : withLinks }
}
/** A number that counts working days names no word. Where nobody has approved one that says which days those are, one that waits does, as with everything else that it is about. */
async function withWordsOfDays(tx: OrgTx, viewer: Viewer, entries: readonly EntryToAsk[]): Promise<readonly EntryToAsk[]> {
  if (!entries.some((one) => one.kind === 'number' && countsWorkingDays(one.content)) || entries.some(({ kind, content }) => kind === 'word' && content.working_days !== undefined)) return entries
  const keys = (await wordsOfDays(tx, await openSources(tx, viewer))).flatMap(({ entry: { kind, content } }) => (content.working_days === undefined ? [] : [{ kind, id: content.id }]))
  return [...entries, ...(await Promise.all((await seenEntries(tx, viewer, keys)).filter(mayCome).map(asWritten)))]
}
const ON_THE_WAY: ReadonlySet<string> = new Set(['object', 'thing', 'link'])
/** With those of them that are not there yet and whose own names are all there, and with a link that somebody approved before its table. */
async function also(entries: readonly EntryToAsk[], waiting: readonly SeenEntry[]): Promise<EntryToAsk[]> {
  const has = new Set(entries.map(nameOf))
  let left = waiting.filter((one) => !has.has(nameOf(one)))
  const more: SeenEntry[] = []
  for (let isNew = true; isNew;) {
    const come = left.filter((one) => namesIn(one.kind, one.content).every((key) => has.has(nameOf(key))))
    for (const one of come) has.add(nameOf(one))
    more.push(...come)
    left = left.filter((one) => !has.has(nameOf(one)))
    isNew = come.length > 0
  }
  return [...entries.map((one) => (one.kind === 'link' && one.missing.length > 0 ? { ...one, missing: one.missing.filter((key) => !has.has(nameOf(key))) } : one)), ...(await Promise.all(more.map(asWritten)))]
}

/** A number that nobody has approved can be about something that nobody has approved either, but not about what somebody stopped. */
const mayCome = ({ state }: SeenEntry): boolean => state !== 'outdated'
const asWritten = async ({ kind, id, title, content, more }: SeenEntry): Promise<EntryToAsk> => ({ kind, id, title, content, more, digest: (await digestOf({ kind: kind as 'number', content })) ?? '', missing: [] })

/** What counts, with the number as it is written, and what it names, however far that goes: as it counts, and where nothing of it counts, as it is written. */
async function withWritten(tx: OrgTx, viewer: Viewer, number: CompanyMapKey, revision: number, counted: readonly EntryToAsk[]): Promise<EntryToAsk[]> {
  const all = new Map(counted.map((one) => [nameOf(one), one]))
  all.delete(nameOf(number))
  const written = (await seenEntries(tx, viewer, [number]))[0]
  // another text than the one on their page
  if (written?.revision !== revision) return [...all.values()]
  const reached = new Set([nameOf(number)])
  all.set(nameOf(number), await asWritten(written))
  for (let next = [nameOf(number)]; next.length > 0;) {
    const named = next.flatMap((name) => { const one = all.get(name); return one ? namesOf(one).filter((key) => !reached.has(nameOf(key))) : [] })
    for (const key of named) reached.add(nameOf(key))
    const absent = named.filter((key) => !all.has(nameOf(key)))
    if (absent.length > 0) for (const one of await seenEntries(tx, viewer, absent)) if (mayCome(one)) all.set(nameOf(one), await asWritten(one))
    next = [...new Set(named.map(nameOf))]
  }
  return [...all].map(([name, one]) => (reached.has(name) ? { ...one, missing: namesOf(one).filter((key) => !all.has(nameOf(key)) && !(isEither(one, key) && all.has(nameOf(otherOf(key))))) } : one))

  /** A table in a formula is a thing or an object, and nobody looks for a text of the one that does not count where the other one does. A thing and a link say which of the two they mean. */
  function namesOf(one: EntryToAsk): CompanyMapKey[] {
    return namesIn(one.kind, one.content).filter((key) => !isEither(one, key) || all.has(nameOf(key)) || !all.has(nameOf(otherOf(key))))
  }
}
const isEither = (of: EntryToAsk, { kind, id }: CompanyMapKey): boolean => of.kind === 'number' && (kind === 'object' || kind === 'thing') && of.content[kind] !== id
const otherOf = ({ kind, id }: CompanyMapKey): CompanyMapKey => ({ kind: kind === 'object' ? 'thing' : 'object', id })

// ── its value ────────────────────────────────────────────────────────────────

/** A number over things, as it can be asked on this side. */
export interface AcrossSide {
  title: string
  unit: string | null
  /** Why there is none of a month. Null: there is. */
  noDays: string | null
  /** By which clock a day of it begins. */
  timeZone: string
  question: (days: Days | null) => string
  /** What the map says of everything that it goes over, without the words for people. Where both sides say the same, they have the same value. */
  says: string
  /** The connections that are asked for it. */
  connections: readonly string[]
  /** A source shows this person only some of the rows, so what comes out is theirs. */
  isOwnRows: boolean
  /** It adds up, or chooses by, what says something about a person. Over a few people its value says something about them. */
  isPersonal: () => boolean
  map: (tx: OrgTx, viewer: Viewer) => Promise<OpenMap>
}

/** Throws `NoNumber` where something is missing in the texts, or where no way leads to one of the sources. Nothing is asked. */
export async function sideOf(env: NumberEnv, tx: OrgTx, { reader, viewer }: { reader: Reader; viewer: Viewer }, id: string, of: CompanyMapValueOf): Promise<AcrossSide> {
  if (!env.isDataOn(tx.orgId)) throw new NoNumber('other', OFF)
  const side = await entriesOfSide(tx, viewer, id, of)
  const map = mapOf(viewer, side)
  const { askable } = map
  const { map: entries, reach, numbers } = askable.overThings!
  const one = numbers.find((number) => number.id === id)
  if (!one?.number) throw new NoNumber('not_complete', whyNotMade(side.entries, { kind: 'number', id }, () => checkAcross(id, entries, reach).problems.map(({ message }) => message)))
  const { number } = one
  const question = (days: Days | null): string => questionFor({ name: one.name, table: null, day: null, splits: [] }, { from: days?.from ?? null, to: days?.to ?? null, by: [] })
  const checked = checkQuestion(question(null), askable, { today: () => '2000-01-01', limit: 1 })
  if (!checked.ok) throw new NoNumber('not_complete', checked.problems.map(({ message }) => message).join(' '))
  const places: Array<{ id: string; isOwn: boolean }> = []
  const tables = new Map<string, TableDescription>()
  for (const { id: object, connection, place } of objectsOf(askable, checked.question)) {
    const { name, row } = await placeFor(env, tx, connection, reader)
    if (row === null) throw new NoNumber('other', name)
    const table = await tableOf(tx, row, { table: place })
    const described = table && describeTable({ ...table, hidden: {} }, row.system)
    if (!described) throw new NoNumber('not_complete', notReady(row) ?? NO_TABLE(row.name, place))
    tables.set(object, described)
    places.push({ id: row.id, isOwn: !seesWhole(row.rowRules, table, reader) })
  }
  const rests = restsOn(map, checked.question, objectsOfNumber(number)).map(nameOf).sort()
  return {
    title: one.title, unit: one.unit, noDays: number.noDays, timeZone: entries.objects[number.parts[0]?.object ?? '']?.questions?.time_zone ?? 'UTC', question,
    says: JSON.stringify(rests.map((name) => { const { kind, id } = keyOfName(name); return [name, withoutWords(entries[PARTS[kind as keyof typeof PARTS]][id])] })), connections: [...new Set(places.map((place) => place.id))], isOwnRows: places.some(({ isOwn }) => isOwn),
    isPersonal: () => saysOfPeople(number, entries, tables),
    map: async (at, now) => { const who = { ...now, isPerson: viewer.isPerson }; return mapOf(who, await entriesOfSide(at, who, id, of)) },
  }
}

function saysOfPeople({ parts }: AcrossNumber, { objects, links }: MapForNumbers, tables: ReadonlyMap<string, TableDescription>): boolean {
  const marked = withPersonalMarks(new Map(Object.entries(objects) as [string, EntryContent][]), Object.values(links) as unknown as EntryContent[], (id) => tables.get(id) ?? null)
  const personal = new Set([...marked].flatMap(([id, object]) => fieldsAt(object).flatMap(({ field, personal }) => (personal ? [`${id}.${field}`] : []))))
  return parts.flatMap(({ calls, where }) => [...calls, ...(where ? [where] : [])]).some((expr) => [...partsOf(expr)].some((one) => one.kind === 'reference' && one.reference.root === 'row' && personal.has(one.reference.path.join('.'))))
}

const PARTS = { object: 'objects', link: 'links', number: 'numbers', thing: 'things' } as const
const WORDS: ReadonlySet<string> = new Set(['title', 'description', 'also', 'source', 'owner', 'valid'])
/** What is worked out is the same whatever an entry and its fields are called for people. A field that is itself called `title` stays. */
function withoutWords(content: unknown): unknown {
  const bare = (group: unknown): unknown => (isGroup(group) ? Object.fromEntries(Object.entries(group).filter(([name]) => !WORDS.has(name))) : group)
  return isGroup(content) && isGroup(content.fields) ? { ...(bare(content) as object), fields: Object.fromEntries(Object.entries(content.fields).map(([name, field]) => [name, bare(field)])) } : bare(content)
}

/** In the first text that is not complete, going from the number to what it names, or in all of them together. */
function whyNotMade(entries: readonly EntryToAsk[], number: CompanyMapKey, together: () => readonly string[]): string {
  const all = new Map(entries.map((one) => [nameOf(one), one]))
  if (!all.has(nameOf(number))) return 'This number was changed a moment ago. Look at it again.'
  const reached = new Set([nameOf(number)])
  // a set gives what is added while somebody goes through it too
  for (const name of reached) {
    const one = all.get(name)
    if (!one) continue
    const where = name === nameOf(number) ? 'this number' : `"${one.title}", over which it is counted`
    const missing = [...new Set(one.missing.map((key) => `"${key.id}"`))]
    if (missing.length > 0) return `Something is missing in ${where}: ${missing.slice(0, 3).join(', ')} ${missing.length === 1 ? 'does' : 'do'} not count.`
    const mistakes = mistakesIn(one)
    if (mistakes.length > 0) return `Something is missing in ${where}. ${mistakes.slice(0, 2).join(' ')}`
    for (const key of namesIn(one.kind, one.content)) reached.add(nameOf(key))
  }
  return together().slice(0, 2).join(' ') || 'This number cannot be worked out with the company map of then.'
}

/** Asks it. The value as a text with all its digits, or null where no row counts. Throws `NoNumber` where there is none; `away` has the connection that did not answer. */
export async function askSide(env: NumberEnv, { orgId, userId }: Reader, { title, question, map }: AcrossSide, days: Days | null, { signal, isLate, isAway }: { signal: AbortSignal; isLate: () => boolean; isAway: (connectionId: string, why: NoNumber) => void }): Promise<string | null> {
  if (isLate()) throw new NoNumber('too_long', TOO_LONG)
  const asked = await askAcross(env, { orgId, id: Bun.randomUUIDv7(), userId, workspaceId: null, sessionId: null, title, question: question(days), lines: 1, map }, signal).catch((error: unknown) => { throw isLate() ? new NoNumber('too_long', TOO_LONG) : error })
  if (isLate()) throw new NoNumber('too_long', TOO_LONG)
  if (asked.answer) return asked.answer.rows[0]?.[0] ?? null
  const { no, connectionId } = whyNone(asked)
  if (no.why === 'away' && connectionId !== undefined) isAway(connectionId, no)
  throw no
}

const WHY: Readonly<Partial<Record<DataAcrossReason, CompanyMapNoValue>>> = { not_understood: 'not_complete', too_much: 'limit', rights: 'closed' }
function whyNone({ question: { reason, message, parts } }: AskedAcross): { no: NoNumber; connectionId?: string } {
  const text = message ?? 'The sources were asked, and the answer was lost on the way. Ask once more.'
  const part = reason === 'part' ? partWithout(parts) : undefined
  return part ? { no: new NoNumber(whyNoValue(part.reason), text), connectionId: part.connectionId } : { no: new NoNumber((reason && WHY[reason]) ?? 'other', text) }
}
