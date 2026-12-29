/**
 * KNW-3: what becomes of a private area when its person has gone (docs/specs/private-area.md#when-somebody-leaves). Daily, in `specs.purge`:
 *
 * - An area whose person has no role on the project any more says since when (`private_left_at`), and no longer once they have one again.
 *   Whether they have one is asked as the app asks it (`effectiveAccess`), so an area closes and waits by the same rule. Somebody who
 *   has less than before, such as the organisation's view-only role, has not gone.
 * - 30 days later it is deleted for good, with all that is in it. So is, at once, one whose person has no account any more.
 * - While its project waits to be deleted nothing changes: it goes with the project, or both are there again.
 *
 * The stored bytes of its files go in the same run (`knowledge/stored-files.ts`).
 */
import { isDbUnavailable, type Db, type OrgTx } from '@nexgile/db'
import { deleteInParts, type InTx } from '../../privacy/in-parts.ts'
import { effectiveAccess, findLiveProject } from '../authz.ts'
import { forgetProjectNotices, NOTICES_AT_ONCE } from '../purged-notices.ts'
import { SPECS_RETENTION_DAYS } from '../store.ts'

const PAGE = 500

interface AreaRow {
  orgId: string
  id: string
  projectId: string
  userId: string | null
}

export interface PrivateAreasSwept {
  /** Areas whose person had no role any more, and those whose person has one again, since the last run. */
  left: number
  back: number
  deleted: number
  failed: Array<{ orgId: string; kind: 'private_area'; id: string; error: unknown }>
}

/**
 * Notes on the area whether its person still has a role on the project. Null: nothing changed, or the project waits to be deleted.
 * They are asked for as themselves, and the note is written by nobody: somebody who is a guest now cannot read the row.
 */
export async function noteWhetherLeft(db: Db, area: AreaRow & { userId: string }, now: Date): Promise<'left' | 'back' | null> {
  const { orgId, id, projectId, userId } = area
  const isHere = await db.withOrg(
    orgId,
    async (tx) => {
      const project = await findLiveProject(tx, projectId)
      if (!project) return null
      const { role, guest } = await effectiveAccess(tx, { userId }, project)
      // a guest is no member any more, and only members keep something for themselves
      return role !== null && !guest
    },
    { name: 'specs.private_area.look', userId, areas: true },
  )
  if (isHere === null) return null
  const changed = await db.withOrg(
    orgId,
    (tx) =>
      isHere
        ? tx.named('specs.private_area.back')`update spec_projects set private_left_at = null where id = ${id} and org_id = ${orgId} and private_to = ${userId} and private_left_at is not null returning id`
        : tx.named('specs.private_area.left')`update spec_projects set private_left_at = ${now} where id = ${id} and org_id = ${orgId} and private_to = ${userId} and private_left_at is null returning id`,
    { name: 'specs.private_area.note', privateAreas: 'platform' },
  )
  if (changed.length === 0) return null
  return isHere ? 'back' : 'left'
}

class MayStay extends Error {}

/** Deletes an area for good, in parts when it has a lot. `mayGo` is asked again in each transaction, with the row locked; false when it may stay. */
export async function deletePrivateArea(db: Db, orgId: string, areaId: string, mayGo: (tx: OrgTx) => Promise<boolean>, rows?: number): Promise<boolean> {
  const inTx: InTx<OrgTx> = (fn) =>
    db.withOrg(
      orgId,
      async (tx) => {
        const there = await tx.named('specs.private_area.lock')`select 1 from spec_projects where org_id = ${orgId} and id = ${areaId} and kind = 'private' for no key update`
        if (there.length === 0 || !(await mayGo(tx))) throw new MayStay()
        return fn(tx)
      },
      { name: 'specs.private_area.delete', privateAreas: 'platform' },
    )
  try {
    // somebody who comes back later would find them again
    while ((await inTx((tx) => forgetProjectNotices(tx, areaId))) === NOTICES_AT_ONCE);
    await deleteInParts<void, OrgTx>(
      inTx,
      { orgId, projectId: areaId },
      async (tx) => void (await tx.named('specs.private_area.delete')`delete from spec_projects where org_id = ${orgId} and id = ${areaId} and kind = 'private'`),
      rows,
    )
    return true
  } catch (err) {
    if (err instanceof MayStay) return false
    throw err
  }
}

/** The private areas in a project, for deleting it. */
export async function areasIn(db: Db, orgId: string, projectId: string): Promise<string[]> {
  const rows = await db.system(
    'retention.sweep',
    (tx) => tx.named('specs.private_area.of_project')<{ id: string }>`select id from spec_projects where org_id = ${orgId} and private_of = ${projectId} and kind = 'private' order by id`,
    { name: 'specs.private_area.of_project' },
  )
  return rows.map((r) => r.id)
}

/** Looks at every private area once; see the file comment. One that cannot be looked at or deleted keeps no other from it. */
export async function sweepPrivateAreas(db: Db, nowMs: number, opts: { page?: number; rows?: number } = {}): Promise<PrivateAreasSwept> {
  const [now, cutoff] = [new Date(nowMs), new Date(nowMs - SPECS_RETENTION_DAYS * 86_400_000)]
  const page = opts.page ?? PAGE
  const out: PrivateAreasSwept = { left: 0, back: 0, deleted: 0, failed: [] }
  const isDue = async (tx: OrgTx, areaId: string): Promise<boolean> => {
    const due = await tx.named('specs.private_area.due')`select 1 from spec_projects where org_id = ${tx.orgId} and id = ${areaId} and (private_to is null or private_left_at <= ${cutoff})`
    return due.length > 0
  }
  for (let after = '00000000-0000-0000-0000-000000000000'; ; ) {
    const areas = await db.system(
      'retention.sweep',
      (tx) => tx.named('specs.private_area.all')<AreaRow & { waits: boolean }>`
        select a.org_id as "orgId", a.id, a.private_of as "projectId", a.private_to as "userId", (a.private_to is null or a.private_left_at <= ${cutoff}) as waits
        from spec_projects a join spec_projects p on p.org_id = a.org_id and p.id = a.private_of
        where a.kind = 'private' and p.archived_at is null and a.id > ${after} order by a.id limit ${page}`,
      { name: 'specs.private_area.all' },
    )
    for (const area of areas) {
      const { orgId, userId } = area
      try {
        const change = userId === null ? null : await noteWhetherLeft(db, { ...area, userId }, now)
        if (change) out[change]++
        if (area.waits && (await deletePrivateArea(db, orgId, area.id, (tx) => isDue(tx, area.id), opts.rows))) out.deleted++
      } catch (error) {
        if (isDbUnavailable(error) && error.reason !== 'statement_timeout') throw error
        out.failed.push({ orgId, kind: 'private_area', id: area.id, error })
      }
    }
    if (areas.length < page) return out
    after = areas.at(-1)!.id
  }
}
