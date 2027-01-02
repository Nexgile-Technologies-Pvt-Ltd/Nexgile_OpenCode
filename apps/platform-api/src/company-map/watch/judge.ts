/**
 * What the changes of a source mean for the entries that rest on it (CMP-8, docs/cloud/company-map-changes.md). Without a database: the entries, what is known of the last look, and how the source
 * is now go in, and what was found comes out. The rules by the clock are those of the Runtime (`packages/agent-ontology/src/watch`).
 *
 * What is looked at is the text that counts, or that counted until it was stopped. A draft beside it gives no answer to anybody, so it is not looked at.
 */
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import { type Fit, isAsItWas, sourceChanges, tablesFor, withNewPlace, type Renamed, type SourceBefore, type SourceChange, type SourceNow, type SourceTable } from '@nexgile/agent-ontology/evidence'
import type { TableName } from '@nexgile/agent-ontology/from-sql'
import { DAY, decide } from '@nexgile/agent-ontology/watch'
import { COMPANY_MAP_LIMITS as L, type CompanyMapKey, type CompanyMapKind } from '@nexgile/platform-client'
import { nameOf } from '../needs.ts'
import { needsOfEntries, type EntryNeed } from './needs.ts'
import { isOfPartners, type PairCount, partnersFell } from './partners.ts'
import { withQuery } from './query.ts'
import type { Finding, KeyCount, KnownTable, Watched } from './store.ts'
import { type CountedWords, isOfWords, type WordsToCount, wordsGone, wordsToCount } from './words.ts'

/** So long an entry stays in use while somebody is asked whether it is still right: nobody knows what a type means that the company made itself. */
export const ASK_FOR_MS = 7 * DAY

/** Without the names that could be the new ones: everybody who may see the entry reads this, and a table that Cowork keeps to itself can be among them. */
export function reasonOf(changes: readonly Pick<SourceChange, 'fact'>[]): string {
  const facts = [...new Set(changes.map(({ fact }) => fact))]
  // whole sentences: half of one says nothing, and nobody could say it in another language (`SAYS` of packages/shared/src/databases/point-words.ts)
  const more = (left: number): string => (left === 0 ? '' : ` And ${left} more like that.`)
  let [kept, length] = [0, -1]
  while (kept < facts.length && length + 1 + facts[kept]!.length + more(facts.length - kept - 1).length <= L.note) length += 1 + facts[kept++]!.length
  return kept === 0 ? (facts[0] ?? '').slice(0, L.note) : `${facts.slice(0, kept).join(' ')}${more(facts.length - kept)}`
}

/** An entry with the text that counts, or that counted until it was stopped. */
export interface WatchedText {
  key: CompanyMapKey
  title: string
  content: EntryContent
  digest: string
  state: 'approved' | 'outdated'
  /** A person stopped it, and no program: whatever becomes of the source or is said about it, it stays stopped until somebody approves it again. */
  isStoppedByHand?: true
  approvedAt: Date
}

/** How a source is now, and what was known before. */
export interface SourceLook {
  now: SourceNow
  /** When it was read. Everything is decided as of this moment, so that whoever looks at the same list again finds the same. */
  readAt: Date
  /** When somebody looks at it. Before that nobody could know of a change, whoever approved something meanwhile. */
  lookedAt: Date
  /** How the tables were, by their prints. */
  prints: ReadonlyMap<string, SourceTable>
  /** When a table of the list was seen first. Undefined: it is not in it. */
  since(table: TableName): number | undefined
  /** How many keys found a partner when somebody counted last, by the names of the entries. */
  counts: ReadonlyMap<string, Pick<KeyCount, 'digest' | 'pairs' | 'countedAt'> & Partial<Pick<KeyCount, 'words'>>>
}

export interface Judged extends Watched {
  text: WatchedText
  /** What the text says with the new names that somebody has confirmed. */
  content: EntryContent
  /** The tables of the source that it needs (`placeKey`), as far as they are there. */
  needs: string[]
  /** It gives no answer from now on. */
  stops: boolean
  /** Whoever is responsible has not heard of this. */
  isNews: boolean
}

export const placeKey = ({ schema, name }: TableName): string => `${schema}\0${name}`
export const knownTables = (before: readonly KnownTable[] | null, now: SourceNow, readAt: Date): KnownTable[] => {
  const since = new Map(before?.map(([schema, name, at]) => [placeKey({ schema, name }), at]))
  return now.tables.map(({ schema, name }): KnownTable => [schema, name, since.get(placeKey({ schema, name })) ?? (before === null ? 0 : readAt.getTime())])
}

/** A text with the new names that were confirmed for it. What does not stand in it stays as it is. */
export const withAnswers = (content: EntryContent, same: readonly Renamed[], engine: SourceNow['engine']): EntryContent => same.reduce((text, one) => (withNewPlace(text, one, engine) as EntryContent | null) ?? text, content)

/** What somebody was told of a finding: that it waits for them, and that it gives no answer any more, are two messages. */
export const toldAs = ({ state, seen }: Pick<Finding, 'state' | 'seen'>): string => `${state} ${seen}`

const rowName = (key: CompanyMapKey, source: string): string => `${nameOf(key)} ${source}`

const isThere = ({ table, column }: Pick<Fit, 'table' | 'column'>, now: SourceNow): boolean => now.tables.some((one) => placeKey(one) === placeKey(table) && (column === null || one.columns.some(({ name }) => name === column)))

/** What was counted for the text that an entry has now. Of another text it says nothing. */
function pairsOf({ key, digest }: Pick<WatchedText, 'key' | 'digest'>, { counts }: Pick<SourceLook, 'counts'>): readonly PairCount[] {
  const count = counts.get(nameOf(key))
  return count?.digest === digest ? (count.pairs ?? []) : []
}
/** A thing and a match need no table by themselves, but the objects that they name do. They rest on a source all the same: their keys are in it. */
function withKeys(needs: readonly EntryNeed[], texts: readonly WatchedText[], sources: readonly string[], look: SourceLook): EntryNeed[] {
  const known = new Set(needs.map(({ key, source }) => rowName(key, source)))
  const more = texts.flatMap((text) => [...new Set(pairsOf(text, look).map(({ source }) => source))].filter((source) => sources.includes(source) && !known.has(rowName(text.key, source)))
    .map((source): EntryNeed => ({ key: text.key, source, need: { kind: 'database', ref: source, tables: [], query: null } })))
  return [...needs, ...more]
}

/**
 * Judges all entries of a source together, because a number needs the columns that its object names. Entries that somebody stopped by hand are left out: what a person decided is no matter of a
 * program. `around`: entries of other sources that numbers over a thing need to be read. `unread`: entries whose form nobody knows any more.
 */
export function judge(texts: readonly WatchedText[], watched: readonly Watched[], sources: readonly string[], look: SourceLook, around: ReadonlyArray<{ kind: CompanyMapKind; content: EntryContent }> = []): { judged: Judged[]; unread: string[]; words: Map<string, WordsToCount[]> } {
  const known = new Map(watched.map((one) => [rowName(one.key, one.source), one]))
  const byName = new Map(texts.map((text) => [nameOf(text.key), text]))
  const answersOf = new Map<string, Renamed[]>()
  for (const { key, same } of watched) if (same.length > 0) answersOf.set(nameOf(key), [...(answersOf.get(nameOf(key)) ?? []), ...same])
  const asWritten = needsOfEntries(texts.map(({ key, content }) => ({ kind: key.kind, content })), sources, around)
  const contents = new Map(texts.map(({ key, content }) => [nameOf(key), withAnswers(content, answersOf.get(nameOf(key)) ?? [], look.now.engine)]))
  const answered = answersOf.size === 0 ? null : new Map(needsOfEntries(texts.map(({ key }) => ({ kind: key.kind, content: contents.get(nameOf(key))! })), sources, around).needs.map((one) => [rowName(one.key, one.source), one]))

  const among: Around = { words: wordsNow(texts, look), unseen: unseenNames(asWritten.needs, byName, look) }

  const judged = withKeys(asWritten.needs, texts, sources, look).flatMap((own): Judged[] => {
    const text = byName.get(nameOf(own.key))!
    const row = known.get(rowName(own.key, own.source)) ?? null
    if (text.state === 'outdated' && (text.isStoppedByHand || !row?.finding)) return []
    const first = judgeOne(text, own, row, look, among)
    const needed = answered?.get(rowName(own.key, own.source))
    // the source is as it was, whatever somebody said about a new name meanwhile
    if (!needed || first.finding === null || first.finding.state === 'back') return [{ ...first, content: text.content, ...(first.finding?.state === 'back' && { same: [] }) }]
    return [{ ...judgeOne(text, needed, row, look, among, answersOf.get(nameOf(own.key))), content: contents.get(nameOf(own.key))! }]
  })
  const isJudged = new Set(judged.map(({ key, source }) => rowName(key, source)))
  const chosen = asWritten.needs.flatMap(({ key, source, need }) => (isJudged.has(rowName(key, source)) ? need.tables.flatMap((table) => table.words ?? []) : []))
  return { judged, unread: asWritten.unread, words: wordsToCount(chosen) }
}

/** What was counted last of the objects that say today what they said then, by their ids. */
type WordsNow = ReadonlyMap<string, { found: readonly CountedWords[]; at: Date | null }>
const wordsNow = (texts: readonly WatchedText[], { counts }: Pick<SourceLook, 'counts'>): WordsNow => new Map(texts.flatMap(({ key, digest }) => {
  const count = key.kind === 'object' ? counts.get(nameOf(key)) : undefined
  return count?.words?.found && count.words.of === digest ? [[key.id, { found: count.words.found, at: count.countedAt }] as const] : []
}))

/** What is known of the entries together, beside what each one needs. */
interface Around { words: WordsNow; unseen: ReadonlySet<string> }
/**
 * What is missing in a list of the source that was read before somebody approved the entry that names it: such a list cannot know a column that came today, and who writes an entry by hand writes what
 * is there now. So the source is read once more before anybody hears that something is gone. By place, because what rests on the entry needs the same column.
 */
const unseenNames = (needs: readonly EntryNeed[], byName: ReadonlyMap<string, WatchedText>, { now, readAt }: SourceLook): ReadonlySet<string> => new Set(needs.flatMap(({ key, need, statement }) => {
  const text = byName.get(nameOf(key))!
  return text.state === 'approved' && text.approvedAt > readAt ? sourceChanges(withQuery(need, statement, null, now), null, now, text.title).flatMap(({ code, place }) => (code === 'gone' ? [place] : [])) : []
}))

/**
 * The tables that an entry was right with, under the names that somebody has confirmed since. What got another name can have changed in other ways too, at once or while the entry waits for a second
 * answer, and who confirms the name says nothing about those. A table of another system has hardly a column in common with the old one: there the place of a column is no sign of anything, so only
 * those with the same name are compared.
 */
const underNewNames = (tables: SourceTable[], same: readonly Renamed[], now: SourceNow): SourceTable[] => same.reduce((all, { from, to }) => {
  const { column } = to
  const isOf = (table: TableName) => (one: SourceTable): boolean => placeKey(one) === placeKey(table)
  if (from.column !== null && column !== null) return all.map((one) => (isOf(from.table)(one) && !one.columns.some(({ name }) => name === column) ? { ...one, columns: one.columns.map((each) => (each.name === from.column ? { ...each, name: column } : each)) } : one))
  const was = all.find(isOf(from.table))
  if (!was || all.some(isOf(to.table))) return all
  const names = new Set(now.tables.find(isOf(to.table))?.columns.map(({ name }) => name))
  const kept = was.columns.filter(({ name }) => names.has(name))
  return [...all, { ...was, schema: to.table.schema, name: to.table.name, columns: kept.length * 2 >= was.columns.length ? was.columns : kept }]
}, tables)

/** `same`: the new names that the need is written with. A statement that a person wrote keeps the old ones. */
function judgeOne(text: WatchedText, { key, source, need: asWritten, statement }: EntryNeed, row: Watched | null, look: SourceLook, { words, unseen }: Around, same: readonly Renamed[] = []): Omit<Judged, 'content'> {
  const { now, readAt, lookedAt, prints, since } = look
  const isStopped = text.state === 'outdated'
  // somebody approved it after the change was seen: then it is right as it is, and only what is missing says otherwise
  const isKnown = row?.finding != null && !isStopped && text.approvedAt > row.finding.foundAt
  const tables = underNewNames(row?.tables.flatMap((print) => prints.get(print) ?? []) ?? [], statement ? [] : same, now)
  const then: SourceBefore | null = row?.rightAt ? { engine: now.engine, tables, wasThere: (table) => (since(table) ?? Infinity) <= row.rightAt!.getTime(), names: row.names } : null
  const before = then && isKnown ? { ...then, isPast: true } : then
  const need = withQuery(asWritten, statement, before, now)
  const said = isKnown ? [] : row?.right ?? []
  const than = { digest: text.digest, earlier: row?.finding?.changes ?? [], isRight: (place: string) => isKnown || said.some((one) => one.place === place) }
  const { changes: fewer, shares: partners } = partnersFell(pairsOf(text, look).filter((pair) => pair.source === source), row?.shares ?? null, than)
  const chosen = asWritten.tables.flatMap((table) => table.words ?? [])
  const gone = chosen.length === 0 ? null : wordsGone(chosen, new Map([...words].map(([id, { found }]) => [id, found])), row?.shares ?? null, than)
  const shares = gone === null || (Object.keys(gone.words).length === 0 && partners === null) ? partners : { ...(partners?.digest === text.digest ? partners : { digest: text.digest, of: {} }), words: gone.words }
  const fell = [...fewer, ...(gone?.changes ?? [])]
  // the share that somebody called right is the one that later ones are held against, so nothing of it is left to remember
  const answered = said.filter((one) => !isOfPartners(one) && !isOfWords(one))
  const open = sourceChanges(need, before, now, text.title).filter(({ place, is, isWhole }) => isWhole || is === null || !answered.some((one) => one.place === place && one.is === is))
  const changes = [...open, ...fell]
  // whoever approved it with what is there now has answered for that, also when it goes on waiting because of something else
  const approved = isKnown && open.length > 0 ? sourceChanges(need, then, now, text.title).flatMap(({ place, is, isWhole }) => (isWhole || is === null || open.some((one) => one.place === place) ? [] : [{ place, is }])) : []
  const right = [...answered, ...approved]
  const earlier = row?.finding && !isKnown ? { ...row.finding, state: row.finding.state === 'back' ? ('stopped' as const) : row.finding.state, digest: row.digest } : null
  // the time to answer runs from the night in which the keys were counted. What a list says that was read before that night is not said of a later moment
  const counted = [look.counts.get(nameOf(key))?.countedAt, ...chosen.map(({ object }) => words.get(object)?.at)].flatMap((one) => (one ? [one.getTime()] : []))
  const countedAt = fell.length > 0 && fell.length === changes.length && counted.length > 0 ? new Date(Math.max(...counted)) : null
  const at = countedAt && countedAt > readAt ? countedAt : readAt
  // of a name that was there once, or that has another one since, the list knows enough
  const isUnseen = ({ code, place, was, fits, isWhole }: SourceChange): boolean => !isStopped && code === 'gone' && was === null && fits.length === 0 && !isWhole && unseen.has(place)
  const decided = decide(changes.map((one) => (isUnseen(one) ? { ...one, isWhole: true } : one)), earlier, { at, digest: text.digest, askForMs: ASK_FOR_MS })
  // a whole table can be away for some minutes. A column is not, so nobody waits longer than it takes to read the source
  const decision = decided?.state === 'waiting' && earlier?.state !== 'waiting' && changes.every((one) => isUnseen(one) || one.effect !== 'broken') ? { ...decided, until: lookedAt } : decided
  const base = { key, source, text, digest: text.digest, needs: [...new Set(tablesFor(need, now).map(placeKey))], right, same: isKnown ? [] : row?.same ?? [], names: row?.names ?? [], found: (row?.found ?? []).filter(({ fit }) => isThere(fit, now)), told: row?.told ?? null, shares }
  const judged = withDecision(base, row, { decision, changes, earlier, isStopped, lookedAt, rightAt: readAt, tables: [] })
  if (judged.finding === null) return { ...judged, right: [] }
  return judged.finding.state === 'back' ? { ...judged, finding: { ...judged.finding, changes: judged.finding.changes.map((change) => backOrLeft(change, now)) } } : judged
}

/** An entry can have all that it needs again although nothing of the source came back: somebody has written another table into the object on which it rests. */
function backOrLeft({ isLeft: _, ...change }: SourceChange, now: SourceNow): SourceChange {
  return isOfPartners(change) || isOfWords(change) || isAsItWas(change, now) ? change : { ...change, isLeft: true }
}

type Undecided = Omit<Judged, 'content' | 'tables' | 'rightAt' | 'finding' | 'stops' | 'isNews'>
export interface Decided {
  decision: ReturnType<typeof decide>
  changes: SourceChange[]
  /** What was found before, as far as it still says something. */
  earlier: Finding | null
  /** Nobody gets an answer out of it already. */
  isStopped: boolean
  lookedAt: Date
  /** When an entry of which nothing was found was right, and what it was right with. */
  rightAt: Date
  tables: string[]
}
/** What a look says of an entry once the clock has decided (`decide`): of a source as of a document (papers/changes). */
export function withDecision<Base extends Undecided>(base: Base, row: Watched | null, { decision, changes, earlier, isStopped, lookedAt, rightAt, tables }: Decided): Base & Omit<Judged, 'content'> {
  if (decision) {
    const finding: Finding = { state: decision.state, seen: decision.seen, until: decision.until, foundAt: earlier?.foundAt ?? lookedAt, changes }
    return { ...base, tables: row?.tables ?? [], rightAt: row?.rightAt ?? null, finding, stops: decision.state === 'stopped' && !isStopped, isNews: decision.state !== 'waiting' && row?.told !== toldAs(finding) }
  }
  // a program does not take back what it stopped: one press of a person does
  if (isStopped) {
    const finding: Finding = { ...row!.finding!, state: 'back', until: null }
    return { ...base, tables: row!.tables, rightAt: row!.rightAt, finding, stops: false, isNews: row!.told !== toldAs(finding) }
  }
  return { ...base, tables, rightAt, finding: null, same: [], found: [], told: null, stops: false, isNews: false }
}
