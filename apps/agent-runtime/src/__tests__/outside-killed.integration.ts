/**
 * People outside the company who answer (#2070), in the real program as processes of their own: 50 customers are asked by email, two programs
 * work at once and are killed at random places, and customers press twice. Each gets one email with a link, each answer counts once, and each
 * delivery is planned once.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import type { Program } from '../program.ts'
import { allowDomain, DOMAIN } from './asked-outside.ts'
import { addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { killAll, killProcess, startProcess, type OwnProcess } from './own-process.ts'
import { OFFER, startSales, type SalesSystem } from './sales-system.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(180_000)

const CUSTOMERS = 50
const numbers = Array.from({ length: CUSTOMERS }, (_, n) => String(5_000 + n))
/** For the test in which the database is away. */
const later = ['6001', '6002', '6003']
const addressOf = (number: string) => `customer-${number}@${DOMAIN}`
let settings = ''
let sales: SalesSystem
let issuer: Bun.Server<undefined>
let t: TestInstallation
let operator: TestCaller
let line: Proxy
let origin: string
/** Those that answer now, and all that there were. */
const running = new Set<OwnProcess>()
const programs: OwnProcess[] = []
async function start(): Promise<OwnProcess> {
  const program = await startProcess(t, settings)
  running.add(program)
  programs.push(program)
  return program
}

beforeAll(async () => {
  sales = startSales({ offers: [...numbers, ...later].map((number) => ({ ...OFFER, number, contact: addressOf(number), language: 'en' })) })
  issuer = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    fetch: () => Response.json({ issuer: `${issuer.url.origin}/issuer`, authorization_endpoint: `${issuer.url.origin}/authorize`, token_endpoint: `${issuer.url.origin}/token`, jwks_uri: `${issuer.url.origin}/keys` }),
  })
  t = await createInstallation((text) => (settings = withFeatures('flows')(text)
    .replace('https://sign-in.example.com', `${issuer.url.origin}/issuer`).replace('https://studio.example.com', 'http://127.0.0.1:1')
    .replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    connections:\n      sales: { kind: http, settings: { url: "${sales.url}", sign_in: none } }\n$&`)))
  const program = await t.start({ fetch: undefined })
  const { releases, identities } = program.runtime
  origin = program.runtime.settings.address.origin
  const actor = { kind: 'person', id: 'test' } as const
  const releaseId = await installedRelease(program, { files: exampleFiles('offer'), change: { 'ontology/actions/accept-offer.yaml': ['max: 50', 'max: 100'] } })
  const active = await releases.activate({ areaId: 'finance', releaseId, actor, reason: 'For a test' })
  if (active.kind === 'refused') throw new Error(active.message)
  const sponsor = await addPerson(program, 'Sponsor', { finance: ['builder'] })
  const given = await identities.put('finance', { kind: 'workflow', package: 'offer', id: 'offer', sponsor: sponsor.id, until: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10), connections: { sales: 'sales' } }, actor)
  if (given.kind === 'refused') throw new Error(given.message)
  operator = await addPerson(program, 'Olga', { finance: ['operator', 'auditor'] })
  await allowDomain(program)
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
  await Promise.all([sales?.stop(), issuer?.stop(true)])
})

/** The same request with the same key, until a program that lives answers it. */
async function ask(who: TestCaller, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<any> {
  const key = crypto.randomUUID()
  let got = 'nobody was there'
  for (const last = Date.now() + 90_000; Date.now() < last; await Bun.sleep(50)) {
    const program = [...running][Math.floor(Math.random() * running.size)]
    const answer = program && (await call({ url: program.url } as Program, who, method, path, body, { 'idempotency-key': key, ...headers }).catch(() => null))
    if (answer && answer.status < 500) return answer
    if (answer) got = `${answer.status} ${JSON.stringify(answer.body)}`
  }
  throw new Error(`Nobody has answered ${method} ${path}: ${got}`)
}

/** Every email so far, in the order in which it came. */
const mails = new Map<string, string>()
async function mailTo(number: string, about: RegExp, after = 0, forMs = 90_000): Promise<string[]> {
  const folder = join(t.folder, 'mail')
  for (const [first, last] = [Date.now(), Date.now() + forMs]; ; await Bun.sleep(100)) {
    if (existsSync(folder)) for (const name of readdirSync(folder)) if (name.endsWith('.txt') && !mails.has(name)) mails.set(name, readFileSync(join(folder, name), 'utf8'))
    const found = [...mails.values()].filter((mail) => mail.startsWith(`To: ${addressOf(number)}\n`) && about.test(mail))
    if (found.length > after || Date.now() > last) return found
    // what a program had in its hands when it was killed, another one takes over after five minutes
    if (Date.now() > first + 15_000) await t.owner`update outside_mails set next_at = now() where ended_at is null and tries > 0`
  }
}
const [LINK, CODE] = [/\/answer\/finance#([\w-]+)\.(\d+)\.([\w-]+)/, /\b(\d{3}) (\d{3})\b/]

/** What a customer does: opens the link, types the code of the newest email, and presses "Yes" in two tabs. Whatever got lost is done again. */
async function answers(number: string): Promise<string> {
  const { body: { runId } } = await ask(operator, 'POST', '/api/v1/areas/finance/workflows/offer/runs', { input: { number } })
  const [mail] = await mailTo(number, LINK)
  const [, id, link, secret] = LINK.exec(mail ?? '') ?? []
  if (id === undefined) throw new Error(`${number} got no email`)
  const [path, of] = [`/api/v1/outside/finance/${id}`, { number: Number(link), secret }]
  let browser: TestCaller | null = null
  for (let codes = 0; browser === null;) {
    const { body: { outcome, until } } = await ask(NOBODY, 'POST', `${path}/code`, of, { origin })
    if (outcome !== 'sent' && outcome !== 'wait') throw new Error(`${number} got no code: ${outcome}`)
    const all = await mailTo(number, CODE, codes, outcome === 'sent' ? 20_000 : 2_000)
    if (all.length === codes) {
      // the code of before was used, and nobody heard the answer
      await Bun.sleep(Math.max(0, Date.parse(until) - Date.now()) + 100)
      continue
    }
    codes = all.length
    const opened = await ask(NOBODY, 'POST', `${path}/open`, { ...of, code: CODE.exec(all.at(-1)!)!.slice(1).join('') }, { origin })
    if (opened.body.outcome === 'opened') browser = { id: '', headers: { origin, cookie: opened.headers.get('set-cookie')!.split(';')[0]! } }
  }
  const says = { form: { answer: 'yes', note: `Yes to ${number}` } }
  const twice = await Promise.all([1, 2].map(() => ask(browser, 'POST', `${path}/answer`, says)))
  for (const { body } of twice) expect(['taken', 'late']).toContain(body.outcome)
  // a call that was on its way when its program was killed can still arrive for a minute, so another program looks only after that what became of it
  for (const last = Date.now() + 100_000; ; await Bun.sleep(250)) {
    const { body } = await ask(operator, 'GET', `/api/v1/areas/finance/runs/${runId}`)
    if (body.state === 'done') return runId
    if (body.state !== 'failed' && Date.now() < last) continue
    const { events } = (await ask(operator, 'GET', `/api/v1/areas/finance/runs/${runId}/events`)).body as { events: Array<{ at: string; event: { type: string } }> }
    throw new Error(`${number} is ${body.state}: ${events.map(({ at, event }) => `${at} ${event.type}`).join(', ')}`)
  }
}

/** One program after the other is killed at a moment that nobody chose, and started again. After `forMs` the last ones stay. */
async function whileFalling<T>(forMs: number, work: () => Promise<T>): Promise<{ result: T; falls: number }> {
  const calm = Date.now() + forMs
  let falls = 0
  const loops = Array.from({ length: 2 }, async (_, n) => {
    await Bun.sleep(n * 700)
    for (let program = await start(); ; program = await start()) {
      await Bun.sleep(300 + Math.random() * 2_000)
      // on a slow machine a program needs so long to start that the time alone would leave too few falls
      if (Date.now() > calm && falls > 5) return program
      running.delete(program)
      await killProcess(program)
      falls++
    }
  })
  try {
    return { result: await work(), falls }
  } finally {
    for (const program of await Promise.all(loops)) {
      running.delete(program)
      await killProcess(program, 'SIGTERM')
    }
  }
}

test('two programs are killed at random places while 50 customers are asked, open their page and answer: nothing is lost, and nothing happens twice', async () => {
  const { result, falls } = await whileFalling(20_000, async () => {
    const runs = await Promise.all(numbers.map(async (number) => {
      await Bun.sleep(Math.random() * 10_000)
      return answers(number)
    }))
    // an email that a killed program has sent is written down as soon as somebody uses its link
    for (const last = Date.now() + 15_000; (await t.owner`select id from outside_mails where ended_at is null`).length > 0 && Date.now() < last;) await Bun.sleep(100)
    return await Promise.all(runs.map(async (runId) => (await ask(operator, 'GET', `/api/v1/areas/finance/runs/${runId}/events`)).body.events as Array<{ event: { type: string; [name: string]: unknown } }>))
  })
  expect(falls).toBeGreaterThan(5)
  expect(sales.booked.toSorted()).toEqual(numbers.map((number) => `accepted ${number}`))
  for (const [n, events] of result.entries()) {
    const count = (type: string) => events.filter(({ event }) => event.type === type).length
    // looking at the offer changes nothing, so a run may do it again after its program was killed
    const planned = events.filter(({ event }) => event.type === 'action.asked' && (event.tool as { id: string }).id === 'accept-offer').map(({ event }) => event.requestKey)
    const done = events.filter(({ event }) => event.type === 'action.done' && event.requestKey === planned[0])
    expect([numbers[n], count('outside.asked'), count('outside.sent'), count('question.answered'), planned.length, done.length]).toEqual([numbers[n], 1, 1, 1, 1, 1])
    expect((await mailTo(numbers[n]!, LINK)).length).toBe(1)
  }
  expect([...(await t.owner`select state, count(*)::int as n from outside_people group by state`)]).toEqual([{ state: 'answered', n: CUSTOMERS }])
  // no code and no link in what the programs have written about themselves
  const said = JSON.stringify([...t.lines, ...programs.flatMap(({ lines }) => lines)])
  expect(said.length).toBeGreaterThan(10_000)
  for (const mail of mails.values()) for (const secret of [LINK.exec(mail)?.[3], CODE.exec(mail)?.slice(1).join('')]) if (secret !== undefined) expect(said).not.toContain(secret)
})

test('the database is away for ten seconds while three customers open their page: they go on where they were, and each delivery is planned once', async () => {
  const program = await start()
  const all = Promise.all(later.map(answers))
  await mailTo(later[0]!, LINK)
  await line.fault('not_reachable')
  await Bun.sleep(10_000)
  expect(sales.booked).toHaveLength(CUSTOMERS)
  await line.fault('none')
  await all
  expect(sales.booked.slice(CUSTOMERS).toSorted()).toEqual(later.map((number) => `accepted ${number}`))
  await killProcess(program, 'SIGTERM')
})
