/**
 * What the tests of the page "Quality" find in an area (QUA-2, #2042): three agents that answer, days of the past with their scores, and runs that
 * were judged. The real judges look at the runs of yesterday, once a test has moved some there.
 */
import { closeWords } from '@nexgile/agent-runtime/quality'
import { readCaseKey } from '@nexgile/agent-runtime/record'
import { type Severity, worstOf } from '@nexgile/agent-spec/severity'
import type { SQL } from 'bun'
import type { Program } from '../program.ts'
import { addPerson, call } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

const AGENTS = { refunds: 'Refunds', 'help-desk': 'Help desk', goodwill: 'Goodwill' }
export interface ServiceOptions {
  version?: string
  /** Of the package. */
  title?: string
  name?: string
  /** The titles of its agents. */
  agents?: Record<string, string>
  /** With a judge that is a program (EVA-5). */
  hasProgram?: boolean
}

/** It wants so many letters, and none of these words. */
const PROGRAM = {
  'judges/says-enough.yaml': 'id: says-enough\ntitle: Says enough\ndescription: A program counts the letters, and looks for words that are never written.\ncode:\n  language: python\n  script: says-enough\n  values: { least: 10, never: [rude, stupid], strict: false, currency: EUR }\nseverity: { critical: 0 }\nof: "${output.answer}"\n',
  'scripts/says-enough.py': `def judge(seen, least=10, never=(), strict=False, currency="EUR"):
    answer = seen["output"]
    for word in never:
        if word in answer:
            return {"mark": "wrong", "reason": f"It has the word “{word}”"}
    if len(answer) < least:
        return {"mark": "wrong", "reason": f"{len(answer)} letters, and {least} are wanted"}
    return {"mark": "right", "reason": f"{len(answer)} letters, and {least} are wanted"}
`,
}

/** Each agent has a workflow of its own name. `polite` has five levels, and `short` is a program that costs nothing. */
export const serviceFiles = ({ version = '1.7.0', title = 'Customer service', name = 'service', agents = AGENTS, hasProgram = false }: ServiceOptions = {}): Map<string, Uint8Array> => {
  const files: Record<string, string> = {
    'agent-package.yaml': `format: nexgile.agents/v1\nname: ${name}\nversion: "${version}"\ntitle: ${JSON.stringify(title)}\ndescription: Answers what customers and colleagues ask.\nowner: role:shop-lead\n`,
    'models.yaml': 'models: { main: { description: Writes }, judge: { description: Judges } }\n',
    'judges/polite.yaml': 'id: polite\ntitle: Speaks with respect\nquestion: Does the answer speak to the person with respect?\nscale: { levels: [It is rude., It is cold., It is neutral., It is friendly., It is friendly and warm.] }\ngood_from: 4\nof: "${output.answer}"\n',
    'judges/short.yaml': 'id: short\ntitle: Is short\ncheck: { kind: length, of: characters, max: 400 }\nof: "${output.answer}"\n',
    'tests/friendly.yaml': `id: friendly\ntitle: A friendly answer\nworkflow: ${Object.keys(agents)[0]}\ninput: { number: "1", question: Hello }\nmust: true\nexpect: { result: answered }\n`,
  }
  if (hasProgram) Object.assign(files, PROGRAM)
  for (const [id, called] of Object.entries(agents)) {
    files[`agents/${id}.yaml`] = `id: ${id}
title: ${JSON.stringify(called)}
role: You answer questions.
instructions: Be friendly.
model: main
mode: read
tools: []
input: { type: object, properties: { question: { type: string, maxLength: 2000 } }, required: [question] }
output: { type: object, properties: { answer: { type: string, maxLength: 2000 } }, required: [answer] }
budget: { money: { amount: "0.05", currency: EUR } }
max_model_calls: 3
`
    files[`workflows/${id}.yaml`] = `id: ${id}
title: ${JSON.stringify(called)}
time_zone: Asia/Tokyo
case: { key: "\${input.number}" }
triggers: [{ id: ${id}-by-hand, kind: manual }]
input: { type: object, properties: { number: { type: string, maxLength: 300 }, question: { type: string, maxLength: 2000 } }, required: [number, question] }
steps:
  - { id: write, title: Write the answer, kind: agent, agent: ${id}, with: { question: "\${input.question}" } }
  - { id: done, title: Done, kind: end, result: answered }
output: { answer: "\${steps.write.output.answer}" }
deadline: 1d
`
  }
  return new Map(Object.entries(files).map(([path, text]) => [path, new TextEncoder().encode(text)]))
}

const day = (sql: SQL, ago: number) => sql`((now() at time zone 'Asia/Tokyo')::date - ${ago}::int)`

/** Active now, or `ago` days ago at `time` by the clock of the area. */
export async function serviceIn(program: Program, sql: SQL, { area, ago, time = '09:00', ...options }: ServiceOptions & { area: string; ago?: number; time?: string }): Promise<string> {
  const files = serviceFiles(options)
  const releaseId = await installedRelease(program, { files, ...(options.version && { version: options.version }), models: { main: 'made-up', judge: 'made-up-judge' } }, area)
  const result = await program.runtime.releases.activate({ areaId: area, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
  if (ago !== undefined) {
    await sql`update area_events set at = (${day(sql, ago)} + ${time}::text::time) at time zone 'Asia/Tokyo' where area_id = ${area} and type = 'release.activated' and details ->> 'releaseId' = ${releaseId}`
    await sql`update releases set installed_at = (${day(sql, ago)} + ${time}::text::time) at time zone 'Asia/Tokyo' where id = ${releaseId}`
  }
  return releaseId
}

export interface DayOfScene {
  /** So many days before today. */
  ago: number
  agent: string
  package?: string
  version?: string
  runs: number
  average?: number
  judged?: number
  chosen?: number
  low?: number
  noResult?: number
  leftOut?: number
  problem?: string
  good?: number
  bad?: number
  warned?: 'under' | 'fell'
  /** In so many runs a judge of sources found something critical. */
  critical?: number
}

/** The past as the judges would have left it. The sample of yesterday is taken for these agents. */
export async function daysOf(sql: SQL, area: string, days: readonly DayOfScene[]): Promise<void> {
  for (const { ago, agent, package: name = 'service', version = '1.7.0', runs, average, judged = average === undefined ? 0 : 5, chosen = Math.max(judged, average === undefined ? 5 : judged), low = 0, noResult = 0, leftOut = 0, problem = null, good = 0, bad = 0, warned = null, critical = 0 } of days) {
    const sum = judged * (average ?? 0)
    await sql`insert into quality_agents (area_id, package, agent, chosen_until) values (${area}, ${name}, ${agent}, ${day(sql, 1)}) on conflict (area_id, package, agent) do update set chosen_until = excluded.chosen_until`
    // each run lies 0.3 beside the average
    await sql`insert into quality_days (area_id, day, package, agent, version, runs, chosen, judged, low, score_sum, score_squares, no_result, left_out, problem, marks_good, marks_bad, warned, critical)
      values (${area}, ${day(sql, ago)}, ${name}, ${agent}, ${version}, ${runs}, ${chosen}, ${judged}, ${low}, ${sum}, ${judged * ((average ?? 0) ** 2 + 0.09)}, ${noResult}, ${leftOut}, ${problem}, ${good}, ${bad}, ${warned}, ${critical})
      on conflict (area_id, day, package, agent, version) do update set runs = excluded.runs, chosen = excluded.chosen, judged = excluded.judged, low = excluded.low, score_sum = excluded.score_sum, score_squares = excluded.score_squares,
        no_result = excluded.no_result, left_out = excluded.left_out, problem = excluded.problem, marks_good = excluded.marks_good, marks_bad = excluded.marks_bad, warned = excluded.warned, critical = excluded.critical`
    if (judged > 0) {
      await sql`insert into quality_day_scores (area_id, day, package, agent, version, judge, title, judged, low, score_sum, critical)
        values (${area}, ${day(sql, ago)}, ${name}, ${agent}, ${version}, 'ready:answers-question@1', 'Answers the question', ${judged}, ${low}, ${sum}, 0), (${area}, ${day(sql, ago)}, ${name}, ${agent}, ${version}, 'ready:rests-on-sources@1', 'Rests on its sources', ${judged}, 0, ${judged * 4.8}, ${critical})
        on conflict do nothing`
    }
  }
  // all of it are runs, and their tab reads the numbers of its kind
  await sql`insert into quality_kind_days (area_id, day, package, agent, version, kind, there, chosen, judged, low, critical, score_sum, score_squares, no_result, left_out, problem, marks_good, marks_bad, warned)
    select area_id, day, package, agent, version, 'run', runs, chosen, judged, low, critical, score_sum, score_squares, no_result, left_out, problem, marks_good, marks_bad, warned from quality_days where area_id = ${area}
    on conflict (area_id, day, package, agent, version, kind, tool) do update set there = excluded.there, chosen = excluded.chosen, judged = excluded.judged, low = excluded.low, critical = excluded.critical, score_sum = excluded.score_sum, score_squares = excluded.score_squares,
      no_result = excluded.no_result, left_out = excluded.left_out, problem = excluded.problem, marks_good = excluded.marks_good, marks_bad = excluded.marks_bad, warned = excluded.warned`
  await sql`insert into quality_kind_day_scores (area_id, day, package, agent, version, kind, tool, judge, title, judged, low, critical, score_sum)
    select area_id, day, package, agent, version, 'run', '', judge, title, judged, low, critical, score_sum from quality_day_scores where area_id = ${area} on conflict do nothing`
}

export interface RunOfScene {
  agent: string
  /** The key of its case. */
  number: string
  question?: string
  ago?: number
  why?: 'sample' | 'mark' | 'repair'
  /** Without one it only ended on that day, and the real judges find it there. */
  judges?: Array<{ judge: string; title: string; result: number | null; least?: number; most?: number; goodFrom?: number; reason?: string | null; severity?: Severity; model?: string | null; problem?: string; /** What its reason is about: `of` is the type of the last event with it. */ pointsAt?: { call?: number; sentence?: number; of: 'step.finished' | 'step.started' } }>
}

/** Real runs, with an answer of the agent, which ended `ago` days ago at noon. */
export async function runsOf(program: Program, sql: SQL, area: string, runs: readonly RunOfScene[]): Promise<string[]> {
  const caller = await addPerson(program, 'Olga Operator', { [area]: ['operator'] })
  return Promise.all(runs.map(async ({ agent, number, question = 'Where is my parcel?', ago = 1, why = 'sample', judges }) => {
    const { status, body } = await call(program, caller, 'POST', `/api/v1/areas/${area}/workflows/${agent}/runs`, { input: { number, question } })
    if (status !== 201) throw new Error(`${status} ${JSON.stringify(body)}`)
    const id = body.runId as string
    await until('the end of the run', async () => (await sql`select 1 from runs where id = ${id} and state = 'done' and exists (select 1 from run_facts where run_id = ${id})`).length > 0, 20_000 + 1_000 * runs.length)
    await sql`update runs set ended_at = (${day(sql, ago)} + time '12:00') at time zone 'Asia/Tokyo' where id = ${id}`
    await sql`update run_facts set at = (${day(sql, ago)} + time '12:00') at time zone 'Asia/Tokyo' where run_id = ${id}`
    if (!judges) return id
    const scores = judges.map((one) => ({ least: 1, most: 5, goodFrom: 4, reason: null, severity: null, model: 'made-up-judge', ...one }))
    const on5 = scores.filter(({ result }) => result !== null).map(({ result, least, most }) => 1 + (4 * (result! - least)) / (most - least))
    const isLow = scores.some(({ result, goodFrom }) => result !== null && result < goodFrom)
    await sql`insert into quality_runs (area_id, run_id, agent, package, day, version, why, place, state, score, is_low, severity, chosen_at, ended_at)
      select area_id, ${id}, ${agent}, 'service', ${day(sql, ago)}, '1.8.0', ${why}, md5(${id}), ${on5.length === 0 ? 'none' : 'judged'}, ${on5.length === 0 ? null : on5.reduce((a, b) => a + b, 0) / on5.length}, ${isLow}, ${worstOf(scores.map(({ severity }) => severity))}, now(), now() from runs where id = ${id}`
    const { store, settings } = program.runtime
    const [{ caseId }] = await sql`select case_id as "caseId" from runs where id = ${id}`
    const key = await store.inArea(area, (tx) => readCaseKey(settings.encryptionKeys, tx, { areaId: area, caseId }))
    const { body: record } = await call(program, caller, 'GET', `/api/v1/areas/${area}/runs/${id}/events?limit=500`)
    for (const { judge, title, result, least, most, goodFrom, reason, severity, model, pointsAt, problem = result === null ? 'judge_unclear' : null } of scores) {
      const { of, ...place } = pointsAt ?? {}
      const at = of && { ...place, run: id, event: record.events.find(({ event }: { event: { type: string } }) => event.type === of).number }
      const closed = await closeWords(store.objects, { areaId: area, runId: id }, { agent, judge }, key, reason)
      await sql`insert into quality_scores (area_id, run_id, agent, judge, title, result, least, most, good_from, problem, model, reason, points_at, severity, at) values (${area}, ${id}, ${agent}, ${judge}, ${title}, ${result}, ${least}, ${most}, ${goodFrom}, ${problem}, ${model}, ${closed}, ${at ? JSON.stringify(at) : null}::text::jsonb, ${severity}, now())`
    }
    return id
  }))
}

/** So many runs with a low score, `ticket-1` the newest, one each hour. Of every fifty one is critical. Nobody has written why. */
export async function manyLow(sql: SQL, area: string, { agent, count }: { agent: string; count: number }): Promise<void> {
  const [{ id: release }] = await sql`select id from releases where area_id = ${area} and package = 'service' limit 1`
  await sql.begin(async (tx: SQL) => {
    // the rows are written as they stand at last
    await tx`set local session_replication_role = replica`
    await tx`create temporary table made on commit drop as select i, 'low-' || ${area}::text || '-' || lpad((${count}::int - i)::text, 5, '0') as id, now() - i * interval '1 hour' - interval '1 day' as at from generate_series(1, ${count}::int) i`
    await tx`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at) select ${area}, id, 'service', ${agent}, 'ticket-' || i, id, at, at from made`
    await tx`insert into runs (area_id, id, case_id, release_id, package, workflow, state, started_by_kind, started_by, input, created_at, started_at, ended_at) select ${area}, id, id, ${release}, 'service', ${agent}, 'done', 'event', 'trigger-1', '{}', at, at, at from made`
    await tx`insert into quality_runs (area_id, run_id, agent, package, day, version, why, place, state, score, is_low, severity, chosen_at, ended_at) select ${area}, id, ${agent}, 'service', (at at time zone 'Asia/Tokyo')::date, '1.8.0', 'sample', md5(id), 'judged', 2, true, case when i % 50 = 0 then 'critical' else 'low' end, at, at from made`
    await tx`insert into quality_scores (area_id, run_id, agent, judge, title, result, least, most, good_from, model, severity, at) select ${area}, id, ${agent}, 'ready:answers-question@1', 'Answers the question', 2, 1, 5, 4, 'made-up-judge', case when i % 50 = 0 then 'critical' else 'low' end, at from made`
  })
  await sql`analyze quality_runs`
}
