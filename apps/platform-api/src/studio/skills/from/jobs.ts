/** Looks once a day whether skills have a newer version where they came from (`studio.skills.follow`, BLD-7). */
import type { JobRegistry } from '../../../jobs/registry.ts'
import * as store from './store.ts'
import { lookAtSource, type LookEnv } from './follow.ts'

export const STUDIO_SKILL_SOURCES_JOB = 'studio.skills.follow'
const EVERY_SECONDS = 300
const AT_ONCE = 8
const IN_A_ROUND = 240
/** Whoever takes a source has so long for it. A look that broke off is made again after that. */
const HELD_MS = 3_600_000

export interface FollowJobDeps {
  env: LookEnv
  enabled: (orgId: string) => boolean
  signal?: AbortSignal
  warn?: (message: string, fields: Record<string, unknown>) => void
}

export async function lookAtSources({ env, enabled, signal, warn }: FollowJobDeps): Promise<{ looked: number; failed: number }> {
  const at = new Date(env.now())
  const due = await env.db.system('studio.skill_sources', async (tx) => {
    const organizations = (await store.dueOrganizations(tx, at)).filter(enabled)
    return organizations.length === 0 ? [] : store.claimDue(tx, organizations, at, new Date(at.getTime() + HELD_MS), IN_A_ROUND)
  }, { name: 'studio.skills.due' })
  const count = { looked: 0, failed: 0 }
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let one = due.shift(); one && !signal?.aborted; one = due.shift()) {
      try {
        const came = await lookAtSource(env, one.orgId, one.id)
        if (came === 'looked') count.looked += 1
        if (came === 'failed') count.failed += 1
      } catch (err) {
        // one strange repository keeps nobody from looking at the others
        count.failed += 1
        warn?.('A look at the source of a skill failed', { event: STUDIO_SKILL_SOURCES_JOB, orgId: one.orgId, error: err instanceof Error ? err.name : 'unknown' })
      }
    }
  }))
  return count
}

export function registerStudioSkillSourceJobs(registry: JobRegistry, { env, enabled }: { env: () => LookEnv; enabled: (orgId: string) => boolean }): void {
  if (registry.has(STUDIO_SKILL_SOURCES_JOB)) return
  registry.register(STUDIO_SKILL_SOURCES_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const { looked, failed } = await lookAtSources({ env: { ...env(), now: () => ctx.now().getTime() }, enabled, signal: ctx.signal, warn: (message, fields) => ctx.log.warn(message, fields) })
      if (looked + failed > 0) ctx.log.info('Looked where skills came from', { event: STUDIO_SKILL_SOURCES_JOB, looked, failed })
    },
  })
}
