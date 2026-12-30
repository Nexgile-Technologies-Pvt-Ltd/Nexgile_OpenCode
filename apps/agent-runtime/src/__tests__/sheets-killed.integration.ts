/**
 * What stands beside a conversation (TLK-1) in the real program, as processes of their own: two of them are killed at random places while fifty people have a chart
 * made, changed in words, changed by hand and changed again, and their database goes away in the middle. Each version is there once, was made from the one that the
 * person had open, stands in the record once, and has the numbers of the finance system and what the person wrote over them.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { FallingPrograms } from './falling-programs.ts'
import { HelpdeskWorld, wordsOf } from './helpdesk.ts'
import { killAll } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { BY_MONTH, inTurn, reads, shows, soldIn2026, TURNOVER, turnoverIn } from './turnover-world.ts'

setDefaultTimeout(300_000)

const world = new HelpdeskWorld()
let settings = ''
let t: TestInstallation
let line: Proxy
let people: TestCaller[]
const KILLS = 50
const programs = new FallingPrograms(() => t, () => settings)

/** Another number of months for each conversation, so that a sheet of a wrong one shows. */
const lastMonth = (n: number): string => `2026-0${1 + (n % 6)}`

beforeAll(async () => {
  world.turnover = soldIn2026()
  // what it says depends only on what it hears: a program that takes over asks the same again
  world.script = (heard) => {
    const words = heard.asked.at(-1)!
    if (words.includes('As a line')) return inTurn(shows({ sheet: 1, chart: { form: 'line' } }), 'A line.')(heard)
    if (words.includes('In blue')) return inTurn(shows({ sheet: 1, chart: { colours: { Lamps: 'blue' } } }), 'Blue.')(heard)
    const month = /up to (2026-\d\d)/.exec(words)![1]!
    return inTurn(reads('2026-01', month), shows({ kind: 'chart', title: `Turnover up to ${month}`, data: [{ source: 1, ...BY_MONTH }], chart: { form: 'columns' } }), `Up to ${month} [source 1].`)(heard)
  }
  t = await createInstallation((text) => (settings = world.settingsOfProcess(text)))
  const program = await t.start({ fetch: undefined })
  await turnoverIn(program)
  people = await Promise.all(Array.from({ length: 10 }, (_, n) => addPerson(program, `Person ${n}`, { finance: ['employee'] })))
  await program.stop()
  const database = new URL(t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href
}, 90_000)
afterAll(async () => {
  killAll()
  await line?.close()
  await t?.drop()
  await world.stop()
})

/** Asks as a browser does: the same request with the same key, until somebody answers it. */
async function ask(who: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
  const key = crypto.randomUUID()
  let result: unknown
  await programs.again(`${method} ${path}`, async (url) => {
    const answer = await call({ url } as Program, who, method, `/api/v1/areas/finance/conversations${path}`, body, { 'idempotency-key': key })
    result = answer.body
    return answer
  })
  return result
}
async function answered(who: TestCaller, conversation: string, messages: number): Promise<any> {
  for (const last = Date.now() + 200_000; ; await Bun.sleep(200)) {
    const all = (await ask(who, 'GET', `/${conversation}/messages?after=0&limit=100`)).messages
    const answer = all.at(-1)
    if (all.length === messages && !['in_line', 'works', 'waits', 'held'].includes(answer.state)) return answer
    if (Date.now() > last) throw new Error(`No answer: ${JSON.stringify(answer)}`)
  }
}

const sheetsOf = (answers: any[]) => answers.map(({ parts }) => parts.flatMap(({ state, sheet, tool }: any) => (tool?.kind === 'sheet' ? [[state, sheet]] : [])))

/** The whole way of one person. */
async function goThrough(n: number) {
  const who = people[n % people.length]!
  const { conversation } = await ask(who, 'POST', '', { ...TURNOVER, text: `A chart up to ${lastMonth(n)}` })
  const answers = [await answered(who, conversation, 2)]
  await ask(who, 'POST', `/${conversation}/messages`, { text: 'As a line', sheet: { sheet: 1, version: 1 } })
  answers.push(await answered(who, conversation, 4))
  expect([n, sheetsOf(answers)]).toEqual([n, [[['read', { sheet: 1, version: 1 }]], [['read', { sheet: 1, version: 2 }]]]])
  const byHand = await ask(who, 'POST', `/${conversation}/sheets/1/versions`, { from: 2, newest: 2, cells: [{ line: 0, column: 1, is: `${n}.50` }] })
  // from the first one, which had columns and the number of the system
  await ask(who, 'POST', `/${conversation}/messages`, { text: 'In blue, from the first', sheet: { sheet: 1, version: n % 2 ? 1 : 3 } })
  answers.push(await answered(who, conversation, 6))
  return { who, conversation, answers, byHand }
}
type Way = Awaited<ReturnType<typeof goThrough>>

async function isRight(n: number, { who, conversation, answers, byHand }: Way): Promise<void> {
  const month = lastMonth(n)
  expect(answers.map((answer) => [answer.state, wordsOf(answer)])).toEqual([['answered', expect.stringMatching(new RegExp(`^Up to ${month}`))], ['answered', 'A line.'], ['answered', 'Blue.']])
  expect(sheetsOf(answers)).toEqual([1, 2, 4].map((version) => [['read', { sheet: 1, version }]]))
  expect(byHand).toMatchObject({ sheet: 1, version: 3 })
  const { sheets } = await ask(who, 'GET', `/${conversation}/sheets`)
  expect(sheets.map(({ sheet, version, versions, title }: any) => [sheet, version, versions, title])).toEqual([[1, 4, 4, `Turnover up to ${month}`]])
  const { versions, content } = await ask(who, 'GET', `/${conversation}/sheets/1`)
  expect(versions.map(({ version, basedOn, by, form }: any) => [version, basedOn, by, form])).toEqual([[1, null, 'agent', 'columns'], [2, 1, 'agent', 'line'], [3, 2, 'person', 'line'], [4, n % 2 ? 1 : 3, 'agent', n % 2 ? 'columns' : 'line']])
  const rows = Array.from({ length: 1 + (n % 6) }, (_, at) => [`2026-0${at + 1}`, world.turnover[at * 2]!.amount, world.turnover[at * 2 + 1]!.amount])
  // the numbers of the finance system, and over them what the person has written
  expect([content.data.rows, content.data.byHand]).toEqual([rows, n % 2 ? undefined : [expect.objectContaining({ column: 'Lamps', was: rows[0]![1], is: `${n}.50` })]])
  expect(content.chart.colours.Lamps).toBe('blue')
}

test('two programs are killed at random places while fifty charts are made and changed in words and by hand: each version is there once, and none is lost', async () => {
  let falls = 0
  // another program takes over the work of a killed one only when it has said nothing for ten seconds: after the last fall they stay
  const loops = Array.from({ length: 2 }, async (_, at) => {
    await Bun.sleep(at * 700)
    for (let program = await programs.start(); ; program = await programs.start()) {
      await Bun.sleep(200 + Math.random() * 1_300)
      if (falls >= KILLS) return
      falls++
      await programs.end(program, 'SIGKILL')
    }
  })
  const ways = await Promise.all(Array.from({ length: 50 }, async (_, n) => {
    while (falls < n * 0.9) await Bun.sleep(50)
    return goThrough(n)
  }))
  await Promise.all(loops)
  for (const [n, way] of ways.entries()) await isRight(n, way)
  // at least so many of the 150 answers lost their program in the middle of a step
  const [{ fell }] = (await t.owner`select count(distinct run_id)::int as fell from agent_engine.steps where attempt > 1`) as [{ fell: number }]
  console.log(`${falls} kills: ${fell} of 150 answers lost their program in the middle of a step`)
  expect(fell).toBeGreaterThan(20)
  expect([...(await t.owner`select version, made_by, count(*)::int as n from conversation_sheets group by version, made_by order by version`)]).toEqual([
    { version: 1, made_by: 'agent', n: 50 }, { version: 2, made_by: 'agent', n: 50 }, { version: 3, made_by: 'person', n: 50 }, { version: 4, made_by: 'agent', n: 50 },
  ])
  // one line in the record for each version that the agent made
  expect([...(await t.owner`select run_id, count(*)::int as n from run_events where type = 'sheet.made' group by run_id having count(*) <> 1`)]).toEqual([])
  expect((await t.owner`select count(*)::int as n from run_events where type = 'sheet.made'`)[0]).toEqual({ n: 150 })
})

test('the database is away for 30 seconds in the middle of an answer: the chart waits for it, and is there once', async () => {
  if (programs.running.size === 0) await programs.start()
  const before = world.script
  const who = people[0]!
  let isAway: Promise<void> | null = null
  // the line goes at the moment at which the model has said what the chart is
  world.script = async (heard) => {
    if (heard.turns === 1) isAway ??= (async () => { await line.fault('not_reachable'); await Bun.sleep(30_000); await line.fault('none') })()
    return before(heard)
  }
  try {
    const { conversation } = await ask(who, 'POST', '', { ...TURNOVER, text: 'A chart up to 2026-03' })
    const answer = await answered(who, conversation, 2)
    expect(isAway).not.toBeNull()
    expect([answer.state, wordsOf(answer)]).toEqual(['answered', expect.stringMatching(/^Up to 2026-03/)])
    const { versions, content } = await ask(who, 'GET', `/${conversation}/sheets/1`)
    expect(versions).toHaveLength(1)
    expect(content.data.rows).toHaveLength(3)
  } finally {
    world.script = before
  }
})
