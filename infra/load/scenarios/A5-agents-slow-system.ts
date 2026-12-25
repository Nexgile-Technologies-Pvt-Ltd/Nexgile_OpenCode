/**
 * A5 (SHP-5): one slow business system must not slow down the others. The archive needs 25 seconds for each answer, and ten cases a second ask
 * it, far more than it can do: a connection takes 10 calls at a time ("at_once"), and the others wait for their turn. Beside them the refunds,
 * which go to the finance system, take as long as before. A letter whose turn does not come in 30 seconds fails and says so. That is
 * counted, and it is no mistake.
 */
import { giveCases, untilQuiet } from '../agents/drive.ts'
import { compared, safetyMetrics, speedBetween, withInstallation } from '../agents/scenario.ts'
import type { Scenario } from './types.ts'

const [REFUNDS_PER_SECOND, LETTERS_PER_SECOND, SLOW_MS] = [5, 10, 25_000]

export const A5: Scenario = {
  id: 'A5',
  title: 'Agent Runtime, one slow business system beside a fast one',
  startsItsOwn: true,
  defaultDurationSeconds: { local: 60, staging: 60 },
  plan: () => ({ refundsPerSecond: REFUNDS_PER_SECOND, lettersPerSecond: LETTERS_PER_SECOND, slowSystemMs: SLOW_MS }),

  run: ({ scale, durationMs, log }) =>
    withInstallation(log, async ({ installation, approver, about }) => {
      const refundCases = Math.round((REFUNDS_PER_SECOND * durationMs) / 1000)
      const refunds = async (run: string) => {
        const began = new Date()
        const given = await giveCases(installation, { ratePerSecond: REFUNDS_PER_SECOND, count: refundCases, run, twiceEvery: 0 })
        await Bun.sleep(5_000)
        return { given, speed: await speedBetween(installation, began, new Date()) }
      }
      const before = await refunds('before-')
      await untilQuiet(installation, 60_000)

      await installation.set({ archiveMs: SLOW_MS })
      // the letters begin first, so that many of them wait when the refunds come
      const warm = Math.min(SLOW_MS, durationMs)
      const letterCases = Math.round((LETTERS_PER_SECOND * (durationMs + warm)) / 1000)
      const letters = giveCases(installation, { ratePerSecond: LETTERS_PER_SECOND, count: letterCases, run: 'letter-', workflow: 'old-letter', twiceEvery: 0 })
      await Bun.sleep(warm)
      const [row] = await installation.owner<Array<{ count: number }>>`select count(*)::int as count from runs where workflow = 'old-letter' and ended_at is null`
      const beside = await refunds('beside-')
      const slow = await letters
      const open = await untilQuiet(installation, 5 * 60_000)

      const all = await compared(installation, [...before.given.accepted, ...beside.given.accepted, ...slow.accepted])
      const why = await installation.owner<Array<{ code: string; message: string; count: number }>>`
        select error->>'code' as code, error->>'message' as message, count(*)::int as count from runs where workflow = 'old-letter' and state <> 'done' group by 1, 2 order by 3 desc limit 5`
      // a letter has no payment: it is "not paid", and that is right
      const result = { ...all.result, notPaid: all.result.notPaid - slow.accepted.size }
      const ratio = (now: number | null, then: number | null) => (now === null || !then ? null : Math.round((now / then) * 1000) / 1000)
      log(`${row!.count} letters were open; refunds took ${beside.speed.caseSeconds.p95} s, and ${before.speed.caseSeconds.p95} s before`)
      return {
        load: A5.plan(scale),
        limits: about.limits,
        environment: about.environment,
        metrics: {
          ...safetyMetrics({ ...all, result }, { given: 2 * refundCases + letterCases, accepted: before.given.accepted.size + beside.given.accepted.size + slow.accepted.size, open }),
          'agents.slow_cases_open': row!.count,
          'agents.letters_failed': why.reduce((sum, { count }) => sum + count, 0),
          'agents.gateway.p95_ms': beside.speed.gateway.p95,
          'agents.gateway_before.p95': before.speed.gateway.p95,
          'agents.case.p95_s': beside.speed.caseSeconds.p95,
          'agents.case.slower_ratio': ratio(beside.speed.caseSeconds.p95, before.speed.caseSeconds.p95),
        },
        notes: [...why.map(({ code, message, count: times }) => `letters that failed: ${times}, ${code}: ${message}`), ...slow.tally.notes(), ...approver.tally.notes().map((note) => `the person: ${note}`), ...all.result.examples],
      }
    }),
}
