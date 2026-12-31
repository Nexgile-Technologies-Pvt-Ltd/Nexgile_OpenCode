/**
 * DOR-7 (#2312): the jobs of the agents in tickets: `ticket_agents.hear` (decide.ts), `ticket_agents.look` (lost.ts), `ticket_agents.write` (writing.ts), and once an hour
 * `ticket_agents.tidy`, which goes over all organisations (SYSTEM_DB_USES.md), reads no text, and lets go of what is old: what webhooks
 * said a month ago, and what a run asked, once it is over for a week.
 */
import type { Db } from '@nexgile/db'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { commentsOnOf } from '../../trackers/comments.ts'
import { createTicketHearHandler, type HearOptions } from './decide.ts'
import { createTicketLookHandler } from './lost.ts'
import { TICKET_HEAR_JOB, TICKET_LOOK_JOB, TICKET_TIDY_JOB, TICKET_WRITE_JOB } from './queue.ts'
import { ticketAgentsOn } from './switch.ts'
import { createTicketWriteHandler, type TicketWriteDeps } from './writing.ts'

export const ticketAgentsEnvOf = (deps: AppDeps): TicketWriteDeps => ({
  connections: deps.knowledgeConnections,
  enabled: (orgId) => ticketAgentsOn(deps, orgId),
  comments: commentsOnOf(deps),
  publicUrl: deps.config.publicUrl,
  heard: deps.metrics.ticketAgentNews,
  wrote: deps.metrics.ticketAgentComments,
})

const DAY_MS = 86_400_000
/** A tracker may tell the same news again until then. */
export const NEWS_KEPT_MS = 30 * DAY_MS
export const WORDS_KEPT_MS = 7 * DAY_MS
const BATCH = 5_000

export async function tidyTicketAgents(db: Db, now: number): Promise<{ news: number; words: number }> {
  const batches = async (one: () => Promise<unknown[]>): Promise<number> => {
    for (let total = 0; ; ) {
      const { length } = await one()
      total += length
      if (length < BATCH) return total
    }
  }
  const news = await batches(() =>
    db.system(
      'retention.sweep',
      (tx) => tx.named('ticket_agents.forget_news')<{ id: string }>`
        delete from ticket_agent_news where id in (select id from ticket_agent_news where done_at < ${new Date(now - NEWS_KEPT_MS)} order by done_at limit ${BATCH}) returning id`,
      { name: 'ticket_agents.forget_news' },
    ),
  )
  const words = await batches(() =>
    db.system(
      'retention.sweep',
      (tx) => tx.named('ticket_agents.forget_words')<{ id: string }>`
        update ticket_agent_comments set words = null where id in (
          select c.id from ticket_agent_comments c left join ticket_agent_runs r on r.org_id = c.org_id and r.id = c.run_id
          where c.words is not null and c.created_at < ${new Date(now - WORDS_KEPT_MS)} and (r.id is null or r.state = 'ended' or r.round > c.round) limit ${BATCH}) returning id`,
      { name: 'ticket_agents.forget_words' },
    ),
  )
  return { news, words }
}

export function registerTicketAgentJobs(registry: JobRegistry, deps: TicketWriteDeps, options: HearOptions = {}): void {
  const hear = createTicketHearHandler(deps, options)
  const write = createTicketWriteHandler(deps, options)
  registry.register(TICKET_HEAR_JOB, {
    samplePayload: { address: 'https://jira.example.test', ticketId: '10001', failures: 0, textToo: false },
    async handler(payload, ctx) {
      await hear(payload, ctx)
    },
  })
  const look = createTicketLookHandler(deps, options)
  registry.register(TICKET_LOOK_JOB, {
    samplePayload: { trackerId: '01a2273d-97a2-7000-9e62-918f72541c90', given: ['10001'], ended: [], comments: [], texts: [], failures: 0 },
    async handler(payload, ctx) {
      await look(payload, ctx)
    },
  })
  registry.register(TICKET_WRITE_JOB, {
    samplePayload: { runId: '01a2273d-97a2-7000-9e62-918f72541c90' },
    async handler(payload, ctx) {
      await write(payload, ctx)
    },
  })
  registry.register(TICKET_TIDY_JOB, {
    samplePayload: {},
    maxAttempts: 1,
    schedule: { everySeconds: 3_600 },
    async handler(_payload, ctx) {
      const done = await tidyTicketAgents(ctx.db, ctx.now().getTime())
      if (done.news + done.words > 0) ctx.log.info('What is old of the agents in tickets is gone', { event: 'ticket_agents.tidied', ...done })
    },
  })
}
