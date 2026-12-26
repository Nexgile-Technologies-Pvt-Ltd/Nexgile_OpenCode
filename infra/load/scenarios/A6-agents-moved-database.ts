/**
 * A6 (SHP-5): the database moves to a smaller machine while cases wait and others are given. All programs stop, the copy is read back on the
 * second server, and they start again: every case goes on, no payment is lost or done twice, and the Runtime says how fast it is there.
 *
 * `AGENTS_LOAD_SECOND_DATABASE_URL` is an administrator's login of the second PostgreSQL, also on this machine. How small it is, is up to whoever
 * starts it: the page docs/agents/sizing.md says how it was done for the numbers there.
 */
import { giveCases, untilQuiet } from '../agents/drive.ts'
import { secondDatabase } from '../agents/installation.ts'
import { compared, databaseOf, safetyMetrics, speedBetween, withInstallation } from '../agents/scenario.ts'
import type { Scenario } from './types.ts'

const CASES_PER_SECOND = 5

export const A6: Scenario = {
  id: 'A6',
  title: 'Agent Runtime, the database moves to a smaller machine',
  startsItsOwn: true,
  defaultDurationSeconds: { local: 60, staging: 60 },
  plan: () => ({ casesPerSecond: CASES_PER_SECOND }),

  async run({ scale, durationMs, log }) {
    const second = secondDatabase()
    if (databaseOf(process.env).awayMs > 0) throw new Error('A6 moves the database, so AGENTS_LOAD_DATABASE_AWAY_MS is not for it.')
    return withInstallation(log, async ({ installation, approver, about }) => {
      const count = Math.round((CASES_PER_SECOND * durationMs) / 1000)
      const load = async (run: string) => {
        const began = new Date()
        const given = await giveCases(installation, { ratePerSecond: CASES_PER_SECOND, count, run })
        return { began, given }
      }
      const settings = async () => Object.fromEntries((await installation.owner<Array<{ name: string; setting: string }>>`select name, setting from pg_settings where name in ('shared_buffers', 'max_connections', 'effective_cache_size', 'work_mem')`).map(({ name, setting }) => [name, setting]))
      const before = await load('before-')
      const speedBefore = await speedBetween(installation, before.began, new Date())
      const [open] = await installation.owner<Array<{ count: number }>>`select count(*)::int as count from runs where ended_at is null`
      const first = await settings()
      log(`${open!.count} cases are open; the database moves now`)
      const awaySeconds = await installation.moveTo(second)
      log(`it answers from the second server after ${awaySeconds.toFixed(1)} s`)
      const after = await load('after-')
      const speedAfter = await speedBetween(installation, after.began, new Date())
      const left = await untilQuiet(installation, 5 * 60_000)
      const all = await compared(installation, [...before.given.accepted, ...after.given.accepted])
      return {
        load: A6.plan(scale),
        limits: about.limits,
        environment: { ...about.environment, firstDatabase: first, secondDatabase: await settings() },
        metrics: {
          ...safetyMetrics(all, { given: 2 * count, accepted: before.given.accepted.size + after.given.accepted.size, open: left }),
          'agents.open_at_the_move': open!.count,
          'agents.away_s': Math.round(awaySeconds * 10) / 10,
          'agents.gateway.p95_ms': speedAfter.gatewayP95,
          'agents.gateway_before.p95': speedBefore.gatewayP95,
          'agents.case.p95_s': speedAfter.caseSeconds.p95,
          'agents.case_before.p95_s': speedBefore.caseSeconds.p95,
        },
        notes: [...after.given.tally.notes(), ...approver.tally.notes().map((note) => `the person: ${note}`), ...all.result.examples],
      }
    })
  },
}
