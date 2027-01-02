/**
 * What changed in the sources, and what it hits, as one person may see it (CMP-8): the sources that they may ask, and the entries that they may see. Several entries that need the same column are
 * one change. Read from what the last look kept; nobody is asked here.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import { type Fit, MOST_FITS, type SourceChange, tablesFor } from '@nexgile/agent-ontology/evidence'
import { COMPANY_MAP_CHANGE_LIMITS as L, COMPANY_MAP_KINDS, COMPANY_MAP_USE_PARTS, type CompanyMapChangeAnswer, type CompanyMapKey, type CompanyMapSourceChange, type CompanyMapSourceChanges, type CompanyMapUsePart } from '@nexgile/platform-client'
import { memberAllows } from '../../authz/policy.ts'
import { readyToRead } from '../../data-connections/statement/reads.ts'
import { connectionById } from '../../data-connections/store.ts'
import { askerOf, mayApprove, mayWrite, type OpenSources, openSources, type Viewer } from '../access.ts'
import { entriesOfSources } from '../counting.ts'
import { closedFor } from '../matches/lists.ts'
import { isGroup, nameOf } from '../needs.ts'
import { withoutClosedParts } from '../parts.ts'
import { tablesOf } from '../sources/contents.ts'
import { pageOfSources, sourceByKey, type SourceRow } from '../sources/store.ts'
import { namingThese, readEntries, readTexts, titleOf, type TextRow } from '../store.ts'
import { usesOf } from '../versions/store.ts'
import { seenPlaces } from '../versions/uses.ts'
import type { WatchEnv } from './env.ts'
import { placeKey } from './judge.ts'
import { engineOf, isStoppedByHand, keysOfSource, wayToLookAt } from './look.ts'
import { needsOfEntries } from './needs.ts'
import { withQuery } from './query.ts'
import { type FoundName, type KnownTable, readLooks, type Watched, watchedOf, type WatchState } from './store.ts'

const DAY = 86_400_000
export const shortDigest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('base64url').slice(0, 22)
/** What is the same change for several entries. One whose source is as it was again is another one. */
const idOf = ({ code, table, column, was, is, place, partners, isLeft }: SourceChange, state: WatchState, key: CompanyMapKey): string =>
  // how many keys find a partner depends on the rule of an entry, so two entries never share such a change
  shortDigest([code, table.schema, table.name, column, is, state === 'back', ...(isLeft ? ['left'] : []), ...(partners ? [nameOf(key), place] : []), ...(code === 'word' ? [was] : [])])

/** What could be the new one. `because`: the agent found it, and why. */
type FoundFit = Fit & { because?: FoundName['because'] }
/** A change with the entries that it hits. */
export interface ChangeGroup {
  id: string
  change: Omit<SourceChange, 'fits'> & { fits: FoundFit[] }
  state: WatchState
  until: Date | null
  foundAt: Date
  rows: Watched[]
}
/** An entry that somebody sees, with the text that counted. `isCut`: a part of it is not for them, so they cannot answer for it. */
export interface Hit { text: TextRow; isCut: boolean }
export interface SeenSource {
  source: SourceRow
  groups: ChangeGroup[]
  view: CompanyMapSourceChanges
}
export interface SeenChanges {
  sources: SeenSource[]
  hits: Map<string, Hit>
}

export const WORST: readonly WatchState[] = ['stopped', 'asked', 'waiting', 'back']
function groupsOf(rows: readonly Watched[]): ChangeGroup[] {
  const groups = new Map<string, ChangeGroup>()
  for (const row of rows) {
    const { state, until, foundAt, changes } = row.finding!
    for (const one of changes) {
      const id = idOf(one, state, row.key)
      const change = withFound(one, row.found)
      const known = groups.get(id)
      if (!known) groups.set(id, { id, change, state, until, foundAt, rows: [row] })
      else {
        known.rows.push(row)
        if (WORST.indexOf(state) < WORST.indexOf(known.state)) Object.assign(known, { state, until })
        if (foundAt < known.foundAt) known.foundAt = foundAt
        // one that was never looked at before its table went has no guess
        if (change.fits.length > known.change.fits.length) known.change = change
      }
    }
  }
  return [...groups.values()].sort((a, b) => WORST.indexOf(a.state) - WORST.indexOf(b.state) || inOrder.compare(placeOfChange(a.change), placeOfChange(b.change)))
}
/** What the agent found stands first. Where nothing else fits, it is as good a guess as that of a program, and a person decides in the same way. */
function withFound(change: SourceChange, found: readonly FoundName[]): ChangeGroup['change'] {
  const one = change.code === 'gone' ? found.find(({ from }) => from.column === change.column && placeKey(from.table) === placeKey(change.table)) : undefined
  if (!one) return change
  const others = change.fits.filter(({ table, column }) => column !== one.fit.column || placeKey(table) !== placeKey(one.fit.table))
  return { ...change, fits: [{ ...one.fit, because: one.because }, ...others].slice(0, MOST_FITS), isLikely: others.length === 0 }
}
/** F2 before F10, as people count. */
const inOrder = new Intl.Collator('en', { numeric: true })
const placeOfChange = ({ code, table, column, was }: SourceChange): string => `${placeKey(table)}\0${column ?? ''}${code === 'word' ? `\0${was}` : ''}`

/** A read with a query that a person wrote. No press of a button writes another name into it. */
const isByHand = ({ call }: EntryContent): boolean => isGroup(call) && typeof call.query === 'string'

/** What somebody can say to a change. While a second look is waited for nothing was decided yet, but who knows the new name can say it. */
const answersTo = ({ change, state }: ChangeGroup, isAllByHand: boolean): CompanyMapChangeAnswer[] => (state === 'back' ? ['again'] : [...(change.fits.length > 0 && !isAllByHand ? ['same' as const] : []), ...(change.code === 'gone' ? [] : ['right' as const])])

/** What is gone and has no name yet that a program is sure of, and that the agent was not asked about. Of a text that a person wrote by hand nobody changes a name. */
export const isForAgent = ({ change, state, rows }: ChangeGroup, hits: SeenChanges['hits']): boolean =>
  change.code === 'gone' && state !== 'back' && !change.isForbidden && !change.isLikely && !change.fits.some(({ because }) => because !== undefined) && rows.some(({ key }) => { const hit = hits.get(nameOf(key)); return hit !== undefined && !hit.isCut && !isByHand(hit.text.content) })

/** Of rows with something that was found: those whose entry this person sees and that wait for a word, with what each of them hits. */
export async function seenRows(tx: OrgTx, viewer: Viewer, open: OpenSources, found: readonly Watched[]): Promise<{ hits: Map<string, Hit>; rows: Watched[]; hitBy(rows: readonly Watched[]): CompanyMapSourceChange['hits'] }> {
  const hits = await hitsOf(tx, open, found)
  // an entry that is still stopped because of something else does not count again by a press here
  const stopped = new Set((await stoppedRows(tx, found)).map(({ key }) => nameOf(key)))
  const isOpen = ({ key, finding }: Watched): boolean => {
    const hit = hits.get(nameOf(key))
    // approved or stopped by hand since the last look
    if (!hit || isStoppedByHand(hit.text) || (hit.text.state === 'approved' && (finding!.state === 'stopped' || finding!.state === 'back'))) return false
    return finding!.state !== 'back' || !stopped.has(nameOf(key))
  }
  const naming = Map.groupBy(await namingThese(tx, open, [...hits.keys()]), ({ name }) => name)
  const othersOf = (names: readonly string[]): string[] => { const own = new Set(names); return [...new Set(names.flatMap((name) => (naming.get(name) ?? []).flatMap(({ by }) => (own.has(by) ? [] : [by]))))] }
  const usesOfThese = await usesSeen(tx, viewer, [...new Set([...naming.values()].flat().flatMap(({ name, by }) => [name, by])).union(new Set(hits.keys()))])
  return {
    hits, rows: found.filter(isOpen),
    hitBy(rows) {
      // the tables first: they are what a person knows of the source
      const names = [...new Set(rows.map(({ key }) => nameOf(key)))].sort((a, b) => Number(b.startsWith('object/')) - Number(a.startsWith('object/')) || (a < b ? -1 : 1))
      const others = othersOf(names)
      return {
        total: names.length, entries: names.slice(0, L.hits).map((name) => { const { kind, content } = hits.get(name)!.text; return { kind, id: content.id, title: titleOf(content) } }),
        others: others.length, byHand: names.filter((name) => isByHand(hits.get(name)!.text.content)).length,
        kinds: COMPANY_MAP_KINDS.flatMap((kind) => { const count = [...names, ...others].filter((name) => name.startsWith(`${kind}/`)).length; return count > 0 ? [{ kind, count }] : [] }),
        uses: usesOfThese([...names, ...others]),
      }
    },
  }
}

/** `of`: only this source, by one of its keys; it is there also when nothing changed. */
export async function seenChanges(env: Pick<WatchEnv, 'isDataOn' | 'now'>, tx: OrgTx, viewer: Viewer, of?: string): Promise<SeenChanges> {
  const asker = askerOf(viewer)
  const nothing: SeenChanges = { sources: [], hits: new Map() }
  if (!asker.manages && !memberAllows(viewer.standing, 'data.ask')) return nothing
  const open = await openSources(tx, viewer)
  const all = (await pageOfSources(tx, asker, { limit: L.sources })).filter((source) => of === undefined || keysOfSource(source).includes(of))
  const looks = await readLooks(tx, new Date(env.now() - L.newDays * DAY))
  const looked = all.filter(({ id }) => looks.has(id))
  if (looked.length === 0) return nothing
  const { hits, rows: seen, hitBy } = await seenRows(tx, viewer, open, await watchedOf(tx, looked.flatMap(keysOfSource), { isFound: true }))
  const rows = Map.groupBy(seen, ({ source }) => source)
  const sources: SeenSource[] = []
  for (const source of looked) {
    const keys = keysOfSource(source)
    const look = looks.get(source.id)!
    const groups = groupsOf(keys.flatMap((key) => rows.get(key) ?? []))
    const newTables = await newTablesOf(env, tx, viewer, source, look.newTables)
    if (groups.length === 0 && newTables.length === 0 && of === undefined) continue
    const shown = asker.manages ? groups : await withoutClosedFits(env, tx, viewer, source, groups)
    const partners = await partnersSeen(tx, viewer, shown.slice(0, L.changes))
    sources.push({
      source, groups: shown,
      view: {
        source: source.key, name: source.name, foundAt: groups.length === 0 ? null : new Date(Math.min(...groups.map(({ foundAt }) => foundAt.getTime()))).toISOString(), readAt: look.readAt.toISOString(), isBeingRead: await isBeingRead(env, tx, source.id, look.wayId),
        changes: shown.slice(0, L.changes).map((group) => {
          const ofGroup = hitBy(group.rows)
          const { change: { code, table, column, was, is, fits, isLikely, isForbidden, isLeft }, id, state, until } = group
          return {
            id, code: code as CompanyMapSourceChange['code'], table, column, was, is, fits: fits.map(({ because, ...fit }) => ({ ...fit, because: because ?? null })), isLikely, isForbidden: isForbidden === true, isLeft: isLeft === true, partners: partners.get(id) ?? null, state, until: until?.toISOString() ?? null,
            hits: ofGroup,
            answers: mayAnswer(viewer) ? answersTo(group, ofGroup.byHand === ofGroup.total) : [], isForAgent: mayLook(viewer) && isForAgent(group, hits),
          }
        }),
        total: shown.length, newTables: { total: newTables.length, tables: newTables.slice(0, L.tables) },
        mark: shortDigest(shown.map(({ id, change: { fits, partners: share }, state, rows: of_ }) => [id, state, fits, share?.is, of_.map(({ key, digest, source: at }) => [nameOf(key), digest, at]).sort()])),
      },
    })
  }
  return { sources, hits }
}

/** Which share of the keys finds a partner, for whoever may ask both sources and gets every row there: the number is about all of them. */
async function partnersSeen(tx: OrgTx, { userId, standing }: Viewer, groups: readonly ChangeGroup[]): Promise<Map<string, NonNullable<CompanyMapSourceChange['partners']>>> {
  const seen = new Map<string, NonNullable<CompanyMapSourceChange['partners']>>()
  if (userId === null || !memberAllows(standing, 'data.ask')) return seen
  const reader = { orgId: tx.orgId, userId, manages: memberAllows(standing, 'data.manage') }
  for (const { id, change: { partners } } of groups) {
    if (!partners) continue
    const { from, to, was, is, keys } = partners
    const other = await sourceByKey(tx, to.source, reader)
    if (!other) continue
    const closed = [await closedFor(tx, reader, { ...from, table: null }), await closedFor(tx, reader, { connectionId: to.connectionId, table: null })]
    if (closed.every((why) => why === null)) seen.set(id, { source: other.key, name: other.name, is, was, keys })
  }
  return seen
}

/** In how many places of each part these entries are used, as far as this person sees the places. To a program without a person nothing is said of them. */
async function usesSeen(tx: OrgTx, viewer: Viewer, names: readonly string[]): Promise<(names: readonly string[]) => Array<{ part: CompanyMapUsePart; count: number }>> {
  const { userId } = viewer
  if (userId === null || names.length === 0) return () => []
  const seen = [...(await seenPlaces(tx, { ...viewer, userId }, await usesOf(tx, names))).keys()].map(({ part, entries }) => ({ part, names: entries.map(nameOf) }))
  return (own) => {
    const wanted = new Set(own)
    const counts = Map.groupBy(seen.filter((use) => use.names.some((name) => wanted.has(name))), ({ part }) => part)
    return COMPANY_MAP_USE_PARTS.flatMap((part) => (counts.has(part) ? [{ part, count: counts.get(part)!.length }] : []))
  }
}

async function hitsOf(tx: OrgTx, open: OpenSources, rows: readonly Watched[]): Promise<Map<string, Hit>> {
  if (rows.length === 0) return new Map()
  const texts = await readTexts(tx, open, { keys: [...new Map(rows.map(({ key }) => [nameOf(key), key])).values()] })
  const cut = await withoutClosedParts(tx, open, 'texts', texts)
  return new Map(texts.map((text, index) => [nameOf({ kind: text.kind, id: text.content.id }), { text, isCut: cut[index]!.more }]))
}

/** Of the entries with these rows: every row, of any source, because of which they give no answer. */
async function stoppedRows(tx: OrgTx, rows: readonly Watched[]): Promise<Watched[]> {
  const names = new Set(rows.map(({ key }) => nameOf(key)))
  return names.size === 0 ? [] : (await watchedOf(tx, null, { isFound: true })).filter(({ key, finding }) => names.has(nameOf(key)) && finding!.state === 'stopped')
}

/** Who does not look after the databases hears no name of a table that Cowork keeps to itself, also not as what could be the new one. */
async function withoutClosedFits(env: Pick<WatchEnv, 'isDataOn' | 'now'>, tx: OrgTx, viewer: Viewer, source: SourceRow, groups: readonly ChangeGroup[]): Promise<ChangeGroup[]> {
  const tables = new Map(groups.flatMap(({ change: { fits } }) => fits.map(({ table }) => [placeKey(table), table])))
  if (tables.size === 0) return [...groups]
  const open = new Set((await tablesOf(env, tx, source.key, askerOf(viewer), [...tables.values()]))?.tables.map(placeKey))
  const isOpen = ({ table }: Fit): boolean => open.has(placeKey(table))
  return groups.map((group) => (group.change.fits.every(isOpen) ? group : { ...group, change: { ...group.change, fits: group.change.fits.filter(isOpen), isLikely: false } }))
}

/** The others name a table through an object. */
const NAMES_TABLES: ReadonlySet<CompanyMapKey['kind']> = new Set(['object', 'read', 'action', 'rule'])
/** Tables that came since, that this person may ask, and that no entry names, also no draft. */
async function newTablesOf(env: Pick<WatchEnv, 'isDataOn' | 'now'>, tx: OrgTx, viewer: Viewer, source: SourceRow, known: readonly KnownTable[]): Promise<Array<{ schema: string; name: string }>> {
  if (known.length === 0) return []
  const keys = keysOfSource(source)
  const names = known.map(([schema, name]) => ({ schema, name }))
  const open = askerOf(viewer).manages ? names : names.filter(((seen) => (one) => seen.has(placeKey(one)))(new Set((await tablesOf(env, tx, source.key, askerOf(viewer), names))?.tables.map(placeKey))))
  const entries = (await readEntries(tx, (await entriesOfSources(tx, keys)).filter(({ kind }) => NAMES_TABLES.has(kind)))).map(({ entry: { kind, content } }) => ({ kind, content }))
  await readyToRead()
  const list = { engine: engineOf(source.system), tables: open.map((one) => ({ ...one, kind: 'table' as const, columns: [] })) }
  const used = new Set(needsOfEntries(entries, keys).needs.flatMap(({ need, statement }) => tablesFor(withQuery(need, statement, null, list), list)).map(placeKey))
  return open.filter((one) => !used.has(placeKey(one)))
}

async function isBeingRead(env: Pick<WatchEnv, 'isDataOn' | 'now'>, tx: OrgTx, sourceId: string, wayId: string): Promise<boolean> {
  const way = await wayToLookAt(env, tx, sourceId, { wayId })
  if (!way) return false
  if (way.kind === 'cowork') return ((await connectionById(tx, way.connectionId!))?.checkUntil?.getTime() ?? 0) > env.now()
  const [row] = await tx.named('company_map.is_wanted')<{ isWanted: boolean }>`
    select wanted_at is not null as "isWanted" from studio_runtime_sources where org_id = ${tx.orgId} and runtime_id = ${way.runtimeId} and area = ${way.area} and name = ${way.connection}`
  return row?.isWanted ?? false
}

export const mayLook = (viewer: Viewer): boolean => viewer.isPerson && mayWrite(viewer)
export const mayAnswer = (viewer: Viewer): boolean => viewer.isPerson && mayApprove(viewer)
