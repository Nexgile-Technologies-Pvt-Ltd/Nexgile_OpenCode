/**
 * WIS-4 (#2366): the work on the databases that nobody waits for (docs/cloud/data-connections.md):
 *
 * - `data.check` checks one connection and reads what is in it (check.ts).
 * - `data.due`, once a minute: orders the check of a day and those whose program was stopped, ends questions that nobody waits for any more, takes entries
 *   out of the record whose 180 days are over and questions to the company map whose 90 days are over, and looks what is to be asked by the clock (clock.ts, WIS-5).
 * - `data.by_clock` asks one of those and sends its answer.
 *
 * With `cloud.data_agent` off for an organisation none of its databases is called.
 */
import { DATA_LIMITS, DATA_PAGE_LIMITS, MAP_ASK_LIMITS } from '@nexgile/platform-client'
import { unlessHalted } from '../authz/halted.ts'
import { tell as tellAcross } from '../company-map/across/ask.ts'
import { acrossById, dropOldAcross, endForgottenAcross, forgottenAcross } from '../company-map/across/asked.ts'
import { dropOldAsked } from '../company-map/ask/store.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import { beginCheck, CHECK_JOB, check } from './check.ts'
import { tellAsked } from './ask.ts'
import { askByTheClock, CLOCK_JOB, lookAtTheClock } from './clock.ts'
import type { DataEnv } from './env.ts'
import { dropOldRuns } from './pages.ts'
import { onlyPeopleUntil } from './turns-order.ts'
import { dropOldTurns } from './turns-store.ts'
import { connectionById, dropOldQuestions, dueConnections, endForgotten, forgottenQuestions, lockConnection, organisationsWithConnections, questionById } from './store.ts'

export const DATA_DUE_JOB = 'data.due'
const DUE_EVERY_SECONDS = 60
const IN_A_LOOK = 200
/** A question writes every ten seconds that somebody waits for it (ask.ts). */
const FORGOTTEN_MS = 90_000
const DAY_MS = 86_400_000

export async function lookWhatIsDue(env: DataEnv, signal?: AbortSignal): Promise<{ checks: number; stopped: number; dropped: number; asked: number }> {
  const at = new Date(env.now())
  const before = new Date(at.getTime() - FORGOTTEN_MS)
  const { due, forgotten, lost, dropped } = await env.db.system('data.due', async (tx) => {
    const orgs = (await organisationsWithConnections(tx)).filter(env.isOn)
    return {
      due: orgs.length === 0 ? [] : await dueConnections(tx, { all: orgs, apps: orgs.filter(env.mapIsOn) }, at, IN_A_LOOK),
      forgotten: await forgottenQuestions(tx, before, IN_A_LOOK),
      // ACR-3: a question over several sources, of which each part stands among those above
      lost: await forgottenAcross(tx, before, IN_A_LOOK),
      // the whole first: its parts go with it
      dropped: (await dropOldAcross(tx, new Date(at.getTime() - DATA_LIMITS.questionsKeptDays * DAY_MS), 1_000)) + (await dropOldQuestions(tx, new Date(at.getTime() - DATA_LIMITS.questionsKeptDays * DAY_MS), 5_000)) + (await dropOldRuns(tx, new Date(at.getTime() - DATA_PAGE_LIMITS.runsKeptDays * DAY_MS), 5_000)) +
        // USE-10: what people asked the company map
        // ACR-9: those of a copy that is gone, at sources that nobody asks any more
        (await dropOldTurns(tx)) +
        (await dropOldAsked(tx, new Date(at.getTime() - MAP_ASK_LIMITS.keptDays * DAY_MS), 5_000)),
    }
  }, { name: 'data.due' })
  let stopped = 0
  for (const [orgId, questions] of Map.groupBy(forgotten, ({ orgId }) => orgId)) {
    await env.db.withOrg(orgId, async (tx) => {
      for (const { id } of questions) {
        if (!(await endForgotten(tx, id, before, 'The question was lost, because the platform was started anew while it ran.'))) continue
        const question = (await questionById(tx, id))!
        await tellAsked(env, tx, question, (await connectionById(tx, question.connectionId))?.system ?? null)
        stopped += 1
      }
    }, { name: 'data.forgotten' })
  }
  for (const [orgId, questions] of Map.groupBy(lost, ({ orgId }) => orgId)) {
    await env.db.withOrg(orgId, async (tx) => {
      for (const { id } of questions) {
        if (!(await endForgottenAcross(tx, id, before, 'The question was lost, because the platform was started anew while it ran. Ask it once more.'))) continue
        await tellAcross(env, tx, (await acrossById(tx, id))!)
        stopped += 1
      }
    }, { name: 'data_across.forgotten' })
  }
  let checks = 0
  for (const { orgId, id } of due) {
    if (signal?.aborted) break
    await env.db.withOrg(orgId, async (tx) => {
      await lockConnection(tx, id)
      const row = await connectionById(tx, id)
      // another worker was here first
      if (!row || row.isPaused || (row.checkUntil !== null && row.checkUntil > at)) return
      // ACR-9: nobody waits for it, so it comes after the hours that the source has for people
      if (env.turns.isOn(orgId) && onlyPeopleUntil(row.budget.peopleOnly, at.getTime()) !== null) return
      await beginCheck(env, tx, id, true)
      checks += 1
    }, { name: 'data.due_check' })
  }
  const { due: asked, again } = await lookAtTheClock(env, IN_A_LOOK)
  return { checks, stopped, dropped, asked: asked + again }
}

/** `afterCheck`: hears of each check that has ended, whatever it found (CMP-8: the company map looks what it means for its entries). */
export function registerDataJobs(registry: JobRegistry, envOf: () => DataEnv, afterCheck?: (orgId: string, connectionId: string) => Promise<unknown>): void {
  if (registry.has(CHECK_JOB)) return
  registry.register(CHECK_JOB, {
    samplePayload: { connectionId: '0190a0a0-0000-7000-8000-000000000001', checkId: '0190a0a0-0000-7000-8000-000000000002' },
    maxAttempts: 3,
    places: { most: (concurrency) => Math.max(1, Math.floor(concurrency / 4)), isWaiting: true },
    handler: unlessHalted(async ({ connectionId, checkId, isProgram }, ctx) => {
      const env = envOf()
      const { orgId } = ctx
      if (!orgId || typeof connectionId !== 'string' || typeof checkId !== 'string' || !env.isOn(orgId)) return
      const isOver = await check(env, orgId, connectionId, checkId, ctx.signal, isProgram === true)
      if (isOver) await afterCheck?.(orgId, connectionId)
      ctx.log.info(isOver ? 'A database that chats can ask was checked' : 'This check has not ended: another one took its place, or its turn did not come', { event: CHECK_JOB, connection_id: connectionId })
    }),
  })
  registry.register(DATA_DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: DUE_EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const { checks, stopped, dropped, asked } = await lookWhatIsDue(envOf(), ctx.signal)
      if (checks + stopped + dropped + asked > 0) ctx.log.info('Databases that chats can ask', { event: DATA_DUE_JOB, checks, stopped, dropped, asked })
    },
  })
  registry.register(CLOCK_JOB, {
    samplePayload: { runId: '0190a0a0-0000-7000-8000-000000000001' },
    maxAttempts: 3,
    places: { most: (concurrency) => Math.max(1, Math.floor(concurrency / 4)), isWaiting: true },
    handler: unlessHalted(async ({ runId }, ctx) => {
      const env = envOf()
      const { orgId } = ctx
      if (!orgId || typeof runId !== 'string' || !env.isOn(orgId)) return
      const state = await askByTheClock(env, orgId, runId, ctx.signal)
      ctx.log.info('A question that is asked by the clock', { event: CLOCK_JOB, run_id: runId, state })
    }),
  })
}
