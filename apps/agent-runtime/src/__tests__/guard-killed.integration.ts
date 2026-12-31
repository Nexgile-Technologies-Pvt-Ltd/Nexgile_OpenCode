/**
 * Guardrails as a service (GRD-6) with the real program as processes of its own. Two copies answer the talks of a program by turns, are killed again and again, and
 * their database goes away. No value of a talk is lost or stands for another one, each answer has its one row, and nothing goes out without one.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(240_000)

const GUARD = '/api/v1/areas/finance/guard'
const RULES = { data: [{ kinds: ['name', 'email'], places: ['input', 'from_outside', 'to_model'], then: 'hide' }] }
const TOOLS = [{ tool: 'pay', value: 'amount', moreThan: '1000', then: 'ask' }]
const POLICIES = { here: { rules: RULES, tools: TOOLS }, locked: { rules: RULES, tools: TOOLS, map: { kept: 'program', minutes: 60 } } }

let t: TestInstallation
let text = ''
let line: Proxy
let chat: TestCaller
const running = new Set<OwnProcess>()

beforeAll(async () => {
  t = await createInstallation((all) => (text = all.replace(/^( {2}finance:\n)/m, '$1    features: [organization_rules, settings]\n')))
  const program = await t.start()
  const ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  chat = await addKey(program, 'finance', 'guard', { name: 'Shop chat' })
  for (const [name, value] of Object.entries(POLICIES)) {
    const { status } = await call(program, ada, 'PUT', `/api/v1/areas/finance/settings/guards.${name}`, { value, replaces: null, reason: 'For a test' })
    expect(status).toBe(200)
  }
  await program.stop()
  const database = new URL(t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href
}, 60_000)
afterAll(async () => {
  killAll()
  await line?.close()
  await t?.drop()
})

async function start(): Promise<OwnProcess> {
  const program = await startProcess(t, text)
  running.add(program)
  return program
}
async function end(program: OwnProcess, signal: 'SIGKILL' | 'SIGTERM'): Promise<void> {
  running.delete(program)
  await killProcess(program, signal)
}

let turn = 0
/** How often a request got no answer, or one that says to come again. */
let again = 0
/** The number of the row of each answer that came. */
const answered: string[] = []
/** Asks one copy after the other, as a program does that tries again when nothing came back. */
async function ask(body: object, path = ''): Promise<any> {
  for (const last = Date.now() + 90_000; Date.now() < last; await Bun.sleep(30)) {
    const program = [...running][turn++ % Math.max(1, running.size)]
    const answer = program && (await call({ url: program.url } as Program, chat, 'POST', GUARD + path, body).catch(() => null))
    if (answer?.status === 200) {
      answered.push(answer.body.call)
      return answer.body
    }
    again += 1
    if (answer && answer.status < 500) throw new Error(`${answer.status} ${JSON.stringify(answer.body)}`)
  }
  throw new Error('Nobody has answered')
}

/** One talk: in each turn a name and an address that were not there before, then a call of a tool and a reply with signs of every turn so far. */
async function talk(policy: keyof typeof POLICIES, id: string, turns: number, wait: () => boolean): Promise<number> {
  const known: Array<{ mail: string; sign: string }> = []
  let map: string | undefined
  const of = () => ({ policies: [policy], ...(policy === 'here' ? { talk: id } : map !== undefined && { map }) })
  for (let n = 0; n < turns || wait(); n++) {
    const mail = `person-${n}-${id}@shop.test`
    const said = await ask({ kind: 'prompt', text: `Please write to ${mail} today.`, ...of() })
    expect(said.result).toBe('changed')
    expect(said.text).toMatch(/^Please write to \[email \d+ \w+\] today\.$/)
    map = said.map
    known.push({ mail, sign: /\[[^\]]+\]/.exec(said.text)![0] })
    const some = known.toReversed().slice(0, 20)
    const sent = await ask({ kind: 'tool_call', tool: { name: 'send', values: { to: some.map(({ sign }) => sign) } }, ...of() })
    expect(sent.tool.values.to).toEqual(some.map(({ mail: one }) => one))
    map = sent.map ?? map
    const reply = await ask({ kind: 'reply', text: some.map(({ sign }) => `I have written to ${sign}.`).join(' '), restore: true, ...of() })
    expect(reply.text).toBe(some.map(({ mail: one }) => `I have written to ${one}.`).join(' '))
    map = reply.map ?? map
  }
  // one sign for each value, and one value for each sign
  expect(new Set(known.map(({ sign }) => sign)).size).toBe(known.length)
  return known.length
}

/** Each answer has its one row, each row stands in the sums of its day, and none of them holds a value. */
async function expectRecord(): Promise<number> {
  const rows: Array<{ id: string }> = await t.owner`select id from guard_calls where area_id = 'finance'`
  const ids = new Set(rows.map(({ id }) => id))
  expect(new Set(answered).size).toBe(answered.length)
  expect(answered.filter((id) => !ids.has(id))).toEqual([])
  const [{ calls }] = await t.owner`select sum(calls)::int as calls from guard_days where area_id = 'finance'`
  expect(calls).toBe(rows.length)
  const [{ words }] = await t.owner`select count(*)::int as words from guard_calls where guard_calls::text like '%shop.test%'`
  expect(words).toBe(0)
  return rows.length
}

test('two copies are killed more than 50 times while eight talks go on: every value is back at its place, and each answer has its one row', async () => {
  let falls = 0
  let isDone = false
  const loops = Array.from({ length: 2 }, async (_, n) => {
    await Bun.sleep(n * 400)
    for (let program = await start(); ; program = await start()) {
      await Bun.sleep(100 + Math.random() * 900)
      if (isDone) return program
      await end(program, falls++ % 5 === 4 ? 'SIGTERM' : 'SIGKILL')
    }
  })
  let turns: number[] = []
  try {
    turns = await Promise.all(Array.from({ length: 8 }, (_, n) => talk(n % 2 === 0 ? 'here' : 'locked', `talk-${n}`, 12, () => falls < 52)))
  } finally {
    isDone = true
    for (const program of await Promise.all(loops)) await end(program, 'SIGTERM')
  }
  expect(falls).toBeGreaterThanOrEqual(50)
  const rows = await expectRecord()
  console.log(`${falls} falls, ${turns.reduce((sum, n) => sum + n)} turns, ${answered.length} answers, ${again} requests asked again, ${rows - answered.length} rows of answers that never arrived`)
})

test('the database is away for 30 seconds: no request gets a yes meanwhile, and the talk goes on when it is back', async () => {
  const program = await start()
  const before = await talk('here', 'before-it', 2, () => false)
  await line.fault('not_reachable')
  const statuses: number[] = []
  for (const last = Date.now() + 30_000; Date.now() < last; await Bun.sleep(500)) {
    const answer = await call({ url: program.url } as Program, chat, 'POST', GUARD, { kind: 'prompt', policies: ['here'], text: 'Please write to nobody@shop.test.', talk: 'before-it' })
    statuses.push(answer.status)
    expect(JSON.stringify(answer.body)).not.toContain('nobody')
  }
  expect([...new Set(statuses)].filter((status) => status < 500)).toEqual([])
  await line.fault('none')
  const back = Date.now()
  const { text: reply } = await ask({ kind: 'prompt', policies: ['here'], text: 'Please write to person-0-before-it@shop.test today.', talk: 'before-it' })
  expect(Date.now() - back).toBeLessThan(10_000)
  // the sign of before
  expect((await ask({ kind: 'reply', policies: ['here'], text: reply, restore: true, talk: 'before-it' })).text).toBe('Please write to person-0-before-it@shop.test today.')
  await expectRecord()
  console.log(`${statuses.length} requests while it was away: ${[...new Set(statuses)].join()}, ${before} turns before`)
  await end(program, 'SIGTERM')
})
