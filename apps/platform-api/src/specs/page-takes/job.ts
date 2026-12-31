/** BIG-3: `specs.page_takes.go_on` (worker): takes the pages of a press over, or back, a part at a time, so that a thousand of them hold up nobody else's work. */
import type { JobRegistry } from '../../jobs/registry.ts'
import type { PageTakesEnv } from './env.ts'
import { goOnLater, PAGE_TAKES_JOB } from './queue.ts'
import { goOnTaking } from './take.ts'
import { goOnTakingBack } from './undo.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** `env` is asked for each job, since Ask the agent is configured after the jobs are registered. */
export function registerPageTakesJob(registry: JobRegistry, env: () => PageTakesEnv): void {
  registry.register(PAGE_TAKES_JOB, {
    samplePayload: { takeId: '01a2273d-97a2-7000-9e62-918f72541c94' },
    maxAttempts: 10,
    async handler(payload, ctx) {
      const { takeId } = payload as { takeId: string }
      if (ctx.orgId === null || !UUID.test(takeId)) return
      const { orgId } = ctx
      const work = { orgId, takeId, signal: ctx.signal }
      // it is in one of the two states, or over
      const left = (await goOnTaking(env(), work)) === 'more' || (await goOnTakingBack(env(), work)) === 'more'
      if (left) await env().chat.db.withOrg(orgId, (tx) => goOnLater(tx, takeId, `after:${ctx.jobId}`), { name: 'specs.page_takes.later' })
    },
  })
}
