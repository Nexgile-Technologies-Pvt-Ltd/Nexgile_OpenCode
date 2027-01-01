/**
 * USE-3 (#2467): what changed in the company map since an answer over it was kept, or since somebody heard of it last (docs/cloud/data-questions.md, "When the map changed").
 *
 * A page is worked out as the map says it today, older values too. So whoever knows its numbers has to hear when a number means something else now: on the page until they say that they have read
 * it, and in one message of each order by the clock. It is said out of the versions of the map (CMP-7), only what alters numbers, and only what this person may see.
 */
import type { OrgTx } from '@nexgile/db'
import { type CompanyMapKey, DATA_PAGE_LIMITS, type DataPageChange } from '@nexgile/platform-client'
import { openSources, type Viewer } from '../access.ts'
import { nameOf } from '../needs.ts'
import { headThatCounts } from '../store.ts'
import { differences, restsOn, versionAt } from '../versions/store.ts'
import { mapVersions, sameForThem } from '../versions/versions.ts'

export type Changed = Omit<DataPageChange, 'isRead'>
/** More than an answer goes by. */
const ALL = 2_000

/** What the entries of an answer, and all that these rest on, say otherwise than at the moment `since`: the numbers that it asks for first. `upTo`: the version that it was asked with. Null: that of today. */
export async function changesSince(tx: OrgTx, viewer: Viewer, { entries, since, upTo = null }: { entries: readonly CompanyMapKey[]; since: string; upTo?: string | null }): Promise<{ changes: Changed[]; more: number }> {
  const none = { changes: [], more: 0 }
  if (entries.length === 0) return none
  const [before, now] = [await versionAt(tx, since), upTo === null ? await headThatCounts(tx).then(({ version, versionAt: at }) => (at === null ? null : { version, at })) : await versionAt(tx, upTo)]
  if (now === null || (before?.version ?? 0) >= now.version) return none
  const open = await openSources(tx, viewer)
  const own = new Set(entries.map(nameOf))
  const among = [...new Set([...own, ...[...(await restsOn(tx, [...own])).values()].flat()])]
  const which = { from: before?.version ?? 0, to: now.version }
  const { page } = await differences(tx, open, { ...which, entry: null, among, except: [], after: null, limit: ALL })
  // of something that came to the map since then nobody knows another number
  const altered = page.filter(({ altersNumbers, became }) => altersNumbers && became !== 'new')
  const same = new Set(await sameForThem(tx, open, which.from, which.to, altered.filter(({ kind, became }) => kind === 'thing' && became === 'changed').map(({ id }) => id)))
  const place = (one: CompanyMapKey): number => (one.kind === 'number' ? 0 : 2) + (own.has(nameOf(one)) ? 0 : 1)
  const all = altered.filter((one) => !same.has(nameOf(one))).sort((a, b) => place(a) - place(b))
  const changes: Changed[] = []
  for (const { kind, id, title, became } of all.slice(0, DATA_PAGE_LIMITS.changes)) {
    const { versions: [last] } = await mapVersions(tx, viewer, { before: new Date(now.at.getTime() + 1).toISOString(), entry: { kind, id }, limit: 1 })
    if (last) changes.push({ kind, id, title, became, version: last.version, note: last.note })
  }
  return { changes, more: all.length - changes.length }
}
