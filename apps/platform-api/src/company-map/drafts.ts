/**
 * What a program or an agent puts into the company map (CMP-1): what it found in a source, in a document or in a file. It is a draft until a person decides, whatever the file says. What a person
 * wrote or approved is never overwritten: another find waits beside it (`mergeDrafts` of `@nexgile/agent-ontology/entry`). Before that a person can ask what the drafts would change.
 *
 * Nobody puts in something about a source that they may not ask: such a find is counted and not taken, as one about a source that nobody has.
 */
import type { OrgTx } from '@nexgile/db'
import { addToEntry, compareDrafts, diffContents, entryKey, keyOf, mergeByName, mergeDrafts, originOf, type Added, type BusinessMap, type Compared, type EntryContent, type Find, type MapEntry, type RemovedEntry, type Standing } from '@nexgile/agent-ontology/entry'
import { idProblem, type Source } from '@nexgile/agent-spec/schema'
import { COMPANY_MAP_LIMITS as L, noBidiControls, type CompanyMapCompared, type CompanyMapDrafted, type CompanyMapKey } from '@nexgile/platform-client'
import { digestOf } from '../studio/ontology/store.ts'
import { changesJson } from '../studio/ontology/view.ts'
import { ApiError } from '../http/errors.ts'
import { isOpen, openSources, type OpenSources, type Viewer } from './access.ts'
import { asNodes, nameOf, namesIn, ownNeeds, tablesBehind } from './needs.ts'
import { withoutPapers } from './papers/hide.ts'
import { withoutClosedParts } from './parts.ts'
import { memberNamed } from './people.ts'
import { mapIsFull, record, takenOver, type Doer, type MapEnv } from './service.ts'
import { asEntry, beginWrite, endWrite, entriesNaming, fromEntry, insertDecisions, lockMap, readEntries, stateOf, writeEntries, type CompanyEntry, type MapRow, type NewRow } from './store.ts'

/** One entry as a program found it. Its kind can be one of those that go across sources. */
export type CompanyFind = Omit<Find, 'kind'> & { kind: CompanyEntry['kind']; area?: string | null }

export interface CompanyDrafts {
  /** The program that found them: `dbt`. */
  from: string
  finds: readonly CompanyFind[]
  /** Documents that are kept here: from the `ref` of a source to the file in Knowledge. The caller has asked whether the person may read them. */
  documents?: Readonly<Record<string, string>>
  /** Who is responsible for them and when they hold, said once by a person. It fills what a find does not say itself. */
  standing?: Standing
  /** Places in `finds`, when a person takes over only these. */
  only?: readonly number[]
  /**
   * Whoever could have chosen the words: the person who sends a file, or whose token does, also one of a service, which somebody made. They count as the writer and do not approve it. Null only
   * for an agent or a job of ours that reads a source by itself.
   */
  writer: string | null
  /** Places in `finds` of which a person said that they are an entry from another place: `number/turnover` (`Onto` of the package). */
  onto?: ReadonlyMap<number, string>
  /**
   * Places in `finds` whose content this person takes at once, where it would wait beside an entry. It is their draft then, and what counts stays until somebody approves it. With the digest of the
   * proposal when it came in before and waits there already, and null when it is new.
   */
  takes?: { at: ReadonlyMap<number, string | null>; userId: string }
  /** Each find is the entry of its own id, and says all of it: it came out of this map as a file (`mergeByName` of the package). Then `standing`, `only` and `onto` say nothing. */
  named?: boolean
  /** DRF-3: what documents say about entries that are there already, by their names (`number/turnover`). One that this person does not see whole is left as it is. */
  beside?: ReadonlyMap<string, Added>
}

/** What came in by hand has no `origin`, but it may name the same place as its source. */
const placeOf = ({ entry }: MapRow): Pick<RemovedEntry, 'origin'> => {
  const origin = entry.origin ?? originOf(asEntry(entry).kind, entry.content as { source?: Source | Source[] })
  return origin === null ? {} : { origin }
}
const removedOf = (row: MapRow): RemovedEntry => ({
  kind: asEntry(row.entry).kind, id: row.entry.content.id, title: row.entry.content.title, at: row.removed!.at, by: row.removed!.by, ...placeOf(row), ...(row.entry.lastFound !== undefined && { lastFound: row.entry.lastFound }),
  ...(row.removed!.foundAgain && { foundAgain: row.removed!.foundAgain }),
})
/** The entries that this person sees whole: nobody puts something into one that has parts which are not for them. */
async function theirs(tx: OrgTx, open: OpenSources, rows: readonly MapRow[]): Promise<ReadonlySet<MapRow>> {
  const seen = rows.filter((row) => isOpen(open, row.needs))
  const cut = await withoutClosedParts(tx, open, 'entries', seen.map(({ entry }) => entry))
  return new Set(seen.filter((_, index) => !cut[index]!.more))
}

/**
 * The map as this person knows it. Of an entry that they do not see only the id is taken, as of one that is out and was found nowhere: nobody puts anything into an entry that is not there for
 * them, and a find from the same place is a new one.
 */
const mapOf = (rows: readonly MapRow[], own: ReadonlySet<MapRow>): BusinessMap => ({
  entries: rows.filter((row) => !row.removed && own.has(row)).map(({ entry }) => asEntry(entry)),
  removed: rows.flatMap((row) => (!own.has(row) ? [{ kind: asEntry(row.entry).kind, id: row.entry.content.id, title: '', at: '', by: { kind: 'program' as const, name: '' } }] : row.removed ? [removedOf(row)] : [])),
})

/** The map as this person knows it, for a program that looks at it before it puts drafts in. Under the lock of the map, when nothing may come in between. */
export async function mapSeenBy(tx: OrgTx, viewer: Viewer): Promise<BusinessMap> {
  const rows = await readEntries(tx, null)
  return mapOf(rows, await theirs(tx, await openSources(tx, viewer), rows))
}

const sourcesOf = ({ source }: EntryContent): Source[] => (Array.isArray(source) ? source : source ? [source] : []).filter((one) => typeof one === 'object' && one !== null)
/** The documents that this entry names, with those that it knew before. */
function documentsOf(entry: MapEntry, before: MapRow | undefined, documents: CompanyDrafts['documents']): Pick<NewRow, 'documents'> {
  const known = { ...before?.documents }
  for (const { kind, ref } of [entry.content, ...(entry.proposals ?? []).map(({ content }) => content)].flatMap(sourcesOf)) if (kind === 'document' && documents && Object.hasOwn(documents, ref)) known[ref] = documents[ref]!
  return Object.keys(known).length > 0 ? { documents: known } : {}
}

/** Bytes of a find that is taken in: an entry holds 4 MB, and the map adds an owner, dates and an id to it. */
const FIND_BYTES = L.entryBytes - 64 * 1024

interface Readable {
  finds: Find[]
  /** For each of them, its place in the list that came in. */
  places: number[]
  notReadable: number
  noSuchSource: number
  /** What was left out, by its place, with the first entries that it names and that nobody has. */
  left: Map<number, { why: 'not_readable' | 'no_such_source' } | { why: 'names'; names: readonly string[] }>
}

/** The finds that can be an entry, and that this person may write. `rows`: the whole map, to know what the finds name. */
async function readable(finds: readonly CompanyFind[], open: OpenSources, rows: readonly MapRow[]): Promise<Readable> {
  const result: Readable = { finds: [], places: [], notReadable: 0, noSuchSource: 0, left: new Map() }
  const seen = asNodes(rows.filter(({ needs }) => isOpen(open, needs)).map(({ entry }) => entry))
  const wished = asNodes(finds.flatMap(({ kind, content }) => (typeof content.id === 'string' ? [{ kind, content: content as EntryContent }] : [])))
  const known = new Map([...seen, ...wished])
  const names = new Map<number, string[]>()
  for (const [place, find] of finds.entries()) {
    const { id, state: _state, approved: _approved, ...words } = find.content
    const content = { ...(id !== undefined && idProblem(id) === null && { id }), ...words }
    // one that is too large, or has a sign that turns text around, is left out and counted like them, so that the others come in
    const written = JSON.stringify(content)
    if (Buffer.byteLength(written) > FIND_BYTES || !noBidiControls(written) || !(await digestOf({ kind: find.kind as MapEntry['kind'], content: { ...content, id: 'x' } }))) { result.notReadable++; result.left.set(place, { why: 'not_readable' }); continue }
    const asked = { ...content, id: 'x' }
    // a thing is there for whoever may ask one of its sources, and nobody writes about one that they may not ask, as by hand (`onlyOpen`)
    if (!isOpen(open, ownNeeds(find.kind, asked, seen).flatMap((condition) => condition.split('|')))) { result.noSuchSource++; result.left.set(place, { why: 'no_such_source' }); continue }
    const named: CompanyMapKey[] = [...namesIn(find.kind, asked, known), ...(open.all ? [] : tablesBehind(find.kind, asked, known))]
    names.set(place, named.map(nameOf).filter((name) => !seen.has(name)))
    result.finds.push({ ...find, content } as Find)
    result.places.push(place)
  }
  // one that names something that is not in the map for this person, and not among what comes in with it, is left out too. Then others can name that one
  for (let before = -1; before !== result.finds.length;) {
    before = result.finds.length
    const coming = new Set(result.places.flatMap((place) => { const { kind, content } = finds[place]!; return typeof content.id === 'string' ? [nameOf({ kind, id: content.id })] : [] }))
    const stays = result.places.map((place) => {
      const missing = names.get(place)!.filter((name) => !coming.has(name))
      if (missing.length > 0) result.left.set(place, { why: 'names', names: missing })
      return missing.length === 0
    })
    result.finds = result.finds.filter((_, index) => stays[index])
    result.places = result.places.filter((_, index) => stays[index])
    result.noSuchSource += before - result.finds.length
  }
  return result
}

/** The whole map, and what somebody puts in, as they may see and write it. */
export interface ReadDrafts {
  open: OpenSources
  rows: readonly MapRow[]
  /** The entries that this person sees whole. */
  own: ReadonlySet<MapRow>
  map: BusinessMap
  taken: Readable
}
export async function readDrafts(tx: OrgTx, viewer: Viewer, finds: readonly CompanyFind[]): Promise<ReadDrafts> {
  return draftsIn(await readWhole(tx, viewer), finds)
}
/** The whole map for somebody, and what they put in when they have looked at it first. */
export interface WholeMap extends Pick<ReadDrafts, 'rows' | 'own'> { open: OpenSources }
export async function readWhole(tx: OrgTx, viewer: Viewer): Promise<WholeMap> {
  const open = await openSources(tx, viewer)
  const rows = await readEntries(tx, null)
  return { open, rows, own: await theirs(tx, open, rows) }
}
export const draftsIn = async ({ open, rows, own }: WholeMap, finds: readonly CompanyFind[]): Promise<ReadDrafts> => ({ open, rows, own, map: mapOf(rows, own), taken: await readable(finds, open, rows) })
/** From places in the list that came in to places among those that can be an entry. */
const among = <T>({ places }: Readable, given: ReadonlyMap<number, T>): Map<number, T> => new Map(places.flatMap((place, index) => (given.has(place) ? [[index, given.get(place)!] as const] : [])))

/** What the map would do with each of them, by its place in the list that came in. */
export async function comparedBy(env: MapEnv, { map, taken }: ReadDrafts, from: string, onto: ReadonlyMap<number, string> = new Map()): Promise<Map<number, Compared>> {
  const compared = await compareDrafts(map, taken.finds, { kind: 'program', name: from }, new Date(env.now()).toISOString(), among(taken, onto))
  return new Map(compared.flatMap((one, index) => (one ? [[taken.places[index]!, { ...one, with: one.with.map((other) => taken.places[other]!) }] as const] : [])))
}
/** The same for a page. */
export function comparedJson({ rows, open }: Pick<ReadDrafts, 'rows' | 'open'>, finds: readonly CompanyFind[], compared: ReadonlyMap<number, Compared>): CompanyMapCompared['entries'] {
  const byKey = new Map(rows.map((row) => [keyOf(asEntry(row.entry)), row]))
  return [...compared].map(([at, { becomes, id, before, content: next, with: brings }]) => {
    const { kind, content } = finds[at]!
    const row = byKey.get(entryKey(asEntry({ kind } as CompanyEntry).kind, id))
    // where it was found is no part of what the entry says
    const changes = before && becomes !== 'unchanged' ? diffContents(withoutPapers(before.content, open.closed), withoutPapers(next, open.closed)).filter(({ path }) => path[0] !== 'source') : []
    return { kind, id, at, title: before?.content.title || content.title, becomes, state: becomes === 'added' ? null : stateOf(row!), changes: changesJson(changes), brings }
  })
}

/** What `putDrafts` would do with each of them. Nothing changes. */
export async function compareWith(env: MapEnv, tx: OrgTx, viewer: Viewer, { from, finds }: Pick<CompanyDrafts, 'from' | 'finds'>): Promise<CompanyMapCompared> {
  const read = await readDrafts(tx, viewer, finds)
  return { entries: comparedJson(read, finds, await comparedBy(env, read, from)) }
}

/** `person:` and the id of somebody who is here, or a role, for what a person says once for all drafts. */
export async function responsible(tx: OrgTx, owner: string | undefined): Promise<string | undefined> {
  if (owner === undefined || !owner.startsWith('person:')) return owner
  const person = await memberNamed(tx, owner)
  if (!person) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.owner', message: 'Nobody in this organisation is called that.' }] })
  return `person:${person.id}`
}

export const putDrafts = async (env: MapEnv, tx: OrgTx, act: Doer, viewer: Viewer, drafts: CompanyDrafts): Promise<CompanyMapDrafted> => (await putFinds(env, tx, act, viewer, drafts)).drafted

/** `read`: what `readDrafts` gave after the map was locked. `placed`: for each place in `finds`, the entry that it belongs to now (`number/turnover`), or null. */
export async function putFinds(env: MapEnv, tx: OrgTx, act: Doer, viewer: Viewer, drafts: CompanyDrafts, read?: ReadDrafts): Promise<{ drafted: CompanyMapDrafted; placed: (string | null)[]; /** What is new in the map, or waits beside what was there. */ news: ReadonlySet<string> }> {
  const { from, finds, documents, standing, only, writer, onto = new Map(), takes, named = false, beside = new Map() } = drafts
  const head = await lockMap(tx)
  const owner = await responsible(tx, standing?.owner)
  const { rows, own, map: there, taken } = read ?? (await readDrafts(tx, viewer, finds))
  // what was found before and turned down is no news when a program finds it again. A person who says now that it is right says something new
  const again = new Set([...(takes?.at ?? [])].flatMap(([place, waits]) => (waits === null && onto.has(place) ? [onto.get(place)!] : [])))
  const before = again.size === 0 ? there : { ...there, entries: there.entries.map((entry) => { const { lastFound: _lastFound, ...rest } = entry; return again.has(keyOf(entry)) ? rest : entry }) }
  const write = beginWrite(head, env.now())
  const at = write.at.toISOString()
  const chosen = only && new Set(only)
  const { map, report } = named ? await mergeByName(before, taken.finds, { kind: 'program', name: from }, at) : await mergeDrafts(
    before, taken.finds, { kind: 'program', name: from }, at, { ...standing, ...(owner !== undefined && { owner }) }, chosen && new Set(taken.places.flatMap((place, index) => (chosen.has(place) ? [index] : []))), among(taken, onto),
  )
  // finds for entries that are there already need no room: a map that is full is checked and kept up to date as before
  if (report.added.length > 0 && rows.filter((row) => !row.removed).length + report.added.length > L.entries) throw mapIsFull()

  const known = new Map(rows.map((row) => [keyOf(asEntry(row.entry)), row]))
  const areas = new Map(taken.finds.flatMap(({ content }, index) => { const key = report.placed[index]; const area = finds[taken.places[index]!]!.area; return key && area !== undefined && content ? [[key, area] as const] : [] }))
  const written: NewRow[] = []
  // a person who compared the two says at once that the other one is right
  const taking = new Map(taken.places.flatMap((place, index) => { const waits = takes?.at.get(place); return waits === undefined ? [] : [[report.placed[index]!, waits] as const] }))
  const decided: Array<{ key: CompanyMapKey; before: MapRow; digestAfter: string }> = []
  for (const found of map.entries) {
    const row = known.get(keyOf(found))
    const said = beside.get(keyOf(found))
    const { entry: merged, how } = said ? await addToEntry(found, said, { kind: 'program', name: from }, at) : { entry: found, how: 'unchanged' as const }
    if (how !== 'unchanged' && !report.added.includes(keyOf(found))) report[how].push(keyOf(found))
    let entry = merged
    if (row && taking.has(keyOf(merged))) {
      const waited = new Set(row.entry.proposals?.map(({ digest }) => digest))
      const waits = taking.get(keyOf(merged)) ?? null
      const proposal = merged.proposals?.find(({ digest }) => (waits === null ? !waited.has(digest) : digest === waits))
      entry = (proposal && takenOver(merged, proposal.digest, { kind: 'person', id: `person:${takes!.userId}`, roles: [] }, at)) ?? merged
      const digestAfter = (await digestOf(entry))!
      if (digestAfter !== row.digest) decided.push({ key: { kind: row.entry.kind, id: row.entry.content.id }, before: row, digestAfter })
    }
    const read = documentsOf(entry, row, documents)
    // the same find again changes nothing, so nobody who has this entry open is told that it changed
    if (row && (asEntry(row.entry) === entry || JSON.stringify(row.entry) === JSON.stringify(entry)) && Bun.deepEquals(read.documents ?? {}, row.documents ?? {})) continue
    const isNews = (await digestOf(entry)) !== row?.digest
    // whoever takes the words of somebody else as their draft is a writer beside them, as with every proposal
    const by = [writer, ...(taking.has(keyOf(merged)) ? [takes!.userId] : [])].filter((one) => one !== null)
    const before = new Set(row?.entry.proposals?.map(({ digest }) => digest))
    const put = (entry.proposals ?? []).filter(({ digest }) => !before.has(digest))
    written.push({
      entry: fromEntry(entry), area: (named && row ? row.area : row?.area ?? areas.get(keyOf(entry))) ?? null, ...read, ...(row?.approvers && { approvers: row.approvers }),
      // who had put something in before stays, because the owner and the days that they said can stay in it
      ...(row?.writers || (isNews && by.length > 0) ? { writers: [...(row?.writers ?? []), ...(isNews ? by : [])] } : {}),
      ...(row?.putBy || (put.length > 0 && writer) ? { putBy: { ...row?.putBy, ...(writer && Object.fromEntries(put.map(({ digest }) => [digest, writer]))) } } : {}),
      ...(row?.leaving && { leaving: row.leaving }), ...(row?.inCode && { inCode: row.inCode }),
      ...(isNews && { restart: true as const }),
    })
  }
  for (const gone of map.removed) {
    const row = known.get(entryKey(gone.kind, gone.id))!
    if (!own.has(row)) continue
    if (gone.foundAgain === row.removed?.foundAgain && gone.lastFound === row.entry.lastFound) continue
    const { revision: _revision, digest: _digest, countsFrom: _countsFrom, needs: _needs, sources: _sources, proposed: _proposed, updatedAt: _updatedAt, ...rest } = row
    written.push({ ...rest, entry: { ...row.entry, ...(gone.lastFound !== undefined && { lastFound: gone.lastFound }) }, removed: { ...row.removed!, ...(gone.foundAgain && { foundAgain: gone.foundAgain }) } })
  }
  if (written.length > 0) {
    await writeEntries(tx, write, written)
    await insertDecisions(tx, write, decided.map(({ key, before: row, digestAfter }) => ({ key, decision: 'take' as const, digest: row.digest, digestAfter, revision: row.revision, personId: takes!.userId, note: '' })), null, new Map(decided.map(({ key, before: row }) => [nameOf(key), row.needs])))
    await endWrite(tx, write, { by: writer, decision: 'drafts', entries: written.length, note: '' })
  }

  const { added, updated, proposed, unchanged, stayRemoved, withoutSource } = report
  const counts = { added: added.length, updated: updated.length, proposed: proposed.length, unchanged: unchanged.length, stayRemoved: stayRemoved.length }
  await record(env, tx, act, 'company_map.drafts_put', { from, ...counts })
  for (const { key, before: row, digestAfter } of decided) await record(env, tx, act, 'company_map.entry_changed', { entry: nameOf(key), digest: row.digest, digestAfter, version: null })
  // only what came in now: whoever brings a model in is not asked about two entries that somebody else has put there
  const came = new Set(report.placed)
  const sameNames = report.sameNames.filter(({ kind, ids }) => ids.some((id) => came.has(entryKey(kind, id)))).slice(0, 50).map(({ kind, name, ids }) => ({ kind: kind as CompanyMapKey['kind'], name, ids: ids.slice(0, 20) }))
  const placed = finds.map((): string | null => null)
  for (const [index, place] of taken.places.entries()) placed[place] = report.placed[index]!
  return { drafted: { ...counts, withoutSource, notReadable: taken.notReadable, noSuchSource: taken.noSuchSource, sameNames }, placed, news: new Set([...added, ...updated, ...proposed]) }
}

/**
 * A program takes drafts of its own back, because it knows now that another entry says the same. Only what nobody has looked after: what a person wrote, changed, gave away, approved or decided on stays,
 * and so does what another entry names. Gives the keys of those that went.
 */
export async function takeBack(env: MapEnv, tx: OrgTx, act: Doer, viewer: Viewer, { from, keys, note }: { from: string; keys: readonly CompanyMapKey[]; note: string }): Promise<string[]> {
  if (keys.length === 0) return []
  const head = await lockMap(tx)
  const names = keys.map(nameOf)
  const decided = new Set((await tx.named('company_map.decided_ever')<{ kind: string; id: string }>`
    select distinct d.kind, d.entry_id as id from company_map_decisions d join jsonb_to_recordset((${{ values: keys.map(({ kind, id }) => ({ kind, id })) }}::jsonb)->'values') as k(kind text, id text) on d.kind = k.kind and d.entry_id = k.id
    where d.org_id = ${tx.orgId}`).map(({ kind, id }) => `${kind}/${id}`))
  const named = new Set((await entriesNaming(tx, viewer, await openSources(tx, viewer), names)).flatMap(({ names: some }) => some))
  const rows = (await readEntries(tx, keys)).filter((row) => {
    const key = keyOf(asEntry(row.entry))
    const { state, writtenBy, inUse, proposals } = row.entry
    return !row.removed && state === 'draft' && inUse === undefined && writtenBy.kind === 'program' && writtenBy.name === from && !row.writers?.length && !proposals?.length && !decided.has(key) && !named.has(key)
  })
  if (rows.length === 0) return []
  const write = beginWrite(head, env.now())
  await writeEntries(tx, write, rows.map((row): NewRow => {
    const { revision: _revision, digest: _digest, countsFrom: _countsFrom, needs: _needs, sources: _sources, proposed: _proposed, updatedAt: _updatedAt, ...rest } = row
    return { ...rest, removed: { at: write.at.toISOString(), by: { kind: 'program', name: from } }, restart: true }
  }))
  const keyOfRow = ({ entry }: MapRow): CompanyMapKey => ({ kind: entry.kind, id: entry.content.id })
  await insertDecisions(tx, write, rows.map((row) => ({ key: keyOfRow(row), decision: 'take_out' as const, digest: row.digest, digestAfter: null, revision: row.revision, personId: null, note })), null, new Map(rows.map((row) => [nameOf(keyOfRow(row)), row.needs])))
  await endWrite(tx, write, { by: null, decision: 'take_out', entries: rows.length, note })
  for (const row of rows) await record(env, tx, act, 'company_map.entry_taken_out', { entry: nameOf(keyOfRow(row)), digest: row.digest, digestAfter: null, version: null })
  return rows.map((row) => nameOf(keyOfRow(row)))
}
