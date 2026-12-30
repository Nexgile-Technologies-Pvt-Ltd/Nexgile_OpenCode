/**
 * A7 (FIN-5, #2091): everything at the same moment. 200 people talk with an agent, a shop sends 50 events a second, 20 programs are at work in sealed
 * boxes and ten reports are being written, beside the refunds of A1. Meanwhile an operator opens one page of the Console after the other: an answer has to
 * be there within a second for 95 of 100, and nothing that was taken may be lost.
 *
 * The boxes are real ones, so it needs their service on this machine (docs/agents/sealed-box.md): `AGENTS_LOAD_BOXES` is its address and
 * `AGENTS_LOAD_BOXES_KEY` its key. `most` has to be 20 there.
 */
import { giveCases, untilQuiet } from '../agents/drive.ts'
import { allowBoxes, everythingFiles, everythingSettings, keepAtWork, openPages, ORDER_EVENT, sendOrders, talk, TOTAL, type Done } from '../agents/everything.ts'
import { Watch } from '../agents/measure.ts'
import { compared, MIB, percentiles, safetyMetrics, speedBetween, withInstallation } from '../agents/scenario.ts'
import type { Scenario } from './types.ts'

const REFUNDS_PER_SECOND = 1
const PAUSE_MS = 15_000
const MODEL_MS = 1_000

/** The service of the sealed boxes, from the environment. */
export function boxesOf(env: Record<string, string | undefined>): { address: string; key: string } {
  const [address, key] = [env.AGENTS_LOAD_BOXES, env.AGENTS_LOAD_BOXES_KEY]
  if (!address || !key) throw new Error('Set AGENTS_LOAD_BOXES to the address of a service of sealed boxes on this machine, and AGENTS_LOAD_BOXES_KEY to its key (docs/agents/sealed-box.md).')
  if (!['127.0.0.1', 'localhost'].includes(new URL(address).hostname)) throw new Error('A load test asks a service of boxes on this machine and no other one.')
  return { address, key }
}

const seconds = (values: number[]): { p50: number | null; p95: number | null } => {
  const { p50, p95 } = percentiles(values)
  return { p50: p50 === null ? null : Math.round(p50 / 100) / 10, p95: p95 === null ? null : Math.round(p95 / 100) / 10 }
}

export const A7: Scenario = {
  id: 'A7',
  title: 'Agent Runtime, everything at once: conversations, events, programs in boxes, reports, refunds and the Console',
  startsItsOwn: true,
  defaultDurationSeconds: { local: 300, staging: 300 },
  plan: (scale) => ({
    conversations: Math.max(4, Math.round(200 * scale)), eventsPerSecond: Math.max(1, Math.round(50 * scale)), programsInBoxes: Math.max(1, Math.round(20 * scale)),
    reportsAtOnce: Math.max(1, Math.round(10 * scale)), refundsPerSecond: REFUNDS_PER_SECOND,
  }),

  run: async ({ scale, durationMs, log }) => {
    const { address, key } = boxesOf(process.env)
    return withInstallation(log, async ({ installation, approver, about }) => {
      const plan = A7.plan(scale)
      const people = await installation.crowd(plan.conversations!, 'employee')
      const [first] = await installation.owner<Array<{ id: string }>>`select id from runs where state = 'done' order by created_at limit 1`

      const began = new Date()
      const untilMs = performance.now() + durationMs
      const watch = new Watch(() => installation.programs.map(({ pid }) => pid), installation.databaseName).start()
      const refunds = Math.round((REFUNDS_PER_SECOND * durationMs) / 1000)
      const events = Math.round((plan.eventsPerSecond! * durationMs) / 1000)
      log(`everything begins: ${JSON.stringify(plan)}`)
      const [talks, orders, sums, reports, looked, given] = await Promise.all([
        talk(installation, people, { untilMs, pauseMs: PAUSE_MS }),
        sendOrders(installation, { ratePerSecond: plan.eventsPerSecond!, count: events }),
        keepAtWork(installation, 'sum', { atOnce: plan.programsInBoxes!, untilMs, input: { seconds: 5 } }),
        keepAtWork(installation, 'report', { atOnce: plan.reportsAtOnce!, untilMs }),
        openPages(installation, first!.id, untilMs),
        giveCases(installation, { ratePerSecond: REFUNDS_PER_SECOND, count: refunds }),
      ])
      const used = watch.stop()
      const [{ count: behind }] = (await installation.owner<Array<{ count: number }>>`select count(*)::int as count from runs where workflow = 'order' and ended_at is null`) as unknown as [{ count: number }]
      log(`all given, ${behind} orders are still open`)
      const last = performance.now()
      // a conversation is a run that stays open, and waits for the next message
      const openWork = async (): Promise<number> => (await installation.owner<Array<{ count: number }>>`select count(*)::int as count from runs where workflow not like 'chat:%' and ended_at is null`)[0]!.count
      while ((await openWork()) > 0 && performance.now() - last < 10 * 60_000) await Bun.sleep(1_000)
      const drainSeconds = Math.round((performance.now() - last) / 1000)
      const open = await openWork()

      const { reads, actions, gatewayP95 } = await speedBetween(installation, began, new Date())
      const states = await installation.owner<Array<{ workflow: string; state: string; count: number }>>`select workflow, state, count(*)::int as count from runs where workflow in ('order', 'sum', 'report') group by 1, 2 order by 1, 2`
      const of = (workflow: string, state?: string) => states.filter((one) => one.workflow === workflow && (state === undefined || one.state === state)).reduce((sum, { count }) => sum + count, 0)
      const [{ count: wrongSums }] = (await installation.owner<Array<{ count: number }>>`select count(*)::int as count from runs where workflow = 'sum' and state = 'done' and output->>'total' is distinct from ${TOTAL}`) as unknown as [{ count: number }]
      const payments = await compared(installation, given.accepted)
      const mine = [...payments.result.examples]
      const pages = [...looked.pagesMs].map(([page, times]) => `${page}: p95 ${percentiles(times).p95} ms of ${times.length}`)
      const lost = (done: Done, workflow: string) => done.given.size - of(workflow, 'done')
      const [answers, sumTimes, reportTimes, orderTimes] = [seconds(talks.tookMs), seconds(sums.tookMs), seconds(reports.tookMs), percentiles(orders.tookMs)]
      return {
        load: plan,
        limits: about.limits,
        environment: about.environment,
        metrics: {
          ...safetyMetrics(payments, { given: refunds, accepted: given.accepted.size, open }),
          'agents.console.p50_ms': percentiles(looked.answersMs).p50,
          'agents.console.p95_ms': percentiles(looked.answersMs).p95,
          'agents.console_slowest_page.p95_ms': Math.max(...[...looked.pagesMs.values()].map((times) => percentiles(times).p95 ?? 0)),
          'agents.answers': talks.tookMs.length,
          'agents.answers_missing': talks.given.size - talks.tookMs.length,
          'agents.answer.p50_s': answers.p50,
          // what the model took is not ours
          'agents.answer_added.p95_ms': percentiles(talks.tookMs.map((ms) => ms - MODEL_MS)).p95,
          'agents.events': orders.given.size,
          'agents.events_not_taken': events - orders.given.size,
          'agents.events_lost': lost(orders, 'order'),
          'agents.events_doubled': of('order') - orders.given.size,
          'agents.event_taken.p95_ms': orderTimes.p95,
          'agents.sums': of('sum', 'done'),
          'agents.sums_missing': lost(sums, 'sum') + wrongSums,
          'agents.sum.p95_s': sumTimes.p95,
          'agents.reports': of('report', 'done'),
          'agents.reports_missing': lost(reports, 'report'),
          'agents.report.p95_s': reportTimes.p95,
          'agents.gateway.p95_ms': gatewayP95,
          'agents.gateway_read.p95': reads.p95,
          'agents.gateway_action.p95': actions.p95,
          'agents.orders_behind': behind,
          'agents.drain_s': drainSeconds,
          'agents.memory_mib': Math.round(used.memoryBytes / MIB),
          'agents.processors': Math.round(used.processors * 1000) / 1000,
          'agents.postgres_processors': used.postgresProcessors === null ? null : Math.round(used.postgresProcessors * 1000) / 1000,
        },
        notes: [
          ...pages,
          ...[['conversations', talks], ['events', orders], ['programs', sums], ['reports', reports], ['the Console', looked]].flatMap(([what, { tally }]: any) => tally.notes().map((note: string) => `${what}: ${note}`)),
          ...given.tally.notes(), ...approver.tally.notes().map((note) => `the person: ${note}`), ...mine,
        ],
      }
    }, { files: everythingFiles(), event: ORDER_EVENT, settings: everythingSettings(address), env: { LOAD_BOXES: key }, allows: allowBoxes, company: { modelMs: MODEL_MS } })
  },
}
