/** Tells everybody who has a copy that a project was taken back (LIB-4): one job for the project, and a transaction of its own in each organisation. The copies stay. */
import type { Db } from '@nexgile/db'
import { z } from 'zod'
import type { JobRegistry } from '../../jobs/registry.ts'
import { managersOf } from '../access/store.ts'
import type { GivenEnv } from './env.ts'
import { tellCopy } from './notices.ts'
import { copiesHere } from './store.ts'

export const GIVEN_ENDED_JOB = 'studio.given.ended'
/** So many people of one project hear of it. */
const TOLD = 20

/** `organizations`: those in which somebody was told. */
export async function tellCopies(env: Pick<GivenEnv, 'notifier' | 'now'>, db: Db, givenId: string, signal?: AbortSignal): Promise<{ organizations: number; copies: number }> {
  const found = await db.system(
    'studio.given',
    async (tx) => {
      const [given] = await tx.named('studio.given.ended_one')<{ title: string; endedAt: Date | null }>`
        select v.title, p.ended_at as "endedAt" from studio_given_projects p join studio_given_versions v on v.org_id = p.org_id and v.given_id = p.id
        where p.id = ${givenId} and v.state = 'ended' order by v.number desc limit 1`
      const homes = await tx.named('studio.given.homes')<{ orgId: string }>`
        select distinct o.org_id as "orgId" from studio_project_origins o join organizations g on g.id = o.org_id and g.deleted_at is null join studio_projects p on p.org_id = o.org_id and p.id = o.project_id and p.deleted_at is null
        where o.given_id = ${givenId}`
      return { given, homes: homes.map(({ orgId }) => orgId) }
    },
    { name: 'studio.given.homes' },
  )
  const { given, homes } = found
  // it is there again, because a newer version was approved in the meantime
  if (!given?.endedAt) return { organizations: 0, copies: 0 }
  const { title, endedAt } = given
  let copies = 0
  for (const orgId of homes) {
    signal?.throwIfAborted()
    copies += await db.withOrg(orgId, async (tx) => {
      const here = await copiesHere(tx, givenId)
      for (const copy of here) await tellCopy(env, tx, { ...copy, recipients: await managersOf(tx, copy.projectId, {}, TOLD) }, { id: givenId, title, endedAt })
      return here.length
    }, { name: 'studio.given.tell' })
  }
  return { organizations: homes.length, copies }
}

export function registerStudioGivenJobs(registry: JobRegistry, envOf: () => Pick<GivenEnv, 'notifier' | 'now'>): void {
  if (registry.has(GIVEN_ENDED_JOB)) return
  registry.register(GIVEN_ENDED_JOB, {
    samplePayload: { given_id: '01934f5e-7a1b-7c3d-8e9f-000000000a01' },
    async handler(payload, ctx) {
      const { given_id } = z.strictObject({ given_id: z.uuid() }).parse(payload)
      const told = await tellCopies(envOf(), ctx.db, given_id, ctx.signal)
      ctx.log.info('Those who have a copy of a project were told that it was taken back', { event: GIVEN_ENDED_JOB, ...told })
    },
  })
}
