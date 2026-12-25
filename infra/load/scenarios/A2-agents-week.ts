/**
 * A2 (SHP-5): a week of the Agent Runtime with a small load, by hand: `--duration 168h`. 120 cases an hour at scale 1, evenly. Every minute
 * it looks at the memory and the open files of each program, at the connections of the database, and at its size.
 *
 * Memory after the week is compared with memory after the first hour (after a quarter of a shorter run), each as the average of a window, because
 * the garbage collector lets it swing. The issue allows 10 percent more.
 */
import { appendFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { giveCases, untilQuiet } from '../agents/drive.ts'
import { databaseBytes, folderBytes, usageOf } from '../agents/measure.ts'
import { compared, MIB, safetyMetrics, speedBetween, withInstallation } from '../agents/scenario.ts'
import { growth, slopePerHour, soakWindows } from '../driver/growth.ts'
import type { Scenario } from './types.ts'

export const CASES_AN_HOUR = 120

interface Look {
  at: number
  programs: Array<{ memoryBytes: number; files: number | null }>
  connections: number
  databaseBytes: number
}

function openFiles(pid: number): number | null {
  try {
    return readdirSync(`/proc/${pid}/fd`).length
  } catch {
    return null
  }
}

export const A2: Scenario = {
  id: 'A2',
  title: 'Agent Runtime, a week: a small load, and memory that does not grow',
  startsItsOwn: true,
  defaultDurationSeconds: { local: 1_800, staging: 604_800 },
  plan: (scale) => ({ casesAnHour: Math.max(1, Math.round(CASES_AN_HOUR * scale)) }),

  run: ({ scale, durationMs, log }) =>
    withInstallation(log, async ({ installation, approver, about }) => {
      const { casesAnHour } = A2.plan(scale) as { casesAnHour: number }
      const count = Math.max(1, Math.floor((casesAnHour * durationMs) / 3_600_000))
      const { warmupMs, averageMs } = soakWindows(durationMs)
      const began = Date.now()
      const looks: Look[] = []
      // a week is long: what was seen so far is in a file, also when the run is stopped
      const file = join(installation.folder, 'looks.jsonl')
      log(`${count} cases at ${casesAnHour} an hour; memory counts from ${Math.round(warmupMs / 60_000)} minutes on; each look is in ${file}`)
      const look = async (): Promise<void> => {
        const [row] = await installation.owner<Array<{ count: number }>>`select count(*)::int as count from pg_stat_activity where datname = current_database()`
        const seen: Look = {
          at: Date.now(),
          programs: installation.programs.map(({ pid }) => ({ memoryBytes: usageOf(pid)?.memoryBytes ?? 0, files: openFiles(pid) })),
          connections: row!.count,
          databaseBytes: await databaseBytes(installation.owner),
        }
        looks.push(seen)
        appendFileSync(file, `${JSON.stringify(seen)}\n`)
        if (looks.length % 60 === 0) log(`after ${Math.round((seen.at - began) / 60_000)} minutes: ${seen.programs.map(({ memoryBytes, files }) => `${Math.round(memoryBytes / MIB)} MiB, ${files} files`).join('; ')}; ${seen.connections} connections; database ${Math.round(seen.databaseBytes / MIB)} MiB`)
      }
      const everyMs = Math.min(60_000, Math.max(1_000, durationMs / 240))
      let busy = false
      const timer = setInterval(() => {
        if (busy) return
        busy = true
        look().catch((err: unknown) => log(`a look failed: ${String(err)}`)).finally(() => (busy = false))
      }, everyMs)
      let given, end: number
      try {
        given = await giveCases(installation, { ratePerSecond: casesAnHour / 3600, count })
      } finally {
        end = Date.now()
        clearInterval(timer)
      }
      const open = await untilQuiet(installation, 5 * 60_000)
      await look()

      const all = await compared(installation, given.accepted)
      const { gatewayP95, caseSeconds } = await speedBetween(installation, new Date(end - Math.min(durationMs, 3_600_000)), new Date())
      const from = began + warmupMs
      const memory = installation.programs.map((_, program) => looks.map(({ at, programs }) => ({ at, value: programs[program]!.memoryBytes })))
      const grown = memory.map((samples) => growth(samples, from, end, averageMs))
      const slopes = memory.map((samples) => slopePerHour(samples.filter(({ at }) => at <= end), from))
      const [first, last] = [looks.find(({ at }) => at >= from) ?? looks[0]!, looks.at(-1)!]
      const files = (one: Look) => Math.max(...one.programs.map((program) => program.files ?? 0))
      return {
        load: { ...A2.plan(scale), cases: count },
        limits: about.limits,
        environment: { ...about.environment, warmupMinutes: warmupMs / 60_000, averageMinutes: averageMs / 60_000, looks: looks.length },
        metrics: {
          ...safetyMetrics(all, { given: count, accepted: given.accepted.size, open }),
          'agents.memory_growth.ratio': grown.some((one) => one === null) ? null : Math.round(Math.max(...(grown as number[])) * 10_000) / 10_000,
          'agents.memory_slope_mib_per_hour': slopes.some((one) => one === null) ? null : Math.round((Math.max(...(slopes as number[])) / MIB) * 100) / 100,
          'agents.memory_mib': Math.round(Math.max(...looks.flatMap(({ programs }) => programs.map(({ memoryBytes }) => memoryBytes))) / MIB),
          'agents.connections.most': Math.max(...looks.map(({ connections }) => connections)),
          'agents.connections.grown': last.connections - first.connections,
          'agents.files.grown': files(last) - files(first),
          'agents.gateway.p95_ms': gatewayP95,
          'agents.case.p95_s': caseSeconds.p95,
          'agents.database_mib': Math.round(last.databaseBytes / MIB),
          'agents.objects_mib': Math.round(folderBytes(`${installation.folder}/objects`) / MIB),
        },
        notes: [...given.tally.notes(), ...approver.tally.notes().map((note) => `the person: ${note}`), ...all.result.examples],
      }
    }),
}
