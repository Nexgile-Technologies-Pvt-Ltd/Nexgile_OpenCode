/**
 * People without an account talk with an agent (#2177) while the programs of the Runtime are killed and started again, two of them at once. Nothing
 * that a visitor has written is lost, none of it is answered twice, no code goes out twice for one question, and a case is given to a person once.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import type { Says } from './helpdesk.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { lampFiles, LampWorld, lampsIn, mailsOf, openLamps, soon, TERMS, Visitor } from './visitors-world.ts'

setDefaultTimeout(180_000)

const world = new LampWorld()
let settings = ''
let t: TestInstallation
let ada: TestCaller
let id: string
/** Those that answer now. */
const running = new Set<OwnProcess>()

beforeAll(async () => {
  t = await createInstallation((text) => (settings = world.settingsOfProcess(text)))
  const program = await t.start({ fetch: undefined })
  await lampsIn(program, { files: withMoreMoney() })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  id = await openLamps(program, ada, { perVisitor: 1_000, perNetwork: 100_000, dayUsd: '1000' })
  await program.stop()
}, 60_000)
afterAll(async () => {
  killAll()
  await t?.drop()
  await world.stop()
})

/** Nobody knows what a call has cost whose program was killed, so the most that it can have cost is counted. The example has enough for one or two of them. */
function withMoreMoney(): Map<string, Uint8Array> {
  const files = lampFiles()
  const text = new TextDecoder().decode(files.get('agents/help.yaml'))
  files.set('agents/help.yaml', new TextEncoder().encode(text.replace('amount: "0.10"', 'amount: "20.00"').replace('amount: "0.50"', 'amount: "50.00"')))
  return files
}

async function start(): Promise<OwnProcess> {
  const program = await startProcess(t, settings)
  running.add(program)
  return program
}
async function kill(program: OwnProcess): Promise<void> {
  running.delete(program)
  await killProcess(program)
}
const anyone = (): Program => {
  const program = [...running][Math.floor(Math.random() * running.size)]
  if (!program) throw new Error('nobody is there')
  return { url: program.url } as Program
}

/** Asks as the window does: the same with the same key, until somebody answers. */
async function untilSaid<T>(what: string, ask: () => Promise<{ status: number; body: any }>, isIt: (body: any) => T | null): Promise<T> {
  let got = 'nobody was there'
  for (const last = Date.now() + 90_000; Date.now() < last; await Bun.sleep(60)) {
    const answer = await Promise.resolve().then(ask).catch(() => null)
    if (!answer) continue
    got = `${answer.status} ${JSON.stringify(answer.body)}`
    if (answer.status >= 400 && answer.status < 500 && answer.body.error?.reason !== 'too_fast') break
    const found = answer.status < 400 ? isIt(answer.body) : null
    if (found !== null) return found
  }
  throw new Error(`${what}: ${got}`)
}
const say = (who: Visitor, text: string, talk: string | null): Promise<string> => {
  const key = crypto.randomUUID()
  return untilSaid(`"${text}"`, () => who.send(text, { talk, key }), ({ talk: there }) => there ?? null)
}
const answered = (who: Visitor, talk: string, turns: number): Promise<{ messages: Array<{ said: string; answer: string; state: string }>; proofs: Array<{ id: string }> }> =>
  untilSaid(`the answers of ${talk}`, () => who.ask('GET', `/talks/${talk}`), (body) => (body.messages.length === turns && body.messages.every(({ state }: { state: string }) => state === 'answered') ? body : null))

test('two programs work at once and are killed at random places while 50 visitors write, ask for an order and want a person: each thing happens once', async () => {
  world.model.script = ({ asked, answers }): Says => {
    const order = /L-\d+/.exec(asked.at(-1)!)?.[0]
    if (!order) return `You said: ${asked.at(-1)!.split('\n')[0]}`
    return answers.length === 0 ? { tool: 'get-order', input: { orderId: order } } : 'The window asks you for a code.'
  }
  for (let n = 0; n < 50; n++) world.orders.set(`L-${5_000 + n}`, { orderId: `L-${5_000 + n}`, status: 'sent', email: `person${n}@visitor.test` })
  let falls = 0
  // then they stay: another program takes over the work of a killed one only when it has said nothing for ten seconds
  const calm = Date.now() + 18_000
  const loops = [0, 1].map(async (n) => {
    await Bun.sleep(n * 700)
    for (let program = await start(); ; program = await start()) {
      await Bun.sleep(150 + Math.random() * 1_200)
      if (Date.now() > calm && falls > 10) return
      falls++
      await kill(program)
    }
  })
  const visitors = Array.from({ length: 50 }, () => new Visitor(anyone))
  const results = await Promise.all(visitors.map(async (who, n) => {
    await Bun.sleep(Math.random() * 15_000)
    const talk = await say(who, `First of ${n}`, null)
    await Bun.sleep(Math.random() * 3_000)
    await say(who, `Where is L-${5_000 + n}?`, talk)
    const { messages, proofs } = await answered(who, talk, 2)
    const key = crypto.randomUUID()
    await untilSaid('a person', () => who.ask('POST', '/person', { contact: `person${n}@visitor.test`, message: `Please help ${n}`, key, talk }), ({ kind }) => (kind === 'handed_over' ? true : null))
    return { talk, messages, proofs }
  }))
  await Promise.all(loops)
  expect(falls).toBeGreaterThan(10)
  for (const [n, { messages, proofs }] of results.entries()) {
    expect(messages.map(({ said, answer }) => [said, answer])).toEqual([[`First of ${n}`, `You said: First of ${n}`], [`Where is L-${5_000 + n}?`, 'The window asks you for a code.']])
    expect(proofs).toHaveLength(1)
  }
  const [talks] = (await t.owner`select count(*)::int as n, count(distinct visitor_id)::int as visitors from public_talks`) as [{ n: number; visitors: number }]
  expect(talks).toEqual({ n: 50, visitors: 50 })
  const [cases] = (await t.owner`select count(*)::int as n from runs where workflow = 'service'`) as [{ n: number }]
  expect(cases).toEqual({ n: 50 })
  // a program that is killed while it sends knows not whether the email went out, so one can be missing: the window sends another one. None goes twice
  const to = (await mailsOf(t.folder)).map((mail) => /^To: (.+)$/m.exec(mail)![1]!)
  expect(new Set(to).size).toBe(to.length)
})

test('one program closes the agent, and the other one lets nobody in', async () => {
  for (const program of [...running]) await kill(program)
  const [here, there] = [await start(), await start()]
  const at = (one: OwnProcess) => () => ({ url: one.url }) as Program
  world.model.script = () => 'Good morning.'
  const visitor = new Visitor(at(there))
  await soon('the other one answers', async () => ((await visitor.send('Hello')).status === 200 ? true : null))
  world.model.script = () => ({ pieces: ['One. ', () => Bun.sleep(30_000), 'Two.'] })
  const { talk } = await new Visitor(at(there), { secret: visitor.secret }).say('Count')
  const stream = await fetch(`${there.url}${visitor.here}/talks/${talk}/events`, { headers: visitor.headers })
  const began = performance.now()
  expect((await call(at(here)(), ada, 'POST', `/api/v1/areas/finance/public-agents/${id}/close`, { reason: 'For a test' })).status).toBe(200)
  expect((await visitor.ask('GET')).status).toBe(404)
  expect((await visitor.send('Hello', { talk })).status).toBe(404)
  await stream.text()
  expect(performance.now() - began).toBeLessThan(15_000)
  const { version } = (await call(at(here)(), ada, 'GET', '/api/v1/areas/finance/public-agents')).body.agents[0]
  expect((await call(at(here)(), ada, 'PUT', `/api/v1/areas/finance/public-agents/${id}`, { ...TERMS, version, open: true, reason: 'For a test' })).status).toBe(200)
  expect((await visitor.ask('GET')).status).toBe(200)
})
