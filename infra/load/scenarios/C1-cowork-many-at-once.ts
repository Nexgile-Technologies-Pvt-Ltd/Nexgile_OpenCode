/**
 * C1 (LST-4, #2404): Cowork with many at once. 2,000 people have the app open, 400 threads are at work, alarms send 50 messages a second to the
 * addresses of tasks, 200 pull requests an hour get a review, 100 apps are shared, and 1,000 programs wait for a change of their thread. One organisation
 * makes nine tenths of it. Then things break, one at a time and together, and after each trouble both sides have to say the same within five minutes.
 *
 * It starts all of it by itself (infra/load/cowork) and needs Docker on Linux. No model is asked. It writes the page of the walk beside its result.
 * `COWORK_TROUBLES`: which troubles, such as `database;api,git` (`none`; all without it). `COWORK_STEPS`: by what the load is raised at the end, such as
 * `all:2,3;threads:2,4` (`none`; each part for itself and then all of them without it).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pageOf } from '../cowork/page.ts'
import { ORDER, TROUBLES, type TroubleId } from '../cowork/troubles.ts'
import { PARTS } from '../cowork/load.ts'
import { walk, type Steps } from '../cowork/walk.ts'
import { sizeAt } from '../cowork/world.ts'
import { LOAD_DIR } from '../result.ts'
import type { Scenario } from './types.ts'

const STEPS: readonly Steps[] = [
  { part: 'people', factors: [2, 4, 8] }, { part: 'messages', factors: [2, 4, 8] }, { part: 'threads', factors: [2, 3, 4] }, { part: 'pullRequests', factors: [5, 20, 60] },
  { part: 'previews', factors: [4, 8, 16] }, { part: 'waitingCalls', factors: [2, 4, 8] }, { part: 'all', factors: [1.5, 2, 3, 4] },
]

export function stepsOf(said: string | undefined): readonly Steps[] {
  if (said === undefined || said === '') return STEPS
  if (said === 'none') return []
  return said.split(';').map((some) => {
    const [name, by = ''] = some.split(':')
    const part = (['all', ...PARTS] as const).find(one => one === name)
    const factors = by.split(',').map(Number)
    if (!part || !factors.every(factor => factor > 0)) throw new Error(`COWORK_STEPS says ${some}. It is a part (all, ${PARTS.join(', ')}), a colon, and by what it is raised: threads:2,4`)
    return { part, factors }
  })
}

export function troublesOf(said: string | undefined): ReadonlyArray<readonly TroubleId[]> {
  if (said === undefined || said === '') return ORDER
  if (said === 'none') return []
  return said.split(';').map(some => some.split(',').map((id) => {
    if (!(id in TROUBLES)) throw new Error(`COWORK_TROUBLES names ${id}, which is none of ${Object.keys(TROUBLES).join(', ')}`)
    return id as TroubleId
  }))
}

export const C1: Scenario = {
  id: 'C1',
  title: 'Cowork: many at once, and things that break',
  startsItsOwn: true,
  defaultDurationSeconds: { local: 300, staging: 1_800 },
  plan: scale => ({ ...sizeAt(scale) }),
  run: async ({ scale, durationMs, log }) => {
    const steps = stepsOf(process.env.COWORK_STEPS)
    const run = await walk({ size: sizeAt(scale), quietMs: durationMs, troubles: troublesOf(process.env.COWORK_TROUBLES), steps, log })
    const at = new Date()
    const folder = join(LOAD_DIR, 'results', 'local')
    mkdirSync(folder, { recursive: true })
    const page = join(folder, `C1-${at.toISOString().replace(/[:.]/g, '-')}.html`)
    writeFileSync(page, pageOf(run, at))
    log(`the page of the walk: ${page}`)
    const { quiet, troubles } = run
    const every = [quiet.comparison, ...troubles.map(one => one.comparison)]
    const count = (kind: string) => every.flatMap(({ differences }) => differences).filter(one => one.kind === kind).reduce((sum, one) => sum + one.count, 0)
    const gaveWay = (part: string) => run.steps.find(step => step.part === part && step.gaveWay)?.factor ?? null
    return {
      load: C1.plan(scale),
      limits: { databaseConnectionsPerProgram: Number(process.env.DATABASE_POOL_MAX ?? 20), messagesPerAddressAndMinute: 3_600, messagesThatWaitPerAddress: 1_000 },
      environment: { programs: 'platform-api twice as api and once as worker', database: 'PostgreSQL 16 in a container, its disk in the memory of the machine' },
      metrics: {
        'cowork.requests': quiet.requests, 'cowork.error_ratio': quiet.requests === 0 ? null : quiet.failed / quiet.requests,
        'cowork.answer.p95_ms': quiet.large.p95, 'cowork.neighbour.p95_ms': quiet.neighbours.p95, 'cowork.to_the_run.p95_ms': quiet.toTheRun.p95, 'cowork.messages_per_second': quiet.messagesPerSecond,
        'cowork.lost': count('lost'), 'cowork.doubled': count('doubled'), 'cowork.differs': count('differs'), 'cowork.hangs': count('hangs'),
        'cowork.not_right_in_time': every.filter(({ afterMs }) => afterMs === null).length + run.steps.filter(({ afterMs }) => afterMs === null).length, 'cowork.slowest_repair_ms': Math.max(...every.map(({ afterMs }) => afterMs ?? 0)),
        'cowork.leaks': run.leaks.length, 'cowork.answers_read': run.answersRead, 'cowork.hung': run.hung, 'cowork.wordless': run.wordless.length, 'cowork.given_up': run.givenUp.length,
        'cowork.streams': quiet.streams, 'cowork.threads_at_work': quiet.threadsAtWork, 'cowork.waited_for_a_connection': quiet.waited,
        ...Object.fromEntries(['all', ...PARTS].map(part => [`cowork.gave_way_at.${part}`, gaveWay(part)])),
      },
      notes: [
        ...quiet.routes.slice(0, 25).map(one => `${one.name}: p50 ${one.p50} ms, p95 ${one.p95} ms, p99 ${one.p99} ms of ${one.count}`),
        ...quiet.failures.map(one => `failed ${one.what}, ${one.count} times: ${one.example}`),
        ...troubles.map(one => `${one.what}: ${one.comparison.afterMs === null ? 'not right in time' : `right after ${Math.round(one.comparison.afterMs / 1000)} s`}, ${one.failed} requests failed meanwhile`),
        ...every.flatMap(({ differences }) => differences.map(one => `${one.kind}: ${one.what}, ${one.count} times, such as ${one.example}`)),
        ...run.steps.map(one => `${one.part}, ${one.factor} times: ${one.requestsPerSecond} requests a second, p95 ${one.p95} ms, to the run ${one.toTheRunP95} ms, processors ${JSON.stringify(one.processors)}${one.gaveWay ? `; it gave way: ${one.gaveWay}` : ''}`),
        ...run.limits.map(one => `limit met ${one.count} times: ${one.sentence}`), ...run.leaks.map(one => `leak: ${one}`), ...run.wordless.map(one => `no sentence: ${one}`), ...run.givenUp.map(one => `given up: ${one}`),
        ...run.queries.map(one => `query ${one.name}: ${one.seconds.toFixed(1)} s in all, ${one.count} times, ${one.meanMs.toFixed(1)} ms each`),
        ...run.fullTables.map(one => `read as a whole: ${one.table} with ${one.size} rows, ${one.times} times: ${one.question ?? 'no plan was written'}`),
        ...run.alarms.map(one => `alarm ${one.name} (${one.severity}): ${one.state} for ${Math.round((one.to - one.from) / 1000)} s`), ...run.brokenAlarms.map(one => `an alarm that cannot ring: ${one}`),
      ],
    }
  },
}
