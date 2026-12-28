/** How quick conversations are (#1983): the list of somebody who has 10,000 of them, and the way from a message to the first call of the model. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, quietConversation, Talker } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
beforeAll(async () => {
  t = await createInstallation(world.settings)
  program = await t.start({ fetch: world.fetch })
  await helpdeskIn(program)
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
/** The time that so many of a hundred requests need at most. */
const quantile = (times: readonly number[], share: number): number => times.toSorted((a, b) => a - b)[Math.ceil(times.length * share) - 1]!

test('the first page of 10,000 conversations of one person is there in less than 200 ms, for them and for who looks after the area', async () => {
  const mia = new Talker(() => program, await addPerson(program, 'Mia', { finance: ['employee'] }))
  const olga = new Talker(() => program, await addPerson(program, 'Olga', { finance: ['operator'] }))
  const model = await quietConversation(program, mia.who.id, 'employee')
  // each has a case and a run of its own, as a real one. A key holds for one case alone, so the 50 newest have titles that can be read
  await t.owner.begin(async (sql) => {
    await sql`create temporary table one on commit drop as select c.*, r.id as run from conversations c join runs r on r.id = c.first_run_id where c.id = ${model}`
    await sql`create temporary table many on commit drop as select 'many-' || n as id, now() - n * interval '1 minute' as at from generate_series(1, 9950) n`
    const like = async (table: string, from: string, change: Record<string, string>) => {
      const names = ((await sql.unsafe(`select column_name as name from information_schema.columns where table_schema = 'public' and table_name = '${table}' and is_generated = 'NEVER' order by ordinal_position`)) as Array<{ name: string }>).map(({ name }) => name)
      await sql.unsafe(`insert into ${table} (${names.join(', ')}) select ${names.map((name) => change[name] ?? `x.${name}`).join(', ')} from ${table} x cross join many where ${from}`)
    }
    await like('cases', 'x.id = (select case_id from one)', { id: `'case-' || many.id`, key: `'key-' || many.id`, run_id: `'run-' || many.id`, data_key: 'null' })
    await like('runs', 'x.id = (select run from one)', { id: `'run-' || many.id`, case_id: `'case-' || many.id`, created_at: 'many.at', started_at: 'many.at', ended_at: 'many.at', state: `'done'` })
    await like('conversations', `x.id = '${model}'`, { id: 'many.id', case_id: `'case-' || many.id`, first_run_id: `'run-' || many.id`, begin_key: 'null', created_at: 'many.at', last_at: 'many.at' })
    await like('conversation_turns', `x.conversation_id = '${model}'`, { conversation_id: 'many.id', run_id: `'run-' || many.id`, key: `'key-' || many.id`, said_at: 'many.at' })
  })
  await t.owner.unsafe('analyze conversations, conversation_turns, runs, cases')
  for (let n = 0; n < 49; n++) await quietConversation(program, mia.who.id, 'employee')

  for (const [who, path] of [[mia, '/conversations?limit=50'], [olga, '/all-conversations?limit=50']] as const) {
    const times: number[] = []
    let page: any
    for (let n = 0; n < 20; n++) {
      const from = performance.now()
      page = (await who.ask('GET', path)).body
      times.push(performance.now() - from)
    }
    expect(page.conversations).toHaveLength(50)
    if (who === mia) expect(new Set(page.conversations.map(({ title }: { title: string }) => title))).toEqual(new Set(['Is INV-1 paid?']))
    console.log(`${path}: ${quantile(times, 0.5).toFixed(0)} ms in the middle, ${quantile(times, 0.95).toFixed(0)} ms for 95 of 100`)
    expect(quantile(times, 0.5)).toBeLessThan(200)
  }
  // and a page far behind is no slower than the first one
  const seen = new Set<string>()
  const times: number[] = []
  for (let next: string | null = ''; next !== null; ) {
    const from = performance.now()
    const { body } = await mia.ask('GET', `/conversations?limit=100${next === '' ? '' : `&before=${encodeURIComponent(next)}`}`)
    times.push(performance.now() - from)
    for (const { id } of body.conversations) seen.add(id)
    next = body.next
  }
  expect(seen.size).toBe(10_000)
  expect(quantile(times, 0.95)).toBeLessThan(200)
})

test('the model is asked soon after the message has come', async () => {
  const tom = new Talker(() => program, await addPerson(program, 'Tom', { finance: ['employee'] }))
  let asked = 0
  world.script = () => ((asked = performance.now()), 'It is paid.')
  let from = performance.now()
  const first = await tom.begin('Is INV-1 paid?')
  await tom.answer(first)
  const times: number[] = []
  for (let n = 0; n < 99; n++) {
    from = performance.now()
    await tom.answer(await tom.send(first, `And INV-${n}?`))
    times.push(asked - from)
  }
  console.log(`first call of the model: ${quantile(times, 0.5).toFixed(0)} ms in the middle, ${quantile(times, 0.95).toFixed(0)} ms for 95 of 100`)
  // on a developer's machine 95 of 100 need less than 150 ms; a crowded one gets more time
  expect(quantile(times, 0.5)).toBeLessThan(500)
})
