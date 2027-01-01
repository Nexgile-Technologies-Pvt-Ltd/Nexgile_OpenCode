/**
 * What a search in knowledge bases knows of the records that documents name (USE-11, #2475, docs/agents/knowledge-facts.md): it finds the documents about one customer, and says beside
 * each part which customer it names.
 *
 * - The rights of both count. Which documents somebody finds, the base says. Which record stands behind a key, its source says at this moment, with the rights of this person: of one that
 *   they may not see, and of one that is gone, the answer says nothing at all, not even that there is one.
 * - A name that fits several is never decided here.
 * - Notes are read by an agent as our own words. Names and numbers out of a source stand only in the answer itself, as data.
 */
import type { Json, NamedRecord, RecordsAway, RecordsOfCall } from '../contracts/index.ts'
import type { RecordOfDocument, Store } from '../store/index.ts'
import { recordsInDocuments, spacesOfBase } from '../store/index.ts'
import type { RecordSeals } from './seals.ts'

export interface RecordsInSearchParts {
  store: Store
  seals: RecordSeals
}
/** One record beside a part: it stands in the part itself or elsewhere in the document. */
export interface NamedHere {
  record: NamedRecord
  place: string
  /** The search was for this one. */
  isAsked: boolean
}
/** A name that fits several, as far as this person may see them. */
export interface OpenName { title: string; connection: string; place: string; mayBe: NamedRecord[] }
export interface AboutPart { named: NamedHere[]; open: OpenName[] }

/** So many records beside a part that do not stand in it. */
const MOST_ELSEWHERE = 3
const MOST_BESIDE = 8
const MOST_KEYS = 200
const WITHIN_MS = 12_000
/** So much of its time a search keeps for itself. */
const FOR_THE_SEARCH = 0.5

export interface Narrowed {
  /** Only documents with one of these marks, and only these bases have any. Null: all documents are searched. */
  only: { marks: string[]; bases: string[] } | null
  asked: NamedRecord[]
  notes: string[]
}

export class RecordsInSearch {
  constructor(private readonly parts: RecordsInSearchParts) {}

  /** Which documents are searched when somebody asks about one record. `leftMs`: until the search has to be over. */
  async narrow(areaId: string, bases: ReadonlyArray<{ id: string; version: number | null }>, records: RecordsOfCall, about: string, { signal, leftMs }: { signal: AbortSignal; leftMs: number }): Promise<Narrowed> {
    const all = (notes: string[]): Narrowed => ({ only: null, asked: [], notes })
    const titles = orOf(records.things.map(({ title }) => title))
    const known = await this.parts.store.inArea(areaId, (tx) => Promise.all(bases.map(async ({ id, version }) => ({ id, version, spaces: version === null ? [] : await spacesOfBase(tx, id) }))), 'records.spaces')
    const ofThese = new Set(records.things.map(({ space }) => space))
    const inBase = known.map((one) => ({ ...one, spaces: one.spaces.filter(({ space }) => ofThese.has(space)) }))
    const without = inBase.filter(({ spaces }) => spaces.length === 0).map(({ id }) => id)
    if (without.length === bases.length) return all([`Nobody has compared these documents with the business map for a ${titles} yet, so all of them were searched. What was found can be about another one: read it before you say whose it is.`])
    const { records: found, hasMore, away } = await records.find(about, { signal, withinMs: Math.min(WITHIN_MS, leftMs * FOR_THE_SEARCH) })
    const marked = new Set(inBase.flatMap(({ spaces }) => spaces.map(({ space }) => space)))
    const some = found.filter(({ space }) => marked.has(space))
    if (some.length === 0) {
      if (away.length > 0) return all([...saidAway(away), 'So all documents were searched, and nobody knows which of them are about the one that was asked. Say so.'])
      return all([`No ${titles} that fits what was asked was found, or this person may not see it. So all documents were searched, and what was found can be about another one. Say that you did not find this ${titles}.`])
    }
    if (hasMore) return all([`Many a ${titles} has the name that was asked. So all documents were searched. Ask which one is meant, and search once more with its number.`])
    const marks = some.flatMap(({ space, keys }) => keys.flatMap((key) => this.parts.seals.marksOf(areaId, space, key)))
    const isBehind = inBase.some(({ version, spaces }) => version !== null && spaces.some((one) => one.version < version))
    return {
      only: { marks: [...new Set(marks)], bases: inBase.flatMap(({ id, spaces }) => (spaces.length === 0 ? [] : [id])) }, asked: some,
      notes: [
        `Only documents that name the ${orOf([...new Set(some.map(({ title }) => title))])} that was asked were searched.`,
        ...(some.length > 1 ? [`The name that was asked belongs to ${some.length} different records (${orOf([...new Set(some.map(({ title }) => title))])}), not to one, and the documents of all ${some.length} were searched. What was found names perhaps one of them: that does not make it the one. Tell the person that there are ${some.length}, and ask which one is meant, by its number.`] : []),
        ...(without.length > 0 ? [`In ${without.map((id) => `"${id}"`).join(', ')} nobody has looked for a ${titles} yet, so nothing of it is here. Say so.`] : []),
        ...(isBehind ? ['The newest documents are still being compared with the business map, so one of them can be missing.'] : []),
        ...saidAway(away),
      ],
    }
  }

  /** What stands beside each of these parts, by `document` and `number`, for this person now. */
  async beside(areaId: string, parts: ReadonlyArray<{ document: string; number: number }>, records: RecordsOfCall, asked: readonly NamedRecord[], { signal, leftMs }: { signal: AbortSignal; leftMs: number }): Promise<{ of(part: { document: string; number: number }): AboutPart; notes: string[] }> {
    const nothing = { of: () => ({ named: [], open: [] }), notes: [] }
    const rows = await this.parts.store.inArea(areaId, (tx) => recordsInDocuments(tx, [...new Set(parts.map(({ document }) => document))], records.things.map(({ space }) => space)), 'records.beside')
    if (rows.length === 0) return nothing
    const opened = rows.map((row) => ({ ...row, ...this.opened(areaId, row) }))
    // what stands in the parts themselves is asked first
    const numbers = new Map(Map.groupBy(parts, ({ document }) => document).entries().map(([document, those]) => [document, new Set(those.map(({ number }) => number))]))
    const inOrder = opened.toSorted((a, b) => Number(numbers.get(b.document)!.has(b.part)) - Number(numbers.get(a.document)!.has(a.part)))
    const wanted = new Map(inOrder.flatMap(({ space, keys }) => keys.map((key) => [`${space}\n${key}`, { space, key }] as const)).slice(0, MOST_KEYS))
    const { records: seen, away } = await records.seen([...wanted.values()], { signal, withinMs: Math.max(1, Math.min(WITHIN_MS, leftMs)) })
    const at = new Map([...wanted.keys()].map((name, place) => [name, seen[place] ?? null]))
    const recordsOf = ({ space, keys }: { space: string; keys: readonly string[] }): NamedRecord[] => differentOf(keys.flatMap((key) => at.get(`${space}\n${key}`) ?? []))
    const isAsked = (record: NamedRecord): boolean => asked.some(({ space, keys }) => space === record.space && keys.some((key) => record.keys.includes(key)))
    const byDocument = Map.groupBy(opened, ({ document }) => document)
    let hasOpen = false
    const of = ({ document, number }: { document: string; number: number }): AboutPart => {
      const named: NamedHere[] = []
      const open: OpenName[] = []
      let elsewhere = 0
      for (const row of (byDocument.get(document) ?? []).toSorted((a, b) => Number(b.part === number) - Number(a.part === number))) {
        const there = recordsOf(row)
        if (row.state === 'asked') {
          // one that fits alone for this person is not said to be the one, and that others fit is nothing that they may hear
          if (row.part === number && there.length > 1) open.push({ title: there[0]!.title, connection: there[0]!.connection, place: row.place, mayBe: there })
          continue
        }
        const [record] = there
        if (!record || named.some((one) => isSame(one.record, record))) continue
        const one = { record, place: row.place, isAsked: isAsked(record) }
        if (row.part !== number && !one.isAsked && elsewhere++ >= MOST_ELSEWHERE) continue
        named.push(one)
      }
      hasOpen ||= open.length > 0
      return { named: [...named.filter(({ isAsked }) => isAsked), ...named.filter(({ isAsked }) => !isAsked)].slice(0, MOST_BESIDE), open: open.slice(0, MOST_BESIDE) }
    }
    for (const part of parts) of(part)
    return { of, notes: [...(hasOpen ? ['A name in what was found fits several records of the business map ("may_be"). Nobody has said yet which one it is: ask, and do not choose one yourself.'] : []), ...saidAway(away)] }
  }

  private opened(areaId: string, row: RecordOfDocument): { keys: string[]; said: string } {
    return this.parts.seals.open(areaId, row.kind, row)
  }
}

/** What an answer has of it, as rows. */
export function rowsOfAbout({ named, open }: AboutPart): Json[] {
  return [
    ...named.map(({ record: { thing, title, connection, key, name }, place, isAsked }) => ({ thing, title, key, name, in: connection, place, is_asked: isAsked })),
    ...open.map(({ title, connection, place, mayBe }) => ({ thing: mayBe[0]!.thing, title, key: null, name: null, in: connection, place, is_asked: false, may_be: mayBe.map(({ key, name }) => ({ key, name })) })),
  ]
}
/** The same in one line, where the package wants the parts as texts. Null: nothing stands there. */
export function lineOfAbout({ named, open }: AboutPart): string | null {
  const said = [
    ...named.map(({ record: { title, key, name, connection }, place }) => `${[title, key].filter(Boolean).join(' ')}${name === null ? '' : ` (${name})`} in ${connection}${place === '' ? '' : `, named at ${place}`}`),
    ...open.map(({ title, connection, mayBe }) => `a ${title} in ${connection} that can be ${mayBe.map(({ key, name }) => [key, name === null ? null : `(${name})`].filter(Boolean).join(' ')).join(' or ')}`),
  ]
  return said.length === 0 ? null : `about ${said.join('; ')}`
}

const isSame = (a: NamedRecord, b: NamedRecord): boolean => a.space === b.space && a.keys[0] === b.keys[0]
const differentOf = (records: readonly NamedRecord[]): NamedRecord[] => records.filter((one, at) => records.findIndex((other) => isSame(one, other)) === at)
const saidAway = (away: readonly RecordsAway[]): string[] =>
  away.length === 0 ? [] : [`${[...new Set(away.map(({ message }) => message))].join(' ')} So nobody can say here which ${orOf([...new Set(away.map(({ title }) => title))])} the documents are about. Say that this is missing.`]
const orOf = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? 'record') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`)
