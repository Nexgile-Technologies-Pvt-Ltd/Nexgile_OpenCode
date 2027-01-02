/**
 * What the rest of the product reads from the company map (CMP-1, docs/cloud/company-map.md, "For developers"). These are the only doors: a page or a tool that reads the tables by itself
 * would show somebody what they may not see, or answer out of a draft.
 *
 * - `countingEntries`: what counts today, for an answer, a chat, an agent, a page, a document. Never a draft, never an outdated text. Everything that gives an answer takes this one.
 * - `stoppedEntries`: what was approved and gives no answer now, with the reason, so that whoever asks for it hears that and no number that was worked out in another way.
 * - `seenEntries`, `seenEntry`: what somebody may see on a page of the map, as the list and the page of an entry show it: for people who write and approve also drafts. Each says its state.
 *
 * Both go by the rights of whoever asks (`Viewer`), at the moment of the call, and cut a thing down to the parts that they may see.
 */
import type { OrgTx } from '@nexgile/db'
import { keepsAlone, sureOf, type EntryContent } from '@nexgile/agent-ontology/entry'
import type { CompanyMapKeeps, CompanyMapKey, CompanyMapKind, CompanyMapState, CompanyMapVersionMark } from '@nexgile/platform-client'
import { textList } from '../studio/lists.ts'
import { DATABASE, EVERYTHING, isOpenName, isVisible, openSources, seesDrafts, tableOf, type OpenSources, type Viewer } from './access.ts'
import { asNodes, keyOfName, nameOf, namesIn, partsBehind } from './needs.ts'
import { withoutClosedParts } from './parts.ts'
import { countPeople, isYours } from './people.ts'
import { type MapAt, momentOf, withTried } from './tried.ts'
import { marksAt, momentsOf, versionAt } from './versions/store.ts'
import { asEntry, countsNow, headThatCounts, readEntries, readTexts, seenVersion, stateOf, textsFrom, titleOf, type MapRow, type TextRow } from './store.ts'
import { warnedAmong } from './warnings.ts'

/** A text that counts. */
export interface CountingEntry extends CompanyMapKey {
  title: string
  /** What it says, without parts in sources that this person may not ask. */
  content: EntryContent
  digest: string
  approvedAt: string
  area: string | null
  /** The sources that it rests on, also over what it names, by their keys, without those that this person may not ask. None: it is about no source, such as a word of the whole company. */
  sources: string[]
  /** The same, as what it cannot do without: one source of each of these lists has to answer. */
  needs?: string[][]
  /** A part of it is missing here, because this person may not see it. Say it only to people who may write in the map. */
  more: boolean
  /** Of a thing: fields for which a part counts that is missing here. Whoever gives their value says whose it is (ONE-5). */
  elsewhere?: string[]
  /** The part that says which ones of the thing there are is missing here. Whoever counts them says whose they are. */
  ledElsewhere?: true
  /** What it names and what does not count today, such as the table of a number that is outdated, or the other end of a link that was taken out. Nothing is answered out of an entry with one. */
  missing: CompanyMapKey[]
}

export interface Counting {
  /** The version of the map that these are from, as this person sees it: every answer says it, and can be worked out again with it. Null: nothing has counted yet. */
  version: CompanyMapVersionMark | null
  entries: CountingEntry[]
}

const needsIn = (open: OpenSources, needs: readonly string[]): string[][] => needs.map((condition) => condition.split('|').filter((key) => open.all || open.keys.has(key))).filter((keys) => keys.length > 0)
const sourcesIn = (open: OpenSources, needs: readonly string[]): string[] => [...new Set(needs.flatMap((condition) => condition.split('|')))].filter((key) => open.all || open.keys.has(key))

/** The day on which an entry has to hold: today by the clock of our servers. */
const dayOf = (at: number | Date): string => new Date(at).toISOString().slice(0, 10)

/**
 * What counts for this person today. `keys`: only these, `kinds`: only those kinds. An entry that is not there counts for nobody, or is not for them: which of the two is not said, and no
 * caller says it either.
 *
 * A version that waits to be measured, or came out worse, does not count yet (PRV-2, quality/gate.ts). A measurement asks for it by its moment (`at`).
 *
 * `at`: the moment of an earlier version, as an answer of then has it. It gives what counted then, so that the answer can be worked out again with the same words, for whoever may see all of
 * it today. `now` is the time of that answer then. Null: on whichever day it holds, for whoever compares two texts. It can also be a map that is only tried (tried.ts).
 */
export const countingEntries = async (tx: OrgTx, viewer: Viewer, asked: Asked): Promise<Counting> => (await counting(tx, viewer, asked)).counting

interface Asked {
  now: number | Date | null
  at?: MapAt | undefined
  keys?: readonly CompanyMapKey[]
  kinds?: readonly CompanyMapKind[]
  /** Of the words only those that say when the business year begins, or which days are working days. */
  onlyDays?: boolean
}
/** The same with the rows, in their order. */
async function counting(tx: OrgTx, viewer: Viewer, { now, at: moment, ...which }: Asked): Promise<{ counting: Counting; rows: TextRow[]; open: OpenSources }> {
  const open = await openSources(tx, viewer)
  const head = await headAt(tx, momentOf(moment))
  if (!head) return { counting: { version: null, entries: [] }, rows: [], open }
  const at = { ...(now !== null && { today: dayOf(now) }), version: head.version, stillCounts: head.waits }
  const rows = withTried(await approvedTexts(tx, open, { ...which, ...at }), moment)
  const cut = await withoutClosedParts(tx, open, 'texts', rows)
  const missing = await missingIn(tx, open, at, rows.map(({ kind }, index) => ({ kind, content: cut[index]!.content })), which.keys === undefined && which.kinds === undefined)
  const found: Counting = {
    version: await seenVersion(tx, open, head),
    entries: rows.map(({ kind, digest, approved, area, needs }, index) => {
      const { content, more, elsewhere, ledElsewhere } = cut[index]!
      return { kind, id: content.id, title: titleOf(content), content, digest, approvedAt: approved.at, area, sources: sourcesIn(open, needs), needs: needsIn(open, needs), more, ...(elsewhere && { elsewhere }), ...(ledElsewhere && { ledElsewhere }), missing: missing[index]! }
    }),
  }
  return { counting: found, rows, open }
}

/** An entry that was approved and gives no answer now. */
export interface StoppedEntry extends CountingEntry {
  /** In sentences for people. Empty where they can be about something that this person may not see. */
  why: string
}
/**
 * What gives no answer now although it was approved, as far as this person sees it: its source changed (watch), somebody stopped it, or something that it names is one of these. `counting`: what counts
 * for them, as `countingEntries` has just given it. A caller says it where somebody asks for one of them, and never works it out in another way.
 */
export async function stoppedEntries(tx: OrgTx, viewer: Viewer, counting: readonly CountingEntry[], kinds: readonly CompanyMapKind[]): Promise<StoppedEntry[]> {
  const open = await openSources(tx, viewer)
  const rows = await readTexts(tx, open, { state: 'outdated' })
  if (rows.length === 0) return []
  const cut = await withoutClosedParts(tx, open, 'texts', rows)
  const stopped = new Map(rows.map(({ kind, digest, approved, area, needs, outdated }, index): [string, StoppedEntry] => {
    const { content, more } = cut[index]!
    return [nameOf({ kind, id: content.id }), { kind, id: content.id, title: titleOf(content), content, digest, approvedAt: approved.at, area, sources: sourcesIn(open, needs), more, missing: [], why: more ? '' : (outdated?.reason ?? '') }]
  }))
  // a number of a table, a thing of several tables, a number over that thing
  for (let isMore = true; isMore;) {
    isMore = false
    for (const entry of counting) {
      const because = stopped.has(nameOf(entry)) ? undefined : entry.missing.map((key) => stopped.get(nameOf(key))).find((one) => one !== undefined)
      if (because) { stopped.set(nameOf(entry), { ...entry, missing: [], why: because.why }); isMore = true }
    }
  }
  return [...stopped.values()].filter(({ kind }) => kinds.includes(kind))
}

/** The map as it counts now, or as it stood then. Null: nothing had counted yet. */
async function headAt(tx: OrgTx, moment: string | undefined): Promise<Awaited<ReturnType<typeof headThatCounts>> | null> {
  if (moment === undefined) return headThatCounts(tx)
  const then = await versionAt(tx, moment)
  return then && { version: then.version, versionAt: then.at, waits: false }
}

/** One that is outdated is no text of any day. */
const approvedTexts = async (...which: Parameters<typeof readTexts>): Promise<TextRow[]> => (await readTexts(...which)).filter(({ state }) => state === 'approved')

/** What each of these names and what does not count. `isAll`: these are all that count. */
async function missingIn(tx: OrgTx, open: OpenSources, at: { today?: string; version: number; stillCounts: boolean }, entries: ReadonlyArray<{ kind: CompanyMapKind; content: EntryContent }>, isAll: boolean): Promise<CompanyMapKey[][]> {
  const counted = asNodes(entries)
  const notHere = (keys: readonly CompanyMapKey[]) => [...new Map(keys.filter((key) => !counted.has(nameOf(key))).map((key) => [nameOf(key), key])).values()]
  const others = isAll ? [] : await approvedTexts(tx, open, { keys: notHere(entries.flatMap(({ kind, content }) => namesIn(kind, content))), ...at })
  for (const [name, node] of asNodes(others)) counted.set(name, node)
  // the columns of a thing are those of its objects
  const parts = entries.flatMap(({ kind, content }) => (kind === 'example' ? partsBehind(kind, content, counted).map(keyOfName) : []))
  for (const [name, node] of asNodes(isAll ? [] : await approvedTexts(tx, open, { keys: notHere(parts), ...at }))) counted.set(name, node)
  const named = entries.map(({ kind, content }) => notHere(namesIn(kind, content, counted)))
  // where the table of a query does not count, nobody knows its columns: a word of the query is a number when the map has one with this name
  const words = notHere(named.flatMap((keys, index) => (entries[index]!.kind === 'example' ? keys.filter(({ kind }) => kind === 'number') : [])))
  const numbers = new Set((await readEntries(tx, words)).map(({ entry }) => entry.content.id))
  // a table in a formula or a query is the thing of this name, when the map has one that does not count
  const isOfThings = (index: number): boolean => entries[index]!.kind === 'number' || entries[index]!.kind === 'example'
  const tables = named.flatMap((keys, index) => (isOfThings(index) ? keys.filter(({ kind }) => kind === 'object') : []))
  const inMap = new Set((await readEntries(tx, tables.flatMap(({ id }) => [{ kind: 'thing', id }, { kind: 'object', id }] as const))).map(({ entry: { kind, content } }) => nameOf({ kind, id: content.id })))
  return named.map((keys, index) => {
    const isExample = entries[index]!.kind === 'example'
    const meant = isOfThings(index) ? keys.map((key) => (key.kind === 'object' && inMap.has(`thing/${key.id}`) && !(isExample && inMap.has(nameOf(key))) ? { kind: 'thing' as const, id: key.id } : key)) : keys
    return isExample ? meant.filter(({ kind, id }) => kind !== 'number' || numbers.has(id)) : meant
  })
}

/** An entry for a copy of it in a project (CMP-5). */
export interface CopiedEntry extends CountingEntry {
  /** The moment of the version in which this text began to count: whoever holds a copy names it with this. */
  since: string
  /** Everybody who wrote it. None of them approves the copy. */
  writers: readonly string[]
  /** The same as `content`, with what it has from documents that this person may not open. To compare it with a copy, and never to show it. */
  whole: EntryContent
}
/** What counts for this person today, as `countingEntries` gives it, for a copy. `closed`: the documents that they may not open. */
export async function countingForCopies(tx: OrgTx, viewer: Viewer, asked: Asked): Promise<Omit<Counting, 'entries'> & { entries: CopiedEntry[]; closed: ReadonlySet<string> }> {
  const { counting: { version, entries }, rows, open } = await counting(tx, viewer, asked)
  const moments = await momentsOf(tx, rows.map(({ fromVersion }) => fromVersion))
  const whole = await withPapersIn(tx, open, rows)
  return { version, closed: open.closed, entries: entries.map((entry, index) => ({ ...entry, since: moments.get(rows[index]!.fromVersion)!, writers: rows[index]!.writers, whole: whole?.[index]!.content ?? entry.content })) }
}
/** The same texts without the parts that somebody may not see, but with the documents. Null: they may open every document. */
const withPapersIn = (tx: OrgTx, open: OpenSources, rows: readonly TextRow[]) => (open.closed.size === 0 ? Promise.resolve(null) : withoutClosedParts(tx, { ...open, closed: new Set() }, 'texts', rows))

/** The text that a copy was made from. */
export interface CopiedText extends CompanyMapKey {
  /** What it said, without parts in sources that this person may not ask. Null: it is not for them. It has what it says out of a document also for somebody who may not open it: to compare it with a copy, and never to show it. */
  whole: EntryContent | null
  more: boolean
  digest: string | null
  /** The last moment at which it counted, as a mark that this person may hear. Null: it counts still, or it is not for them. */
  last: CompanyMapVersionMark | null
  counts: boolean
}
/** The texts of these copies, by the names of their entries (`number/turnover`). One that this map never had from that moment on is not there: it is the copy of another map. */
export async function copiedTexts(tx: OrgTx, viewer: Viewer, copies: ReadonlyArray<CompanyMapKey & { at: string }>): Promise<Map<string, CopiedText>> {
  const open = await openSources(tx, viewer)
  const found = await textsFrom(tx, open, copies)
  const cut = await withoutClosedParts(tx, { ...open, closed: new Set() }, 'texts', found.flatMap(({ text }) => (text ? [text] : [])))
  const before = await momentsOf(tx, found.flatMap(({ until, text }) => (until !== null && text ? [until - 1] : [])))
  const marks = await marksAt(tx, open, [...before.values()])
  let place = 0
  return new Map(found.map(({ key, text, until }) => {
    const { content: whole = null, more = false } = text ? cut[place++]! : {}
    return [nameOf(key), { ...key, whole, more, digest: text?.digest ?? null, counts: until === null, last: text && until !== null ? (marks.get(before.get(until - 1)!) ?? null) : null }]
  }))
}

/** An entry as somebody sees it on a page of the map. `content` is without what they may not see. */
export interface SeenEntry extends CompanyMapKey {
  title: string
  content: EntryContent
  state: CompanyMapState
  /** An approved text of it is in use, whatever the state is. */
  counts: boolean
  area: string | null
  /** `database crm`, `document prices.pdf`: where it comes from, and every source that is asked for it, without those that this person may not ask. */
  sources: string[]
  revision: number
  more: boolean
  /** It counts, and somebody wants it out. */
  leaving: boolean
  /** Of what waits for a decision: how sure a machine is of it, what it counted, and why it is decided by itself (`keepsAlone`, or that this person wrote it). */
  proposal?: Proposal
  /** It counts, and a change waits beside it. */
  proposed: boolean
}
export interface Proposal {
  sure: number | null
  keys: { found: number; of: number } | null
  keeps: CompanyMapKeeps | null
}
/** Of several guesses, what was counted for the one that is the least sure. */
function proposalOf({ entry, removed }: MapRow): Proposal | undefined {
  if (entry.state === 'approved' || removed) return undefined
  const counted = (entry.open ?? []).flatMap(({ evidence }) => (evidence?.keys ? [evidence] : [])).sort((a, b) => (a.sure ?? 0) - (b.sure ?? 0))
  return { sure: sureOf(asEntry(entry)), keys: counted[0]?.keys ?? null, keeps: keepsAlone(asEntry(entry)) }
}

const ofRow = (row: MapRow) => ({ kind: row.entry.kind, content: row.entry.content, state: stateOf(row), counts: countsNow(row), area: row.area, sources: row.sources, revision: row.revision, leaving: row.leaving !== undefined && countsNow(row), proposal: proposalOf(row), proposed: row.proposed })
const ofText = ({ kind, content, state, area, sources, revision }: TextRow) => ({ kind, content, state, counts: state === 'approved', area, sources, revision, leaving: false, proposal: undefined, proposed: false })

/** The rows that somebody sees: as they are written now, or the texts that count. Entries that somebody took out only when they are asked for. */
export async function seenRows(tx: OrgTx, viewer: Viewer, open: OpenSources, keys: readonly CompanyMapKey[] | null): Promise<{ written: MapRow[]; texts: TextRow[] }> {
  const written = seesDrafts(viewer) ? await readEntries(tx, keys, open) : []
  if (written.length > 0 && open.all) return { written, texts: [] }
  const have = new Set(written.map(({ entry }) => nameOf({ kind: entry.kind, id: entry.content.id })))
  return { written, texts: (await readTexts(tx, open, { keys })).filter(({ kind, content }) => !have.has(nameOf({ kind, id: content.id }))) }
}

/** All entries that this person may see, without those that somebody took out: for a picture of the whole map. */
export async function seenEntries(tx: OrgTx, viewer: Viewer, keys: readonly CompanyMapKey[] | null = null): Promise<SeenEntry[]> {
  const open = await openSources(tx, viewer)
  const { written, texts } = await seenRows(tx, viewer, open, keys)
  const { userId } = viewer
  const waits = written.some(({ entry, writers }) => entry.state !== 'approved' && userId !== null && writers?.includes(userId))
  const people = waits ? await countPeople(tx) : null
  const there = written.filter(({ removed }) => !removed)
  const rows = there.map((row) => {
    const { proposal, ...one } = ofRow(row)
    return { ...one, proposal: proposal && people && isYours(row.writers, viewer, people) ? { ...proposal, keeps: 'yours' as const } : proposal }
  })
  // what only the whole map says against one, such as another entry with its name, keeps it from going with the others too, as its own page says (view.ts)
  const against = await warnedAmong(tx, open, rows.filter(({ proposal }) => proposal?.keeps === null), keys === null ? there.map(({ entry }) => entry) : null)
  const here = rows.map((row) => (row.proposal && against.has(nameOf({ kind: row.kind, id: row.content.id })) ? { ...row, proposal: { ...row.proposal, keeps: 'against' as const } } : row))
  const cut = [...(await withoutClosedParts(tx, open, 'entries', there.map(({ entry }) => entry))), ...(await withoutClosedParts(tx, open, 'texts', texts))]
  // of a thing that somebody sees in part they are not told how sure the rest of it is
  const of = ({ proposal }: { proposal?: Proposal | undefined }, { more }: { more: boolean }) => (proposal ? { proposal: more ? { sure: null, keys: null, keeps: proposal.keeps === 'yours' ? proposal.keeps : 'more' as const } : proposal } : {})
  return [...here, ...texts.map(ofText)].map(({ proposal, ...row }, index) => ({ ...row, ...cut[index]!, ...of({ proposal }, cut[index]!), id: row.content.id, title: titleOf(row.content), sources: row.sources.filter((name) => isOpenName(open, name)) })).sort((a, b) => (nameOf(a) < nameOf(b) ? -1 : 1))
}

/** One of them, or null: it is not there, or not for this person, which is the same for them. */
export const seenEntry = async (tx: OrgTx, viewer: Viewer, key: CompanyMapKey): Promise<SeenEntry | null> => (await seenEntries(tx, viewer, [key]))[0] ?? null

/** How many entries rest on each of these sources, as far as this person sees them in the lists of the map. `viewer` null: all there are. */
export async function entriesPerSource(tx: OrgTx, keys: readonly string[], viewer: Viewer | null): Promise<Map<string, number>> {
  const open = viewer ? await openSources(tx, viewer) : EVERYTHING
  const isWritten = viewer === null || seesDrafts(viewer)
  const rows = keys.length === 0 ? [] : await tx.named('company_map.per_source')<{ key: string; n: number }>`
    select substr(source, ${DATABASE.length + 1}) as key, count(*)::int as n
    from ${tableOf(tx, isWritten ? 'entries' : 'texts')} x, unnest(x.sources) source
    where x.org_id = ${tx.orgId} and ${isWritten ? tx.fragment`x.state <> 'removed'` : tx.fragment`x.to_version is null`} and ${isVisible(tx, open, isWritten ? 'entries' : 'texts', tx.fragment`x.needs`)}
      and source = any(${textList(tx, keys.map((key) => `${DATABASE}${key}`))})
    group by 1`
  return new Map(rows.map(({ key, n }) => [key, n]))
}

/** The entries that rest on one of these sources, whoever may see them: for a program that looks after a source. What it tells somebody it asks with `seenEntry`. */
export async function entriesOfSources(tx: OrgTx, keys: readonly string[]): Promise<CompanyMapKey[]> {
  if (keys.length === 0) return []
  const rows = await tx.named('company_map.of_sources')<CompanyMapKey>`
    select e.kind, e.entry_id as id from company_map_entries e where e.org_id = ${tx.orgId} and e.state <> 'removed' and e.sources && array(select 'database ' || jsonb_array_elements_text((${{ keys }}::jsonb)->'keys'))
    order by e.rank, e.title, e.kind, e.entry_id`
  return rows.map((row) => ({ ...row }))
}
