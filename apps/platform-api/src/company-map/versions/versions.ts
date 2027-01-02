/**
 * The versions of the company map as somebody reads them (CMP-7, docs/cloud/company-map-versions.md): the list, what is different between two of them in the words of the entries, and an entry
 * as it counted then. What changed about something that is not for them is not said, not counted, and makes no version in their list.
 */
import type { OrgTx } from '@nexgile/db'
import { altersAnswers, contentTextOrNull, diffContents, type EntryContent } from '@nexgile/agent-ontology/entry'
import {
  COMPANY_MAP_VERSION_LIMITS as L, COMPANY_MAP_VERSION_MADE, type CompanyMapEntry, type CompanyMapKey, type CompanyMapVersion, type CompanyMapVersionChange, type CompanyMapVersionChanges, type CompanyMapVersions,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { person } from '../../studio/projects/store.ts'
import { changesJson, closedDocuments, withoutQuotes } from '../../studio/ontology/view.ts'
import { openSources, type OpenSources, type Viewer } from '../access.ts'
import { keyOfName, nameOf } from '../needs.ts'
import { withoutClosedParts } from '../parts.ts'
import { lookingFor, type MapEnv } from '../service.ts'
import { headThatCounts, markOf, readHead, readTexts, type TextRow } from '../store.ts'
import { endsOf } from '../ends.ts'
import { entryThen, notThere } from '../view.ts'
import { changedIn, differences, versionAt, versionRows, type ChangedIn, type DifferencePlace, type VersionAt, type VersionRow } from './store.ts'

const madeBy = (decision: string): CompanyMapVersion['made'] => (COMPANY_MAP_VERSION_MADE as readonly string[]).includes(decision) ? decision as CompanyMapVersion['made'] : 'approve'

/** The texts of a version with these names, as this person may see them, by their names. */
export const textsOf = async (tx: OrgTx, open: OpenSources, version: number, keys: readonly CompanyMapKey[]): Promise<Map<string, TextRow & { shown: EntryContent }>> => {
  const rows = version === 0 ? [] : await readTexts(tx, open, { keys, version })
  const cut = await withoutClosedParts(tx, open, 'texts', rows)
  return new Map(rows.map((row, index) => [nameOf({ kind: row.kind, id: row.content.id }), { ...row, shown: cut[index]!.content }]))
}

/** The things of which this person sees no difference between two versions: it is in a part that is not for them. Everything else is seen whole, or not at all. */
export async function sameForThem(tx: OrgTx, open: OpenSources, from: number, to: number, ids: readonly string[]): Promise<string[]> {
  if (open.all || ids.length === 0) return []
  const keys = ids.map((id) => ({ kind: 'thing' as const, id }))
  const [before, after] = [await textsOf(tx, open, from, keys), await textsOf(tx, open, to, keys)]
  return keys.map(nameOf).filter((name) => {
    const [old, now] = [before.get(name), after.get(name)]
    return old !== undefined && now !== undefined && old.state === now.state && contentTextOrNull(old.shown) === contentTextOrNull(now.shown)
  })
}

interface Shown {
  row: VersionRow
  entries: ChangedIn[]
  total: number
  /** Something more changed in it that is not for them. */
  hides: boolean
}
/** Versions in which this person sees a difference, the last one first, out of the next `limit` in which something changed that they may see. */
async function shownIn(tx: OrgTx, open: OpenSources, which: Parameters<typeof versionRows>[2]): Promise<{ shown: Shown[]; next: Date | null }> {
  const rows = await versionRows(tx, open, { ...which, limit: which.limit + 1 })
  const page = rows.slice(0, which.limit)
  const changed = await changedIn(tx, open, page.map(({ version }) => version), L.named)
  const shown: Shown[] = []
  for (const row of page) {
    const { entries, total, hides, things } = changed.get(row.version)!
    const same = new Set(await sameForThem(tx, open, row.version - 1, row.version, things))
    if (total > same.size) shown.push({ row, entries: entries.filter((one) => !same.has(nameOf(one))), total: total - same.size, hides: hides || same.size > 0 })
  }
  return { shown, next: rows.length > which.limit ? page.at(-1)!.at : null }
}

/** The last version at this moment in which they see a difference: the one that counts then, as far as they know. Null: nothing counted for them. Without `upTo`: now. `entry`: the last one in which this changed. */
export async function versionFor(tx: OrgTx, open: OpenSources, upTo?: Date, entry: CompanyMapKey | null = null): Promise<VersionAt | null> {
  if (open.all && !entry) {
    if (upTo) return versionAt(tx, upTo.toISOString())
    const { version, versionAt: at } = await readHead(tx)
    return at && { version, at }
  }
  for (let before = upTo ? new Date(upTo.getTime() + 1) : null; ;) {
    const { shown, next } = await shownIn(tx, open, { before: before?.toISOString() ?? null, entry, limit: 10 })
    if (shown[0] || !next) return shown[0]?.row ?? null
    before = next
  }
}

export async function mapVersions(tx: OrgTx, viewer: Viewer, { before, entry, limit }: { before?: string | undefined; entry?: CompanyMapKey | undefined; limit: number }): Promise<CompanyMapVersions> {
  const open = await openSources(tx, viewer)
  const { shown, next } = await shownIn(tx, open, { before: before ?? null, entry: entry ?? null, limit })
  const now = (await versionFor(tx, open))?.version
  const held = await headThatCounts(tx)
  const ends = await endsOf(tx, viewer, open, shown.flatMap(({ entries }) => entries))
  const counts = !held.waits ? now : held.versionAt === null ? undefined : (await versionFor(tx, open, held.versionAt))?.version
  return {
    versions: shown.map(({ row, entries, total, hides }) => ({
      version: markOf(open, row), isNow: row.version === now, counts: row.version === counts, waits: held.waits && row.version > held.version, made: madeBy(row.made), by: person(row.byId, row.byName),
      // what somebody wrote can be about all of it
      note: hides || row.note === '' ? null : row.note, entries: entries.map(({ kind, id, title, became }) => ({ kind, id, title, ...ends.get(nameOf({ kind, id })), became })), total,
    })),
    next: next?.toISOString() ?? null,
  }
}

const cursorOf = (place: DifferencePlace): string => Buffer.from(JSON.stringify([place.alters, place.title, place.kind, place.id])).toString('base64url')
function placeOf(cursor: string | undefined): DifferencePlace | null {
  if (cursor === undefined) return null
  try {
    const read: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString())
    if (Array.isArray(read) && read.length === 4 && typeof read[0] === 'boolean' && read.slice(1).every((part) => typeof part === 'string' && part.isWellFormed() && !part.includes('\0'))) return { alters: read[0], title: read[1] as string, kind: read[2] as string, id: read[3] as string }
  } catch {
    // said below
  }
  throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.after', message: 'is no place in this list' }] })
}

const NOTHING: VersionAt = { version: 0, at: new Date(0) }

/** The two versions that are compared. Without `to` it is what counts now, without `from` the version before `to`, for this person. */
async function bothOf(tx: OrgTx, open: OpenSources, { from, to, entry }: { from?: string | undefined; to?: string | undefined; entry?: CompanyMapKey | undefined }): Promise<[VersionAt, VersionAt]> {
  const head = await readHead(tx)
  const second = to === undefined ? (head.versionAt === null ? NOTHING : { version: head.version, at: head.versionAt }) : ((await versionAt(tx, to)) ?? NOTHING)
  if (from !== undefined) return [(await versionAt(tx, from)) ?? NOTHING, second]
  // the last version that is one for them, and what counted before it
  const last = second === NOTHING ? null : await versionFor(tx, open, second.at, entry)
  return [last ? { version: last.version - 1, at: new Date(last.at.getTime() - 1) } : NOTHING, second]
}

export async function mapChanges(
  tx: OrgTx, viewer: Viewer, query: { from?: string | undefined; to?: string | undefined; entry?: CompanyMapKey | undefined; after?: string | undefined; limit: number },
): Promise<CompanyMapVersionChanges> {
  const open = await openSources(tx, viewer)
  const after = placeOf(query.after)
  const [from, to] = await bothOf(tx, open, query)
  const which = { from: from.version, to: to.version, entry: query.entry ?? null }
  const things = open.all ? [] : (await differences(tx, open, { ...which, entry: which.entry, except: [], after: null, limit: 20_000 })).page.filter(({ kind, became }) => kind === 'thing' && became === 'changed').map(({ id }) => id)
  const except = await sameForThem(tx, open, from.version, to.version, things)
  const { page: rows, total } = await differences(tx, open, { ...which, except, after, limit: query.limit + 1 })
  const page = rows.slice(0, query.limit)
  const keys = page.map(({ kind, id }) => ({ kind, id }))
  const [before, now] = [await textsOf(tx, open, from.version, keys), await textsOf(tx, open, to.version, keys)]
  const markFor = async (one: VersionAt) => { const seen = one.version === 0 ? null : await versionFor(tx, open, one.at); return seen && markOf(open, seen) }
  const ends = await endsOf(tx, viewer, open, keys)
  const entries: CompanyMapVersionChange[] = []
  for (const { kind, id, title, became, altersNumbers } of page) {
    const [old, next] = [before.get(nameOf({ kind, id })), now.get(nameOf({ kind, id }))]
    // the words of a document that this person may not open are not for them in a comparison either
    const contents = [old?.shown, next?.shown].filter((one) => one !== undefined)
    const closed = viewer.userId === null ? new Set(contents.flatMap(refsOf)) : await closedDocuments(tx, { userId: viewer.userId }, { documents: { ...old?.documents, ...next?.documents } }, contents)
    const changes = old && next ? diffContents(withoutQuotes(old.shown, closed), withoutQuotes(next.shown, closed)) : []
    entries.push({ kind, id, title, ...ends.get(nameOf({ kind, id })), became, changes: changesJson(changes), altersNumbers: altersNumbers && (became !== 'changed' || old?.state !== next?.state || changes.length === 0 || changes.some((change) => altersAnswers(kind, change))) })
  }
  const last = rows.length > query.limit ? page.at(-1) : undefined
  return { from: await markFor(from), to: await markFor(to), entries, next: last ? cursorOf({ alters: last.altersNumbers, title: last.title, kind: last.kind, id: last.id }) : null, total }
}
const refsOf = ({ source }: EntryContent): string[] => (Array.isArray(source) ? source : [source]).flatMap((one) => (typeof one === 'object' && one !== null && typeof (one as { ref?: unknown }).ref === 'string' ? [(one as { ref: string }).ref] : []))

/** An entry as it counted at a moment. */
export async function mapEntryThen(env: MapEnv, tx: OrgTx, viewer: Viewer, key: CompanyMapKey, at: string): Promise<CompanyMapEntry> {
  const then = await versionAt(tx, at)
  const entry = then && (await entryThen(tx, await lookingFor(env, tx, viewer), key, then))
  if (!entry) throw notThere()
  return entry
}

/** The same of several, such as of those on which an answer rests (USE-1). What was not there, or is not for this person, is left out, and nothing says so. */
export async function mapEntriesThen(env: MapEnv, tx: OrgTx, viewer: Viewer, keys: readonly CompanyMapKey[], at: string): Promise<CompanyMapEntry[]> {
  const then = await versionAt(tx, at)
  if (!then) return []
  const look = await lookingFor(env, tx, viewer)
  const entries: CompanyMapEntry[] = []
  for (const key of new Map(keys.map((one) => [nameOf(one), one])).values()) { const entry = await entryThen(tx, look, key, then); if (entry) entries.push(entry) }
  return entries
}

export const keyIn = (name: string | undefined): CompanyMapKey | undefined => (name === undefined ? undefined : keyOfName(name))
