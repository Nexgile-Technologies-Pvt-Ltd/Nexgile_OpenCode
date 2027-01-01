/**
 * Who uses an entry of the company map (CMP-7, docs/cloud/company-map-versions.md).
 *
 * `reportUse` is the one small function with which a part of the product says that one of its places works with entries of the map. Whoever reads the map for an answer, a copy or a page
 * calls it beside `countingEntries` (`company-map/__tests__/rules.test.ts` names every file that reads the map, and what it reports). Who may see the place, and what it is called, is asked of its
 * part when somebody looks (places.ts).
 */
import { asPlatform, type Db, type OrgTx } from '@nexgile/db'
import { COMPANY_MAP_VERSION_LIMITS as L, type CompanyMapKey, type CompanyMapUse, type CompanyMapUses, type CompanyMapVersionMark } from '@nexgile/platform-client'
import { mayWrite, openSources, type OpenSources, type Viewer } from '../access.ts'
import { seenEntries } from '../counting.ts'
import { keyOfName, nameOf } from '../needs.ts'
import { entriesNaming } from '../store.ts'
import { PLACES, type Place, type UsingPart } from './places.ts'
import { changedAfter, deleteUses, marksAt, restsOn, usesOf, writeUse, type UseRow } from './store.ts'

export type { UsingPart } from './places.ts'

export interface Use {
  part: UsingPart
  /** Its id in that part. */
  id: string
  /** All that it works with. What it reported before and is not here any more is over, unless it `adds`. */
  entries: readonly CompanyMapKey[]
  /** With which version, as `countingEntries` said it. Null: always with the one that counts. */
  version: CompanyMapVersionMark | null
  at: number | Date
  /** For a place that asks one entry now and another one later, such as a token. */
  adds?: boolean
}

/** Somebody's place works with these entries from now on. In the transaction that makes the place, so that none of the two is there without the other. */
export async function reportUse(tx: OrgTx, { part, id, entries, version, at, adds = false }: Use): Promise<void> {
  if (!PLACES[part]) throw new Error(`nobody knows yet what a place of "${part}" is called: give it a row in company-map/versions/places.ts`)
  await writeUse(tx, { part, id, entries, version: version?.at ?? null, at: new Date(at), adds })
}

/** The places do not use the map any more, or are gone. */
export const endUse = (tx: OrgTx, part: UsingPart, ...ids: string[]): Promise<void> => deleteUses(tx, part, ids)

// ── who uses these entries ───────────────────────────────────────────────────

const ofPart = (rows: readonly UseRow[]): Map<UsingPart, UseRow[]> => {
  const parts = new Map<UsingPart, UseRow[]>()
  for (const row of rows) if (Object.hasOwn(PLACES, row.part)) parts.set(row.part as UsingPart, [...(parts.get(row.part as UsingPart) ?? []), row])
  return parts
}

/** The places that are there at all, and who hears of a change. For no person: what somebody is told goes by what they may see. */
export async function thereAre(tx: OrgTx, rows: readonly UseRow[]): Promise<Map<UseRow, readonly string[]>> {
  const there = new Map<UseRow, readonly string[]>()
  for (const [part, uses] of ofPart(rows)) {
    const places = await PLACES[part]!.there(tx, uses.map(({ id }) => id))
    for (const use of uses) { const people = places.get(use.id); if (people) there.set(use, people) }
  }
  return there
}

/** Those that this person may see. */
export async function seenPlaces(tx: OrgTx, viewer: Viewer & { userId: string }, rows: readonly UseRow[]): Promise<Map<UseRow, Place>> {
  const seen = new Map<UseRow, Place>()
  for (const [part, uses] of ofPart(rows)) {
    const places = await PLACES[part]!.seen(tx, viewer, uses.map(({ id }) => id))
    for (const use of uses) { const place = places.get(use.id); if (place) seen.set(use, place) }
  }
  return seen
}

/** Which of these uses work with a text that is another one by now: of an entry that they use, or of one that this rests on. Counted once for all of them. */
async function behind(tx: OrgTx, uses: readonly UseRow[]): Promise<Set<UseRow>> {
  const fixed = uses.filter(({ version }) => version !== null)
  const rests = await restsOn(tx, [...new Set(fixed.flatMap(({ entries }) => entries.map(nameOf)))])
  const onesOf = ({ entries }: UseRow) => [...new Set(entries.flatMap((key) => rests.get(nameOf(key)) ?? [nameOf(key)]))]
  const pairs = new Map(fixed.flatMap((use) => onesOf(use).map((name) => [`${name} ${use.version}`, { name, moment: use.version! }])))
  const changed = await changedAfter(tx, [...pairs.values()])
  return new Set(fixed.filter((use) => onesOf(use).some((name) => changed.has(`${name} ${use.version}`))))
}

/** The page of an entry, as the web app has it (apps/web/src/company-map/paths.ts). */
export const pathOfEntry = (key: CompanyMapKey): string => `/map/entries?entry=${encodeURIComponent(nameOf(key))}`

/** The other entries of the map that name one of these, as somebody sees them. */
async function inTheMap(tx: OrgTx, viewer: Viewer, open: OpenSources, names: readonly string[]): Promise<{ uses: CompanyMapUse[]; hidden: number }> {
  const all = await entriesNaming(tx, viewer, open, names)
  const uses = all.filter(({ isVisible }) => isVisible).map(({ kind, id, title, names: named }): CompanyMapUse => ({
    part: 'map', id: nameOf({ kind, id }), title, about: null, path: pathOfEntry({ kind, id }), entries: named.map(keyOfName), version: null, isBehind: false, lastUsedAt: null,
  }))
  return { uses, hidden: all.length - uses.length }
}

/**
 * Who uses these entries. Places that the person may not see are "others": how many there are is for whoever may write in the map (dev177 in #2439: a count of 1 beside a place that somebody
 * knows would say which one it is).
 */
export async function mapUses(db: Db, tx: OrgTx, viewer: Viewer, keys: readonly CompanyMapKey[]): Promise<CompanyMapUses> {
  const open = await openSources(tx, viewer)
  const names = (await seenEntries(tx, viewer, keys)).map(nameOf)
  const rows = await usesOf(tx, names)
  const map = await inTheMap(tx, viewer, open, names)
  // a program that may read the map may not read the names of projects, answers and documents by that, whoever it works for
  const seen = viewer.userId === null || !viewer.isPerson ? new Map<UseRow, Place>() : await seenPlaces(tx, { ...viewer, userId: viewer.userId }, rows)
  const unseen = rows.filter((row) => !seen.has(row))
  // for nobody: it only counts those that are there
  const hidden = map.hidden + (unseen.length === 0 ? 0 : (await asPlatform(() => db.withOrg(tx.orgId, (system) => thereAre(system, unseen), { name: 'company_map.uses.there' }))).size)
  const shown = [...seen.keys()].slice(0, Math.max(0, L.uses - map.uses.length))
  const marks = await marksAt(tx, open, shown.flatMap(({ version }) => version ?? []))
  const isBehind = await behind(tx, shown)
  return {
    uses: [...map.uses.slice(0, L.uses), ...shown.map((use): CompanyMapUse => {
      const { title, about, path } = seen.get(use)!
      return { part: use.part, id: use.id, title, about, path, entries: use.entries, version: use.version === null ? null : (marks.get(use.version) ?? null), isBehind: isBehind.has(use), lastUsedAt: use.usedAt.toISOString() }
    })],
    more: map.uses.length + seen.size - Math.min(L.uses, map.uses.length) - shown.length, hasOthers: hidden > 0, others: viewer.isPerson && mayWrite(viewer) ? hidden : null,
  }
}
