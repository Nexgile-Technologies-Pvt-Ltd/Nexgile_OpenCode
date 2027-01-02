/** PRV-4 (#2479): the numbers that whoever runs the platform reads of the questions to databases and to the company map, and that nobody's name, source, question or value stands in one of them. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { runAdmin } from '../../../admin/cli.ts'
import { lookAtHealth, startDataHealth } from '../../../data-connections/health.ts'
import { lookWhatIsDue } from '../../../data-connections/jobs.ts'
import { accountNo, type AcrossWorld, acrossWorld, ONE_SOURCE, TURNOVER_OF_OPEN } from './across-world.ts'

let a: AcrossWorld
beforeAll(async () => { a = await acrossWorld() }, 120_000)
afterAll(async () => { await a?.close() }, 60_000)
beforeEach(() => a.reset())

const text = (): string => a.deps.metrics.registry.render()
/** One number out of what the collector reads. */
function read(name: string, labels: Record<string, string> = {}): number {
  const all = Object.entries(labels).map(([label, value]) => `${label}="${value}"`)
  const lines = text().split('\n').filter((line) => (line.startsWith(`${name}{`) || line.startsWith(`${name} `)) && all.every((one) => line.includes(one)))
  return lines.reduce((sum, line) => sum + Number(line.slice(line.lastIndexOf(' ') + 1)), 0)
}
const asked = (state: string, reason = 'none'): number => read('data_questions_total', { system: 'postgresql', state, reason })
const across = (state: string, reason = 'none'): number => read('data_across_questions_total', { state, reason })
/** How much a number grew while `work` was done. */
async function grew(work: () => Promise<unknown>, ...of: Array<() => number>): Promise<number[]> {
  const before = of.map((one) => one())
  await work()
  return of.map((one, at) => one() - before[at]!)
}

test('a question over two sources counts once, and each question to a source once, with their times', async () => {
  const sent = async () => (await a.sql`select count(*)::int as n from data_questions`)[0]!.n as number
  const [whole, parts, wholes, times, together] = await grew(() => a.ask(TURNOVER_OF_OPEN), () => across('ok'), () => asked('ok'), () => read('data_across_question_seconds_count'), () => read('data_question_seconds_count', { system: 'postgresql' }), () => read('data_across_together_seconds_count'))
  expect({ whole, parts, wholes, times, together }).toEqual({ whole: 1, parts: await sent(), wholes: 1, times: await sent(), together: 1 })
  expect(await sent()).toBeGreaterThan(1)
  // the closed process is free again
  expect([read('data_together_processes'), read('data_together_waiting')]).toEqual([0, 0])
})

test('over one source nothing is put together; the same question with the same id counts once', async () => {
  const id = Bun.randomUUIDv7()
  expect(await grew(async () => { await a.ask(ONE_SOURCE, { id }); await a.ask(ONE_SOURCE, { id }) }, () => across('ok'), () => asked('ok'), () => read('data_across_together_seconds_count'))).toEqual([1, 1, 0])
})

test('why there was no answer: refused, over a limit, away, and nobody was asked for what is not in the map', async () => {
  const ask = (statement: string) => a.x.ask(a.crm.id, statement)
  expect(await grew(() => ask('delete from sales.accounts'), () => asked('refused', 'writes'), () => read('data_question_seconds_count'))).toEqual([1, 0])
  await a.limits(a.crm, { bytes: 1_000_000 })
  expect(await grew(() => ask('select * from sales.big a cross join sales.big b'), () => asked('over_limit', 'bytes'), () => read('data_question_seconds_count'))).toEqual([1, 0])
  await a.reset()
  expect(await grew(() => a.ask('select nothing from nowhere'), () => across('refused', 'not_understood'), () => asked('ok'))).toEqual([1, 0])
  const reader = a.erpShop.reader
  await a.erpShop.admin.query(`alter role ${reader} nologin; select pg_terminate_backend(pid) from pg_stat_activity where usename = '${reader}'`)
  a.x.env.sessions.forget(a.x.A, a.erp.id)
  expect(await grew(() => a.ask(ONE_SOURCE), () => across('failed', 'part'), () => asked('failed', 'sign_in'))).toEqual([1, 1])
  await a.erpShop.admin.query(`alter role ${reader} login`)
}, 60_000)

test('questions whose program was stopped count as lost, when the next one finds them', async () => {
  const id = Bun.randomUUIDv7()
  const release = await a.hold(a.erpShop)
  const gone = new AbortController()
  const answer = a.ask(TURNOVER_OF_OPEN, { id, env: { seenEveryMs: 60_000 }, signal: gone.signal })
  await a.runsIn(id, 'ERP')
  a.x.w.clock.now += 120_000
  expect(await grew(() => lookWhatIsDue(a.x.env), () => across('stopped', 'lost'), () => asked('stopped', 'connection_lost'))).toEqual([1, 1])
  // the one that was taken for dead says nothing more
  expect(await grew(async () => { gone.abort(); await release(); await answer }, () => read('data_across_questions_total'), () => read('data_questions_total'))).toEqual([0, 0])
}, 30_000)

test('open connections of this instance, by the kind of database, and none of a source that was forgotten', async () => {
  await a.ask(TURNOVER_OF_OPEN)
  const open = read('data_connections_open', { system: 'postgresql' })
  expect(open).toBeGreaterThanOrEqual(2)
  const inside = async () => Number((await a.erpShop.admin.query(`select count(*)::int as n from pg_stat_activity where usename in ('${a.erpShop.reader}', '${a.crmShop.reader}')`)).rows[0].n)
  expect(open).toBe(await inside())
  for (const { id } of [a.crm, a.erp]) a.x.env.sessions.forget(a.x.A, id)
  expect(read('data_connections_open')).toBe(0)
  // the series is still there
  expect(text()).toContain('data_connections_open{system="postgresql"} 0')
})

test('each minute: how the last check found each database, and answers by the clock and drafts that are late; nothing of an organisation that has it switched off', async () => {
  const { x, sql } = a
  const env = x.env
  expect((await lookAtHealth(env)).sources).toEqual([{ system: 'postgresql', state: 'ready', count: 2 }])

  const proof = (name: string) => JSON.stringify({ at: new Date(x.w.clock.now).toISOString(), onlyReads: true, steps: [{ name, state: 'no', code: null, message: 'Made up.' }], version: null, warnings: [] })
  const was = (await sql`select id, proof::text as proof from data_connections`) as unknown as Array<{ id: string; proof: string }>
  await sql`update data_connections set proof = ${proof('reached')}::text::jsonb where id = ${a.crm.id}`
  await sql`update data_connections set proof = ${proof('sign_in')}::text::jsonb where id = ${a.erp.id}`
  const sources = async () => (await lookAtHealth(env)).sources.map(({ state, count }) => `${state} ${count}`).sort()
  expect(await sources()).toEqual(['away 1', 'refused 1'])
  for (const one of was) await sql`update data_connections set proof = ${one.proof}::text::jsonb where id = ${one.id}`
  await sql`update data_connections set is_paused = true where id = ${a.crm.id}`
  expect(await sources()).toEqual(['paused 1', 'ready 1'])
  await sql`update data_connections set is_paused = false where id = ${a.crm.id}`

  const [page, order, run, draft] = Array.from({ length: 4 }, () => Bun.randomUUIDv7())
  const ago = (seconds: number) => new Date(x.w.clock.now - seconds * 1000)
  await sql`
    insert into data_pages (org_id, id, connection_id, title, statement, look, opens_with, kept, kept_rules, kept_at, created_by, created_at, updated_at)
    values (${x.A}, ${page!}, ${a.crm.id}, 'Made up', 'select 1', '{}', 'again', '{}', ${'a'.repeat(64)}, now(), ${a.editor.userId}, now(), now())`
  await sql`
    insert into data_schedules (org_id, id, page_id, person_id, days, minute, time_zone, goes_to, when_away, next_at, created_at, updated_at)
    values (${x.A}, ${order!}, ${page!}, ${a.editor.userId}, array[1]::smallint[], 480, 'UTC', 'me', 'later', ${ago(-3600)}, now(), now())`
  const late = async () => Math.round((await lookAtHealth(env)).clockLateSeconds)
  expect(await late()).toBe(0)
  await sql`insert into data_schedule_runs (org_id, id, schedule_id, due_at, state, next_try_at, created_at) values (${x.A}, ${run!}, ${order!}, ${ago(900)}, 'waiting', ${ago(900)}, now())`
  expect(await late()).toBe(900)
  // one that is asked at this moment, and one that waits until its database is there again, are not late
  await sql`update data_schedule_runs set held_by = 'one', held_until = ${ago(-60)} where id = ${run!}`
  expect(await late()).toBe(0)
  await sql`update data_schedule_runs set held_by = null, held_until = null, next_try_at = ${ago(-60)} where id = ${run!}`
  expect(await late()).toBe(0)
  // and nobody has written down that it is due
  await sql`update data_schedules set next_at = ${ago(300)} where id = ${order!}`
  expect(await late()).toBe(300)
  await sql`update data_schedules set paused = 'person', next_at = null where id = ${order!}`
  expect(await late()).toBe(0)

  await sql`
    insert into company_draft_runs (org_id, id, person_id, about, most_usd, state, phase, next_try_at, created_at) values (${x.A}, ${draft!}, ${a.editor.userId}, '{"sources":[]}', 1, 'waiting', 'tables', ${ago(1200)}, now())`
  const { drafts, draftLateSeconds } = await lookAtHealth(env)
  expect([drafts, Math.round(draftLateSeconds)]).toEqual([{ waiting: 1, asking: 0 }, 1200])
  await sql`update company_draft_runs set state = 'asking', next_try_at = null where id = ${draft!}`
  expect(await lookAtHealth(env)).toMatchObject({ drafts: { waiting: 0, asking: 1 }, draftLateSeconds: 0 })

  // the worker writes it into the numbers, and a kind that is gone stands at 0
  const ends: Array<() => unknown> = []
  const { sample } = startDataHealth({ ...a.deps, now: env.now, lifecycle: { onShutdown: (_name: string, end: () => unknown) => void ends.push(end) } as never }, 3_600_000)
  await sample()
  expect([read('data_sources', { system: 'postgresql', state: 'ready' }), read('company_map_drafts', { state: 'asking' })]).toEqual([2, 1])
  await a.flag('cloud.company_map', false)
  expect(await lookAtHealth(env)).toMatchObject({ sources: [{ state: 'ready', count: 2 }], drafts: { waiting: 0, asking: 0 } })
  await a.x.flag(false)
  expect(await lookAtHealth(env)).toEqual({ sources: [], slow: [], clockLateSeconds: 0, drafts: { waiting: 0, asking: 0 }, draftLateSeconds: 0 })
  await sample()
  expect(text()).toContain('data_sources{system="postgresql",state="ready"} 0')
  for (const end of ends) await end()
  await a.x.flag(true)
  await a.flag('cloud.company_map', true)
  await sql`delete from company_draft_runs`
  await sql`delete from data_pages`
}, 60_000)

test('ACR-9: who stood in line at a source, people and programs apart, how long the sources worked, and those that get fewer questions because they are slow', async () => {
  const turns = (kind: string, outcome: string) => () => read('data_turns_total', { kind, outcome })
  const worked = (kind: string) => () => read('data_source_work_seconds_total', { kind })
  const [taken, ofPrograms, waits, work, workOfPrograms] = await grew(() => a.ask(ONE_SOURCE), turns('person', 'taken'), turns('program', 'taken'), () => read('data_turn_wait_seconds_count', { kind: 'person' }), worked('person'), worked('program'))
  expect([taken, ofPrograms, waits, workOfPrograms]).toEqual([1, 0, 1, 0])
  expect(work).toBeGreaterThan(0)
  expect(await grew(() => a.ask(ONE_SOURCE, { isProgram: true }), turns('person', 'taken'), turns('program', 'taken'))).toEqual([0, 1])

  expect((await lookAtHealth(a.x.env)).slow).toEqual([])
  await a.sql`update data_source_load set slow_since = clock_timestamp(), slow_times = 4, looked_at = clock_timestamp() where connection_id = ${a.erp.id}`
  expect((await lookAtHealth(a.x.env)).slow).toEqual([{ system: 'postgresql', count: 1 }])
  // nobody has looked at it for a while, so it gets all of its questions again
  await a.sql`update data_source_load set looked_at = clock_timestamp() - interval '1 day' where connection_id = ${a.erp.id}`
  expect((await lookAtHealth(a.x.env)).slow).toEqual([])
  await a.sql`update data_source_load set slow_since = null, slow_times = null where connection_id = ${a.erp.id}`
}, 30_000)

test('no number names a person, an organisation, a source, an entry, a question or a value', () => {
  const all = text().split('\n').filter((line) => /^(data_|company_map_)/.test(line))
  expect(all.length).toBeGreaterThan(40)
  const labels = new Set(all.flatMap((line) => [...line.matchAll(/([a-z_]+)="([^"]*)"/g)].map(([, name, value]) => (name === 'le' ? 'le' : `${name}=${value}`))))
  for (const one of labels) expect([one, one === 'le' || /^(system=(postgresql|gone)|state=[a-z_]+|reason=[a-z_]+|kind=(person|program)|outcome=[a-z_]+)$/.test(one)]).toEqual([one, true])
  const said = all.join('\n')
  for (const word of [a.x.A, a.crm.id, a.erp.id, 'CRM', 'ERP', a.editor.userId, 'acme', 'turnover', 'invoice', 'sales', accountNo(13), 'North']) expect([word, said.toLowerCase().includes(word.toLowerCase())]).toEqual([word, false])
})

test('whoever turns the map on hears when the rows of several sources cannot be put together on this machine, and nothing when they can', async () => {
  const said: string[] = []
  const turn = async (more: string[], why?: string | null): Promise<number> => {
    said.length = 0
    return runAdmin(['flags', 'set', 'cloud.company_map', ...more, '--reason', 'For the test', '--operator', 'ops@nexgile.test'], {}, {
      io: { out: () => undefined, err: (line) => void (line.startsWith('{') || said.push(line)) }, db: a.x.w.t.db, config: a.x.w.config, ...(why !== undefined && { whyNotTogether: async () => why }),
    })
  }
  // this machine has what it needs: the process itself is tried
  expect([await turn(['--percent', '40']), said]).toEqual([0, []])
  expect(await turn(['--percent', '30'], 'It does not start here.')).toBe(0)
  expect(said).toEqual(['cloud.company_map: It does not start here. Questions to one source are answered, and those over several sources are not. This was looked at on the machine where you ran this command.'])
  // nobody needs it when it is turned off
  expect([await turn(['--enabled', 'false'], 'It does not start here.'), said]).toEqual([0, []])
}, 30_000)
