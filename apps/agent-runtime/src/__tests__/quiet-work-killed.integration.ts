/**
 * The work that the program does by itself and that nobody waits for, while three programs on one database are killed again and again at places that nobody
 * chose: the reminders and the last ends of what people are asked, what somebody asked about their own data, and the record with its signed lists, its
 * copies and its end. Each thing is done once, by whichever of them, and nothing stays halfway (END-5, #2215).
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { main } from '../main.ts'
import { mailsOf } from './alerts-world.ts'
import { type AskedShop, askedShop, DONE, flow, ORDER, PAYS, RETURNS } from './asked-shop.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { FallingPrograms, names, untilSame } from './falling-programs.ts'
import { killAll } from './own-process.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(400_000)

const FALLS = Number(process.env.FALLS ?? 20)
const ASKED = 40
const PEOPLE = 12
const CASES_EACH = 4
const FLOWS: Record<string, string> = {
  ...RETURNS, ...PAYS,
  ...flow('asks', { input: ORDER, steps: `  - { id: sure, title: Is it sure?, kind: ask, to: role:finance-lead, stand_in: role:administrator, question: "Why \${input.order}?", form: [{ id: note, label: Why?, kind: text, required: true, max_length: 200 }], deadline: 48h }\n${DONE}` }),
}
const person = (n: number): string => `Rosa Beispiel${'abcdefghijklmnop'[n]}`

let w: AskedShop
let settings = ''
const falls = new FallingPrograms(() => w.t, () => settings)

beforeAll(async () => {
  w = await askedShop(FLOWS, { features: ['runs', 'organization_rules'], change: (text) => `record:\n  copies: { folder: ./lists }\n${text.replace('    name: Finance\n', '    name: Finance\n    recordDays: 30\n')}` })
  // Lena begins what somebody has to approve, so it takes another one
  await addPerson(w.program, 'Marta', { finance: ['finance-lead'] })
  const { port } = new URL(w.program.url)
  settings = w.settingsText.replace(`listen: 127.0.0.1:${port}`, 'listen: 127.0.0.1:0')
}, 120_000)
afterAll(async () => {
  killAll()
  await w?.drop()
})

const begin = (workflow: string, input: object) => w.api(w.lena, 'POST', `workflows/${workflow}/runs`, { package: 'orders', input })
const api = async (what: string, who: TestCaller, method: string, path: string, body?: unknown): Promise<any> => {
  let found: any
  await falls.again(what, async (url) => {
    const answer = await call({ url } as AskedShop['program'], who, method, `/api/v1/areas/finance/${path}`, body)
    found = answer.body
    return answer
  })
  return found
}
/** As if so much time had passed for these tables. */
async function timePasses(hours: number, ...tables: string[]): Promise<void> {
  for (const table of tables) {
    const columns = (await w.t.owner`select attname as name from pg_attribute where attrelid = ${table}::regclass and attnum > 0 and not attisdropped and atttypid = 'timestamptz'::regtype`) as Array<{ name: string }>
    await w.t.owner.unsafe(`update ${table} set ${columns.map(({ name }) => `${name} = ${name} - interval '${hours} hours'`).join(', ')}`)
  }
}
/** Long enough to take something up, and short enough to fall in the middle of it. */
const lives = () => 200 + Math.random() * 1_500
const end = async () => { for (const program of [...falls.running]) await falls.end(program, 'SIGTERM') }
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' })
const rows = async (sql: string): Promise<unknown[]> => [...(await w.t.owner.unsafe(sql))].map((row) => Object.values(row as object))
async function check(...args: string[]): Promise<{ code: number; out: string[]; err: string[] }> {
  const path = join(w.t.folder, 'check.yaml')
  await writeFile(path, settings)
  const [out, err]: [string[], string[]] = [[], []]
  return { code: await main(['record', 'check', '--area', 'finance', ...args, '--settings', path], { out: (line) => out.push(line), err: (line) => err.push(line) }, w.t.env), out, err }
}

test(`${ASKED} questions and ${ASKED} approvals that nobody answers: each is reminded, goes to the stand-in and ends once, and each run hears it`, async () => {
  const orders = names('K-6', ASKED)
  for (const order of orders) await Promise.all([begin('asks', { order }), begin('pays', { order })])
  await until('everybody is asked', async () => (await rows(`select id from questions where state = 'open' union all select id from approvals where state = 'open'`)).length === 2 * ASKED, 60_000)
  await w.program.stop()
  const isDue = () => rows('select id from questions where next_at <= now() union all select id from approvals where next_at <= now()')
  const count = await falls.while([(async () => {
    // the reminder after 24 hours, the stand-in after 48, their reminder after 72, and the end after 96
    for (const step of ['remind', 'stand_in', 'remind_stand_in', 'end']) {
      await timePasses(25, 'questions', 'approvals', 'notices')
      await untilSame(`what is due is done: ${step}`, isDue, [])
    }
  })()], FALLS, lives)
  await untilSame('each run is over', () => rows(`select workflow, state, count(*)::int from runs where workflow in ('asks', 'pays') group by 1, 2 order by 1, 2`), [['asks', 'failed', ASKED], ['pays', 'failed', ASKED]])
  // two people are called Ada, and the first of them has a longer name since the second came (callers.ts)
  // everybody once for each thing. Nobody here may approve but Marta, so the operators hear that there is nobody else
  expect(await rows(`select n.about, n.kind, split_part(p.name, ' of before ', 1) as name, count(distinct n.person_id)::int as people, count(*)::int as all from notices n join people p on p.id = n.person_id group by 1, 2, 3 order by 1, 2, 3`)).toEqual([
    ['approval', 'asked', 'Marta', 1, ASKED], ['approval', 'nobody_else', 'Lena', 1, ASKED], ['approval', 'nobody_else', 'Olga', 1, ASKED], ['approval', 'remind', 'Marta', 1, ASKED],
    ['question', 'asked', 'Lena', 1, ASKED], ['question', 'asked', 'Marta', 1, ASKED], ['question', 'remind', 'Ada', 2, 2 * ASKED], ['question', 'remind', 'Lena', 1, ASKED], ['question', 'remind', 'Marta', 1, ASKED],
    ['question', 'stand_in', 'Ada', 2, 2 * ASKED],
  ])
  expect(await rows(`select count(*)::int from notices where ended_at is null or result not in ('sent', 'not_needed')`)).toEqual([[0]])
  const types = ['action.refused', 'approval.asked', 'approval.decided', 'question.answered', 'question.asked', 'run.finished', 'run.started']
  expect(await rows(`select type, count(*)::int as events, count(distinct run_id)::int as runs from run_events where type in (${types.map((type) => `'${type}'`).join()}) group by 1 order by 1`))
    .toEqual(types.map((type) => (type.startsWith('run.') ? [type, 2 * ASKED, 2 * ASKED] : [type, ASKED, ASKED])))
  // in the folder an email that went out a second time, because its program was killed before it wrote that down, is the same file. Nobody has more than one
  // about the first word and one about the second
  const mails = await mailsOf(w.t)
  const told = mails.flatMap((text) => [...new Set(text.match(/\/inbox\/[\w-]+/g))].map((link) => `${/^To: (.*)$/m.exec(text)![1]} ${link}`))
  expect(Math.max(...Map.groupBy(told, (one) => one).values().map(({ length }) => length))).toBeLessThanOrEqual(2)
  console.log(`[quiet] people: ${count} falls, ${mails.length} emails`)
  await end()
  expect(await check()).toMatchObject({ code: 0 })
})

test(`${PEOPLE} people who want that their data is deleted: what each of them has in ${CASES_EACH} cases is found once and deleted once, and nobody else loses anything`, async () => {
  const program = await falls.start()
  for (let n = 0; n <= PEOPLE; n++) for (let one = 0; one < CASES_EACH; one++) await call({ url: program.url } as AskedShop['program'], w.lena, 'POST', '/api/v1/areas/finance/workflows/returns/runs', { package: 'orders', input: { order: `R-${n}-${one}`, note: `For ${person(n)}` } })
  await untilSame('the cases are over', () => rows(`select count(*)::int from runs where workflow = 'returns' and state = 'done'`), [[(PEOPLE + 1) * CASES_EACH]])
  await falls.end(program, 'SIGKILL')

  const requests = Array.from({ length: PEOPLE }, (_, n) => ({ who: person(n), key: crypto.randomUUID(), number: 0 }))
  const isIdle = async () => (await rows('select number from person_requests where work is not null')).length === 0
  /** Nobody waits two minutes in a test until another program may take what a killed one has held. */
  const untilIdle = async (what: string) => {
    for (const last = Date.now() + 120_000; !(await isIdle()); await Bun.sleep(1_500)) {
      if (Date.now() > last) throw new Error(`${what}: ${JSON.stringify(await rows('select number, work, tries, after, holder, held_until, places from person_requests where work is not null'))}`)
      await w.t.owner`update person_requests set held_until = now() where held_until is not null`
    }
  }
  const count = await falls.while([(async () => {
    await Promise.all(requests.map(async (one) => {
      one.number = (await api('a request', w.olga, 'POST', 'person-requests', { key: one.key, what: 'delete', laws: ['ccpa'], came: today(), by: 'letter', name: one.who, contact: null, texts: [one.who] })).number
    }))
    for (const { number } of requests) await api('the proof', w.olga, 'POST', `person-requests/${number}/proof`, { version: 1, how: 'paper' }).catch((error: Error) => { if (!/409/.test(error.message)) throw error })
    await untilIdle('everything is looked through')
    expect(await rows('select number, place, state, count(*)::int from person_request_finds group by 1, 2, 3 order by 1, 2')).toEqual(requests.map(({ number }) => [number, 'cases', 'found', CASES_EACH]).sort((a, b) => Number(a[0]) - Number(b[0])))
    for (const { number } of requests) {
      const { version } = await api('the request', w.olga, 'GET', `person-requests/${number}`)
      await api('the decision', w.olga, 'POST', `person-requests/${number}/decisions`, { version, place: 'cases', ids: null, as: 'delete' }).catch((error: Error) => { if (!/409/.test(error.message)) throw error })
    }
    await untilIdle('everything is deleted')
  })()], FALLS, lives)
  console.log(`[quiet] requests: ${count} falls`)
  expect(await rows('select number, place, state, count(*)::int from person_request_finds group by 1, 2, 3 order by 1, 2, 3')).toEqual(requests.map(({ number }) => [number, 'cases', 'gone', CASES_EACH]).sort((a, b) => Number(a[0]) - Number(b[0])))
  const events = await rows(`select type, count(*)::int from area_events where type like 'case.%' or type like 'request.%' group by 1 order by 1`)
  expect(events).toEqual([['case.forgotten', PEOPLE * CASES_EACH], ['request.decided', PEOPLE], ['request.looked', 2 * PEOPLE], ['request.proven', PEOPLE], ['request.received', PEOPLE]])
  // the one who asked nothing has everything still
  expect(await rows(`select count(*)::int from cases where workflow = 'returns' and data_key_destroyed_at is null`)).toEqual([[CASES_EACH]])
  await end()
  expect(await check()).toMatchObject({ code: 0 })
})

test('the record: every event is on one signed list, each list has its copy, and what is too old goes once', async () => {
  const OLD = `workflow in ('asks', 'pays')`
  await w.t.owner.unsafe(`update runs set ended_at = ended_at - interval '400 days' where ${OLD}`)
  await w.t.owner.unsafe(`update run_events set stored_at = stored_at - interval '400 days' where run_id in (select id from runs where ${OLD})`)
  await w.t.owner`update area_events set stored_at = stored_at - interval '500 days' where type = 'records.days_set'`
  const left = () => rows(`select count(*)::int from runs where ${OLD} and record_deleted_by is null`)
  expect(await left()).toEqual([[2 * ASKED]])
  const count = await falls.while([untilSame('what is too old is gone', left, [[0]])], FALLS, lives)
  await end()
  console.log(`[quiet] record: ${count} falls`)
  const answer = await check()
  const [, lists] = /Signed lists: (\d+)\. On no list yet: 0\.$/.exec(answer.out[1]!) ?? []
  expect(answer).toMatchObject({ code: 0, out: [`Runs: ${2 * ASKED + (PEOPLE + 1) * CASES_EACH}. Records deleted after their time: ${2 * ASKED}.`, expect.any(String), 'Nothing was changed, added or taken away.'] })
  expect(await readdir(join(w.t.folder, 'lists/finance/record-lists'))).toHaveLength(Number(lists))
  expect(await rows(`select count(*)::int as events, sum((details ->> 'runs')::int)::int as runs from area_events where type = 'records.deleted'`)).toEqual([[1, 2 * ASKED]])
})
