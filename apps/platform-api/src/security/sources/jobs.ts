/**
 * The jobs of the other scanners (SCN-3): what is due every minute, the reading of one, the writing of states to it, the next pull request of a group, and the
 * entries that a pull request names. Each may run twice, at the same time too: the rows say what is done.
 */
import { z } from 'zod'
import { unlessHalted } from '../../authz/halted.ts'
import { type JobRegistry, RetryJobAt } from '../../jobs/registry.ts'
import { type BatchesEnv, beginNext, orgsWithBatches } from '../batches/run.ts'
import { type NamesEnv, nameEntries } from '../batches/names.ts'
import { NAME_JOB, NEXT_JOB } from '../findings/repair.ts'
import type { SourcesEnv } from './env.ts'
import { askForDue, DUE_JOB, READ_JOB, readScanner } from './read.ts'
import { lookAtReach } from './reach.ts'
import { WRITE_JOB } from './said.ts'
import { writeThere } from './write.ts'

const OfSource = z.object({ sourceId: z.uuid(), round: z.iso.datetime().optional() })
const OfRepair = z.object({ repairId: z.uuid() })
const ID = '01934f5e-7a1b-7c3d-8e9f-0000000000e'
export const BATCHES_DUE_JOB = 'security.batches_due'
export const REACH_JOB = 'security.reach_due'

export function registerSourceJobs(registry: JobRegistry, env: SourcesEnv, batches: BatchesEnv, names: NamesEnv): void {
  if (registry.has(READ_JOB)) return
  registry.register(DUE_JOB, {
    samplePayload: {}, schedule: { everySeconds: 60 }, maxAttempts: 1,
    async handler(_payload, ctx) {
      const asked = await askForDue(env)
      if (asked > 0) ctx.log.info('Scanners are read', { event: 'security.sources.due', sources: asked })
    },
  })
  registry.register(READ_JOB, {
    samplePayload: { sourceId: `${ID}1` }, maxAttempts: 5,
    handler: unlessHalted(async (payload, ctx) => {
      const { sourceId, round } = OfSource.parse(payload)
      const read = ctx.orgId ? await readScanner(env, ctx.orgId, sourceId, round ? new Date(round) : new Date(env.now()), ctx.signal) : 'none'
      if (typeof read === 'object') throw new RetryJobAt(read.heldUntil, 'another copy reads this scanner')
    }),
  })
  registry.register(WRITE_JOB, {
    samplePayload: { sourceId: `${ID}2` }, maxAttempts: 5,
    async handler(payload, ctx) {
      const { sourceId } = OfSource.parse(payload)
      const written = ctx.orgId ? await writeThere(env, ctx.orgId, sourceId, ctx.signal) : 0
      if (typeof written === 'object') throw new RetryJobAt(written.heldUntil, 'another copy writes to this scanner')
    },
  })
  registry.register(NEXT_JOB, {
    samplePayload: {}, maxAttempts: 5,
    async handler(_payload, ctx) {
      if (ctx.orgId) await beginNext(batches, ctx.orgId, ctx.signal)
    },
  })
  // a pull request that ends lets the next one begin at once; this finds the ones whose word was lost, and those that waited for a limit
  registry.register(BATCHES_DUE_JOB, {
    samplePayload: {}, schedule: { everySeconds: 60 }, maxAttempts: 1,
    async handler(_payload, ctx) {
      for (const orgId of await orgsWithBatches(batches)) {
        if (ctx.signal.aborted) return
        try {
          await beginNext(batches, orgId, ctx.signal)
        } catch (error) {
          ctx.log.error('The next pull request of a group did not begin', { event: 'security.batch.failed', org_id: orgId, error })
        }
      }
    },
  })
  registry.register(REACH_JOB, {
    samplePayload: {}, schedule: { everySeconds: 300 }, maxAttempts: 1,
    async handler(_payload, ctx) {
      const looked = await lookAtReach(env, ctx.signal)
      if (looked > 0) ctx.log.info('The code graph was asked about findings', { event: 'security.reach.looked', findings: looked })
    },
  })
  registry.register(NAME_JOB, {
    samplePayload: { repairId: `${ID}3` }, maxAttempts: 8,
    async handler(payload, ctx) {
      if (ctx.orgId) await nameEntries(names, ctx.orgId, OfRepair.parse(payload).repairId)
    },
  })
}
