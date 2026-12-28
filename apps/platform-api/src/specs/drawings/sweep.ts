/** What time deletes of clickable designs and slides (KNW-5): the agent's drafts that nobody kept, and a drawing that had nothing else. */
import type { Db } from '@nexgile/db'
import { DRAWINGS_LIMITS } from '@nexgile/platform-client'
import type { JobContext } from '../../jobs/registry.ts'

const DAY = 24 * 3_600_000

export async function sweepDrawings(db: Db, now: number, log: Pick<JobContext['log'], 'info'>): Promise<void> {
  const before = new Date(now - DRAWINGS_LIMITS.draftDays * DAY)
  const orgs = await db.system('retention.sweep', (tx) => tx.named('specs.drawings.due')<{ orgId: string }>`select distinct org_id as "orgId" from spec_drawing_versions where kept_at is null and made_at < ${before}`, {
    name: 'specs.drawings.due',
  })
  for (const { orgId } of orgs) {
    const swept = await db.withOrg(
      orgId,
      async (tx) => {
        // the drawings first, as whoever changes one does; one that is being changed waits for the next round
        const drawings = await tx.named('specs.drawings.with_old_drafts')<{ id: string }>`
          select w.id from spec_drawings w where w.org_id = ${orgId}
            and exists (select 1 from spec_drawing_versions v where v.org_id = w.org_id and v.drawing_id = w.id and v.kept_at is null and v.made_at < ${before}) for update skip locked`
        let drafts = 0
        for (const { id } of drawings) {
          const gone = await tx.named('specs.drawings.unkept')<{ number: number }>`
            delete from spec_drawing_versions where org_id = ${orgId} and drawing_id = ${id} and kept_at is null and made_at < ${before} returning number`
          drafts += gone.length
          for (const { number } of gone) await tx.named('specs.drawings.unkept_comments')`delete from spec_drawing_comments where org_id = ${orgId} and drawing_id = ${id} and version = ${number}`
          await tx.named('specs.drawings.empty')`
            delete from spec_drawings w where w.org_id = ${orgId} and w.id = ${id} and not exists (select 1 from spec_drawing_versions v where v.org_id = w.org_id and v.drawing_id = w.id)`
        }
        return { drawings: drawings.length, drafts }
      },
      { name: 'specs.drawings.sweep' },
    )
    log.info('Drawings swept', { event: 'specs.drawings.swept', org_id: orgId, ...swept })
  }
}
