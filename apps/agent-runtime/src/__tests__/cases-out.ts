/** Tests out of real cases, as far as somebody has brought them (QUA-3). */
import type { CaseSetProblem, CaseTestDone, CaseTestProblem, Right } from '@nexgile/agent-runtime/case-tests'
import { hasFeature } from '../features.ts'
import type { Program } from '../program.ts'
import { listCaseSetRuns, noteCaseTestLeaves, noteCaseTestSent, noteCaseTestWaits } from '@nexgile/agent-runtime/store'
import type { SQL } from 'bun'
import { addPerson } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { recordedRun, type RecordedOptions } from './recorded-run.ts'

const releases = new WeakMap<Program, Promise<string>>()
/** A run of the example "refund" that is over, with its package there. */
export async function refundThatWas(program: Program, options: RecordedOptions = {}): Promise<string> {
  if (!releases.has(program)) releases.set(program, installedRelease(program))
  return recordedRun(program, { release: { id: await releases.get(program)!, package: 'refund' }, ...options })
}

export const AS_IT_WAS: Right = { isAsItWas: true, text: '', actions: [] }
export const doneOr = (result: CaseTestDone | CaseTestProblem | CaseSetProblem): CaseTestDone => {
  if ('problem' in result) throw new Error(JSON.stringify(result))
  return result
}

export interface CaseOut {
  id: string
  revision: number
  run: string
  path: string
  /** Who has made it and asked for the second look. */
  by: string
}
/** One of a case of its own. `state`: how far it is. In an area without this part nobody can make one: there it is the name of none. */
export async function caseOut(program: Program, state: 'draft' | 'asked' | 'agreed' = 'draft', run?: string, area = 'finance'): Promise<CaseOut> {
  const { caseTests } = program.runtime
  const [maker, other] = [await addPerson(program, 'Olga', { [area]: ['operator'] }), await addPerson(program, 'Omar', { [area]: ['operator'] })]
  const runId = run ?? (await refundThatWas(program))
  if (!hasFeature(program.runtime.settings, area, 'quality')) return { id: 'none', revision: 1, run: runId, path: `/api/v1/areas/${area}/case-tests/none`, by: maker.id }
  const signal = new AbortController().signal
  let one = doneOr(await caseTests.make(area, { runId, by: maker.id }, signal))
  if (state !== 'draft') one = doneOr(await caseTests.ask(area, one, { right: AS_IT_WAS, by: maker.id }, signal))
  if (state === 'agreed') one = doneOr(await caseTests.agree(area, one, { by: other.id }, signal))
  return { ...one, run: runId, path: `/api/v1/areas/${area}/case-tests/${one.id}`, by: maker.id }
}

export interface SetOut extends Omit<CaseOut, 'run'> {
  runs: string[]
  /** One of its tests. */
  test: string
}
/** A set of tests out of these runs, or out of two cases of the example "refund" (EVA-6). */
export async function setOut(program: Program, state: 'draft' | 'asked' = 'draft', runs?: readonly string[], area = 'finance'): Promise<SetOut> {
  const { caseSets, store } = program.runtime
  const maker = await addPerson(program, 'Olga', { [area]: ['operator'] })
  const those = runs ? [...runs] : [await refundThatWas(program, { input: { invoiceId: 'INV-1', reason: 'The lamp came twice' } }), await refundThatWas(program, { input: { invoiceId: 'INV-2', reason: 'The gate to the yard is broken' } })]
  const path = (id: string): string => `/api/v1/areas/${area}/case-sets/${id}`
  if (!hasFeature(program.runtime.settings, area, 'quality')) return { id: 'none', revision: 1, runs: those, test: 'none', path: path('none'), by: maker.id }
  const signal = new AbortController().signal
  const mayRead = async (some: readonly string[]) => new Set(some)
  const begun = await caseSets.make(area, { finder: {}, runs: those, package: null }, { id: crypto.randomUUID(), name: 'After the new form', by: maker.id, chosen: { filter: null, searched: false, named: those.length, most: 500, round: null }, plan: 'lot', most: 500 }, mayRead, signal)
  if (!('set' in begun)) throw new Error(`No set was begun: ${begun.kind}`)
  const { id } = begun.set
  // the program does it, or this one where its parts do not run
  for (const until = performance.now() + 30_000; (await caseSets.get(area, id))!.state === 'making'; await Bun.sleep(20)) {
    if (performance.now() > until) throw new Error('The set was not made.')
    await caseSets.work(area, signal)
  }
  const tests = (await store.inArea(area, (tx) => listCaseSetRuns(tx, id, { states: ['made'] }))).map(({ test }) => test!)
  let { revision } = (await caseSets.get(area, id))!
  if (state === 'asked') {
    for (const test of tests) await caseSets.open(area, id, test, { by: maker.id })
    revision = doneOr(await caseSets.ask(area, { id, revision }, { by: maker.id }, mayRead, signal)).revision
  }
  return { id, revision, runs: those, test: tests[0]!, path: path(id), by: maker.id }
}

/** What came of it on the way to Studio, without a Studio: it has it, or it waits because of `problem`. */
export async function wayOfCase(program: Program, area: string, id: string, problem: string | null = null): Promise<void> {
  const { store, clock } = program.runtime
  await store.inArea(area, async (tx) => {
    const at = clock.now()
    if (problem === null) {
      await noteCaseTestLeaves(tx, id, at)
      await noteCaseTestSent(tx, id, at)
    } else await noteCaseTestWaits(tx, id, { problem, nextAt: new Date(at.getTime() + 3_600_000), isAway: problem === 'away' })
  })
}

/** So many tests out of runs of the package `service`, a quarter of them in each state, made an hour apart. Nobody can open them: only their rows are there. */
export async function manyCaseTests(sql: SQL, area: string, { by, other, count }: { by: string; other: string; count: number }): Promise<void> {
  const [{ id: release, digest, version }] = await sql`select id, digest, version from releases where area_id = ${area} and package = 'service' limit 1`
  await sql.begin(async (tx: SQL) => {
    // the rows are written as they stand at last
    await tx`set local session_replication_role = replica`
    await tx`create temporary table made on commit drop as select i, 'given-' || ${area}::text || '-' || lpad((${count}::int - i)::text, 5, '0') as id, now() - i * interval '1 hour' as at, (array['draft', 'asked', 'agreed', 'sent'])[i % 4 + 1] as state from generate_series(1, ${count}::int) i`
    await tx`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at) select ${area}, id, 'service', 'help-desk', 'case-' || i, id, at, at from made`
    await tx`insert into runs (area_id, id, case_id, release_id, package, workflow, state, started_by_kind, started_by, input, created_at, started_at, ended_at) select ${area}, id, id, ${release}, 'service', 'help-desk', 'done', 'event', 'trigger-1', '{}', at, at, at from made`
    await tx`insert into case_tests (area_id, id, run_id, package, version, release_digest, state, body, made_by, made_at, changed_at, asked_by, asked_at, agreed_by, agreed_at, tried_at, sent_at)
      select ${area}, gen_random_uuid(), id, 'service', ${version}, ${digest}, state, 'x', ${by}, at, at,
        case when state <> 'draft' then ${by} end, case when state <> 'draft' then at end, case when state in ('agreed', 'sent') then ${other} end, case when state in ('agreed', 'sent') then at end, case when state = 'sent' then at end, case when state = 'sent' then at end from made`
  })
  await sql`analyze case_tests`
}
