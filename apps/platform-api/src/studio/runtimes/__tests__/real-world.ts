/**
 * platform-api on a real port, and `apps/agent-runtime` in processes of its own behind the proxy of a made-up company that opens TLS (STU-12). Its runs go through the real engine and gateway, to a made-up
 * finance system, and every clock goes on together. What a test file changes here holds for this file alone: each has a world of its own.
 */
import { expect, test } from 'bun:test'
import { copyFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { refundFiles } from '@nexgile/agent-runtime/releases/testing'
import { openStore, type Store } from '@nexgile/agent-runtime/store'
import { StudioRelease, StudioRuntime, StudioRuntimeMade } from '@nexgile/platform-client'
import { openCompany, type Company } from '../../../../../../packages/agent-runtime/src/testing/company-network.ts'
import { DEV_LEDGERLY, startFakeBusiness } from '../../../../../../infra/dev/fake-business.ts'
import { addPerson, call, type TestCaller } from '../../../../../agent-runtime/src/__tests__/callers.ts'
import { startScriptedModel } from '../../../../../agent-runtime/src/package-tests/__tests__/scripted-model.ts'
import { movesDatabaseClock } from '../../../../../agent-runtime/src/__tests__/moved-database-clock.ts'
import { createInstallation, type TestInstallation } from '../../../../../agent-runtime/src/__tests__/test-program.ts'
import { until } from '../../../../../agent-runtime/src/__tests__/test-runs.ts'
import { objectsOf } from '../../../../../agent-runtime/src/objects-part.ts'
import type { Program } from '../../../../../agent-runtime/src/program.ts'
import type { OrgsWorld, Person, TwoOrgContext, WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { contentRulesForRuntimes } from '../../content-rules/for-runtimes.ts'
import { orgRulesHold, studioEnv } from '../../env.ts'
import { releasesWorld, type ReleasesWorld } from '../../releases/__tests__/releases-world.ts'
import { RELEASES } from '../../releases/list.ts'
import { classesKeeper } from '../../classes/measure.ts'
import { newsTeller } from '../../improve/all/news.ts'
import { groupsKeeper, improveKeeper } from '../../improve/told.ts'
import { measurementKeeper } from '../../judges/measure.ts'
import { tryKeeper } from '../../judges/tries.ts'
import { roundKeeper } from '../../rounds/told.ts'
import { keepersWithTries } from '../../pick-model/keeper.ts'
import { reportKeeper } from '../../releases/test-runs.ts'
import { rulesForRuntimes } from '../../units/for-runtimes.ts'
import { StudioLinkService, type StudioLinkDeps } from '../link-service.ts'

export const HOST = 'studio.example.test'
export const LOGIN = 'runtime:made-up-proxy-word'
export const MAIN = resolve(import.meta.dir, '../../../../../agent-runtime/src/main.ts')
export const CLOCK = resolve(import.meta.dir, '../../../../../agent-runtime/src/__tests__/moved-clock.ts')
export const MINUTE = 60_000
export const DAY = 86_400_000

/** The systems of the company itself are reached without its proxy, so all that the proxy sees is for Studio. */
export const settingsText = (proxy: string, business: string, signIn: string) => `address: https://agents.nordstern.test
listen: 127.0.0.1:0
database:
  url: { env: DB_URL }
  ownerUrl: { env: DB_OWNER_URL }
objects:
  folder: ./objects
encryptionKeys:
  - { id: key-1, key: { env: ENCRYPTION_KEY } }
signIn:
  issuer: ${signIn}
  clientId: agents
  clientSecret: { env: CLIENT_SECRET }
mail:
  folder: ./mail
network:
  proxy: ${proxy}
  proxyLogin: { env: PROXY_LOGIN }
  noProxy: [127.0.0.1]
  certificates: [./company-ca.pem]
studio:
  address: https://${HOST}
releases:
  keys:
    - { name: Test, publicKey: { file: ./release-key.pem } }
areas:
  finance:
    name: Finanzbuchhaltung Nordstern
    timeZone: Europe/Berlin
    features: [signs]
    connections:
      ledgerly:
        kind: http
        settings: { url: ${business}/ledgerly, sign_in: { header: X-Api-Key } }
        secret: { env: LEDGERLY_KEY }
    roles:
      administrator: { people: [administrator@nordstern.test] }
  sandbox:
    name: Spielwiese Nordstern
    timeZone: Europe/Berlin
    forTests: true
    roles:
      administrator: { people: [administrator@nordstern.test] }
`

/** The one model of the company, in its own network. */
export const modelsText = (address: string, areas: string[]) => `models:
  exchangeRates: { EUR: "1.10" }
  connections: { own: { kind: openai-compatible, address: "${address}", key: none } }
  areas:
${areas.map((area) => `    ${area}: { main: { connection: own, model: made-up, prices: { input: "1.00", output: "2.00" } } }\n`).join('')}`

/** The example, without its model: a person answers a question, and a refund above 500 euros needs the yes of another person. */
export const WORKFLOW = `id: refund
title: Refund a customer
time_zone: Europe/Berlin
case: { key: "\${input.letter}" }
triggers:
  - { id: by-hand, kind: manual }
input:
  type: object
  properties:
    invoiceId: { type: string, minLength: 1, maxLength: 40 }
    amount: { type: string, format: decimal, currency: EUR }
    letter: { type: string, maxLength: 20000 }
  required: [invoiceId, amount, letter]
steps:
  - id: ask
    title: Is it true?
    kind: ask
    to: role:finance-lead
    question: "Is this true? \${input.letter}"
    form:
      - { id: note, label: What do you know?, kind: text, required: true, max_length: 200 }
    deadline: 10d
    stand_in: role:finance-head
  - id: book
    title: Book the refund
    kind: action
    action: book-refund
    with: { invoiceId: "\${input.invoiceId}", amount: "\${input.amount}", currency: EUR }
    on_failure: stop
  - { id: booked, title: Booked, kind: end, result: booked }
deadline: 20d
`
/** No run uses this agent. Studio hears all the same whether it answers: the package has a question for it. */
export const HELPER = `id: helper
title: Refund helper
description: Says which refunds the company takes care of.
role: You help the people who book refunds.
instructions: Answer in one sentence.
model: main
mode: read
tools: []
input:
  type: object
  properties:
    text: { type: string, maxLength: 1000 }
  required: [text]
output:
  type: object
  properties:
    text: { type: string, maxLength: 1000 }
  required: [text]
budget:
  money: { amount: "0.05", currency: EUR }
max_model_calls: 3
sign_of_life:
  question: Which refunds do you take care of?
`
export const POLICY = 'permit (\n  principal == Workflow::"refund",\n  action == Action::"book-refund",\n  resource\n);\n'
export const TEST = 'id: small\ntitle: A small refund\nworkflow: refund\ninput: { invoiceId: INV-1, amount: "10.00", letter: Broken. }\nanswers:\n  - { step: ask, by: role:finance-lead, value: { note: Yes. } }\nmust: true\nexpect:\n  result: booked\n  actions:\n    - { action: book-refund, times: 1 }\nstart:\n  ledgerly:\n    customers: [{ id: cus-1 }]\n    invoices: [{ id: INV-1, customerId: cus-1, total: "120.00", description: Lamp }]\n'

/** What the operator adds for the tests of drafts: a server for their databases, and an area whose systems make a world for each test. */
export const withTests = (text: string, business: string) =>
  text
    .replace(`address: https://${HOST}\n`, (line) => `${line}  orders: [releases, tests]\n  testDatabase: { url: { env: TESTS_URL }, ownerUrl: { env: TESTS_OWNER_URL } }\n`)
    .replace('models:\n', (line) => `  try-out:
    name: Versuchsfeld Nordstern
    timeZone: Europe/Berlin
    forTests: true
    connections:
      ledgerly:
        kind: http
        settings: { url: ${business}/ledgerly, sign_in: { header: X-Api-Key } }
        secret: { env: LEDGERLY_KEY }
        test: { worlds: ${business}/_dev/worlds, system: ledgerly }
    roles:
      administrator: { people: [administrator@nordstern.test] }
${line}`)

/** The files of the project, as an editor has written them. */
export function packageFiles(): Array<{ path: string; content: string }> {
  const files = new Map([...refundFiles()].filter(([path]) => /^(agent-package|connections|models|ontology|policies)/.test(path)).map(([path, bytes]) => [path, new TextDecoder().decode(bytes)]))
  for (const [path, text] of files) if (path.startsWith('ontology/')) files.set(path, text.replace('from: 2027-01-01', 'from: 2026-01-01').replace('until: 2027-12-31', 'until: null'))
  for (const [path, content] of [['workflows/refund.yaml', WORKFLOW], ['agents/helper.yaml', HELPER], ['tests/small.yaml', TEST], ['policies/refund.cedar', POLICY]] as const) files.set(path, content)
  // as the made-up finance system wants it
  const [action, look] = ['ontology/actions/book-refund.yaml', 'ontology/reads/get-refund.yaml']
  files.set(action, files.get(action)!.replace('  required: [invoiceId, amount]', '    currency: { type: string, enum: [EUR] }\n  required: [invoiceId, amount, currency]').replaceAll('refundId', 'id').replace("== 'booked'", "== 'paid'"))
  files.set(look, files.get(look)!.replace('path: /refunds', 'path: "/invoices/{invoiceId}"').replace('[none, booked]', '[open, paid, cancelled]'))
  return [...files].map(([path, content]) => ({ path, content }))
}

// ── Studio ───────────────────────────────────────────────────────────────────

export let w: OrgsWorld
export let c: TwoOrgContext
export let app: WorldApp
export let link: StudioLinkService
export let company: Company
export let server: ReturnType<typeof Bun.serve> | null = null
/** Every request that arrived, with all that was in it. */
export const arrived: Array<{ path: string; text: string }> = []
export let r: ReleasesWorld
/** The project of the releases. */
export let project = ''

export function openStudio(): void {
  server = Bun.serve({
    port: 0, hostname: '127.0.0.1', idleTimeout: 0, tls: company.server,
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const body = request.method === 'GET' ? '' : await request.text()
      arrived.push({ path: pathname, text: `${request.method} ${pathname}${search}\n${[...request.headers].map(([name, value]) => `${name}: ${value}`).join('\n')}\n\n${body}` })
      return await app.fetch(`https://${HOST}${pathname}${search}`, { method: request.method, headers: request.headers, signal: request.signal, ...(body && { body }) })
    },
  })
  company.leadTo(server.port!)
}
/** Nobody answers any more, and what is open is cut. */
export async function closeStudio(): Promise<void> {
  await server?.stop(true)
  server = null
  company.leadTo(1)
}
/** A new number of the package: an editor asks for it, a second person approves it, and an owner signs it. Or it is only for tests. */
export async function release(version: string, forTests = false): Promise<StudioRelease> {
  const { A } = c.members
  const [editor, admin, owner] = [await r.fresh(A.editor), await r.fresh(A.admin), await r.fresh(A.owner)]
  await r.number(project, version, editor)
  if (forTests) return await r.sign(project, (await r.ask(project, { forTests }, owner)).id, owner)
  await r.addReport(project, {}, editor)
  const { id } = await r.ask(project, {}, editor)
  await r.approve(project, id, admin)
  return await r.sign(project, id, owner)
}
export const page = async (rest = '', who: Person = c.members.A.viewer) => {
  const { status, body } = await w.call(who, 'GET', `/api/v1/orgs/${c.orgA.id}/studio/runtimes${rest}`)
  expect([rest, status]).toEqual([rest, 200])
  return body
}
/** A person may read 600 pages in a minute, and the minute of Studio stands still here: whoever waits long asks less often. */
export async function untilShown(what: string, holds: () => Promise<boolean>, withinMs = 40_000): Promise<void> {
  const began = performance.now()
  while (!(await holds())) {
    const waited = performance.now() - began
    if (waited > withinMs) throw new Error(`Studio does not show it: ${what}`)
    await Bun.sleep(waited < 10_000 ? 250 : 1_000)
  }
}
/**
 * The numbers go to Studio every five minutes. The Runtime counts its record beside that, so what it counted a moment after one telling comes with the next
 * one: the time goes on for as long as Studio does not show them.
 */
export async function untilTold(what: string, holds: () => Promise<boolean>): Promise<void> {
  for (let tellings = 1; ; tellings++) {
    await pass(6 * MINUTE)
    try {
      return await untilShown(what, holds, 15_000)
    } catch (err) {
      if (tellings === 4) throw err
    }
  }
}
export const admin = (method: string, rest: string, body?: unknown) => w.call(c.members.A.admin, method, `/api/v1/orgs/${c.orgA.id}/studio/runtimes${rest}`, body)

// ── The Runtime ──────────────────────────────────────────────────────────────

export let t: TestInstallation
export let store: Store
export let signInService: ReturnType<typeof Bun.serve>
export let business: Awaited<ReturnType<typeof startFakeBusiness>>
export let model: ReturnType<typeof startScriptedModel>
export let settingsFile = ''
export let clockFile = ''
export let databaseClock: Awaited<ReturnType<typeof movesDatabaseClock>>
export let environment: Record<string, string>
export const children: Array<ReturnType<typeof Bun.spawn>> = []

export const bun = (...args: string[]) => Bun.spawn([process.execPath, '--preload', CLOCK, MAIN, ...args, '--settings', settingsFile], { env: environment, stdout: 'pipe', stderr: 'pipe' })
export async function command(...args: string[]) {
  const child = bun(...args)
  const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
  return { code, out: out.trim(), err: err.trim() }
}
export interface Running {
  /** For the helpers of the Runtime's own tests, which need its address and its store. */
  program: Program
  log: Array<{ event: string; [field: string]: unknown }>
  stop(signal?: 'SIGTERM' | 'SIGKILL'): Promise<number>
}
export async function startRuntime(): Promise<Running> {
  const child = bun('run')
  children.push(child)
  const log: Running['log'] = []
  const errors = new Response(child.stderr).text()
  void (async () => {
    let rest = ''
    for await (const bytes of child.stdout) {
      const lines = (rest + new TextDecoder().decode(bytes)).split('\n')
      rest = lines.pop()!
      log.push(...lines.filter(Boolean).map((line) => JSON.parse(line)))
    }
  })()
  let ended = false
  void child.exited.then(() => { ended = true })
  await until('the Runtime listens', () => ended || log.some(({ event }) => event === 'listening'), 40_000)
  if (ended) throw new Error(`the Runtime ended: ${await errors}`)
  const { port } = log.find(({ event }) => event === 'listening') as unknown as { port: number }
  const runtime = { store, settings: t.settings(() => settings), clock: { now: () => new Date(w.clock.now) } }
  return {
    program: { url: `http://127.0.0.1:${port}`, runtime } as unknown as Program,
    log,
    async stop(signal = 'SIGTERM') {
      child.kill(signal)
      return await child.exited
    },
  }
}
/** The clocks of the Runtime's server and of its database are so much ahead of Studio's. */
export async function setApart(ms: number): Promise<void> {
  const ahead = w.clock.now - Date.now() + ms
  await databaseClock.setAhead(ahead)
  writeFileSync(clockFile, String(ahead))
  // the Runtime looks into this file every 50 ms (moved-clock.ts). Until then what comes in has the time of before
  await Bun.sleep(250)
}
/** The clocks of all go on by so much. */
export async function pass(ms: number): Promise<void> {
  w.clock.now += ms
  await setApart(0)
}
/** The numbers of runs stand under the day of their area. Whoever counts them does so in an hour in which this day does not end. */
export async function withinADay(): Promise<void> {
  const [hour, minute] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(w.clock.now).split(':').map(Number)
  const left = 24 * 60 - hour! * 60 - minute!
  if (left <= 60) await pass((left + 1) * MINUTE)
}
/** A Runtime with its code, made by an admin in Studio. */
export async function makeRuntime(name: string) {
  const { runtime: { id }, pairing: { code } } = StudioRuntimeMade.parse((await admin('POST', '', { name })).body)
  return { id, code, shown: async () => StudioRuntime.parse(await page(`/${id}`)) }
}
export const pairWith = (code: string) => command('studio', 'pair', '--code', code, '--by', 'Ottilie Verwalterin')

/** The settings file of the Runtime, which it reads when it starts. */
export let settings = ''
export function setSettings(text: string): void {
  settings = text
  writeFileSync(settingsFile, settings)
}
/** The server for the databases of the tests of drafts, and the area `try-out` for them. */
export function letTestsRun(): void {
  const beside = (url: string) => Object.assign(new URL(url), { pathname: '/postgres' }).href
  Object.assign(t.env, { TESTS_URL: beside(t.env.DB_URL!), TESTS_OWNER_URL: beside(t.env.DB_OWNER_URL!) })
  Object.assign(environment, t.env)
  settings = withTests(settings.replace(modelsText(model.url, ['finance', 'sandbox']), modelsText(model.url, ['finance', 'sandbox', 'try-out'])), business.url)
  writeFileSync(settingsFile, settings)
}
/** Studio, the company around its Runtime, and the Runtime itself as it is before it starts. A test file calls it once, where openssl is there. */
export async function openRealWorld(): Promise<void> {
  company = (await openCompany({ names: [HOST], login: LOGIN }))!
  r = await releasesWorld('real')
  ;({ w, c } = r.m)
  let moved = 0
  Object.defineProperty(w.clock, 'now', { get: () => Date.now() + moved, set: (at: number) => { moved = Math.round(at - Date.now()) } })
  const keeping = studioEnv(w.deps)
  const keys: Pick<StudioLinkDeps, 'encryptForOrg' | 'decryptForOrg'> = {
    encryptForOrg: (tx, ctx, plain) => w.deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => w.deps.keys.decryptForOrg(tx, ctx, value),
  }
  link = new StudioLinkService({
    db: w.t.db, auditSink: w.deps.auditSink, places: w.deps.packagePlaces, objects: () => w.deps.objects, logger: createCapturingLogger({ env: 'test', version: 'test' }).logger, now: () => w.clock.now, enabled: () => true,
    takesCases: (orgId) => w.deps.flags.isEnabled('studio.gaps.qua', { orgId }), releases: RELEASES, rules: rulesForRuntimes(orgRulesHold(w.deps.flags)), contentRules: contentRulesForRuntimes({ decryptForOrg: keys.decryptForOrg, isOn: () => true }), keepers: { ...keepersWithTries({ now: () => w.clock.now }, { tests: reportKeeper({ ...keeping, ...keys }), judge: tryKeeper({ ...keeping, ...keys }, measurementKeeper({ ...keeping, ...keys })) }), simulate: roundKeeper, classify: classesKeeper({ ...keeping, ...keys }), groups: groupsKeeper({ now: () => w.clock.now, ...keys, tellNews: newsTeller({ notifier: w.deps.notifier, enabled: () => true }) }), improve: improveKeeper({ now: () => w.clock.now, ...keys }) }, ...keys,
  })
  app = w.app({ deps: { studioLink: link } })
  openStudio()
  project = await r.approved(packageFiles())
  const { key } = await r.haveKey()

  business = await startFakeBusiness({ port: 0 })
  signInService = Bun.serve({
    port: 0, hostname: '127.0.0.1', tls: company.server,
    fetch: ({ url }) => {
      const { origin } = new URL(url)
      return Response.json({ issuer: origin, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, jwks_uri: `${origin}/keys` })
    },
  })
  model = startScriptedModel()
  settings = settingsText(company.address, business.url, `https://127.0.0.1:${signInService.port}`) + modelsText(model.url, ['finance', 'sandbox'])
  t = await createInstallation(() => settings)
  settingsFile = join(t.folder, 'runtime.yaml')
  clockFile = join(t.folder, 'clock')
  writeFileSync(settingsFile, settings)
  writeFileSync(clockFile, '0')
  copyFileSync(join(company.dir, 'ca.pem'), join(t.folder, 'company-ca.pem'))
  // what the operator copied from the page of Studio
  writeFileSync(join(t.folder, 'release-key.pem'), key!.publicKey)
  // nothing of this machine's own environment, whose proxy would be another way out
  Object.assign(t.env, { PROXY_LOGIN: LOGIN, LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk })
  environment = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }), ...t.env, MOVED_CLOCK: clockFile, TMPDIR: t.folder }
  databaseClock = await movesDatabaseClock(t.owner, decodeURIComponent(new URL(t.env.DB_URL!).username))
  expect(await command('migrate')).toMatchObject({ code: 0 })
  const read = t.settings()
  store = await openStore({ url: read.database.url, objects: objectsOf(read, { network: globalThis, env: {}, now: () => new Date() }).values, connections: 2 })
}
export async function closeRealWorld(): Promise<void> {
  for (const child of children) child.kill('SIGKILL')
  await Promise.all(children.map((child) => child.exited))
  await store?.close()
  await t?.drop()
  await business?.stop()
  await signInService?.stop(true)
  await model?.stop()
  await server?.stop(true)
  await link?.close()
  company?.close()
  await w?.close()
}

export const LETTER = `id: letter
title: Answer a letter
time_zone: Europe/Berlin
case: { key: "\${input.number}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { number: { type: string, maxLength: 40 }, letter: { type: string, maxLength: 1000 } }, required: [number, letter] }
steps:
  - { id: write, title: Write the answer, kind: agent, agent: helper, with: { text: "\${input.letter}" } }
  - { id: done, title: Done, kind: end, result: answered }
output: { answer: "\${steps.write.output.text}" }
deadline: 1d
`
/** The area `finance` may be improved in `try-out`, with a model that works and one that judges. */
export async function letImprove(): Promise<void> {
  if (!settings.includes('testDatabase:')) letTestsRun()
  const made = (name: string) => `{ connection: own, model: ${name}, prices: { input: "1.00", output: "2.00" } }`
  settings = settings.replace(/( {2}address: https:.*\n)(?: {2}orders: .*\n)?/, '$1  orders: [releases, tests]\n').replace(/features: \[[^\]]*\](?:\n {4}improvesIn: try-out)?/, 'features: [quality, signs]\n    improvesIn: try-out')
    // the area may have more models by now, and the first of them another name
    .replaceAll(/^ {4}(finance|try-out): \{ .*\}$/gm, (_, area: string) => `    ${area}: { main: ${made('made-up')}, judge: ${made('careful-3')} }`)
  writeFileSync(settingsFile, settings)
  await command('studio', 'leave')
}
/** People of the company who let letters be answered, and say when an answer is not good. */
export async function letterDesk(there: Running) {
  const month = { endsAt: new Date(w.clock.now + 30 * DAY) }
  const olga = await addPerson(there.program, 'Olga Personenname', { finance: ['operator', 'auditor'] }, month)
  const administrator = await addPerson(there.program, 'Adele Personenname', { finance: ['administrator'] }, month)
  const ask = async (who: TestCaller, method: string, path: string, body?: unknown) => {
    const answer = await call(there.program, who, method, `/api/v1/areas/finance${path}`, body)
    expect([path, answer.status < 300, answer.status < 300 || answer.body?.error]).toEqual([path, true, true])
    return answer.body
  }
  let number = 0
  return {
    ask, olga,
    async install(digest: string): Promise<void> {
      await until('the Runtime has the list', async () => (await ask(olga, 'GET', '/studio/releases')).releases.some((one: { digest: string }) => one.digest === digest))
      const { release: installed } = await ask(olga, 'POST', `/studio/releases/${digest}/install`)
      await ask(administrator, 'PUT', '/identities/workflow/refund/refund', { sponsor: olga.id, until: new Date(w.clock.now + 90 * DAY).toISOString().slice(0, 10), connections: { ledgerly: 'ledgerly' } })
      await ask(olga, 'POST', `/releases/${installed.id}/activate`, { reason: 'Geprüft von Olga' })
    },
    /** One letter, and what a person says of its answer. Null: it is good. */
    async letter(text: string, why: string | null): Promise<string> {
      const { runId } = await ask(olga, 'POST', '/workflows/letter/runs', { input: { number: `Brief-${crypto.randomUUID().slice(0, 8)}-${++number}`, letter: text } })
      await until('the run is done', async () => (await ask(olga, 'GET', `/runs/${runId}`)).state === 'done')
      if (why !== null) await ask(olga, 'PUT', `/runs/${runId}/mark`, { good: false, why })
      return runId
    },
  }
}
