/** The jobs of the incidents (AUT-6; their payloads are in queue.ts). Each may run twice, and on another copy of the service: what is done once is held by the rows. */
import { z } from 'zod'
import type { JobRegistry } from '../jobs/registry.ts'
import { beginLook, beginRepair, say } from './begin.ts'
import { type IncidentsEnv, KEEP_DAYS } from './env.ts'
import { repairIsOver } from './follow.ts'
import { gather } from './gather.ts'
import { BEGIN_JOB, GATHER_JOB, REPAIR_JOB, REPAIR_OVER_JOB, SAY_JOB, TELL_JOB, TIDY_JOB } from './queue.ts'
import { tell } from './tell.ts'

const Id = z.uuid()
const OfProject = z.object({ projectId: Id })
const OfIncident = z.object({ incidentId: Id })
const Round = z.object({ incidentId: Id, round: z.int().min(1) })
const OfMessage = z.object({ messageId: Id })
const OfThread = z.object({ incidentId: Id, threadId: Id })
const ID = '00000000-0000-7000-8000-00000000000'
const TRIES = 5

/** Incidents whose last change was more than a year ago go, with their alarms' places, events and messages. The items in Specs stay. */
export async function forgetOldIncidents(env: Pick<IncidentsEnv, 'db'>, now: number): Promise<number> {
  return env.db.system(
    'retention.sweep',
    async (tx) => {
      const [gone] = await tx.named('incidents.forget_old')<{ n: number }>`with gone as (delete from incidents where changed_at < ${new Date(now - KEEP_DAYS * 86_400_000)} returning 1) select count(*)::int as n from gone`
      return gone?.n ?? 0
    },
    { name: 'incidents.forget_old' },
  )
}

export function registerIncidentJobs(registry: JobRegistry, env: IncidentsEnv): void {
  if (registry.has(GATHER_JOB)) return
  registry.register(GATHER_JOB, { samplePayload: { projectId: `${ID}1` }, maxAttempts: TRIES, handler: async (payload, ctx) => void (ctx.orgId && (await gather(env, ctx.orgId, OfProject.parse(payload).projectId))) })
  registry.register(BEGIN_JOB, {
    samplePayload: { incidentId: `${ID}2`, round: 1 }, maxAttempts: TRIES,
    async handler(payload, ctx) {
      const { incidentId, round } = Round.parse(payload)
      if (ctx.orgId) await beginLook(env, ctx.orgId, incidentId, round, { isLast: ctx.attempt >= TRIES })
    },
  })
  registry.register(SAY_JOB, { samplePayload: { incidentId: `${ID}2` }, maxAttempts: TRIES, handler: async (payload, ctx) => void (ctx.orgId && (await say(env, ctx.orgId, OfIncident.parse(payload).incidentId))) })
  registry.register(TELL_JOB, { samplePayload: { messageId: `${ID}3` }, maxAttempts: TRIES, handler: async (payload, ctx) => void (ctx.orgId && (await tell(env, ctx.orgId, OfMessage.parse(payload).messageId))) })
  registry.register(REPAIR_JOB, {
    samplePayload: { incidentId: `${ID}2`, round: 1 }, maxAttempts: TRIES,
    async handler(payload, ctx) {
      const { incidentId, round } = Round.parse(payload)
      if (ctx.orgId) await beginRepair(env, ctx.orgId, incidentId, round, { isLast: ctx.attempt >= TRIES })
    },
  })
  registry.register(REPAIR_OVER_JOB, {
    samplePayload: { incidentId: `${ID}2`, threadId: `${ID}4` }, maxAttempts: TRIES,
    async handler(payload, ctx) {
      const { incidentId, threadId } = OfThread.parse(payload)
      if (ctx.orgId) await repairIsOver(env, ctx.orgId, incidentId, threadId)
    },
  })
  registry.register(TIDY_JOB, {
    samplePayload: {}, schedule: { everySeconds: 86_400 }, maxAttempts: 3,
    async handler(_payload, ctx) {
      const gone = await forgetOldIncidents(env, env.now())
      if (gone > 0) ctx.log.info('Old incidents were deleted', { event: 'incidents.tidy', incidents: gone })
    },
  })
}
