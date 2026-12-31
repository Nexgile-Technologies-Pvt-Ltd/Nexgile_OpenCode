/** SOU-2: `specs.flags.raise` (worker): finishes the flags of a page that Create could not finish (queue.ts, `finishFlags`). */
import type { JobRegistry } from '../../jobs/registry.ts'
import { finishFlags, type AgentChatEnv } from '../agent-chat/service.ts'
import { FLAGS_RAISE_ATTEMPTS, FLAGS_RAISE_JOB } from './queue.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** `env` is asked for each job, since Ask the agent is configured after the jobs are registered. */
export function registerFlagsJob(registry: JobRegistry, env: () => AgentChatEnv): void {
  registry.register(FLAGS_RAISE_JOB, {
    samplePayload: { orgId: '01a2273d-97a2-7000-9e62-918f72541c90', messageId: '01a2273d-97a2-7000-9e62-918f72541c94', proposalId: 'p1' },
    maxAttempts: FLAGS_RAISE_ATTEMPTS,
    async handler(payload, ctx) {
      const { orgId, messageId, proposalId } = payload as { orgId: string; messageId: string; proposalId: string }
      if (!UUID.test(orgId) || !UUID.test(messageId) || typeof proposalId !== 'string') return
      if (await finishFlags(env(), orgId, messageId, proposalId)) return
      // tried again after a while; the last time the card goes on saying how many are missing
      if (ctx.attempt < ctx.maxAttempts) throw new Error('some flags of the page could not be made yet')
      ctx.log.warn('The flags of a page were given up', { event: 'specs.flags.given_up', org_id: orgId, message_id: messageId })
    },
  })
}
