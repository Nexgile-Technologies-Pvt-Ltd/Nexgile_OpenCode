/**
 * A step that plans its own work (FLW-7) in the real program, as processes of their own: two of them share the runs, and they are killed at moments that
 * nobody chose. Eight workers read the prices of forty parts and reserve each one. One share fails, and the planner sends another worker for it. Every run
 * comes to its end once, no part is reserved twice or forgotten, no worker begins twice, no call counts twice, and no budget is passed. `RUNS=50` has more
 * runs than every run of the tests does.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { SaidPlan } from '@nexgile/agent-spec/plans'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { HelpdeskWorld } from './helpdesk.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { modelsOfParts, offerIn, partsFiles, partsIn, priceOf, sayingOf, wantedOf } from './parts-desk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(600_000)

const RUNS = Number(process.env.RUNS ?? 12)
const PARTS = 40
const SIZE = 5
/** The worker with this share gets no answer that it can use, until the planner sends another one. */
const FAILS = 'P-11 to P-15'
/** The system of the warehouse, and every reservation that it made. As the package says, it knows the key of a request: whoever sends the same one again gets the same answer, and nothing is reserved. */
const reserved: Array<{ request: string; number: string; key: string | null }> = []
const stock = Bun.serve({
  port: 0, hostname: '127.0.0.1', idleTimeout: 0,
  fetch: async (request) => {
    const [, kind, first = '', second = ''] = new URL(request.url).pathname.split('/')
    await Bun.sleep(Math.random() * 30)
    if (kind === 'parts') return Response.json({ number: first, name: `Part ${first.slice(2)}`, price: priceOf(first) })
    const key = request.headers.get('idempotency-key')
    if (request.method === 'PUT' && (key === null || !reserved.some((one) => one.key === key))) reserved.push({ request: first, number: second, key })
    return reserved.some((one) => one.request === first && one.number === second) ? Response.json({ pieces: 2 }) : Response.json({ error: 'not_found' }, { status: 404 })
  },
})
const world = new HelpdeskWorld()
world.versionOf = (model) => model
const says = sayingOf({
  plan: () => ({ why: 'The parts can be looked up side by side.', jobs: [prices({ parts: shares() })] }),
  look: ({ came }) => {
    const open = came.flatMap(({ workers }) => workers.flatMap(({ part, state }) => (state === 'done' ? [] : [part!])))
    return open.length === 0 ? { why: 'All is there.', enough: true, jobs: [] } : { why: 'One share is missing.', enough: false, jobs: [prices({ parts: open, what: 'Look once more.' })] }
  },
  job: ({ request, job, share, place }) => {
    if (share === FAILS && !job.includes('once more')) return { fails: 'filtered', message: 'The model does not want to.' }
    const [numbers, { number: offer }] = [partsIn(share), wantedOf(request)]
    if (place === 0) return { calls: numbers.map((number) => ({ name: 'get-part', input: { number } })) }
    if (place === 1) return { calls: numbers.map((number) => ({ name: 'reserve', input: { request: offer, number, pieces: 2 } })) }
    return { result: numbers.map((number) => `${number}: ${priceOf(number)} EUR`).join('\n') }
  },
  whole: ({ results }) => ({ lines: results.flatMap(({ result }) => partsWith(result)) }),
})
const prices = (more: Partial<SaidPlan['jobs'][number]>) => ({ id: 'prices', title: 'Prices of 40 parts', what: 'Read the price of each part, and reserve it.', tools: ['get-part', 'reserve'], ...more })
const shares = (): string[] => Array.from({ length: PARTS / SIZE }, (_, at) => `P-${at * SIZE + 1} to P-${(at + 1) * SIZE}`)
const partsWith = (text: string) => [...text.matchAll(/^(P-\d+): ([\d.]+) EUR$/gm)].map(([, number, price]) => ({ number: number!, pieces: 2, price: price!, days: 1 }))

const running = new Set<OwnProcess>()
let settings = ''
let t: TestInstallation
let olga: TestCaller

/** The example, with an action for its workers: each part is reserved once for a request. */
function files(): Map<string, Uint8Array> {
  const all = partsFiles()
  const change = (path: string, by: (text: string) => string) => {
    const [before, after] = [new TextDecoder().decode(all.get(path)), by(new TextDecoder().decode(all.get(path)))]
    if (after === before) throw new Error(`Nothing was changed in ${path}`)
    all.set(path, new TextEncoder().encode(after))
  }
  const add = (path: string, text: string) => all.set(path, new TextEncoder().encode(text))
  const known = 'state: approved\nsource: { kind: service, ref: stock, place: reservations }\nowner: role:sales-lead\nvalid: { from: 2026-12-01, until: null }\n'
  add('ontology/actions/reserve.yaml', `id: reserve
title: Reserve a part
object: part
connection: stock
call: { method: PUT, path: "/reservations/{request}/{number}", body: { pieces: "\${input.pieces}" } }
input: { type: object, properties: { request: { type: string, maxLength: 40 }, number: { type: string, maxLength: 40 }, pieces: { type: integer, minimum: 1 } }, required: [request, number, pieces] }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.number}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-reservation, expect: "\${output.pieces} == \${input.pieces}" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: { when: never, reason: "It costs nothing." }
${known}`)
  add('ontology/reads/get-reservation.yaml', `id: get-reservation
title: Read what is reserved
object: part
connection: stock
call: { method: GET, path: "/reservations/{request}/{number}" }
input: { type: object, properties: { request: { type: string, maxLength: 40 }, number: { type: string, maxLength: 40 } }, required: [request, number] }
output: { type: object, properties: { pieces: { type: integer } }, required: [pieces] }
${known}`)
  change('agents/offer-writer.yaml', (text) => text.replace('mode: read', 'mode: act').replace('read:get-stock]', 'read:get-stock, action:reserve]'))
  change('workflows/offer.yaml', (text) => text.replace(/^ {4}approval: .*\n/m, '').replace('tools: [read:get-part, read:get-stock]', 'tools: [read:get-part, action:reserve]'))
  change('policies/sales.cedar', (text) => text.replace('Action::"get-stock"]', 'Action::"get-stock", Action::"get-reservation", Action::"reserve"]'))
  return all
}

beforeAll(async () => {
  t = await createInstallation((text) => (settings = world.settingsOfProcess(text)
    .replace(/^( {4}finance: )\{ main: .*$/m, `$1${modelsOfParts('own')}`)
    .replace('      ledgerly: {', `      stock: { kind: http, settings: { url: "${stock.url.origin}", sign_in: none } }\n$&`)))
  const program = await t.start({ fetch: undefined })
  await offerIn(program, files())
  olga = await addPerson(program, 'Olga', { finance: ['operator', 'auditor'] })
  await program.stop()
}, 60_000)
afterAll(async () => {
  killAll()
  await t?.drop()
  await Promise.all([world.stop(), stock.stop(true)])
})

/** Asks as a browser does: the same request with the same key, until somebody answers it. */
async function ask(method: string, path: string, body?: unknown): Promise<any> {
  const key = crypto.randomUUID()
  let got = 'nobody was there'
  for (const last = Date.now() + 120_000; Date.now() < last; await Bun.sleep(100)) {
    const program = [...running][Math.floor(Math.random() * running.size)]
    const answer = program && (await call({ url: program.url } as Program, olga, method, `/api/v1/areas/finance${path}`, body, { 'idempotency-key': key }).catch(() => null))
    if (answer && answer.status < 300) return answer.body
    if (answer) got = `${answer.status} ${JSON.stringify(answer.body)}`
    if (answer && answer.status < 500) break
  }
  throw new Error(`${method} ${path}: ${got}`)
}
async function ended(runId: string): Promise<any> {
  for (const last = Date.now() + 480_000; ; await Bun.sleep(500)) {
    const run = await ask('GET', `/runs/${runId}`)
    if (!['queued', 'running', 'waiting'].includes(run.state)) return run
    if (Date.now() > last) throw new Error(`No end: ${JSON.stringify(run).slice(0, 500)}`)
  }
}
async function eventsOf(runId: string): Promise<Array<Record<string, any>>> {
  const all: Array<Record<string, any>> = []
  for (let after = 0; ; ) {
    const { events } = await ask('GET', `/runs/${runId}/events?limit=500&after=${after}`)
    all.push(...events.map(({ event }: { event: Record<string, any> }) => event))
    if (events.length < 500) return all
    after = events.at(-1).number
  }
}

test(`programs are killed at random places while ${RUNS} offers for ${PARTS} parts are worked out: nothing is lost, and nothing is done twice`, async () => {
  world.script = async (heard) => {
    await Bun.sleep(80 + Math.random() * 300)
    return says(heard)
  }
  let isOver = false
  let kills = 0
  const loops = [0, 1].map(async (n) => {
    await Bun.sleep(n * 900)
    for (let program = await startProcess(t, settings); ; program = await startProcess(t, settings)) {
      running.add(program)
      await Bun.sleep(400 + Math.random() * 2_200)
      if (isOver || kills === RUNS) return
      running.delete(program)
      await killProcess(program)
      kills++
    }
  })
  const runs = await Promise.all(Array.from({ length: RUNS }, async (_, n) => {
    await Bun.sleep(n * 1_100)
    const { runId } = await ask('POST', '/workflows/offer/runs', { input: { number: `R-${n}`, request: `R-${n}: ${PARTS} parts, ${SIZE} for a worker` } })
    return ended(runId)
  }))
  isOver = true
  await Promise.all(loops)
  expect(kills).toBeGreaterThan(Math.min(RUNS, 6) - 1)

  const numbers = Array.from({ length: PARTS }, (_, at) => `P-${at + 1}`)
  for (const [n, run] of runs.entries()) {
    const all = await eventsOf(run.id)
    if (run.state !== 'done') throw new Error(`Offer ${n} is ${run.state}: ${JSON.stringify(all.slice(-4)).slice(0, 3_000)}`)
    const { output } = all.at(-1)!
    expect({ n, lines: output.lines.map((line: { number: string }) => line.number).toSorted(byNumber), complete: output.complete }).toEqual({ n, lines: numbers, complete: true })
    // each part is reserved once, whoever was killed while he did it
    expect({ n, reserved: reserved.filter(({ request }) => request === `R-${n}`).map(({ number }) => number).toSorted(byNumber) }).toEqual({ n, reserved: numbers })
    const of = (type: string) => all.filter((event) => event.type === type)
    // eight workers, one more for the share that failed, and each of them begins once and ends once
    const workers = Array.from({ length: 9 }, (_, at) => `work-out/workers/${at + 1}`)
    expect({ n, asked: of('job.asked').map(({ step }) => step).toSorted() }).toEqual({ n, asked: workers })
    expect({ n, ended: of('step.finished').map(({ step }) => step).filter((step: string) => step.includes('/workers/')).toSorted() }).toEqual({ n, ended: workers })
    expect(of('step.finished').filter(({ result }) => result === 'failed')).toHaveLength(1)
    expect(of('plan.made').map(({ version, enough }) => [version, enough])).toEqual([[1, false], [2, false], [3, true]])
    // three looks at the plan, eight workers with three answers, and the result. The call that failed has no answer
    expect({ n, calls: of('model.called').filter(({ usage }) => (usage?.output ?? 0) > 0).length }).toEqual({ n, calls: 3 + 8 * 3 + 1 })
    expect(Number(run.costUsd ?? 0)).toBeLessThan(2.2)
  }
  console.log(`${kills} programs killed, ${runs.length} runs, ${world.heard.length} calls reached the model, ${reserved.length} parts reserved`)
})
const byNumber = (a: string, b: string): number => Number(a.slice(2)) - Number(b.slice(2))
