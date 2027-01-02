/**
 * ACR-3 (#2458): what of the company map somebody may ask about in one question, as tables, links and numbers with names (docs/cloud/questions-over-several-sources.md).
 *
 * It is what counts today for this person (`countingEntries`): never a draft, never an entry that is outdated, nothing that rests on a source which they may not ask, and no entry that names
 * something which does not count. Whose rows they see stands at the connection, and is looked at where the source is asked (data-connections/ask.ts).
 */
import { withoutPapers } from '@nexgile/agent-ontology/checks'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import { type Askable, askableOf, type AskableTable, type CheckedQuestion, everyTableOf, type MapEntries, objectsOf as everyObjectOf, wordsBehind } from '@nexgile/agent-spec/asked'
import { isObjectPlace, placeId, type Step } from '@nexgile/agent-spec/meanings'
import { ExampleSchema, LinkSchema, MapThingSchema, MapWordSchema, NumberSchema, ObjectSchema } from '@nexgile/agent-spec/schema'
import { type MatchEntry, MatchEntrySchema } from '@nexgile/data-across/match'
import type { OrgTx } from '@nexgile/db'
import type { CompanyMapKey, CompanyMapKind, CompanyMapVersionMark } from '@nexgile/platform-client'
import { mayWrite, type Viewer } from '../access.ts'
import { countingEntries, type CountingEntry, stoppedEntries, type StoppedEntry } from '../counting.ts'
import { isGroup, nameOf, partsIn } from '../needs.ts'
import { newWordsIn, withNewWords, type NewWords } from '../new-words.ts'
import { IN_WORDS } from '../papers/hide.ts'
import type { MapAt } from '../tried.ts'

/** An entry that an answer rests on. */
export interface Rests extends CompanyMapKey {
  title: string
  digest: string
  /** Not there: nobody has approved this text yet, and a change is tried with it. */
  approvedAt: string | undefined
}
export interface OpenMap {
  askable: Askable
  version: CompanyMapVersionMark | null
  /** Something of an entry is missing here, because it is not for this person. Said only to people who may write in the map. */
  isCut: boolean
  entries: ReadonlyMap<string, Rests>
  /** The matches that count, by their ids: they know which records are the same where a number is missing. */
  matches: ReadonlyMap<string, MatchEntry>
  /** As it was read. Empty for another map than that of today. */
  counting: readonly CountingEntry[]
}

const PARTS = { object: 'objects', link: 'links', number: 'numbers', example: 'examples', thing: 'things', word: 'words' } as const satisfies Partial<Record<CompanyMapKind, keyof MapEntries>>
const SCHEMAS = { object: ObjectSchema, link: LinkSchema, number: NumberSchema, example: ExampleSchema, thing: MapThingSchema, match: MatchEntrySchema, word: MapWordSchema } as const
type AskedKind = keyof typeof SCHEMAS
export const ASKED_KINDS = Object.keys(SCHEMAS) as AskedKind[]

/** An entry as a question needs it. */
export type EntryToAsk = Pick<CountingEntry, 'kind' | 'id' | 'title' | 'digest' | 'content' | 'more' | 'elsewhere' | 'ledElsewhere' | 'missing'> & Partial<Pick<CountingEntry, 'approvedAt'>>

/** What was read of a text, by its digest: the same text says the same, and an organisation asks it again and again. Null: it has a mistake. */
const kept = new Map<string, object | null>()
const MOST_KEPT = 5_000
function readOf({ kind, digest, content, more }: Pick<EntryToAsk, 'kind' | 'digest' | 'content' | 'more'>): object | null {
  // of a text that was cut for this person there are as many as people. And without the words out of a document that they may not open it is another text with the same digest (papers/hide.ts)
  const key = more ? null : `${kind} ${digest} ${IN_WORDS.filter((name) => (content as EntryContent)[name] !== undefined).join(' ')}`
  const known = key === null ? undefined : kept.get(key)
  if (known !== undefined) return known
  // its own description goes along: whoever asks, an agent too, reads it to find the right one
  const { description } = content as EntryContent
  const found = SCHEMAS[kind as AskedKind].safeParse({ ...withoutPapers(content as EntryContent), ...(typeof description === 'string' && { description }) })
  // and where it has none for this person, nobody reads the words that only let it pass the check
  const read = !found.success ? null : typeof description === 'string' ? found.data : { ...found.data, description: undefined }
  if (key !== null) {
    if (kept.size >= MOST_KEPT) kept.delete(kept.keys().next().value!)
    kept.set(key, read)
  }
  return read
}

/** Why nothing can be asked out of this text, in sentences. None: it can. */
export const mistakesIn = ({ kind, content }: Pick<EntryToAsk, 'kind' | 'content'>): string[] => SCHEMAS[kind as AskedKind].safeParse(withoutPapers(content)).error?.issues.map(({ message }) => message) ?? []

/** Everything that this person may ask about now. `mapAt`: with the map of that moment, for a measurement of a version that does not count yet (PRV-2, quality/gate.ts). */
export async function openMap(tx: OrgTx, viewer: Viewer, now: number | Date, mapAt?: MapAt): Promise<OpenMap> {
  const { version, entries } = await countingEntries(tx, viewer, { now, kinds: ASKED_KINDS, onlyDays: true, ...(mapAt !== undefined && { at: mapAt }) })
  return { ...mapOf(viewer, { version, entries }, await newWordsIn(tx, entries.filter(({ kind }) => kind === 'object'))), counting: entries }
}
/** The same of these entries, for a question about what counted once, or about a text that waits (versions/side.ts). */
export const mapOf = (viewer: Viewer, { version, entries }: { version: CompanyMapVersionMark | null; entries: readonly EntryToAsk[] }, words?: NewWords): OpenMap => ({ ...askableFrom(entries, words), counting: [], version, isCut: mayWrite(viewer) && entries.some(({ more }) => more) })

/** The same map as if what was stopped still gave answers: for whoever has to know which of its names a question means. Nothing is asked with it. */
export interface StoppedMap extends Pick<OpenMap, 'askable' | 'entries' | 'matches'> {
  /** Why each of them gives no answer, by the names of the entries. */
  why: ReadonlyMap<string, string>
}
/**
 * Things that say of a part that it lies in one source, while its table is in another one since: the CRM was replaced, and somebody has moved the table and not the thing. Without its part nobody can ask
 * it, and nobody had stopped it. Given as it would be with the source of its table, so that a question can be understood.
 */
function apartFromTables(counting: readonly CountingEntry[]): StoppedEntry[] {
  const lies = new Map(counting.flatMap(({ kind, id, title, content: { questions } }) => (kind === 'object' && isGroup(questions) && typeof questions.connection === 'string' ? [[id, { title, source: questions.connection }] as const] : [])))
  return counting.flatMap((one) => {
    const others = one.kind !== 'thing' ? [] : partsIn(one.content).flatMap((part) => { const at = lies.get(part.object); return at === undefined || at.source === part.source ? [] : [{ ...part, at }] })
    if (others.length === 0) return []
    const all = one.content.in as Record<string, object>
    const why = others.map(({ name, source, at }) => `It says that its part "${name}" is in the source "${source}", and the table of "${at.title}" is in "${at.source}".`).join(' ')
    // what was read of a text is kept by its digest
    return [{ ...one, digest: `${one.digest} ${others.map(({ name, at }) => `${name}:${at.source}`).join(' ')}`, content: { ...one.content, in: { ...all, ...Object.fromEntries(others.map(({ name, at }) => [name, { ...all[name], source: at.source }])) } }, why: `${why} Whoever looks after the map can correct it in "${one.title}".` }]
  })
}

/** Null: nothing that they see is stopped. */
export async function stoppedIn(tx: OrgTx, viewer: Viewer, { counting }: Pick<OpenMap, 'counting'>): Promise<StoppedMap | null> {
  const byHand = await stoppedEntries(tx, viewer, counting, ASKED_KINDS)
  const known = new Set(byHand.map(nameOf))
  const stopped = [...byHand, ...apartFromTables(counting).filter((one) => !known.has(nameOf(one)))]
  if (stopped.length === 0) return null
  const why = new Map(stopped.map((one) => [nameOf(one), one.why || 'Something that it needs has changed or was stopped.']))
  return { ...askableFrom([...counting.filter((one) => !why.has(nameOf(one))), ...stopped]), why }
}
/** What a question rests on and what gives no answer now, in sentences. Null: there is nothing of this kind in it. */
export function whyStopped(question: CheckedQuestion, { askable, entries, why }: StoppedMap): string | null {
  const rests = restsOn({ askable, entries }, question, objectsOf(askable, question).map(({ id }) => id)).filter((one) => why.has(nameOf(one)))
  if (rests.length === 0) return null
  return [...Map.groupBy(rests, (one) => why.get(nameOf(one))!)].map(([reason, each]) => {
    // the name of a link, such as "is for", says nothing beside the tables that it is between
    const all = each.every(({ kind }) => kind === 'link') ? each : each.filter(({ kind }) => kind !== 'link')
    return `${inWords(all.map(({ title }) => `"${title}"`))} ${all.length === 1 ? 'gives' : 'give'} no answer now. ${reason}`
  }).join(' ')
}
const inWords = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`)

/** How many tables of it can be asked, as far as the entries of the tables say it. For whoever only wants to know whether there is a map to ask. */
export async function askableTables(tx: OrgTx, viewer: Viewer, now: number | Date): Promise<number> {
  const { entries } = await countingEntries(tx, viewer, { now, kinds: ['object'] })
  return entries.filter(({ missing, content }) => missing.length === 0 && typeof content.questions === 'object' && content.questions !== null).length
}

/** The same out of entries that somebody has read already. */
export function askableFrom(entries: readonly EntryToAsk[], words: NewWords = new Map()): Pick<OpenMap, 'askable' | 'entries' | 'matches'> {
  const map = { objects: {}, links: {}, numbers: {}, examples: {}, things: {}, words: {} } as { -readonly [P in Exclude<keyof MapEntries, 'matches'>]: Record<string, unknown> }
  // nothing is answered out of an entry that names something which does not count, and a rule is no table: whoever takes a number into a project has read all kinds. Of the words only those for the
  // business year and for working days change a query
  const good = entries.filter(({ kind, missing, content }) => missing.length === 0 && (kind === 'match' || (Object.hasOwn(PARTS, kind) && (kind !== 'word' || content.business_year !== undefined || content.working_days !== undefined))))
  const matches = new Map<string, MatchEntry>()
  for (const entry of good) {
    const read = readOf(entry)
    if (read === null) continue
    if (entry.kind === 'match') matches.set(entry.id, read as MatchEntry)
    else map[PARTS[entry.kind as keyof typeof PARTS]][entry.id] = entry.kind === 'object' ? withNewWords(read as MapEntries['objects'][string], words.get(entry.id)) : read
  }
  const all = { ...map, matches: Object.fromEntries(matches) } as unknown as Required<MapEntries>
  const connections = [...new Set(Object.values(all.objects).flatMap(({ questions }) => questions?.connection ?? []))]
  const askable = askableOf(all, Object.keys(all.objects), () => true, undefined, {
    things: Object.keys(all.things), connections, elsewhere: Object.fromEntries(good.flatMap(({ id, elsewhere }) => (elsewhere ? [[id, elsewhere]] : []))),
    ledElsewhere: good.flatMap(({ id, ledElsewhere }) => (ledElsewhere ? [id] : [])),
  })
  return { askable: { ...askable, tables: askable.tables.map(seenBySource) }, matches, entries: new Map(good.map(({ kind, id, title, digest, approvedAt }) => [nameOf({ kind, id }), { kind, id, title, digest, approvedAt }])) }
}
/** A plan wants to know whose rows are meant. Here the connection says it for every question, and the map has no second rule. */
const seenBySource = (table: AskableTable): AskableTable => ({
  ...table, seen: { where: null }, ...(table.thing && { thing: { ...table.thing, parts: table.thing.parts.map((part) => ({ ...part, table: { ...part.table, seen: { where: null } } })) } }),
})

/** The objects in whose tables the rows of a question lie: of a thing, those of its parts. */
export function objectsOf({ tables }: Pick<Askable, 'tables'>, question: CheckedQuestion): AskableTable[] {
  // the tables of numbers that are made of several sources are those of their sums, whatever the query names
  if (question.across) { const all = everyObjectOf(tables); return question.across.objects.flatMap((id) => all.get(id) ?? []) }
  const named = new Set(everyTableOf(question).map(({ id }) => id))
  const objects = tables.filter(({ id }) => named.has(id)).flatMap((table) => (table.thing ? table.thing.parts.map(({ table: part }) => part) : [table]))
  return [...new Map(objects.map((table) => [table.id, table])).values()]
}

/**
 * And where the sources of a number have the things that it goes over. "Jobs of customers in the North": the CRM says who is in the North, and the plan looks in Billing's own list of customers
 * which of them are missing there. The number names only the CRM's.
 */
export function withListsOfThings({ tables }: Pick<Askable, 'tables'>, question: CheckedQuestion, objects: readonly AskableTable[]): readonly AskableTable[] {
  if (!question.across) return objects
  const [named, asked] = [new Set(objects.map(({ id }) => id)), new Set(objects.map(({ connection }) => connection))]
  const lists = tables.flatMap(({ thing }) => (thing?.parts.some(({ table }) => named.has(table.id)) ? thing.parts.flatMap(({ table }) => (table.seen && asked.has(table.connection) && !named.has(table.id) ? [table] : [])) : []))
  return [...objects, ...new Map(lists.map((table) => [table.id, table])).values()]
}

/** The entries over which a question about numbers of several sources goes, though it does not name them: the numbers in a number, and the links and things on the way of each sum. */
export function behindNumbers({ across }: CheckedQuestion): CompanyMapKey[] {
  if (!across) return []
  const ways = across.asked.flatMap(({ number, wanted }): Array<readonly Step[]> => [
    ...number.parts.flatMap((part) => [...part.ways.values()]), ...wanted.splits.flatMap((split) => [...split.ways.values()]), ...[...(wanted.where?.ways.values() ?? [])].flatMap((ways) => [...ways.values()]),
  ])
  return [
    ...across.asked.flatMap(({ number }) => number.numbers.map((id) => ({ kind: 'number', id }) as const)),
    ...ways.flat().flatMap(({ from, to, link }) => [...(link === null ? [] : [{ kind: 'link', id: link } as const]), ...[from, to].flatMap((place) => (isObjectPlace(place) ? [] : [{ kind: 'thing', id: placeId(place) } as const]))]),
  ]
}

/** What an answer rests on: the things and links that the question names, the numbers, the objects that were asked, and the matches that say which of their records are the same. */
export function restsOn({ askable, entries }: Pick<OpenMap, 'askable' | 'entries'>, question: CheckedQuestion, asked: readonly string[], matches: readonly string[] = []): Rests[] {
  const things = everyTableOf(question).flatMap(({ id }) => (askable.tables.find((table) => table.id === id)?.thing ? [{ kind: 'thing', id } as const] : []))
  const keys: CompanyMapKey[] = [
    ...things, ...question.used.numbers.map((id) => ({ kind: 'number', id }) as const), ...asked.map((id) => ({ kind: 'object', id }) as const), ...question.used.links.map((id) => ({ kind: 'link', id }) as const), ...behindNumbers(question), ...matches.map((id) => ({ kind: 'match', id }) as const), ...wordsBehind(question.used).map((id) => ({ kind: 'word', id }) as const),
  ]
  return [...new Map(keys.flatMap((key) => { const entry = entries.get(nameOf(key)); return entry ? [[nameOf(key), entry] as const] : [] })).values()]
}

/** Whether they say today what they said when the question began, for this person. */
export async function stillSay(tx: OrgTx, viewer: Viewer, now: number | Date, rests: readonly Rests[], mapAt?: MapAt): Promise<boolean> {
  if (rests.length === 0) return true
  const { entries } = await countingEntries(tx, viewer, { now, keys: rests.map(({ kind, id }) => ({ kind, id })), ...(mapAt !== undefined && { at: mapAt }) })
  return sayTheSame(rests, new Map(entries.filter(({ missing }) => missing.length === 0).map((entry) => [nameOf(entry), entry])))
}
export const sayTheSame = (rests: readonly Rests[], now: ReadonlyMap<string, Pick<Rests, 'digest'>>): boolean => rests.every((one) => now.get(nameOf(one))?.digest === one.digest)
