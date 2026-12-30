/**
 * Agents of other platforms ask ours (OPN-4) while the program is killed: two programs, as processes of their own behind one address, fall at
 * places that nobody chose while 50 tasks are handed in, followed, answered, broken off and called back. Whoever asks does what a client of the
 * protocol does when an answer does not come: the same message again. Each task is there once, and what it does in the shop is done once.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Receiver } from '@nexgile/agent-runtime/programs/testing'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { testCertificates } from '@nexgile/agent-runtime/telemetry/testing'
import { type AskedShop, askedShop, CLAIMS, DONE, flow, ORDER, PAYS, RETURNS } from './asked-shop.ts'
import { type TestCaller } from './callers.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'

setDefaultTimeout(300_000)

const FLOWS: Record<string, string> = {
  ...RETURNS, ...PAYS, ...CLAIMS,
  ...flow('rests', { input: ORDER, steps: `  - { id: rest, title: A rest, kind: wait, for: 1h }\n${DONE}` }),
  ...flow('asks', { input: ORDER, more: 'output: { why: "${steps.sure.output.note}" }\n', steps: `  - { id: sure, title: Is it sure?, kind: ask, to: role:finance-lead, question: Why?, form: [{ id: note, label: Why?, kind: text, required: true, max_length: 200 }], deadline: 48h }\n${DONE}` }),
}
/** Waits for the answer, follows over a line, is called back, answers a question for a person, breaks it off, or brings a file. */
const WAYS = ['waits', 'follows', 'called_back', 'answers', 'cancels', 'files'] as const
type Way = (typeof WAYS)[number]
interface Job { way: Way; order: string }
const jobs = Array.from({ length: 50 }, (_, n): Job => ({ way: WAYS[n % WAYS.length]!, order: `K-${100 + n}` }))
const later = WAYS.map((way, n): Job => ({ way, order: `L-${200 + n}` }))
const ADDRESS: Record<Way, string> = { waits: 'pays', follows: 'pays', called_back: 'pays', answers: 'asks', cancels: 'rests', files: 'claims' }

let w: AskedShop
let receiver: Receiver
let ca = ''
let settings = ''
/** What the calls to the receiver are signed with. */
let secret = ''
let door: Bun.Server<undefined>
let line: Proxy
const running = new Set<OwnProcess>()
const programs: OwnProcess[] = []
/** Bookings that a program found done, because the one before was killed while the shop answered. */
let seen = 0
const anyone = (): OwnProcess | undefined => [...running][Math.floor(Math.random() * running.size)]

beforeAll(async () => {
  const certificates = await testCertificates()
  ca = join(tmpdir(), `asked-killed-${crypto.randomUUID()}.pem`)
  await writeFile(ca, certificates.ca)
  receiver = new Receiver(certificates.server)
  w = await askedShop(FLOWS, { features: ['programs'], change: (text) => `${text}network: { insideHosts: [localhost], certificates: ["${ca}"] }\n` })
  ;({ secret } = await w.api(w.ada, 'POST', 'webhooks/hosts', { host: receiver.host, secret: null, reason: 'For a test' }))
  const { port } = new URL(w.program.url)
  await w.program.stop()
  settings = w.settingsText.replace(`listen: 127.0.0.1:${port}`, 'listen: 127.0.0.1:0')
  door = Bun.serve({
    port: Number(port), hostname: '127.0.0.1', idleTimeout: 120,
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const body = request.method === 'GET' ? undefined : await request.arrayBuffer()
      const one = anyone()
      return one ? await fetch(`${one.url}${pathname}${search}`, { method: request.method, headers: request.headers, body, signal: request.signal }).catch(() => new Response(null, { status: 502 })) : new Response(null, { status: 503 })
    },
  })
  const database = new URL(w.t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  w.t.env.DB_URL = database.href
}, 120_000)
afterAll(async () => {
  killAll()
  await line?.close()
  await door?.stop(true)
  await receiver?.stop()
  await w?.drop()
  await rm(ca, { force: true })
})

async function start(): Promise<OwnProcess> {
  const program = await startProcess(w.t, settings)
  running.add(program)
  programs.push(program)
  return program
}

const isOver = (state: string): boolean => /COMPLETED|FAILED|CANCELED/.test(state)
/** One request to the address on the card. Null: nobody has answered, or not to its end. */
async function once(who: TestCaller, address: string, method: string, params: object): Promise<Response | null> {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  const answer = await fetch(w.at(address), { method: 'POST', headers: { ...who.headers, 'content-type': 'application/json', 'a2a-version': '1.0' }, body }).catch(() => null)
  return answer !== null && answer.status < 500 ? answer : null
}
/** The same request again and again, until somebody answers it. */
async function ask(who: TestCaller, address: string, method: string, params: object): Promise<{ result?: any; error?: any }> {
  for (const last = Date.now() + 120_000; Date.now() < last; await Bun.sleep(50)) {
    const answer = await once(who, address, method, params)
    const body = await answer?.json().catch(() => null)
    if (body) return body
  }
  throw new Error(`Nobody has answered ${method} at ${address}`)
}
const look = async (who: TestCaller, address: string, id: string): Promise<any> => (await ask(who, address, 'GetTask', { id })).result
async function comesTo(who: TestCaller, address: string, id: string, holds: (state: string) => boolean): Promise<any> {
  for (const last = Date.now() + 150_000; Date.now() < last; await Bun.sleep(300)) {
    const task = await look(who, address, id)
    if (holds(task.status.state)) return task
  }
  throw new Error(`${address} ${id} is still ${JSON.stringify((await look(who, address, id)).status)}\n${JSON.stringify([...(await w.t.owner`select type, details from run_events where run_id = ${id} order by number`)])}`)
}
/** What came over a line until it was cut or over: the states of the task. */
async function heardOver(answer: Response): Promise<{ id: string | null; states: string[] }> {
  const heard = { id: null as string | null, states: [] as string[] }
  let rest = ''
  try {
    for await (const chunk of answer.body!.pipeThrough(new TextDecoderStream())) {
      const parts = (rest + chunk).split('\n\n')
      rest = parts.pop()!
      for (const part of parts) {
        if (!part.startsWith('data:')) continue
        const { result } = JSON.parse(part.slice(5))
        heard.id = result.task?.id ?? result.statusUpdate?.taskId ?? heard.id
        const state = (result.task ?? result.statusUpdate)?.status.state
        if (state) heard.states.push(state)
      }
    }
  } catch {
    // the program at the other end was killed
  }
  return heard
}

/** One task from the message to its end, as somebody asks who does not give up. */
async function work({ way, order }: Job): Promise<string> {
  const address = ADDRESS[way]
  const lena = way === 'answers' ? await w.inTheNameOf(w.lena) : w.partner
  const message = { messageId: `m-${order}`, role: 'ROLE_USER', parts: [{ data: way === 'files' ? { words: order } : { order } }, ...(way === 'files' ? [{ raw: Buffer.from(order).toString('base64'), filename: 'one.txt', mediaType: 'text/plain', metadata: { field: 'papers' } }] : [])] }
  if (way === 'follows') {
    for (const last = Date.now() + 150_000; Date.now() < last; await Bun.sleep(50)) {
      const answer = await once(lena, address, 'SendStreamingMessage', { message })
      if (!answer) continue
      const { id, states } = await heardOver(answer)
      if (id !== null && isOver(states.at(-1)!)) return id
    }
    throw new Error(`The line for ${order} never came to its end`)
  }
  const configuration = { ...(way !== 'waits' && way !== 'files' && { returnImmediately: true }), ...(way === 'called_back' && { taskPushNotificationConfig: { url: receiver.address(order) } }) }
  const { result, error } = await ask(lena, address, 'SendMessage', { message, configuration })
  if (error) throw new Error(`${order}: ${JSON.stringify(error)}`)
  const { id } = result.task
  if (way === 'cancels') {
    await Bun.sleep(Math.random() * 3_000)
    const ended = await ask(lena, address, 'CancelTask', { id })
    // the answer to the first one was lost with its program
    if (ended.error) expect(ended.error.code).toBe(-32002)
  }
  if (way === 'answers') {
    await comesTo(lena, address, id, (state) => state === 'TASK_STATE_INPUT_REQUIRED')
    const answer = { messageId: `a-${order}`, taskId: id, role: 'ROLE_USER', parts: [{ data: { note: `Because of ${order}` } }] }
    // several at once, as somebody does who does not wait long enough
    const answers = await Promise.all([ask(lena, address, 'SendMessage', { message: answer }), ask(lena, address, 'SendMessage', { message: answer })])
    for (const one of answers) if (one.error) throw new Error(`${order}: ${JSON.stringify(one.error)}`)
  }
  return id
}

async function expectOnce({ way, order }: Job, id: string): Promise<void> {
  const who = way === 'answers' ? await w.inTheNameOf(w.lena) : w.partner
  const task = await comesTo(who, ADDRESS[way], id, isOver)
  expect([order, task.status.state]).toEqual([order, way === 'cancels' ? 'TASK_STATE_CANCELED' : 'TASK_STATE_COMPLETED'])
  const messages = await w.t.owner`select run_id as id from a2a_tasks where message_id = ${`m-${order}`}`
  expect([order, messages.map((row: any) => row.id)]).toEqual([order, [id]])
  const events = [...(await w.t.owner`select type, details from run_events where run_id = ${id}`)] as Array<{ type: string; details: { requestKey?: string } }>
  const count = (type: string, requestKey?: string) => events.filter((one) => one.type === type && (requestKey === undefined || one.details.requestKey === requestKey)).length
  expect([order, count('run.finished'), count('question.answered'), count('action.done', 'book')]).toEqual([order, 1, way === 'answers' ? 1 : 0, ADDRESS[way] === 'pays' ? 1 : 0])
  if (ADDRESS[way] === 'pays') {
    expect([order, w.shop.booked.filter((one) => one === order).length]).toEqual([order, 1])
    // killed between the booking and the shop's answer: the next program has looked and seen that it is booked, and its number went with the answer
    const [{ isSeen }] = (await w.t.owner`select answered_at is null as "isSeen" from action_attempts where run_id = ${id} and action = 'book-refund' and state = 'done'`) as [{ isSeen: boolean }]
    if (isSeen) seen++
    expect([order, task.artifacts[0].parts[0]]).toEqual([order, { text: isSeen ? 'taken' : `R-${order}` }])
  }
  if (way === 'answers') expect(task.artifacts[0].parts[0]).toEqual({ text: `Because of ${order}` })
  if (way === 'files') {
    expect(task.artifacts.map(({ name }: any) => name)).toEqual(['letter.txt'])
    expect(await (await fetch(task.artifacts[0].parts[0].url, { headers: who.headers })).text()).toBe(`We have read: ${order}\n`)
  }
  if (way === 'called_back') {
    const calls = () => receiver.got.filter(({ path }) => path === `/${order}`).map(({ body }) => (body as any).task)
    for (const last = Date.now() + 90_000; !calls().some(({ status }) => isOver(status.state)) && Date.now() < last;) await Bun.sleep(200)
    expect([order, calls().map((one) => [one.id, one.status.state]).at(-1)]).toEqual([order, [id, 'TASK_STATE_COMPLETED']])
  }
}

test('two programs are killed at random places while 50 tasks are handed in: none is lost, none is there twice, and each caller gets its result', async () => {
  const calm = Date.now() + 25_000
  let falls = 0
  const falling = Array.from({ length: 2 }, async (_, n) => {
    await Bun.sleep(n * 700)
    for (let program = await start(); ; program = await start()) {
      await Bun.sleep(300 + Math.random() * 1_800)
      // on a slow machine a program needs so long to start that the time alone would leave too few falls
      if (Date.now() > calm && falls > 5) return program
      running.delete(program)
      await killProcess(program)
      falls++
    }
  })
  const tasks = await Promise.all(jobs.map(async (job) => {
    await Bun.sleep(Math.random() * 18_000)
    return await work(job)
  }))
  await Promise.all(falling)
  for (const [n, id] of tasks.entries()) await expectOnce(jobs[n]!, id)
  expect(falls).toBeGreaterThan(5)
  const [{ runs }] = (await w.t.owner`select count(*)::int as runs from runs`) as [{ runs: number }]
  expect(runs).toBe(jobs.length)
  // nothing that a caller has sent or signed in with stands in what the programs have written about themselves
  const said = JSON.stringify([...w.t.lines, ...programs.flatMap(({ lines }) => lines)])
  expect(said.length).toBeGreaterThan(5_000)
  for (const word of [w.partner.headers.authorization!.slice(7), secret, ...jobs.map(({ order }) => order)]) expect([word, said.includes(word)]).toEqual([word, false])
  const [{ again }] = (await w.t.owner`select count(*)::int as again from action_attempts where state = 'failed'`) as [{ again: number }]
  console.info(`${falls} kills, ${runs} runs for ${jobs.length} tasks, ${receiver.got.length} call backs, ${seen} bookings seen and not made again, ${again} that had not left and were made`)
})

test('the database is away for 30 seconds in the middle: whoever asks is told to come again, and each task is there once', async () => {
  const all = Promise.all(later.map(work))
  await Bun.sleep(700)
  await line.fault('not_reachable')
  await Bun.sleep(8_000)
  const answer = await fetch(w.at('returns'), { method: 'POST', headers: { ...w.partner.headers, 'content-type': 'application/json', 'a2a-version': '1.0' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ListTasks', params: {} }) })
  expect(answer.status).toBe(503)
  expect(answer.headers.has('retry-after')).toBe(true)
  await Bun.sleep(22_000)
  await line.fault('none')
  for (const [n, id] of (await all).entries()) await expectOnce(later[n]!, id)
})
