/**
 * M1 (PRV-4, #2479): the company map on a Monday at eight. 50 people ask over the five systems of the made-up company, 200 kept answers are due in the same minute, 5 drafts are worked on and 10
 * programs ask for numbers. Then things break, one at a time and two together, and 300 single questions are broken at a moment of chance. At the end the platform is made anew out of its backup.
 *
 * It starts all of it by itself (infra/load/company-map) and needs Docker on Linux. No model of a vendor is asked. It writes the page of the walk beside its result.
 * `COMPANY_MAP_TROUBLES`: which troubles, such as `away;slow,database` (`none`; all without it). `COMPANY_MAP_BREAKS`: how many single questions are broken (300 without it).
 * `COMPANY_MAP_SIZE`: `full` for 1,200,000 orders in place of 60,000. `COMPANY_MAP_OTHER_VERSION`: the folder of another checkout, for two versions beside each other. `COMPANY_MAP_SEED`: a whole number, for a company with other names and amounts (docs in README.md).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { linesOf, pageOf } from '../company-map/page.ts'
import { ORDER, TROUBLES, type TroubleId } from '../company-map/troubles.ts'
import { walk } from '../company-map/walk.ts'
import { sizeAt } from '../company-map/world.ts'
import { LOAD_DIR } from '../result.ts'
import type { Scenario } from './types.ts'

const BREAKS = 300

export function troublesOf(said: string | undefined): ReadonlyArray<readonly TroubleId[]> {
  if (said === undefined || said === '') return ORDER
  if (said === 'none') return []
  return said.split(';').map((some) => some.split(',').map((id) => {
    if (!(id in TROUBLES)) throw new Error(`COMPANY_MAP_TROUBLES names ${id}, which is none of ${Object.keys(TROUBLES).join(', ')}`)
    return id as TroubleId
  }))
}
const wholeNumber = (name: string, said: string): number => {
  if (!/^\d{1,5}$/.test(said)) throw new Error(`${name} says ${said}. It is a whole number, such as 300`)
  return Number(said)
}
export const breaksOf = (said: string | undefined): number => (said === undefined || said === '' ? BREAKS : wholeNumber('COMPANY_MAP_BREAKS', said))

export function sizeOf(said: string | undefined): 'small' | 'full' {
  if (said === undefined || said === '' || said === 'small') return 'small'
  if (said === 'full') return 'full'
  throw new Error(`COMPANY_MAP_SIZE says ${said}. It is small or full`)
}

export const M1: Scenario = {
  id: 'M1',
  title: 'Company map: many at once, and things that break',
  startsItsOwn: true,
  defaultDurationSeconds: { local: 300, staging: 1_800 },
  plan: (scale) => { const { people, schedules, drafts, programs } = sizeAt(scale); return { people, schedules, drafts, programs } },
  run: async ({ scale, durationMs, log }) => {
    const seed = process.env.COMPANY_MAP_SEED
    const run = await walk({ size: { ...sizeAt(scale, sizeOf(process.env.COMPANY_MAP_SIZE)), ...(seed && { seed: wholeNumber('COMPANY_MAP_SEED', seed) }) }, quietMs: durationMs, troubles: troublesOf(process.env.COMPANY_MAP_TROUBLES), breaks: breaksOf(process.env.COMPANY_MAP_BREAKS), log })
    const at = new Date()
    const folder = join(LOAD_DIR, 'results', 'local')
    mkdirSync(folder, { recursive: true })
    const page = join(folder, `M1-${at.toISOString().replace(/[:.]/g, '-')}.html`)
    writeFileSync(page, pageOf(run, at))
    log(`the page of the walk: ${page}`)
    const { quiet, troubles, broken } = run
    const known = (value: number): number | null => (Number.isFinite(value) ? value : null)
    const wrongAfter = troubles.reduce((sum, { wrong }) => sum + wrong.length, 0)
    return {
      load: M1.plan(scale),
      limits: { connectionsToOneSourcePerProgram: 6, questionsOfOnePersonAtOnce: 3, closedProcessesAtOncePerProgram: 8, databaseConnectionsPerProgram: Number(process.env.DATABASE_POOL_MAX ?? 20) },
      environment: {
        programs: 'platform-api twice as api and once as worker', database: 'PostgreSQL 16 in a container, its disk in the memory of the machine',
        sources: `the five systems of Lumina Lamps (${run.size.company === 'full' ? '1,200,000 orders' : '60,000 orders'}), all of them databases in one PostgreSQL, each behind a door of its own`,
      },
      metrics: {
        'map.asked': quiet.asked, 'map.without_answer': quiet.without.length, 'map.wrong': quiet.wrong.length + wrongAfter,
        'map.one_source.p95_ms': known(quiet.one.p95), 'map.two_sources.p95_ms': known(quiet.two.p95), 'map.three_sources.p95_ms': known(quiet.three.p95), 'map.two_sources_over.p95_ms': known(quiet.twoOver.p95), 'map.two_sources_between_hours.p95_ms': known(quiet.twoBetween.p95),
        'map.number.p95_ms': known(quiet.numbers.p95), 'map.kept_answer.p95_ms': known(quiet.clock.p95), 'map.kept_answers': quiet.clock.count, 'map.drafts_done': quiet.drafts.ended, 'map.drafts_failed': quiet.drafts.failed,
        'map.memory_growth': quiet.minutes >= 10 ? Math.max(...Object.values(quiet.grew).map((share) => share ?? 0)) : null,
        ...Object.fromEntries(Object.entries(quiet.memoryMb).map(([name, mb]) => [`map.memory_mb.${name}`, mb])), ...Object.fromEntries(Object.entries(quiet.processors).map(([name, one]) => [`map.processors.${name}`, one])),
        'map.closed_processes': quiet.closed, 'map.connections_to_sources': quiet.connections.sources, 'map.connections_to_database': quiet.connections.platform,
        'map.differs': troubles.flatMap(({ comparison }) => comparison.differences).reduce((sum, { count }) => sum + count, 0), 'map.not_right_in_time': troubles.filter(({ comparison }) => comparison.afterMs === null || comparison.worksAfterMs === null).length,
        'map.works_again_ms': troubles.length === 0 ? null : Math.max(...troubles.map(({ comparison }) => comparison.worksAfterMs ?? Infinity).map((ms) => Math.min(ms, 3_600_000))),
        'map.breaks': broken?.breaks ?? 0, 'map.half_answers': broken?.wrong.length ?? 0, 'map.leaks': run.leaks.length, 'map.rows_kept': run.planted.length, 'map.left_behind': run.left.reduce((sum, { count }) => sum + count, 0),
        'map.restored_rows': run.restored.rows, 'map.restored_wrong': run.restored.wrong.length,
      },
      ...(quiet.minutes < 10 && { notCollected: { 'map.memory_growth': 'a run of less than ten minutes says nothing about it' } }),
      notes: [
        ...linesOf(run).map(({ what, number, isOk }) => `${isOk ? 'good' : 'NOT GOOD'}: ${what}: ${number}`),
        ...troubles.flatMap(({ what, sentences }) => sentences.slice(0, 3).map(({ said, count }) => `${what}, said ${count} times: ${said}`)),
        ...troubles.flatMap(({ what, comparison, wrong }) => [...comparison.differences.map((one) => `after ${what}: ${one.what}, ${one.count} times, such as ${one.example}`), ...wrong.map((one) => `during ${what}: ${one}`)]),
        ...[...quiet.without, ...quiet.wrong, ...(broken?.wrong ?? [])].slice(0, 50), ...run.leaks.map((one) => `leak: ${one}`), ...run.planted.map((one) => `kept: ${one}`), ...run.left.map((one) => `left behind: ${one.what}, ${one.count} times, such as ${one.example}`),
        ...run.restored.wrong.map((one) => `out of the backup: ${one}`), ...run.learned.left.map((one) => `left out of the questions: ${one}`),
      ],
    }
  },
}
