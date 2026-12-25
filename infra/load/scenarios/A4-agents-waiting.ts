/**
 * A4 (SHP-5): 100,000 cases wait for a person. They must cost next to nothing: beside them the usual cases go on as fast as before, the inbox
 * opens, a yes is taken, and a program that starts again is ready soon.
 */
import { giveCases, untilQuiet } from '../agents/drive.ts'
import type { Installation } from '../agents/installation.ts'
import { databaseBytes, usageOf } from '../agents/measure.ts'
import { compared, MIB, percentiles, ratio, safetyMetrics, speedBetween, withInstallation } from '../agents/scenario.ts'
import type { Scenario } from './types.ts'

export const WAITING_CASES = 100_000
/** They are given at this rate, which one program takes easily; the cases beside them come at the second one. */
const [GIVE_PER_SECOND, BESIDE_PER_SECOND, DECIDED] = [40, 5, 100]
/** This long after a new start, a program is as fast as before. */
const SOON_MS = 10_000

export const A4: Scenario = {
  id: 'A4',
  title: 'Agent Runtime, 100,000 cases that wait for a person',
  startsItsOwn: true,
  defaultDurationSeconds: { local: 60, staging: 60 },
  plan: (scale) => ({ waiting: Math.max(100, Math.round(WAITING_CASES * scale)), besidePerSecond: BESIDE_PER_SECOND }),

  run: ({ scale, durationMs, log }) =>
    withInstallation(log, async ({ installation, approver, about }) => {
      const waiting = A4.plan(scale).waiting!
      const beside = Math.round((durationMs / 1000) * BESIDE_PER_SECOND)
      const besides = async (run: string) => {
        const began = Date.now()
        const given = await giveCases(installation, { ratePerSecond: BESIDE_PER_SECOND, count: beside, run, twiceEvery: 0 })
        await Bun.sleep(5_000)
        const [from, soon, end] = [began, began + SOON_MS, Date.now()].map((ms) => new Date(ms)) as [Date, Date, Date]
        return { given, speed: await speedBetween(installation, from, end), afterSoon: await speedBetween(installation, soon, end) }
      }
      const before = await besides('before-')
      // from here on nobody says yes
      await untilQuiet(installation, 60_000)
      await approver.stop()
      const bytes = await databaseBytes(installation.owner)
      const program = installation.programs[0]!
      const memoryBefore = usageOf(program.pid)!.memoryBytes

      log(`${waiting} cases begin to wait`)
      const given = await giveCases(installation, { ratePerSecond: GIVE_PER_SECOND * installation.programs.length, count: waiting, run: 'w-', workflow: 'waits', twiceEvery: 0 })
      const open = async () => (await installation.owner<Array<{ count: number }>>`select count(*)::int as count from approvals where state = 'open'`)[0]!.count
      for (let looks = 0; looks < 600 && (await open()) < given.accepted.size; looks++) await Bun.sleep(1_000)
      const areWaiting = await open()
      log(`${areWaiting} wait: ${given.tally.notes().join('; ')}`)
      // A run that has only waited for a minute leaves the memory of the program
      const inMemory = async () => (await installation.owner<Array<{ count: number }>>`select count(*)::int as count from agent_engine_dbos.workflow_status where status = 'PENDING' and executor_id <> 'put-aside'`)[0]!.count
      for (let looks = 0; looks < 120 && (await inMemory()) > 0; looks++) await Bun.sleep(1_000)
      const stillHeld = await inMemory()
      log(`${stillHeld} of them are in the memory of a program`)
      const [memoryAfter, grown] = [usageOf(program.pid)!.memoryBytes, (await databaseBytes(installation.owner)) - bytes]
      const after = await besides('after-')

      const inboxMs: number[] = []
      for (let at = 0; at < 20; at++) {
        const from = performance.now()
        const { status } = await installation.call('lead', 'GET', '/inbox')
        if (status !== 200) throw new Error(`The inbox answered ${status}`)
        inboxMs.push(performance.now() - from)
      }
      const ids = await installation.owner<Array<{ id: string }>>`
        select a.id from approvals a join runs r on r.area_id = a.area_id and r.id = a.run_id join cases c on c.area_id = r.area_id and c.id = r.case_id
        where a.state = 'open' and c.key like 'inv-w-%' order by random() limit ${DECIDED}`
      const decideMs: number[] = []
      for (const { id } of ids) {
        const from = performance.now()
        const { status, body } = await installation.call('lead', 'POST', `/approvals/${id}/decide`, { answer: 'yes' })
        if (status !== 200) throw new Error(`A yes was answered with ${status}: ${JSON.stringify(body)}`)
        decideMs.push(performance.now() - from)
      }
      const paid = await payments(installation, ids.length)

      const restartSeconds = await installation.restart(0)
      const again = await besides('again-')
      // two programs that did the same since they began, without cases that wait and with them
      const memoryBeside = usageOf(installation.programs[0]!.pid)!.memoryBytes
      const all = await compared(installation, [...before.given.accepted, ...given.accepted, ...after.given.accepted, ...again.given.accepted])
      const besideWaiting = Math.floor(beside / 10)
      return {
        load: A4.plan(scale),
        limits: about.limits,
        environment: about.environment,
        metrics: {
          ...safetyMetrics(all, { given: waiting + 3 * beside, accepted: before.given.accepted.size + given.accepted.size + after.given.accepted.size + again.given.accepted.size, open: 0 }),
          // each yes became one payment, and every other case still waits
          'agents.waiting_missing': waiting + 2 * besideWaiting - ids.length - all.result.open,
          'agents.waiting': areWaiting,
          'agents.waiting_in_memory': stillHeld,
          'agents.decided_not_paid': ids.length - paid,
          'agents.gateway.p95_ms': after.speed.gatewayP95,
          'agents.gateway_before.p95': before.speed.gatewayP95,
          'agents.gateway.slower_ratio': ratio(after.speed.gatewayP95, before.speed.gatewayP95),
          'agents.case.p95_s': after.speed.caseSeconds.p95,
          'agents.case_before.p95_s': before.speed.caseSeconds.p95,
          'agents.inbox.p95_ms': percentiles(inboxMs).p95,
          'agents.decide.p95_ms': percentiles(decideMs).p95,
          'agents.restart_s': Math.round(restartSeconds * 10) / 10,
          'agents.gateway_after_restart.p95_ms': again.speed.gatewayP95,
          'agents.gateway_soon_after_restart.slower_ratio': ratio(again.afterSoon.gatewayP95, before.afterSoon.gatewayP95),
          'agents.case_soon_after_restart.slower_ratio': ratio(again.afterSoon.caseSeconds.p95, before.afterSoon.caseSeconds.p95),
          'agents.memory_for_waiting_mib': Math.round((memoryBeside - memoryBefore) / MIB),
          'agents.memory_grown_mib': Math.round((memoryAfter - memoryBefore) / MIB),
          'agents.database_mib_per_1000_waiting': Math.round((grown / MIB / waiting) * 1000 * 100) / 100,
        },
        notes: [...given.tally.notes(), ...all.result.examples],
      }
    }),
}

/** Waits until the cases that got a yes are paid, for a minute. */
async function payments(installation: Installation, wanted: number): Promise<number> {
  const paid = async () => Object.keys((await installation.books()).booked).filter((id) => id.startsWith('inv-w-')).length
  for (let looks = 0; looks < 60 && (await paid()) < wanted; looks++) await Bun.sleep(1_000)
  return paid()
}
