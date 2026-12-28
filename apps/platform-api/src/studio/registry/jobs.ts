/** Asks the agents of other platforms for their cards while nobody looks (`studio.registry.ask`, LIB-1): each one about once an hour. */
import type { Db } from '@nexgile/db'
import { STUDIO_REGISTRY_LIMITS as L } from '@nexgile/platform-client'
import type { JobRegistry } from '../../jobs/registry.ts'
import { findCard, type CardRules } from './card.ts'
import { cardRules } from './env.ts'
import { dueCards, dueOrganizations, keepAnswer, type DueCard } from './store.ts'

export const STUDIO_REGISTRY_JOB = 'studio.registry.ask'
const EVERY_SECONDS = 300
/** Each answer has 8 seconds: so many are done before the next round. */
const AT_ONCE = 8
const IN_A_ROUND = 240
const MINUTE_MS = 60_000

export interface AskDeps {
  enabled: (orgId: string) => boolean
  rules?: CardRules
  now: () => number
  signal?: AbortSignal
}

export async function askOutside(db: Db, { enabled, rules = cardRules(), now, signal }: AskDeps): Promise<{ asked: number; silent: number }> {
  const before = new Date(now() - L.askMinutes * MINUTE_MS)
  const due = await db.system('studio.registry', async (tx) => {
    const organizations = (await dueOrganizations(tx, before)).filter(enabled)
    return organizations.length === 0 ? [] : dueCards(tx, organizations, before, IN_A_ROUND)
  }, { name: 'studio.registry.due' })
  let silent = 0
  const ask = async (one: DueCard): Promise<void> => {
    const [askedAt, began] = [new Date(now()), performance.now()]
    const found = await findCard(one.cardAddress, rules, true)
    if (!found.ok) silent += 1
    const answer = { askedAt, tookMs: Math.round(performance.now() - began), card: found.ok ? found.card : null, problem: found.ok ? null : found.problem }
    await db.withOrg(one.orgId, (tx) => keepAnswer(tx, one, answer), { name: 'studio.registry.keep_answer' })
  }
  const waiting = [...due]
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let one = waiting.shift(); one && !signal?.aborted; one = waiting.shift()) await ask(one)
  }))
  return { asked: due.length - waiting.length, silent }
}

export function registerStudioRegistryJobs(registry: JobRegistry, enabled: (orgId: string) => boolean): void {
  if (registry.has(STUDIO_REGISTRY_JOB)) return
  registry.register(STUDIO_REGISTRY_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const { asked, silent } = await askOutside(ctx.db, { enabled, now: () => ctx.now().getTime(), signal: ctx.signal })
      if (asked > 0) ctx.log.info('Agents of other platforms asked for their cards', { event: STUDIO_REGISTRY_JOB, asked, silent })
    },
  })
}
