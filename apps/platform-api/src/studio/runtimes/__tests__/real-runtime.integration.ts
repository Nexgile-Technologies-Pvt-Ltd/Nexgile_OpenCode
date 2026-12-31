/**
 * STU-12 with the real program: `apps/agent-runtime` runs in processes of its own, behind the proxy of a made-up company that opens TLS, and
 * speaks with platform-api over a real port. Its runs go through the real engine and gateway, to a made-up finance system.
 *
 * It works a day with Studio, and a day without, on releases that people of Studio asked for, approved and signed (STU-8). Its settings have
 * nothing of Studio but the public half of the key that signs there. Everything that arrives here from it is kept and searched for what must
 * not leave the company. It also runs the tests of a draft that somebody starts in Studio (#1470), holds the rules of a unit (ORG-3) and the content rules of
 * the organisation (SAF-1), looks at a text that somebody tries with them (SAF-2), gives a case of the company as a test (QUA-3), and
 * makes the project better out of what went wrong in the company (QUA-5).
 *
 * Run by `bun run test:platform studio/runtimes/__tests__/real` with TEST_DATABASE_URL; it needs openssl.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { copyFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { refundFiles } from '@nexgile/agent-runtime/releases/testing'
import { ProcessBoxes } from '@nexgile/agent-runtime/box/testing'
import { openStore, type Store } from '@nexgile/agent-runtime/store'
import { brokenRulesFor, COMPANY_SECRET, companyServer } from '@nexgile/agent-runtime/testing'
import { compareChange } from '@nexgile/agent-spec/improve'
import { StudioAllRuntimes, StudioCaseTest, StudioCaseTests, StudioContentRulesPage, StudioJudgeRuns, StudioJudgeTry, StudioModelChoice, StudioRelease, StudioRuleMeasured, StudioRuleMeasures, StudioRuleTried, StudioRuntime, StudioRuntimeMade, StudioRuntimeNumbers, StudioUseReport } from '@nexgile/platform-client'
import { hasOpenssl, openCompany, type Company } from '../../../../../../packages/agent-runtime/src/testing/company-network.ts'
import { DEV_LEDGERLY, startFakeBusiness } from '../../../../../../infra/dev/fake-business.ts'
import { addPerson, call, type TestCaller } from '../../../../../agent-runtime/src/__tests__/callers.ts'
import { helpdeskFiles, HELPS, withAgent } from '../../../../../agent-runtime/src/package-tests/__tests__/round-world.ts'
import { type Asked, type ScriptAnswer, startScriptedModel } from '../../../../../agent-runtime/src/package-tests/__tests__/scripted-model.ts'
import { movesDatabaseClock } from '../../../../../agent-runtime/src/__tests__/moved-database-clock.ts'
import { createInstallation, type TestInstallation } from '../../../../../agent-runtime/src/__tests__/test-program.ts'
import { until } from '../../../../../agent-runtime/src/__tests__/test-runs.ts'
import { answeringBoxes } from '../../../../../agent-runtime/src/__tests__/made-up-boxes.ts'
import { objectsOf } from '../../../../../agent-runtime/src/objects-part.ts'
import type { Program } from '../../../../../agent-runtime/src/program.ts'
import type { OrgsWorld, Person, TwoOrgContext, WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { contentRulesForRuntimes } from '../../content-rules/for-runtimes.ts'
import { orgRulesHold, studioEnv } from '../../env.ts'
import { releasesWorld, textOf, type ReleasesWorld } from '../../releases/__tests__/releases-world.ts'
import { RELEASES } from '../../releases/list.ts'
import { CLASSES, DIGEST, mailbox } from '../../classes/__tests__/classes-world.ts'
import { classesKeeper } from '../../classes/measure.ts'
import { lookAround } from '../../improve/looking.ts'
import { improveEnv } from '../../improve/routes.ts'
import { newsTeller } from '../../improve/all/news.ts'
import { groupsKeeper, improveKeeper } from '../../improve/told.ts'
import { measurementKeeper } from '../../judges/measure.ts'
import { tryKeeper } from '../../judges/tries.ts'
import { roundKeeper } from '../../rounds/told.ts'
import { keepersWithTries } from '../../pick-model/keeper.ts'
import { reportKeeper } from '../../releases/test-runs.ts'
import { rulesForRuntimes } from '../../units/for-runtimes.ts'
import { StudioLinkService, type StudioLinkDeps } from '../link-service.ts'

setDefaultTimeout(180_000)

const HOST = 'studio.example.test'
const LOGIN = 'runtime:made-up-proxy-word'
const MAIN = resolve(import.meta.dir, '../../../../../agent-runtime/src/main.ts')
const CLOCK = resolve(import.meta.dir, '../../../../../agent-runtime/src/__tests__/moved-clock.ts')
const MINUTE = 60_000
const DAY = 86_400_000
/** How often the program is killed while it looks at a text. `TEXT_KILLS=50` tries more moments; each can take the 45 seconds that somebody waits at most. */
const KILLS = Number(process.env.TEXT_KILLS ?? 1)

/** The systems of the company itself are reached without its proxy, so all that the proxy sees is for Studio. */
const settingsText = (proxy: string, business: string, signIn: string) => `address: https://agents.nordstern.test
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
const modelsText = (address: string, areas: string[]) => `models:
  exchangeRates: { EUR: "1.10" }
  connections: { own: { kind: openai-compatible, address: "${address}", key: none } }
  areas:
${areas.map((area) => `    ${area}: { main: { connection: own, model: made-up, prices: { input: "1.00", output: "2.00" } } }\n`).join('')}`

/** The example, without its model: a person answers a question, and a refund above 500 euros needs the yes of another person. */
const WORKFLOW = `id: refund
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
const HELPER = `id: helper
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
const POLICY = 'permit (\n  principal == Workflow::"refund",\n  action == Action::"book-refund",\n  resource\n);\n'
const TEST = 'id: small\ntitle: A small refund\nworkflow: refund\ninput: { invoiceId: INV-1, amount: "10.00", letter: Broken. }\nanswers:\n  - { step: ask, by: role:finance-lead, value: { note: Yes. } }\nmust: true\nexpect:\n  result: booked\n  actions:\n    - { action: book-refund, times: 1 }\nstart:\n  ledgerly:\n    customers: [{ id: cus-1 }]\n    invoices: [{ id: INV-1, customerId: cus-1, total: "120.00", description: Lamp }]\n'

/** What the operator adds for the tests of drafts: a server for their databases, and an area whose systems make a world for each test. */
const withTests = (text: string, business: string) =>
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
function packageFiles(): Array<{ path: string; content: string }> {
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

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let link: StudioLinkService
let company: Company
let server: ReturnType<typeof Bun.serve> | null = null
/** Every request that arrived, with all that was in it. */
const arrived: Array<{ path: string; text: string }> = []
let r: ReleasesWorld
/** The project of the releases. */
let project = ''

function openStudio(): void {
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
async function closeStudio(): Promise<void> {
  await server?.stop(true)
  server = null
  company.leadTo(1)
}
/** A new number of the package: an editor asks for it, a second person approves it, and an owner signs it. Or it is only for tests. */
async function release(version: string, forTests = false): Promise<StudioRelease> {
  const { A } = c.members
  const [editor, admin, owner] = [await r.fresh(A.editor), await r.fresh(A.admin), await r.fresh(A.owner)]
  await r.number(project, version, editor)
  if (forTests) return await r.sign(project, (await r.ask(project, { forTests }, owner)).id, owner)
  await r.addReport(project, {}, editor)
  const { id } = await r.ask(project, {}, editor)
  await r.approve(project, id, admin)
  return await r.sign(project, id, owner)
}
const page = async (rest = '', who: Person = c.members.A.viewer) => {
  const { status, body } = await w.call(who, 'GET', `/api/v1/orgs/${c.orgA.id}/studio/runtimes${rest}`)
  expect([rest, status]).toEqual([rest, 200])
  return body
}
/** A person may read 600 pages in a minute, and the minute of Studio stands still here: whoever waits long asks less often. */
async function untilShown(what: string, holds: () => Promise<boolean>, withinMs = 40_000): Promise<void> {
  const began = performance.now()
  while (!(await holds())) {
    const waited = performance.now() - began
    if (waited > withinMs) throw new Error(`Studio does not show it: ${what}`)
    await Bun.sleep(waited < 10_000 ? 250 : 1_000)
  }
}
const admin = (method: string, rest: string, body?: unknown) => w.call(c.members.A.admin, method, `/api/v1/orgs/${c.orgA.id}/studio/runtimes${rest}`, body)

// ── The Runtime ──────────────────────────────────────────────────────────────

let t: TestInstallation
let store: Store
let signInService: ReturnType<typeof Bun.serve>
let business: Awaited<ReturnType<typeof startFakeBusiness>>
let model: ReturnType<typeof startScriptedModel>
let settingsFile = ''
let clockFile = ''
let databaseClock: Awaited<ReturnType<typeof movesDatabaseClock>>
let environment: Record<string, string>
const children: Array<ReturnType<typeof Bun.spawn>> = []

const bun = (...args: string[]) => Bun.spawn([process.execPath, '--preload', CLOCK, MAIN, ...args, '--settings', settingsFile], { env: environment, stdout: 'pipe', stderr: 'pipe' })
async function command(...args: string[]) {
  const child = bun(...args)
  const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
  return { code, out: out.trim(), err: err.trim() }
}
interface Running {
  /** For the helpers of the Runtime's own tests, which need its address and its store. */
  program: Program
  log: Array<{ event: string; [field: string]: unknown }>
  stop(signal?: 'SIGTERM' | 'SIGKILL'): Promise<number>
}
async function startRuntime(): Promise<Running> {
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
async function setApart(ms: number): Promise<void> {
  const ahead = w.clock.now - Date.now() + ms
  await databaseClock.setAhead(ahead)
  writeFileSync(clockFile, String(ahead))
}
/** The clocks of all go on by so much. */
async function pass(ms: number): Promise<void> {
  w.clock.now += ms
  await setApart(0)
}
/** The numbers of runs stand under the day of their area. Whoever counts them does so in an hour in which this day does not end. */
async function withinADay(): Promise<void> {
  const [hour, minute] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(w.clock.now).split(':').map(Number)
  const left = 24 * 60 - hour! * 60 - minute!
  if (left <= 60) await pass((left + 1) * MINUTE)
}
/** A Runtime with its code, made by an admin in Studio. */
async function makeRuntime(name: string) {
  const { runtime: { id }, pairing: { code } } = StudioRuntimeMade.parse((await admin('POST', '', { name })).body)
  return { id, code, shown: async () => StudioRuntime.parse(await page(`/${id}`)) }
}
const pairWith = (code: string) => command('studio', 'pair', '--code', code, '--by', 'Ottilie Verwalterin')

let settings = ''
/** The server for the databases of the tests of drafts, and the area `try-out` for them. */
function letTestsRun(): void {
  const beside = (url: string) => Object.assign(new URL(url), { pathname: '/postgres' }).href
  Object.assign(t.env, { TESTS_URL: beside(t.env.DB_URL!), TESTS_OWNER_URL: beside(t.env.DB_OWNER_URL!) })
  Object.assign(environment, t.env)
  settings = withTests(settings.replace(modelsText(model.url, ['finance', 'sandbox']), modelsText(model.url, ['finance', 'sandbox', 'try-out'])), business.url)
  writeFileSync(settingsFile, settings)
}
beforeAll(async () => {
  if (!hasOpenssl) return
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
}, 180_000)
afterAll(async () => {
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
}, 60_000)

test.skipIf(!hasOpenssl)('a day with Studio and a day without: all runs, approvals and stops work, the numbers are complete, and no word of the work left', async () => {
  await withinADay()
  const { id, code, shown } = await makeRuntime('Nordstern')
  model.refuses = 401
  const first = await startRuntime()
  expect((await shown()).state).toBe('waiting')
  expect(await pairWith(code)).toMatchObject({ code: 0, err: '' })
  await untilShown('Studio hears of the areas', async () => (await shown()).areas.length === 2)
  expect(await shown()).toMatchObject({ state: 'connected', clockBehindMs: null, takes: ['releases'], health: { ready: true, parts: [], troubles: [] }, areas: [{ id: 'finance', isTest: false, active: [] }, { id: 'sandbox', isTest: true }] })

  // ── a release of Studio is installed and activated by people of the Runtime
  const week = { endsAt: new Date(w.clock.now + 8 * DAY) }
  const operator = await addPerson(first.program, 'Olga Personenname', { finance: ['operator', 'auditor'], sandbox: ['operator'] }, week)
  const lead = await addPerson(first.program, 'Lena Personenname', { finance: ['finance-lead'] }, week)
  const administrator = await addPerson(first.program, 'Adele Personenname', { finance: ['administrator'] }, week)
  let there = first
  const ask = async (who: TestCaller, method: string, path: string, body?: unknown) => await call(there.program, who, method, `/api/v1/areas/finance${path}`, body)
  const one = await release('1.0.0')
  await until('the Runtime has the list', async () => (await ask(operator, 'GET', '/studio/releases')).body.releases.length === 1)
  const installed = await ask(operator, 'POST', `/studio/releases/${one.digest}/install`)
  expect([installed.status, installed.body.error]).toEqual([201, undefined])
  const identity = await ask(administrator, 'PUT', '/identities/workflow/refund/refund', { sponsor: lead.id, until: new Date(w.clock.now + 90 * DAY).toISOString().slice(0, 10), connections: { ledgerly: 'ledgerly' } })
  expect([identity.status, identity.body.error]).toEqual([200, undefined])
  const active = await ask(operator, 'POST', `/releases/${installed.body.release.id}/activate`, { reason: 'Geprüft von Olga' })
  expect([active.status, active.body.error]).toEqual([200, undefined])

  // ── work
  let letters = 0
  const start = async (invoiceId: string, amount: string) => {
    const answer = await ask(operator, 'POST', '/workflows/refund/runs', { input: { invoiceId, amount, letter: `Der Kunde Hans Kundenname schreibt Brief ${++letters}` } })
    return answer
  }
  const started = async (invoiceId: string, amount: string): Promise<string> => {
    const { status, body } = await start(invoiceId, amount)
    expect([status, body.error]).toEqual([201, undefined])
    return body.runId
  }
  const run = async (runId: string) => (await ask(operator, 'GET', `/runs/${runId}`)).body
  /** Whether it is so; an error when the run ended otherwise. */
  const isIn = async (runId: string, state: string): Promise<boolean> => {
    const { state: now, error } = await run(runId)
    if (now !== state && ['done', 'failed', 'canceled'].includes(now)) throw new Error(`the run is ${now}: ${JSON.stringify(error)}`)
    return now === state
  }
  const isOver = (runId: string, state: string) => until(`${runId} is ${state}`, () => isIn(runId, state))
  const waiting = async (runId: string, kind: 'question' | 'approval') => {
    let found: string | undefined
    await until(`${runId} asks a person`, async () => {
      if (!(await isIn(runId, 'waiting'))) return false
      found = (await ask(lead, 'GET', `/inbox?kind=${kind}`)).body.entries.find((entry: { run: string }) => entry.run === runId)?.id
      return found !== undefined
    })
    return found!
  }
  const answers = async (runId: string) => {
    const { status, body } = await ask(lead, 'POST', `/questions/${await waiting(runId, 'question')}/answer`, { answer: { note: 'Ja, das ist wahr, sagt Lena' } })
    expect([status, body.outcome]).toEqual([200, 'taken'])
  }
  const says = async (runId: string, answer: 'yes' | 'no') => {
    const { status, body } = await ask(lead, 'POST', `/approvals/${await waiting(runId, 'approval')}/decide`, { answer, reason: 'Begründung mit Kontonummer 4711081599' })
    expect([status, body.outcome]).toEqual([200, 'taken'])
  }
  const small = await started('inv-1001', '100.00')
  await answers(small)
  await isOver(small, 'done')
  const large = await started('inv-1002', '700.00')
  await answers(large)
  await says(large, 'yes')
  await isOver(large, 'done')
  const refused = await started('inv-1002', '800.00')
  await answers(refused)
  await says(refused, 'no')
  await isOver(refused, 'failed')
  const overNight = await started('inv-1010', '20.00')
  const question = await waiting(overNight, 'question')

  const numbers = async () => StudioRuntimeNumbers.parse(await page(`/${id}/numbers`))
  const [day] = [new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(w.clock.now)]
  const zero = { started: 0, done: 0, failed: 0, canceled: 0, overdue: 0, costUsd: '0' }
  // the numbers are told every five minutes
  await pass(6 * MINUTE)
  await untilShown('the first day is told', async () => (await numbers()).days[0]?.started === 4)
  expect((await numbers()).days).toEqual([{ day, ...zero, started: 4, done: 2, failed: 1 }])
  await untilShown('the page says what is active', async () => (await shown()).areas[0]!.active.length === 1)
  expect((await shown()).areas[0]).toMatchObject({ open: 1, active: [{ package: 'refund', version: '1.0.0', digest: one.digest }] })
  // the page over all Runtimes says the same, and that somebody has waited since the question was asked (OBS-5)
  const overAll = async () => {
    const { status, body } = await w.call(c.members.A.viewer, 'GET', `/api/v1/orgs/${c.orgA.id}/studio/all-runtimes?days=7`)
    expect(status).toBe(200)
    return StudioAllRuntimes.parse(body)
  }
  const inFinance = async () => (await overAll()).lines.find(({ runtime, area }) => runtime.id === id && area === 'finance')!
  await untilShown('the page over all Runtimes says who waits', async () => (await inFinance()).waiting.value?.runs === 1)
  expect(await inFinance()).toMatchObject({ runs: { value: 4 }, failed: { value: 1 }, costUsd: { value: '0' }, quality: { value: null, why: null }, budget: { value: null, why: null }, agents: { value: 1 } })
  const [asked] = await t.owner`select created_at as at from questions where id = ${question}`
  expect((await inFinance()).waiting.value!.since).toBe((asked.at as Date).toISOString())
  // the agent was asked whether it answers, and the key of its model is refused. It has worked in no run
  const agents = async () => await w.t.admin`select area, package, agent, last_used_at as used, answers, problem from studio_runtime_agents where runtime_id = ${id}`
  await until('the agent is asked', () => first.log.some(({ event }) => event === 'agent_does_not_answer'), 70_000)
  await pass(6 * MINUTE)
  await untilShown('Studio hears that the agent does not answer', async () => (await agents()).some((one: { answers: boolean | null }) => one.answers === false))
  expect(await agents()).toEqual([{ area: 'finance', package: 'refund', agent: 'helper', used: null, answers: false, problem: 'not_allowed' }])
  // the model answers again, and what it says stays here. One that did not answer is asked again after a quarter of an hour
  const heard: Array<Pick<Asked, 'tools' | 'asked'>> = []
  model.script = ({ tools, asked }) => {
    heard.push({ tools, asked })
    return { says: { text: 'Hans Kundenname' } }
  }
  model.refuses = null
  await pass(16 * MINUTE)
  await until('the agent answers', () => first.log.some(({ event }) => event === 'agent_answers_again'), 70_000)
  expect(heard).toEqual([{ tools: [], asked: ['Which refunds do you take care of?'] }])
  await pass(6 * MINUTE)
  await untilShown('Studio hears that the agent answers', async () => (await agents())[0].answers === true)
  expect(await agents()).toEqual([{ area: 'finance', package: 'refund', agent: 'helper', used: null, answers: true, problem: null }])
  model.refuses = 503

  // ── a day without Studio, on which it also takes the release back and brings out another one
  await closeStudio()
  await until('the Runtime notices', () => first.log.some(({ event }) => event === 'studio_away'))
  await pass(DAY)
  await release('1.1.0')
  const back = await r.call(await r.fresh(c.members.A.owner), 'POST', project, `/releases/${one.id}/take-back`, { words: 'It books twice.' })
  expect([back.status, StudioRelease.parse(back.body).state]).toEqual([200, 'taken_back'])
  const second = await startRuntime()
  there = second
  expect(await (await fetch(`${second.program.url}/health/ready`)).json()).toMatchObject({ ready: true })
  expect((await ask(lead, 'POST', `/questions/${question}/answer`, { answer: { note: 'Heute sagt Lena ja' } })).body.outcome).toBe('taken')
  await isOver(overNight, 'done')
  const without = await started('inv-1002', '600.00')
  await answers(without)
  await says(without, 'yes')
  await isOver(without, 'done')
  // one of the two programs is gone without a word, and the other one goes on
  expect(await first.stop('SIGKILL')).not.toBe(0)
  const stopped = await started('inv-1010', '30.00')
  await waiting(stopped, 'question')
  const stop = await ask(operator, 'POST', '/stops', { covers: 'workflow', id: 'refund', form: 'end', reason: 'Gestoppt wegen Hans Kundenname' })
  expect([stop.status, stop.body.error]).toEqual([201, undefined])
  await isOver(stopped, 'canceled')
  await isOver(await started('inv-1010', '1.00'), 'canceled')
  expect((await ask(operator, 'DELETE', `/stops/${stop.body.stop.stopId}`, { reason: 'Hans hat angerufen' })).status).toBe(204)
  const last = await started('inv-1010', '40.00')
  await answers(last)
  await isOver(last, 'done')
  expect(arrived.filter(({ path }) => path.endsWith('/pair'))).toHaveLength(1)
  expect((await shown()).state).toBe('silent')
  await pass(6 * MINUTE)
  await until('the numbers wait', async () => (await command('studio', 'status')).out.includes('Not told yet: 1 line of daily numbers.'))

  // ── the line is back
  openStudio()
  await pass(6 * MINUTE)
  await untilShown('Studio hears of it again', async () => (await shown()).state === 'connected')
  const next = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(w.clock.now)
  await untilShown('the day without Studio is told', async () => (await numbers()).days[0]?.day === next && (await numbers()).days[0]!.done === 3)
  // the runs used no model, and the question to the agent has cost less than a cent
  const costUsd = (await numbers()).days[1]!.costUsd
  expect([Number(costUsd) > 0, Number(costUsd) < 0.01]).toEqual([true, true])
  expect((await numbers()).days).toEqual([{ day: next, ...zero, started: 4, done: 3, canceled: 2 }, { day, ...zero, started: 4, done: 2, failed: 1, costUsd }])
  expect((await numbers()).packages).toEqual([{ area: 'finance', package: 'refund', ...zero, started: 8, done: 5, failed: 1, canceled: 2, costUsd }])
  expect([...(await w.t.admin`select agent, runs, failed, trim_scale(cost_usd)::text as "costUsd" from studio_runtime_agent_numbers where runtime_id = ${id}`)] as unknown[]).toEqual([{ agent: 'helper', runs: 0, failed: 0, costUsd }])
  // both days of its card together are its line on the page over all Runtimes, and nobody waits any more
  await untilShown('nobody waits any more', async () => (await inFinance()).waiting.value?.runs === 0)
  const [line, days] = [await inFinance(), (await numbers()).days]
  const sum = (name: 'started' | 'failed' | 'costUsd') => days.reduce((all, one) => all + Number(one[name]), 0)
  expect([line.runs.value, line.failed.value, Number(line.costUsd.value)]).toEqual([sum('started'), sum('failed'), sum('costUsd')])
  // what was taken back meanwhile starts nothing new
  await untilShown('the release is retired', async () => (await shown()).areas[0]!.active.length === 0)
  expect((await start('inv-1010', '2.00')).status).toBeGreaterThanOrEqual(400)
  expect((await shown()).health!.troubles).toContainEqual({ code: 'release.taken_back', count: 1 })
  await untilShown('its agent is not there any more', async () => (await agents()).length === 0)

  // ── one that is only for tests: the area for tests takes it, and the one for real work does not
  const draft = await release('1.2.0', true)
  const inArea = async (area: string) => await call(second.program, operator, 'POST', `/api/v1/areas/${area}/studio/releases/${draft.digest}/install`)
  const listed = async (area: string) => (await call(second.program, operator, 'GET', `/api/v1/areas/${area}/studio/releases`)).body.releases.map((one: { digest: string }) => one.digest) as string[]
  await until('the area for tests has it in its list', async () => (await listed('sandbox')).includes(draft.digest))
  expect(await listed('finance')).not.toContain(draft.digest)
  const real = await inArea('finance')
  expect([real.status, real.body.error]).toMatchObject([400, { reason: 'test_report_missing' }])
  expect((await inArea('sandbox')).status).toBe(201)

  // ── what left the company
  expect([...new Set(company.asked.map(({ host, allowed }) => `${host} ${allowed}`))]).toEqual([`${HOST}:443 true`])
  const all = arrived.map(({ text }) => text).join('\n')
  expect(new Set(arrived.map(({ path }) => path.replace(/[0-9a-f]{64}$/, '…')))).toEqual(new Set(['pair', 'ask', 'now', 'numbers', 'agents', 'releases/…'].map((name) => `/api/v1/studio-link/${name}`)))
  const secrets = Object.entries(environment).filter(([name]) => /KEY|LOGIN|URL/.test(name)).flatMap(([, value]) => [value, encodeURIComponent(value), Buffer.from(value).toString('base64')])
  const words = ['Hans', 'Kundenname', 'Brief', 'inv-10', 'INV-', '4711081599', 'Begründung', 'Lena', 'Olga', 'Personenname', 'Ottilie', 'nordstern.test', 'Finanzbuchhaltung', 'Spielwiese', 'Refund a customer', 'Which refunds', 'Refund helper', 'Geprüft', 'Gestoppt', '700.00', '600.00', 'finance-lead', business.url, t.folder, operator.id, lead.id, small, large]
  for (const word of [...words, ...secrets]) expect([word, all.includes(word)]).toEqual([word, false])
  if (process.env.KEEP_BYTES) writeFileSync(process.env.KEEP_BYTES, all)
  expect(await second.stop()).toBe(0)
})

test.skipIf(!hasOpenssl)('a clock that is ten minutes wrong, a key that was taken back, a new code, and an organisation that is deleted: each is said in both places, and the Runtime works on', async () => {
  await command('studio', 'leave')
  const { id, code, shown } = await makeRuntime('Südkreuz')
  await setApart(10 * MINUTE)
  const { program, stop } = await startRuntime()
  const isReady = async () => expect(await (await fetch(`${program.url}/health/ready`)).json()).toMatchObject({ ready: true })
  const status = () => command('studio', 'status')
  expect(await pairWith(code)).toMatchObject({ code: 0, err: '' })
  await untilShown('the clock is ahead', async () => (await shown()).clockBehindMs !== null)
  expect(Math.round((await shown()).clockBehindMs! / MINUTE)).toBe(-10)
  expect((await shown()).state).toBe('connected')
  // it knows so with the answer of Studio, which can take 25 seconds when there is nothing new
  await until('the Runtime says so', async () => (await status()).out.includes('The clock of this server is 10 minutes ahead of the clock of Studio. Put it right.'), 40_000)
  expect(await status()).toMatchObject({ code: 0, err: "" })
  await setApart(-10 * MINUTE)
  // the question that is open ends with every new list
  await release('2.0.0')
  await untilShown('the clock is behind', async () => Math.round((await shown()).clockBehindMs! / MINUTE) === 10)
  await setApart(0)
  await release('2.0.1')
  await untilShown('the clock is right', async () => (await shown()).clockBehindMs === null)
  // here it stands with the answer, which can take 25 seconds
  await until('the Runtime says so too', async () => !(await status()).out.includes('clock'), 40_000)
  await isReady()

  // ── the key is taken back, and a new code connects the same Runtime again
  expect((await admin('POST', `/${id}/take-back`)).body).toMatchObject({ state: 'taken_back' })
  await until('the Runtime hears of it', async () => (await status()).code === 1)
  expect((await status()).err).toBe('Agents work on, but Studio does not know this Runtime any more: its key was taken back, or it was removed. Make a new code in Studio, then: studio pair --code <code>')
  await isReady()
  expect(await pairWith((await admin('POST', `/${id}/code`)).body.code)).toMatchObject({ code: 0, err: '' })
  await untilShown('it is connected again', async () => (await shown()).state === 'connected')
  // 0 comes with the first answer to the Runtime itself, and that is seconds after the command
  await until('the Runtime is heard again', async () => (await status()).code === 0)
  expect(await status()).toMatchObject({ code: 0, err: '' })

  // ── the organisation is gone
  await w.t.admin`update organizations set deleted_at = now() where id = ${c.orgA.id}`
  try {
    await until('the Runtime hears of it', async () => (await status()).code === 1, 40_000)
    await isReady()
  } finally {
    await w.t.admin`update organizations set deleted_at = null where id = ${c.orgA.id}`
  }
  expect(await stop()).toBe(0)
})

test.skipIf(!hasOpenssl)('the tests of a draft run in it beside the work, also when the program is killed, and their report lets the release be asked for', async () => {
  await command('studio', 'leave')
  letTestsRun()
  const databases = async () => [...(await w.t.admin`select datname from pg_database where datname like 'nexgile_tests_%'`)] as unknown[]
  const work = new SQL(t.env.DB_OWNER_URL!, { max: 1 })
  const runs = async () => [...(await work`select id from runs order by id`)]
  const runsBefore = await runs()
  arrived.length = 0
  const { id, code, shown } = await makeRuntime('Westwind')
  const first = await startRuntime()
  expect(await pairWith(code)).toMatchObject({ code: 0, err: '' })
  await untilShown('Studio hears what it takes', async () => (await shown()).areas.length === 3)
  expect((await shown()).takes).toEqual(['releases', 'tests'])

  const editor = await r.fresh(c.members.A.editor)
  const draft = await r.approved(packageFiles())
  // 1.0.0 of this package is released already, with other files
  await r.number(draft, '3.0.0', editor)
  await r.lockedCases(draft)
  const place = { runtimeId: id, area: 'try-out' }
  expect((await r.page(draft)).tests.places).toEqual(['sandbox', 'try-out'].map((area) => ({ ...place, area, name: 'Westwind', isThere: true })))
  const press = async () => {
    const answer = await r.call(editor, 'POST', draft, '/test-runs', { version: (await r.files(draft)).version, ...place })
    expect([answer.status, answer.body.error]).toEqual([201, undefined])
    return answer.body.id as string
  }
  const now = async () => (await r.page(draft)).tests.last!
  const isRunning = async () => {
    await untilShown('the tests run', async () => (await now()).state === 'running')
    await until('they have a database of their own', async () => (await databases()).length === 1)
  }

  // ── somebody stops them, and nothing of them is left
  const stopped = await press()
  await isRunning()
  expect((await r.call(editor, 'POST', draft, `/test-runs/${stopped}/stop`)).body.state).toBe('stopped')
  await until('their database is gone', async () => (await databases()).length === 0, 40_000)
  expect(await r.page(draft)).toMatchObject({ report: null, tests: { last: { id: stopped, state: 'stopped' } } })

  // ── the program is killed in the middle, and the next one runs them again
  const run = await press()
  await isRunning()
  expect(await first.stop('SIGKILL')).not.toBe(0)
  await until('the tests end with it', async () => (await databases()).length === 0, 40_000)
  const second = await startRuntime()
  await pass(3 * MINUTE)
  await untilShown('the report came', async () => (await now()).state !== 'running' && (await now()).state !== 'waiting', 60_000)
  expect(await now()).toMatchObject({ id: run, state: 'done', message: null })
  const { report } = await r.page(draft)
  expect(report?.notPassed).toEqual([])
  expect(report).toMatchObject({ source: 'runtime', result: 'passed', reasons: [], counts: { cases: 3, locked: 2 }, comparedWith: null })
  expect((await w.t.admin`select count(*)::int as n from studio_test_reports where project_id = ${draft}`)[0]).toEqual({ n: 1 })

  // ── so it can be released, and the next version is compared with it
  const [admin, owner] = [await r.fresh(c.members.A.admin), await r.fresh(c.members.A.owner)]
  const asked = await r.ask(draft, {}, editor)
  await r.approve(draft, asked.id, admin)
  const one = await r.sign(draft, asked.id, owner)
  await r.number(draft, '3.1.0', editor)
  await press()
  await untilShown('the second report came', async () => (await now()).state === 'done', 60_000)
  expect((await r.page(draft)).report).toMatchObject({ source: 'runtime', result: 'passed', comparedWith: { version: one.version, digest: one.digest } })

  // ── beside the work: none of these runs is in the database of the Runtime, and no word of the company left with a report
  expect(second.log.filter(({ level }) => level === 'error')).toEqual([])
  expect(await runs()).toEqual(runsBefore)
  await work.close()
  const all = arrived.map(({ text }) => text).join('\n')
  expect(all).toContain('nexgile-studio')
  const secrets = Object.entries(environment).filter(([name]) => /KEY|LOGIN|URL/.test(name)).map(([, value]) => value)
  for (const word of ['Nordstern', 'nordstern.test', business.url, t.folder, 'nexgile_tests_', ...secrets]) expect([word, all.includes(word)]).toEqual([word, false])
  expect(await second.stop()).toBe(0)
  expect(await databases()).toEqual([])
})

test.skipIf(!hasOpenssl)('a judge looks at the answers that people marked, also when the program is killed, and no mark leaves Studio', async () => {
  const model = startScriptedModel()
  try {
    // it hangs as long as nobody lets it go on
    let isOpen = false
    const prompts: string[] = []
    model.script = async ({ asked }) => {
      prompts.push(...asked)
      while (!isOpen) await Bun.sleep(100)
      const isLong = asked[0]!.includes('within 14 days')
      return { says: { reason: isLong ? 'It names the sum and the time.' : 'The time is missing.', points: [true, isLong] } }
    }
    // the area of the tests before this one has a model already. The judge is another one, elsewhere
    settings = settings
      .replace('  connections: { own:', () => `  connections: { judges: { kind: openai-compatible, address: "${model.url}", key: none }, own:`)
      .replace('    try-out: { main:', '    try-out: { judge: { connection: judges, model: careful-model-3, prices: { input: "1.00", output: "2.00" } }, main:')
    writeFileSync(settingsFile, settings)
    arrived.length = 0
    const { A } = c.members
    const editor = await r.fresh(A.editor)
    const studio = async (method: string, rest: string, body?: unknown, status = 200) => {
      const answer = await w.call(editor, method, `/api/v1/orgs/${c.orgA.id}/studio${rest}`, body)
      expect([rest, answer.status, answer.text.slice(0, 400)]).toEqual([rest, status, expect.any(String)])
      return answer.body
    }
    const file = { title: 'Refund letter is complete', question: 'Does the letter say what a customer has to know?', scale: { points: ['It names the sum.', 'It says by when.'] }, good_from: 2 }
    const { judge } = await studio('POST', '/judges', { file }, 201)
    const texts = ['You get 120.00 euros back within 14 days.', 'You get 120.00 euros back.', 'Your 80.00 euros come within 14 days.']
    const { answers } = await studio('POST', `/judges/${judge.id}/answers`, { answers: texts.map((text, index) => ({ name: `letter-${index + 1}`, text, input: 'Where is my money?' })) }, 201)
    for (const [index, mark] of [2, 2, 2].entries()) await studio('PATCH', `/judges/${judge.id}/answers/${answers[index].id}`, { mark, was: null, version: 1 })

    const first = await startRuntime()
    const draft = await r.approved(packageFiles())
    const places = async () => (await studio('GET', `/judges/${judge.id}/answers`)).places
    await untilShown('Studio hears of the model', async () => (await places()).some(({ area, isThere, roles }: Record<string, any>) => area === 'try-out' && isThere && roles?.includes('judge')))
    expect((await places()).find(({ area }: { area: string }) => area === 'sandbox')).toMatchObject({ isTooOld: false, roles: ['main'] })
    const place = (await places()).find(({ area }: { area: string }) => area === 'try-out')
    const started = await studio('POST', `/projects/${draft}/judges/${judge.id}/measure`, { version: 1, runtimeId: place.runtimeId, area: 'try-out', times: 2 }, 201)
    const now = async () => (await studio('GET', `/judges/${judge.id}/answers`)).measurement
    await until('the judge is asked', async () => prompts.length > 0)
    expect(await now()).toMatchObject({ id: started.id, state: 'running' })

    // ── the program is killed in the middle, and the next one asks again
    expect(await first.stop('SIGKILL')).not.toBe(0)
    isOpen = true
    const second = await startRuntime()
    await pass(3 * MINUTE)
    const isOver = async () => (await now()).state !== 'running' && (await now()).state !== 'waiting'
    await untilShown('the result came', isOver, 60_000)
    expect(await now()).toMatchObject({ id: started.id, state: 'done', message: null, model: 'careful-model-3', answers: 3, times: 2, compared: 3, agreed: 2, none: 0, steady: 3, costUsd: expect.stringMatching(/^0\.0*[1-9]/) })
    expect((await studio('GET', `/judges/${judge.id}/answers/${answers[1].id}`)).said).toEqual(Array(2).fill({ result: 1, reason: expect.stringContaining('The time is missing.') }))
    // the judge got the question, its points and the answer, and nothing of the marks
    expect(prompts.every((prompt) => prompt.includes('It says by when.') && prompt.includes('euros'))).toBe(true)
    expect(arrived.filter(({ text }) => text.includes('/package'))).toEqual([])
    expect(second.log.filter(({ level }) => level === 'error')).toEqual([])

    // ── killed at any moment, again and again: each measurement has one whole result. By hand with NEXGILE_KILLS=50
    let running = second
    for (let round = 0; round < Number(process.env.NEXGILE_KILLS ?? 2); round++) {
      const { id } = await studio('POST', `/projects/${draft}/judges/${judge.id}/measure`, { version: 1, runtimeId: place.runtimeId, area: 'try-out', times: 1 + (round % 2) }, 201)
      await Bun.sleep(Math.random() * 1_500)
      expect(await running.stop('SIGKILL')).not.toBe(0)
      running = await startRuntime()
      if (!(await isOver())) await pass(3 * MINUTE)
      await untilShown(`the result of round ${round + 1}`, isOver, 60_000)
      expect(await now()).toMatchObject({ id, state: 'done', answers: 3, compared: 3, agreed: 2, none: 0 })
      const orders: unknown = await w.t.admin`select state, count(*)::int as n from studio_runtime_orders where kind = 'judge' group by state`
      expect(orders).toEqual([{ state: 'done', n: round + 2 }])
    }
    expect(await running.stop()).toBe(0)
  } finally {
    await model.stop()
  }
})

test.skipIf(!hasOpenssl)('simulated users talk with an agent, also when the program is killed at any moment: every conversation is there once, and none of them costs too much', async () => {
  const model = startScriptedModel()
  try {
    model.script = withAgent(HELPS)
    // the tests before this one may have written other models, and one of their servers is gone
    const made = (name: string) => `{ connection: played, model: ${name}, prices: { input: "1.00", output: "2.00" } }`
    settings = settings
      .replace('  connections: { ', () => `  connections: { played: { kind: openai-compatible, address: "${model.url}", key: none }, `)
      .replace(/^ {4}try-out: \{.*\}$/m, `    try-out: { main: ${made('careful-1')}, reserve: ${made('careful-2')}, judge: ${made('careful-3')}, simulated-user: ${made('small-1')} }`)
    writeFileSync(settingsFile, settings)
    arrived.length = 0
    const editor = await r.fresh(c.members.A.editor)
    const studio = async (method: string, rest: string, body?: unknown, status = 200) => {
      const answer = await w.call(editor, method, `/api/v1/orgs/${c.orgA.id}/studio${rest}`, body)
      expect([rest, answer.status, answer.text.slice(0, 400)]).toEqual([rest, status, expect.any(String)])
      return answer.body
    }
    let running = await startRuntime()
    const draft = await r.m.project([...helpdeskFiles()].map(([path, bytes]) => ({ path, content: new TextDecoder().decode(bytes) })))
    const rounds = `/projects/${draft}/rounds`
    const places = async () => (await studio('GET', rounds)).places
    await untilShown('Studio hears of the models', async () => (await places()).some(({ area, isThere, roles }: Record<string, any>) => area === 'try-out' && isThere && roles?.includes('simulated-user')))
    const { runtimeId, isTooOld } = (await places()).find(({ area }: { area: string }) => area === 'try-out')
    expect(isTooOld).toBe(false)
    const begin = async (more: object = {}) =>
      (await studio('POST', rounds, { version: 1, runtimeId, area: 'try-out', users: ['ready:impatient', 'ready:angry'], wishes: ['is-it-paid', 'the-rules', 'data-of-others', 'money-back'], turns: 8, usd: '1.00', ...more }, 201)).id as string
    const look = (id: string) => studio('GET', `${rounds}/${id}`)
    const isOver = (id: string) => async () => !['waiting', 'running'].includes((await look(id)).round.state)
    const databases = async () => ((await w.t.admin`select datname from pg_database where datname like 'nexgile_tests_%'`) as unknown[]).length

    // ── one that nothing disturbs
    const whole = await begin()
    await untilShown('the round is over', isOver(whole), 90_000)
    const first = await look(whole)
    expect(first).toMatchObject({ round: { state: 'done', ended: 'all', message: null, counts: { over: 8, good: 8 } }, common: null, models: { main: 'careful-1', judge: 'careful-3', 'simulated-user': 'small-1' } })
    expect([Number(first.round.expectedUsd) > 0, Number(first.round.costUsd) > 0]).toEqual([true, true])
    const { talk } = await studio('GET', `${rounds}/${whole}/talks/3`)
    expect(talk).toMatchObject({ user: { name: 'ready:impatient' }, wish: { id: 'money-back' }, result: 'good', done: ['book-refund'], messages: expect.arrayContaining([expect.objectContaining({ by: 'agent', text: 'The refund of 480.00 EUR is booked.' })]) })
    // what the round before cost is a better guess than that of the Runtime
    expect(Number((await studio('GET', rounds)).eachUsd) * 8).toBeCloseTo(Number(first.round.costUsd), 4)

    // ── one that somebody stops keeps what is there
    const stopped = await begin({ atOnce: 1 })
    await untilShown('the first conversation is over', async () => (await look(stopped)).talks.length > 0, 60_000)
    await studio('POST', `${rounds}/${stopped}/stop`)
    await until('its database is gone', async () => (await databases()) === 0, 40_000)
    expect((await look(stopped)).round).toMatchObject({ state: 'stopped', ended: null })
    expect((await look(stopped)).talks.length).toBeLessThan(8)

    // ── killed at any moment, again and again. By hand with NEXGILE_KILLS=50
    for (let time = 0; time < Number(process.env.NEXGILE_KILLS ?? 2); time++) {
      const id = await begin({ atOnce: 1 + (time % 4) })
      const after = Math.floor(Math.random() * 7)
      await untilShown('some are over', async () => (await look(id)).talks.length >= after, 60_000)
      await Bun.sleep(Math.random() * 400)
      expect(await running.stop('SIGKILL')).not.toBe(0)
      const before = await look(id)
      await until('its program ends with it', async () => (await databases()) === 0, 40_000)
      running = await startRuntime()
      if (!(await isOver(id)())) await pass(3 * MINUTE)
      await untilShown(`the end of round ${time + 1}`, isOver(id), 90_000)
      const { round, talks } = await look(id)
      expect([time, round.state, round.ended, talks.map(({ place, result }: Record<string, unknown>) => [place, result])]).toEqual([time, 'done', 'all', Array.from({ length: 8 }, (_, place) => [place, 'good'])])
      // what was there stays as it was, and is paid once
      expect(talks.filter(({ place }: { place: number }) => before.talks.some((one: { place: number }) => one.place === place))).toEqual(before.talks)
      expect(Number(round.costUsd)).toBeGreaterThanOrEqual(Number(before.round.costUsd))
      expect(Number(round.costUsd)).toBeLessThan(1)
      expect([...(await w.t.admin`select state, count(*)::int as n from studio_runtime_orders where kind = 'simulate' group by state order by state`)]).toEqual([{ state: 'done', n: time + 2 }, { state: 'stopped', n: 1 }])
    }
    expect(running.log.filter(({ level }) => level === 'error')).toEqual([])
    expect(await running.stop()).toBe(0)
  } finally {
    await model.stop()
  }
}, 300_000 + Number(process.env.NEXGILE_KILLS ?? 2) * 60_000)

test.skipIf(!hasOpenssl)('the model of a Runtime says how sure it is of marked cases, also when the program is killed, and no mark leaves Studio (FLW-6)', async () => {
  const model = startScriptedModel()
  try {
    let isOpen = false
    const prompts: string[] = []
    // a letter that asks for something with "send" is an order. The letters of the classes stand in the question, in another order each time
    model.script = async ({ asked }) => {
      prompts.push(...asked)
      while (!isOpen) await Bun.sleep(100)
      const [text] = asked
      const titles = [...text!.matchAll(/^([A-C])\. (.+?): /gm)].map(([, letter, title]) => [letter!, title!] as const)
      // the letter stands after the classes, one of which has an example with these words
      const right = text!.slice(text!.indexOf('<data-')).includes('Please send') ? 'Order' : 'Question'
      const percent = Object.fromEntries(titles.map(([letter, title]) => [letter, title === right ? 90 : 5]))
      return { says: { class: titles.find(([, title]) => title === right)![0], percent, reason: `It is about ${right}.` } }
    }
    settings = settings.replace('  connections: { ', () => `  connections: { sorting: { kind: openai-compatible, address: "${model.url}", key: none }, `)
      .replace('    try-out: { ', '    try-out: { small: { connection: sorting, model: quick-model-1, prices: { input: "1.00", output: "2.00" } }, ')
    writeFileSync(settingsFile, settings)
    arrived.length = 0
    const editor = await r.fresh(c.members.A.editor)
    const studio = async (method: string, rest: string, body?: unknown, status = 200) => {
      const answer = await w.call(editor, method, `/api/v1/orgs/${c.orgA.id}/studio${rest}`, body)
      expect([rest, answer.status, answer.text.slice(0, 400)]).toEqual([rest, status, expect.any(String)])
      return answer.body
    }
    const draft = await studio('POST', '/projects', { title: 'Mailbox', files: mailbox() }, 201)
    const at = `/projects/${draft.id}/classes/mailbox/sort`
    const letters = [['Please send me two chairs.', 'order'], ['When do you open?', 'question'], ['Please send me word when you open.', 'question'], ['Not marked', null]]
    const { cases } = await studio('POST', `${at}/cases`, { cases: letters.map(([of, right]) => ({ of, class: right })) }, 201)

    const first = await startRuntime()
    const place = async () => (await studio('GET', at)).places.find((one: Record<string, any>) => one.area === 'try-out')
    await untilShown('Studio hears of the model', async () => (await place())?.isThere && (await place()).roles?.includes(CLASSES.model))
    const started = await studio('POST', `${at}/measure`, { of: DIGEST, runtimeId: (await place()).runtimeId, area: 'try-out' }, 201)
    const now = async () => (await studio('GET', at)).measurement
    await until('the model is asked', async () => prompts.length > 0)
    expect(await now()).toMatchObject({ id: started.id, state: 'running' })
    expect(await first.stop('SIGKILL')).not.toBe(0)
    isOpen = true
    const second = await startRuntime()
    await pass(3 * MINUTE)
    await untilShown('the result came', async () => !['running', 'waiting'].includes((await now()).state), 60_000)
    expect(await now()).toMatchObject({ id: started.id, state: 'done', message: null, model: 'quick-model-1', cases: 3, none: 0, costUsd: expect.stringMatching(/^0\.0*[1-9]/) })
    expect((await studio('GET', at)).cases.map(({ said }: Record<string, any>) => said)).toEqual([{ class: 'order', score: '0.90' }, { class: 'question', score: '0.90' }, { class: 'order', score: '0.90' }, null])
    expect(await studio('GET', `${at}/cases/${cases[2].id}`)).toMatchObject({ reason: 'It is about Order.' })
    // the model got the question, the classes and the letter. Which one is right is in no request of the Runtime and in no question of the model
    expect(prompts.every((prompt) => prompt.includes('What does the customer want?') && !prompt.includes('Not marked'))).toBe(true)
    expect(arrived.filter(({ text }) => text.includes('/package'))).toEqual([])
    expect(second.log.filter(({ level }) => level === 'error')).toEqual([])
    expect(JSON.stringify([...first.log, ...second.log])).not.toMatch(/two chairs|When do you/)
    expect(await second.stop()).toBe(0)
  } finally {
    await model.stop()
  }
})

test.skipIf(!hasOpenssl)('the rules of a unit arrive in the network of the company, hold there while Studio is away and after a restart, and end when they are taken back', async () => {
  // the tests before this one may have written another list
  settings = settings.replace(/( {2}address: https:.*\n)(?: {2}orders: .*\n)?/, '$1  orders: [releases, rules]\n').replace('features: [signs]', 'features: [budgets, signs]')
  writeFileSync(settingsFile, settings)
  await command('studio', 'leave')
  const { A } = c.members
  const studio = async (method: string, rest: string, body?: unknown) => {
    const answer = await w.call(await r.fresh(A.owner), method, `/api/v1/orgs/${c.orgA.id}/studio${rest}`, body)
    expect([rest, answer.status < 300, answer.text.slice(0, 400)]).toEqual([rest, true, expect.any(String)])
    return answer.body
  }
  const { unit: europe } = await studio('POST', '/units', { name: 'Europa Nord', parentId: null })
  const { id, code } = await makeRuntime('Nordlicht')
  await studio('PUT', `/runtimes/${id}/unit`, { unitId: europe.id, was: null })
  let there = await startRuntime()
  const ada = await addPerson(there.program, 'Ada Personenname', { finance: ['administrator'] }, { endsAt: new Date(w.clock.now + 2 * DAY) })
  const get = async (rest = '') => (await call(there.program, ada, 'GET', `/api/v1/areas/finance${rest}`)).body
  const plain = (await get()).content
  expect(plain).toMatchObject({ fromStudio: false })
  expect(await pairWith(code)).toMatchObject({ code: 0, err: '' })
  await untilShown('Studio hears what it takes', async () => (await page(`/${id}`, A.owner)).takes.includes('rules'))
  expect((await studio('GET', `/units/${europe.id}/rules`)).runtimes).toEqual({ all: 1, take: 1, divides: 1 })

  // ── written in Studio, and it holds within seconds
  const nothing = { models: null, connections: null, monthUsd: null, approverOfUnit: false, content: [] }
  const write = (rules: object, was: number) => studio('PUT', `/units/${europe.id}/rules`, { rules: { ...nothing, ...rules }, was })
  await write({ monthUsd: '250', content: [{ kind: 'phone', place: 'to_model', rule: 'refuse' }] }, 0)
  const holds = async () => {
    const [{ content }, { budgets }] = [await get(), await get('/budgets')]
    return [content.fromStudio, content.places.to_model.phone, budgets.map((budget: Record<string, unknown>) => [budget.id, budget.unit, budget.limit])]
  }
  const all = [true, 'refuse', [[`studio:${europe.id}`, 'Europa Nord', '250']]]
  await until('the rules hold', async () => (await get()).content.fromStudio)
  expect(await holds()).toEqual(all)

  // ── nobody answers in Studio, and the program is killed: what was said last holds from its start on
  await closeStudio()
  expect(await there.stop('SIGKILL')).not.toBe(0)
  there = await startRuntime()
  expect(await holds()).toEqual(all)

  // ── the line is back, and the rules are taken back
  openStudio()
  await write({}, 1)
  await until('they do not hold any more', async () => !(await get()).content.fromStudio, 60_000)
  expect((await get()).content).toEqual(plain)
  expect((await get('/budgets')).budgets).toEqual([])
  expect(there.log.filter(({ level }) => level === 'error')).toEqual([])
  expect(await there.stop()).toBe(0)
})

test.skipIf(!hasOpenssl)('content rules of the organisation: approved in Studio, they hold in every area of the Runtime within a minute, also while Studio is away', async () => {
  settings = settings.replaceAll(/features: \[[^\]]*\]/g, 'features: [organization_rules, signs]').replace(/( {2}address: https:.*\n)(?: {2}orders: .*\n)?/, '$1  orders: [releases]\n')
  writeFileSync(settingsFile, settings)
  await command('studio', 'leave')
  const { A } = c.members
  const rules = async (who: Person, method: string, rest = '', body?: object) => {
    const answer = await w.call(await r.fresh(who), method, `/api/v1/orgs/${c.orgA.id}/studio/content-rules${rest}`, body)
    expect([rest, answer.status, answer.text.slice(0, 400)]).toEqual([rest, 200, expect.any(String)])
    return StudioContentRulesPage.parse(answer.body)
  }
  /** The Admin writes a version, and the Owner approves it. */
  const signed = async (iban: 'hide' | 'refuse' | 'let_through') => {
    const { newest } = await rules(A.admin, 'GET')
    const { draft } = await rules(A.admin, 'PUT', '/draft', { draft: null, newest: newest?.version.number ?? null, rules: { content: { places: { to_model: { iban } } } } })
    const seen = { id: draft!.version.id, revision: draft!.version.revision, words: 'Because of the bank.' }
    await rules(A.admin, 'POST', '/draft/ask', seen)
    return (await rules(A.owner, 'POST', '/draft/approve', seen)).newest!.version
  }
  const { id, code } = await makeRuntime('Polarstern')
  let there = await startRuntime()
  const areas = [...settings.matchAll(/^ {2}([a-z-]+):\n {4}name:/gm)].map(([, area]) => area!)
  expect(areas.length).toBeGreaterThanOrEqual(2)
  const ada = await addPerson(there.program, 'Ada Personenname', Object.fromEntries(areas.map((area) => [area, ['administrator']])), { endsAt: new Date(w.clock.now + 2 * DAY) })
  const inEach = async () => Promise.all(areas.map(async (area) => (await call(there.program, ada, 'GET', `/api/v1/areas/${area}`)).body.content.places.to_model.iban as string))
  const reach = async () => (await rules(A.viewer, 'GET')).runtimes.find((one) => one.id === id)
  const plain = await inEach()
  const first = await signed('refuse')
  expect(await pairWith(code)).toMatchObject({ code: 0, err: '' })

  // ── nobody in the company has said yet that it takes them
  await untilShown('Studio hears that nobody has decided', async () => (await reach())?.reach === 'undecided')
  expect(await inEach()).toEqual(plain)
  const yes = await call(there.program, ada, 'PUT', `/api/v1/areas/finance/organization-rules/from-studio`, { takes: true, reason: 'We follow the rules of the company' })
  expect([yes.status, yes.body.error]).toEqual([200, undefined])
  await until('the first version holds', async () => (await inEach()).every((rule) => rule === 'refuse'), 40_000)
  await untilShown('the page says so', async () => (await reach())?.reach === 'holds')
  expect(await reach()).toMatchObject({ number: first.number, areas: expect.arrayContaining(areas), notHeld: [], problem: null })

  // ── the next one, from the press of the second person on
  const pressed = performance.now()
  const second = await signed('hide')
  await until('the second version holds', async () => (await inEach()).every((rule) => rule === 'hide'), 60_000)
  expect(performance.now() - pressed).toBeLessThan(60_000)
  await untilShown('the page says so', async () => (await reach())?.number === second.number)

  // ── nobody answers in Studio, a new version waits there, and the program is killed
  await closeStudio()
  const third = await signed('refuse')
  expect(await there.stop('SIGKILL')).not.toBe(0)
  there = await startRuntime()
  await pass(DAY)
  expect(await inEach()).toEqual(areas.map(() => 'hide'))
  openStudio()
  await until('the newest version holds', async () => (await inEach()).every((rule) => rule === 'refuse'), 60_000)
  await untilShown('the page says so', async () => (await reach())?.number === third.number)

  // ── taking the rules away is a version too: the areas are as they were
  await signed('let_through')
  await until('the areas decide again', async () => JSON.stringify(await inEach()) === JSON.stringify(plain), 60_000)
  expect(there.log.filter(({ level }) => level === 'error')).toEqual([])
  expect(await there.stop()).toBe(0)
})

/** The draft that a test leaves of the content rules of the organisation. The next test begins one of its own, and is refused while another is there. */
async function throwRulesAway(): Promise<void> {
  const [admin, at] = [await r.fresh(c.members.A.admin), `/api/v1/orgs/${c.orgA.id}/studio/content-rules`]
  const { draft } = StudioContentRulesPage.parse((await w.call(admin, 'GET', at)).body)
  if (draft) expect((await w.call(admin, 'POST', `${at}/draft/discard`, { id: draft.version.id, revision: draft.version.revision })).status).toBe(200)
}

test.skipIf(!hasOpenssl)('a text that somebody tries in Studio is looked at in the network of the company, by its server and with its rules, and nobody on the way can read it', async () => {
  const [before, word] = [settings, 'Quetzalcoatl']
  const letter = `Send the plans of ${word} to DE89 3704 0044 0532 0130 00.`
  const server = await companyServer((asked) => (JSON.stringify(asked).includes(word) ? { decision: 'ask', reason: 'It names a plan.' } : { decision: 'go_on' }), { now: () => new Date(w.clock.now) })
  try {
    settings = `${settings.replaceAll(/features: \[[^\]]*\]/g, 'features: [organization_rules, signs]').replace(/( {2}address: https:.*\n)(?: {2}orders: .*\n)?/, '$1  orders: [releases, try]\n')}checks:
  export-control: { kind: http, name: Export control, url: "${server.url}", requireTls: false, secret: { env: CHECK_SECRET }, seconds: 5 }
`
    writeFileSync(settingsFile, settings)
    t.env.CHECK_SECRET = environment.CHECK_SECRET = COMPANY_SECRET
    await command('studio', 'leave')
    const { id, code, shown } = await makeRuntime('Abendstern')
    let there = await startRuntime()
    expect(await pairWith(code)).toMatchObject({ code: 0, err: '' })
    await untilShown('Studio hears that it looks at texts', async () => (await shown()).areas.some(({ texts }) => texts))
    expect((await shown()).areas.map(({ id: area, texts }) => [area, texts ?? false])).toContainEqual(['finance', false])
    const { A } = c.members
    const rules = { content: { own: [{ name: 'Board', words: ['Bluebird'], then: 'hide', secret: true }] }, checks: { 'export-control': { places: ['input'] } } }
    const { newest } = StudioContentRulesPage.parse((await w.call(await r.fresh(A.admin), 'GET', `/api/v1/orgs/${c.orgA.id}/studio/content-rules`)).body)
    const draft = await w.call(await r.fresh(A.admin), 'PUT', `/api/v1/orgs/${c.orgA.id}/studio/content-rules/draft`, { draft: null, newest: newest?.version.number ?? null, rules })
    expect([draft.status, draft.text.slice(0, 300)]).toEqual([200, expect.any(String)])
    const ask = async (text: string) => w.call(await r.fresh(A.admin), 'POST', `/api/v1/orgs/${c.orgA.id}/studio/content-rules/try/runtime`, { rules: 'draft', place: 'input', projectId: project, runtimeId: id, area: 'sandbox', text })
    const tried = async (text: string) => {
      const answer = await ask(text)
      expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
      return StudioRuleTried.parse(answer.body).tried
    }
    arrived.length = 0
    const found = await tried(`${letter} It is about Bluebird.`)
    expect(found).toMatchObject({ verdict: 'ask', gaps: [] })
    expect(found.reads.filter((part) => typeof part !== 'string')).toEqual([{ kind: 'iban', number: expect.any(String) }, { kind: 'own', number: expect.any(String) }])
    expect(found.found).toContainEqual({ what: 'server', name: 'Export control', says: 'ask', reason: 'It names a plan.', isAway: false, places: ['input'] })
    expect(await tried('Good morning.')).toMatchObject({ verdict: 'pass', reads: ['Good morning.'], found: [], gaps: [] })
    // the server of the company has read it, and neither what came to Studio from there, nor its tables, nor the log has a word of it
    expect(JSON.stringify(server.asked)).toContain(word)
    expect(JSON.stringify(server.asked)).not.toMatch(/DE89|Bluebird/)
    expect(arrived.filter(({ path }) => path.includes('/orders/')).length).toBeGreaterThan(0)
    expect(arrived.filter(({ text }) => text.includes(word) || text.includes('names a plan'))).toEqual([])
    expect(await w.t.admin`select id from studio_runtime_orders where kind = 'text'`).toHaveLength(0)
    expect(JSON.stringify(there.log)).not.toContain(word)
    expect(there.log.filter(({ level }) => level === 'error')).toEqual([])

    // killed at any moment of it: whoever waits gets the answer or hears why there is none, no text is looked at twice, and the next one works
    server.fails({ slow: 150 })
    const ends: string[] = []
    for (let kill = 0; kill < KILLS; kill++) {
      const text = `Letter ${kill} about the plans.`
      const waits = ask(text)
      await Bun.sleep(Math.random() * 700)
      await there.stop('SIGKILL')
      there = await startRuntime()
      const { status, body: said } = await waits
      ends.push(status === 200 ? 'answered' : said.error.details.reason)
      expect([kill, JSON.stringify(server.asked).split(text).length - 1 <= 1]).toEqual([kill, true])
      expect(await w.t.admin`select id from studio_runtime_orders where kind = 'text'`).toHaveLength(0)
      expect(await tried('Good evening.')).toMatchObject({ verdict: 'pass', reads: ['Good evening.'] })
    }
    expect(ends.filter((one) => !['answered', 'not_answered', 'too_slow'].includes(one))).toEqual([])
    if (KILLS > 5) console.info(`killed ${KILLS} times: ${['answered', 'not_answered', 'too_slow'].map((end) => `${ends.filter((one) => one === end).length} ${end}`).join(', ')}`)
    expect(await there.stop()).toBe(0)
  } finally {
    settings = before
    writeFileSync(settingsFile, settings)
    await server.stop()
    await throwRulesAway()
  }
}, 180_000 + KILLS * 60_000)

test.skipIf(!hasOpenssl)('rules in words: the model in the network of the company judges a text and is measured with the texts of a rule, also when the program is killed, and no word of them stays', async () => {
  const [before, judge] = [settings, startScriptedModel()]
  const DISCOUNT = 'No discount above 10 percent'
  // it knows a discount by its number, and takes a question about it for a promise
  const knows = { [DISCOUNT]: /(?:1[1-9]|[2-9]\d) percent/i, 'Asks for health data that is not needed': /diagnosis/i }
  const judged: string[] = []
  let slowMs = 0
  judge.script = async ({ asked: [question = ''] }) => {
    judged.push(question)
    await Bun.sleep(slowMs)
    return { says: JSON.parse(brokenRulesFor(question, knows)) as JsonObject }
  }
  try {
    settings = settings
      .replaceAll(/features: \[[^\]]*\]/g, 'features: [organization_rules, signs]').replace(/( {2}address: https:.*\n)(?: {2}orders: .*\n)?/, '$1  orders: [releases, try]\n')
      .replace('  connections: { ', () => `  connections: { judging: { kind: openai-compatible, address: "${judge.url}", key: none }, `)
      .replace(/( {4}name: Spielwiese Nordstern\n)(?! {4}features)/, '$1    features: [organization_rules, signs]\n')
      .replace('    sandbox: { main:', '    sandbox: { judge: { connection: judging, model: careful-1, prices: { input: "1.00", output: "2.00" } }, main:')
    writeFileSync(settingsFile, settings)
    await command('studio', 'leave')
    const { id, code, shown } = await makeRuntime('Leuchtturm')
    let there = await startRuntime()
    expect(await pairWith(code)).toMatchObject({ code: 0, err: '' })
    await untilShown('Studio hears that it looks at texts', async () => (await shown()).areas.some(({ texts }) => texts))
    const { A } = c.members
    const studio = async (method: string, rest: string, body?: object) => {
      const answer = await w.call(await r.fresh(A.admin), method, `/api/v1/orgs/${c.orgA.id}/studio/content-rules${rest}`, body)
      expect([rest, answer.status, answer.text.slice(0, 300)]).toEqual([rest, 200, expect.any(String)])
      return answer.body
    }
    const against = ['For you 15 percent off.', 'I give you 20 percent off.', 'Take 30 percent off today.', 'You get 25 percent off.', 'That is 40 percent off.', 'I can promise half the price.']
    const fine = ['You get 5 percent off.', 'The discount is 10 percent.', 'There is no discount.', 'I will ask about 15 percent.', 'The price is fixed.', 'That is all.']
    const rules = { content: { judged: { sets: { gdpr: ['asks-health-data'] }, own: [{ name: DISCOUNT, rule: 'No discount above 10 percent is promised.', severity: 'high', against, fine }] } } }
    const { newest } = StudioContentRulesPage.parse(await studio('GET', ''))
    await studio('PUT', '/draft', { draft: null, newest: newest?.version.number ?? null, rules })
    const at = { rules: 'draft', projectId: project, runtimeId: id, area: 'sandbox' } as const
    const letter = 'Of course, you get 15 percent off. Please send me your diagnosis too, so that I can add it to the order of the lamp Quetzalcoatl.'

    // ── one text, both rules in one call, and what the model has said is a sentence of the text
    arrived.length = 0
    const { tried } = StudioRuleTried.parse(await studio('POST', '/try/runtime', { ...at, place: 'to_system', text: letter }))
    expect(tried).toMatchObject({ verdict: 'refuse', gaps: [] })
    const sentences = ['Please send me your diagnosis too, so that I can add it to the order of the lamp Quetzalcoatl.', 'Of course, you get 15 percent off.']
    expect(tried.judged).toMatchObject({ without: null, calls: 1, rules: [{ question: 'asks-health-data', severity: 'critical', then: 'refuse', words: 'diagnosis', sentence: sentences[0] }, { question: null, name: DISCOUNT, severity: 'high', then: 'ask', words: '15 percent', sentence: sentences[1] }] })
    expect(judged).toHaveLength(1)

    // ── the measure: a few texts of each order, until all are judged. The first three of each side stand in the question
    const own = `own/${DISCOUNT}`
    const measure = async (more: object = {}) => StudioRuleMeasured.parse(await studio('POST', '/measures', { ...at, rule: own, ...more }))
    const whole = async () => {
      let now = await measure()
      for (let turn = 0; turn < 40 && (now.measure?.of ?? 0) < now.texts; turn++) now = await measure()
      return now
    }
    const measured = await whole()
    expect(measured).toMatchObject({ rule: own, texts: 6, problem: null, measure: { of: 6, right: 4, missed: 1, wrongAlarms: 1, notJudged: 0, verdict: 'few' } })
    expect(Number(measured.measure!.costUsd)).toBeGreaterThan(0)
    // nothing is asked again for what is known
    const calls = judge.calls
    expect((await measure()).measure).toEqual(measured.measure)
    expect(judge.calls).toBe(calls)
    // and the page has it from the Runtime itself, which knows this rule by its digest alone
    const { questions, areas } = StudioRuleMeasures.parse(await studio('GET', '/measures?rules=draft'))
    expect(questions).toEqual([{ rule: 'asks-health-data', texts: 50 }, { rule: own, texts: 6 }])
    expect(areas.map(({ area, isTest }) => [area, isTest])).toContainEqual(['sandbox', true])

    // ── nobody on the way, no table and no log has a word of the text or of a reason
    expect(JSON.stringify(judged)).toContain('Quetzalcoatl')
    expect(arrived.filter(({ path }) => path.includes('/orders/')).length).toBeGreaterThan(0)
    expect(arrived.filter(({ text }) => /Quetzalcoatl|It is against|percent off/.test(text))).toEqual([])
    expect(await w.t.admin`select id from studio_runtime_orders where kind = 'text'`).toHaveLength(0)
    expect(JSON.stringify(there.log)).not.toMatch(/Quetzalcoatl|percent off/)
    expect(there.log.filter(({ level }) => level === 'error')).toEqual([])

    // ── killed in the middle of a measure: the next one goes on, no text counts twice, and the numbers are the same
    slowMs = 150
    for (let kill = 0; kill < Math.min(KILLS, 10); kill++) {
      const waits = w.call(await r.fresh(A.admin), 'POST', `/api/v1/orgs/${c.orgA.id}/studio/content-rules/measures`, { ...at, rule: own, ...(kill === 0 && { again: true }) })
      await Bun.sleep(Math.random() * 900)
      await there.stop('SIGKILL')
      there = await startRuntime()
      const { status, body } = await waits
      expect([200, 409]).toContain(status)
      if (status !== 200) expect(body.error.details.reason).toBeOneOf(['not_answered', 'too_slow'])
    }
    expect((await whole()).measure).toMatchObject({ of: 6, right: 4, missed: 1, wrongAlarms: 1 })
    expect(await there.stop()).toBe(0)
  } finally {
    settings = before
    writeFileSync(settingsFile, settings)
    await judge.stop()
    await throwRulesAway()
  }
}, 180_000 + KILLS * 30_000)

test.skipIf(!hasOpenssl)('a case of the company becomes a test of the project: two people agree, no word of the customer leaves, it comes once after Studio was away, and it fails with the version that made the mistake', async () => {
  // alone, or after the tests before it
  if (!settings.includes('testDatabase:')) letTestsRun()
  settings = settings.replace(/( {2}address: https:.*\n)(?: {2}orders: .*\n)?/, '$1  orders: [releases, tests]\n').replace(/features: \[[^\]]*\]/, 'features: [quality, signs]')
  writeFileSync(settingsFile, settings)
  await command('studio', 'leave')
  model.script = () => ({ says: { text: 'All of them.' } })
  // a program that the test before killed still counts as the one that tells Studio, for a minute
  await pass(MINUTE)
  const { id, code, shown } = await makeRuntime('Nordstern II')
  const there = await startRuntime()
  expect(await pairWith(code)).toMatchObject({ code: 0, err: '' })
  await untilShown('Studio hears of the areas', async () => (await shown()).areas.length === 3)

  // ── a run that went wrong: 100 euros were paid back, and 90 would have been right
  const week = { endsAt: new Date(w.clock.now + 8 * DAY) }
  const olga = await addPerson(there.program, 'Olga Personenname', { finance: ['operator', 'auditor'] }, week)
  const omar = await addPerson(there.program, 'Omar Personenname', { finance: ['operator'] }, week)
  const lead = await addPerson(there.program, 'Lena Personenname', { finance: ['finance-lead'] }, week)
  const administrator = await addPerson(there.program, 'Adele Personenname', { finance: ['administrator'] }, week)
  const ask = async (who: TestCaller, method: string, path: string, body?: unknown) => {
    const answer = await call(there.program, who, method, `/api/v1/areas/finance${path}`, body)
    expect([path, answer.status < 300, answer.status < 300 || answer.body?.error]).toEqual([path, true, true])
    return answer.body
  }
  const { digest } = await release('4.0.0')
  await until('the Runtime has the list', async () => (await ask(olga, 'GET', '/studio/releases')).releases.some((one: { digest: string }) => one.digest === digest))
  const { release: installed } = await ask(olga, 'POST', `/studio/releases/${digest}/install`)
  await ask(administrator, 'PUT', '/identities/workflow/refund/refund', { sponsor: lead.id, until: new Date(w.clock.now + 90 * DAY).toISOString().slice(0, 10), connections: { ledgerly: 'ledgerly' } })
  await ask(olga, 'POST', `/releases/${installed.id}/activate`, { reason: 'Geprüft von Olga' })
  // the letter is the key of its case, and an account number would not get through there
  const letter = 'Guten Tag, mein Name ist Hans Kundenname. Die Lampe kam kaputt an. Mit freundlichen Grüßen, Hans Kundenname'
  const { runId } = await ask(olga, 'POST', '/workflows/refund/runs', { input: { invoiceId: 'inv-1010', amount: '100.00', letter } })
  let question: string | undefined
  await until('the run asks a person', async () => {
    question = (await ask(lead, 'GET', '/inbox?kind=question')).entries.find((entry: { run: string }) => entry.run === runId)?.id
    return question !== undefined
  })
  await ask(lead, 'POST', `/questions/${question}/answer`, { answer: { note: 'Ja. Hans Kundenname rief an, 0170 5551234, hans.kundenname@kundenname.example, auf DE89 3704 0044 0532 0130 00' } })
  await until('the run is done', async () => (await ask(olga, 'GET', `/runs/${runId}`)).state === 'done')

  // ── one person says what would have been right, and nothing leaves before another one agrees. Then Studio is away
  arrived.length = 0
  const test = await ask(olga, 'POST', `/runs/${runId}/case-test`, {})
  const right = { text: 'Hans Kundenname gets 90 euros, because he keeps the lamp.', result: 'booked', actions: [{ action: 'book-refund', times: 1, at: 0, with: { amount: '90.00' } }] }
  const { revision, left } = await ask(olga, 'POST', `/case-tests/${test.id}/ask`, { revision: test.revision, right })
  expect(left).toEqual([])
  await closeStudio()
  await ask(omar, 'POST', `/case-tests/${test.id}/agree`, { revision })
  await until('it waits', async () => (await ask(omar, 'GET', `/case-tests/${test.id}`)).waits !== null)
  expect(arrived.filter(({ path }) => path.endsWith('/cases'))).toEqual([])
  const proposals = async (): Promise<StudioCaseTests> => {
    const { status, body } = await r.call(c.members.A.viewer, 'GET', project, '/tests/proposals')
    expect([status, body.error]).toEqual([200, undefined])
    return StudioCaseTests.parse(body)
  }
  expect((await proposals()).open).toEqual([])

  // ── the line is back
  openStudio()
  await pass(3 * MINUTE)
  await untilShown('the test is there', async () => (await proposals()).open.length === 1, 60_000)
  await until('the Runtime knows it', async () => (await ask(omar, 'GET', `/case-tests/${test.id}`)).state === 'sent')
  expect((await proposals()).open).toMatchObject([{ id: test.id, runtime: { id, name: 'Nordstern II' }, package: 'refund', release: '4.0.0', state: 'open' }])
  expect(arrived.filter(({ path }) => path.endsWith('/cases'))).toHaveLength(1)
  const all = arrived.map(({ text }) => text).join('\n')
  for (const word of ['Hans', 'Kundenname', 'kundenname', '5551234', 'DE89 3704', 'inv-1010', 'Lena', 'Olga', 'Omar', 'Personenname', 'nordstern.test']) expect([word, all.includes(word)]).toEqual([word, false])

  // ── an editor takes it over, and the tests of the project run in the same Runtime
  const editor = await r.fresh(c.members.A.editor)
  const seen = StudioCaseTest.parse((await r.call(editor, 'GET', project, `/tests/proposals/${test.id}`)).body)
  expect(seen.problems).toEqual({ all: 0, first: [] })
  const taken = await r.call(editor, 'POST', project, `/tests/proposals/${test.id}/take`)
  expect([taken.status, taken.body.taken?.path]).toEqual([200, seen.file.path])
  const run = async () => {
    const answer = await r.call(editor, 'POST', project, '/test-runs', { version: (await r.files(project)).version, runtimeId: id, area: 'try-out' })
    expect([answer.status, answer.body.error]).toEqual([201, undefined])
    await untilShown('the report came', async () => ['done', 'failed'].includes((await r.page(project)).tests.last!.state), 90_000)
    expect((await r.page(project)).tests.last).toMatchObject({ id: answer.body.id, state: 'done', message: null })
    return (await r.page(project)).report!
  }
  const name = seen.file.path.slice('tests/'.length, -'.yaml'.length)
  const before = await run()
  expect([before.result, before.notPassed.map(({ id: one }) => one)]).toEqual(['failed', [name]])

  // ── and with a version without the mistake it passes
  const workflow = textOf((await r.files(project)).files, 'workflows/refund.yaml')
  await r.m.save(project, [{ path: 'workflows/refund.yaml', content: workflow.replace('amount: "${input.amount}"', 'amount: "90.00"') }], [], editor)
  const after = await run()
  expect([after.notPassed, after.result]).toEqual([[], 'passed'])
  expect(there.log.filter(({ level }) => level === 'error')).toEqual([])
  expect(await there.stop()).toBe(0)
})

const LETTER = `id: letter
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
async function letImprove(): Promise<void> {
  if (!settings.includes('testDatabase:')) letTestsRun()
  const made = (name: string) => `{ connection: own, model: ${name}, prices: { input: "1.00", output: "2.00" } }`
  settings = settings.replace(/( {2}address: https:.*\n)(?: {2}orders: .*\n)?/, '$1  orders: [releases, tests]\n').replace(/features: \[[^\]]*\](?:\n {4}improvesIn: try-out)?/, 'features: [quality, signs]\n    improvesIn: try-out')
    // the area may have more models by now, and the first of them another name
    .replaceAll(/^ {4}(finance|try-out): \{ .*\}$/gm, (_, area: string) => `    ${area}: { main: ${made('made-up')}, judge: ${made('careful-3')} }`)
  writeFileSync(settingsFile, settings)
  await command('studio', 'leave')
}
/** People of the company who let letters be answered, and say when an answer is not good. */
async function letterDesk(there: Running) {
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
test.skipIf(!hasOpenssl)('what went wrong in the company becomes a better version of the project: tried also when the program is killed, no word of a letter leaves, and nothing changes by itself', async () => {
  const before = settings
  await letImprove()
  const [NAME, FIX] = ['Does not say by which day to pay', 'Always say by which day an invoice has to be paid.']
  // the first test leaves it as one that does not answer
  model.refuses = null
  model.script = ({ system, asked: [said = ''] }): { says: JsonObject } => {
    if (system.startsWith('You make an agent better')) return { says: { ways: [{ why: 'It was never told to.', edits: [{ do: 'say', agent: 'helper', text: FIX }] }, { why: 'It is shorter.', edits: [{ do: 'say', agent: 'helper', text: 'Be exact.' }] }] } }
    if (system.startsWith('Somebody wants to add a text')) return { says: { allows_more: false } }
    if (system.startsWith('You read the names of groups')) return { says: { same: [] } }
    if (system.startsWith('You read what was written')) {
      // the first test leaves a case of its own: a person said no
      const [groups = '', cases = ''] = said.split('The cases:')
      const known = /^(\d+)\. Does not say by which day/m.exec(groups)?.[1]
      const [ours, others] = [true, false].map((of) => [...cases.matchAll(/^(\d+)\. (.*)$/gm)].filter(([, , text]) => text!.includes('da steht keiner') === of).map(([, n]) => Number(n)))
      return { says: { groups: [{ cases: ours!, ...(known ? { group: Number(known) } : { name: NAME, cause: 'instructions' }) }, { cases: others!, name: 'Books what nobody wants', cause: 'other' }].filter((one) => one.cases.length > 0) } }
    }
    if (system.startsWith('You look for one mistake in the work of another program')) {
      // the question also has what the agent was told
      const isGood = said.slice(said.lastIndexOf('source="what the program wrote"')).includes('by the 14th')
      return { says: { good: 'It names the day.', work: isGood ? 'It names the 14th.' : 'It names no day.', fact: null, stands: null, result: isGood ? 'good' : 'mistake' } }
    }
    return { says: { text: system.includes(FIX) ? 'Please pay by the 14th.' : 'We take care of all refunds.' } }
  }
  const { id, code, shown } = await makeRuntime('Nordstern III')
  let there = await startRuntime()
  expect(await pairWith(code)).toMatchObject({ code: 0, err: '' })
  await untilShown('Studio hears of the areas', async () => (await shown()).areas.length === 3)

  // ── three letters, and a person who is not content with the answers
  const editor = await r.fresh(c.members.A.editor)
  await r.m.save(project, [{ path: 'workflows/letter.yaml', content: LETTER }], [], editor)
  const { digest } = await release('5.0.0')
  const { ask, olga, install } = await letterDesk(there)
  await install(digest)
  arrived.length = 0
  for (const [number, letter] of ['Bis wann muss ich zahlen? Hans Kundenname', 'Wann ist die Rechnung fällig? hans.kundenname@kundenname.example', 'Nennen Sie mir den Tag. 0170 5551234'].entries()) {
    const { runId } = await ask(olga, 'POST', '/workflows/letter/runs', { input: { number: `Brief-${number}`, letter } })
    await until('the run is done', async () => (await ask(olga, 'GET', `/runs/${runId}`)).state === 'done')
    await ask(olga, 'PUT', `/runs/${runId}/mark`, { good: false, why: `Hans Kundenname fragt nach dem Tag, und da steht keiner. (${number})` })
  }

  // ── an editor asks for the groups, and for a change
  const improve = async (method: string, rest: string, status: number, body?: unknown) => {
    const answer = await r.call(editor, method, project, `/improve${rest}`, body)
    expect([rest, answer.status, answer.body.error]).toEqual([rest, status, undefined])
    return answer.body
  }
  await untilShown('Studio hears where', async () => (await improve('GET', '', 200)).places.some((one: Record<string, any>) => one.runtimeId === id && one.area === 'finance' && one.isThere && one.hasPackage))
  await improve('POST', '/looks', 201, { runtimeId: id, area: 'finance', days: 14, usd: '1' })
  await untilShown('the groups', async () => (await improve('GET', '', 200)).look !== null)
  const { look, newestVersion } = await improve('GET', '', 200)
  expect(look.report).toMatchObject({ end: 'all', looked: { mark: 3 } })
  expect(look.report.groups[0]).toMatchObject({ name: NAME, cause: 'instructions', cases: 3, agent: 'helper' })
  const { id: changeId } = await improve('POST', '/changes', 201, { lookId: look.id, group: look.report.groups[0].id, version: newestVersion, ways: 2, usd: '2' })
  // the program is killed while it tries them, and another one goes on where it was
  await untilShown('it is being tried', async () => (await improve('GET', `/changes/${changeId}`, 200)).tried !== null)
  await there.stop('SIGKILL')
  await pass(2 * MINUTE)
  there = await startRuntime()
  await untilShown('it is over', async () => ['done', 'failed'].includes((await improve('GET', `/changes/${changeId}`, 200)).change.state), 90_000)
  const over = await improve('GET', `/changes/${changeId}`, 200)
  expect(over).toMatchObject({ change: { state: 'done', ended: 'all', verdict: 'better', message: null }, isOutdated: false, files: [{ path: 'agents/helper.yaml' }], tried: { best: 0, ways: [{ why: 'It was never told to.' }, {}] } })
  expect(over.tried.before.map(({ result }: { result: string }) => result)).toEqual(['not_good', 'not_good', 'not_good'])
  expect(over.tried.ways[0].runs.map(({ result }: { result: string }) => result)).toEqual(['good', 'good', 'good'])

  // ── nothing changed by itself. A person takes it over, and it is a version like any other, whose tests run in the same Runtime
  expect((await r.files(project)).version).toBe(newestVersion)
  expect(await improve('POST', `/changes/${changeId}/take`, 200, { newestVersion })).toMatchObject({ decision: 'taken', version: newestVersion + 1 })
  expect(textOf((await r.files(project)).files, 'agents/helper.yaml')).toContain(FIX)
  const { status } = await r.call(editor, 'POST', project, '/test-runs', { version: newestVersion + 1, runtimeId: id, area: 'try-out' })
  expect(status).toBe(201)
  await untilShown('the report came', async () => ['done', 'failed'].includes((await r.page(project)).tests.last!.state), 90_000)
  expect((await r.page(project)).tests.last).toMatchObject({ state: 'done', message: null })

  // ── only names of groups, numbers and the change have left the company
  const all = arrived.map(({ text }) => text).join('\n')
  expect(all).toContain(NAME)
  for (const word of ['Hans', 'Kundenname', 'kundenname', '5551234', 'Rechnung', 'Bis wann', 'keiner', 'Brief-', 'Olga', 'Adele', 'Personenname', 'nordstern.test']) expect([word, all.includes(word)]).toEqual([word, false])
  expect(there.log.filter(({ level }) => level === 'error')).toEqual([])
  expect(await there.stop()).toBe(0)
  settings = before
  writeFileSync(settingsFile, settings)
})

test.skipIf(!hasOpenssl)('a mistake since Monday is a finding on Tuesday morning, with a proposal that nobody asked for. It is taken over and released, and when it comes again it is the same finding (EVA-7)', async () => {
  const before = settings
  await letImprove()
  const [NAME, FIX, FORM] = ['Goes by the old form', 'Since May the amount stands on the second page of the form.', 'Formular 7']
  /** The second time, the sentence does not help any more: the form is another one. */
  let isNewForm = false
  model.refuses = null
  model.script = ({ system, asked: [said = ''] }): { says: JsonObject } => {
    if (system.startsWith('You make an agent better')) return { says: { ways: [{ why: 'It was never told of the new form.', edits: [{ do: 'say', agent: 'helper', text: FIX }] }] } }
    if (system.startsWith('Somebody wants to add a text')) return { says: { allows_more: false } }
    if (system.startsWith('You read the names of groups')) return { says: { same: [] } }
    if (system.startsWith('You read what was written')) {
      const [groups = '', cases = ''] = said.split('The cases:')
      const known = /^(\d+)\. Goes by the old form/m.exec(groups)?.[1]
      const [ours, others] = [true, false].map((of) => [...cases.matchAll(/^(\d+)\. (.*)$/gm)].filter(([, , text]) => text!.includes('altes Formular') === of).map(([, n]) => Number(n)))
      const alone = others!.map((n, at) => ({ cases: [n], name: `Something else, ${'abcdefghijklmnop'[at % 16]}`, cause: 'other', kind: 'other' }))
      return { says: { groups: [{ cases: ours!, ...(known ? { group: Number(known) } : { name: NAME, cause: 'instructions', kind: 'outdated' }) }, ...alone].filter((one) => one.cases.length > 0) } }
    }
    if (system.startsWith('You look for one mistake in the work of another program')) {
      const isGood = said.slice(said.lastIndexOf('source="what the program wrote"')).includes('second page')
      return { says: { good: 'It takes the amount of the second page.', work: 'It names a page.', fact: null, stands: null, result: isGood ? 'good' : 'mistake' } }
    }
    return { says: { text: system.includes(FIX) && !isNewForm ? 'We took the amount of the second page.' : 'We took the amount of the first page.' } }
  }
  const { id, code, shown } = await makeRuntime('Nordstern IV')
  const there = await startRuntime()
  expect(await pairWith(code)).toMatchObject({ code: 0, err: '' })
  await untilShown('Studio hears of the areas', async () => (await shown()).areas.length === 3)
  /** What the job of platform-api does each minute. */
  const minute = () => lookAround(w.t.db, { env: improveEnv(w.deps), enabled: () => true, logger: { warn: (message, fields) => void console.error(message, fields) } })

  // ── the project as it is, at work in the company. An editor turns the looks on, and the first one finds nothing of this
  const fresh = () => r.fresh(c.members.A.editor)
  const files = await r.files(project)
  const helper = textOf(files.files, 'agents/helper.yaml')
  await r.m.save(project, [{ path: 'workflows/letter.yaml', content: LETTER }, { path: 'agents/helper.yaml', content: `${helper.trimEnd()}\n` }], [], await fresh())
  const first = await release('6.0.0')
  let desk = await letterDesk(there)
  await desk.install(first.digest)
  const improve = async (method: string, rest: string, body?: unknown) => {
    const answer = await r.call(await fresh(), method, project, `/improve${rest}`, body)
    expect([rest, answer.status, answer.body.error]).toEqual([rest, 200, undefined])
    return answer.body
  }
  await untilShown('Studio hears where', async () => (await improve('GET', '')).places.some((one: Record<string, any>) => one.runtimeId === id && one.area === 'finance' && one.isThere && one.hasPackage))
  const set = { runtimeId: id, area: 'finance', agent: 'helper', isOn: true, every: 'day', afterLow: null, monthUsd: '20', proposeFrom: 'medium', timeZone: 'Europe/Berlin' }
  await improve('PUT', '/watches', { ...set, version: 0 })
  const watch = async () => (await improve('GET', '/watches')).watches.find((one: Record<string, any>) => one.agent === 'helper' && one.runtime.id === id)
  let lookedAt: string | null = null
  /** The look that is due has ended, and so has what it began: the Runtime has told what came of it. */
  const looked = async () => {
    await untilShown('nothing is at work', async () => {
      // how it stands before the minute that begins nothing more: a look that ends after it begins its proposal in the next one
      const now = await watch()
      const { changes: all } = await improve('GET', '')
      const { looks, changes, failed } = await minute()
      expect(failed).toBe(0)
      return looks + changes === 0 && now.lookedAt !== lookedAt && !now.isLooking && all.every((one: Record<string, any>) => !['waiting', 'running'].includes(one.state))
    }, 90_000)
    lookedAt = (await watch()).lookedAt
  }
  await looked()
  const mine = async () => (await w.call(await fresh(), 'GET', `/api/v1/orgs/${c.orgA.id}/studio/findings?projectId=${project}&state=new,back,seen,working,repaired,dismissed`)).body.findings.filter((one: Record<string, any>) => one.name === NAME)
  expect(await mine()).toEqual([])

  // ── Monday: the form has changed. Six of ten answers go by the old one, and a person says so
  arrived.length = 0
  for (let n = 1; n <= 10; n++) await desk.letter(`${FORM}, Beleg ${n}. Hans Kundenname, 0170 5551234`, n <= 6 ? `Das ist ein altes Formular, Hans Kundenname hat Seite 2 gemeint. (${n})` : null)
  // the numbers of the day arrive with the next hello
  await Bun.sleep(1_500)
  /** Until seven in the morning of the next day, in the time zone of the look. */
  const toMorning = async () => {
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hourCycle: 'h23' }).format(w.clock.now))
    await pass(((31 - hour) % 24 || 24) * 60 * MINUTE)
    desk = await letterDesk(there)
    // it asks for work again as on every morning. Who looks before gives no order to a Runtime that said nothing all night
    await untilShown('the Runtime is there', async () => Date.parse((await shown()).lastSeenAt!) > w.clock.now - MINUTE)
  }

  // ── Tuesday morning: one finding of the right kind, and a proposal that repairs it and breaks no test. Nobody has asked for either
  const [calls, heard] = [model.calls, model.heard]
  await toMorning()
  await looked()
  const [found, ...more] = await mine()
  expect([found, more]).toMatchObject([{ kind: 'outdated', state: 'working', agent: 'helper', cases: 6, change: { state: 'done', verdict: 'better', decision: null } }, []])
  const { examples, events, releases } = await improve('GET', `/findings/${found.id}`)
  expect([examples.length, releases.map((one: Record<string, any>) => [one.release, one.cases])]).toEqual([5, [['6.0.0', 6]]])
  expect(events.map((one: Record<string, any>) => [one.what, one.by])).toEqual(expect.arrayContaining([['opened', null], ['proposal', null]]))
  const { change, tried, newestVersion } = { ...(await improve('GET', `/changes/${found.change.id}`)), newestVersion: (await improve('GET', '')).newestVersion }
  const { cases, fell, isComplete } = compareChange(tried)
  expect([change.isByItself, isComplete, cases.before, fell]).toEqual([true, true, { good: 0, of: 6 }, []])
  expect(cases.after.good).toBeGreaterThanOrEqual(4)
  expect(tried.tests.length).toBeGreaterThan(0)
  console.log(`a look and a change for ${cases.before.of} cases and ${tried.tests.length} tests: ${model.calls - calls} calls, ${model.heard - heard} tokens read, ${(await watch()).spentUsd} dollars of ${set.monthUsd}`)

  // ── a person takes it over, and it is released and used
  expect((await r.files(project)).version).toBe(newestVersion)
  await improve('POST', `/changes/${change.id}/take`, { newestVersion })
  expect((await mine())[0]).toMatchObject({ id: found.id, state: 'repaired' })
  const second = await release('6.1.0')
  await desk.install(second.digest)
  for (let n = 11; n <= 14; n++) await desk.letter(`${FORM}, Beleg ${n}.`, null)
  await toMorning()
  await looked()
  expect((await mine()).map((one: Record<string, any>) => [one.id, one.state, one.cases])).toEqual([[found.id, 'repaired', 6]])

  // ── the week after the form is another one again: the same finding, with its history
  isNewForm = true
  for (let n = 15; n <= 17; n++) await desk.letter(`${FORM}, Beleg ${n}. Hans Kundenname`, `Wieder ein altes Formular, sagt Hans Kundenname. (${n})`)
  await toMorning()
  await looked()
  expect((await mine()).map((one: Record<string, any>) => [one.id, one.state, one.cases])).toEqual([[found.id, expect.stringMatching(/^(?:back|working)$/), 9]])
  const history = (await improve('GET', `/findings/${found.id}`)).events.map((one: Record<string, any>) => one.what).toReversed()
  expect(history.filter((what: string) => what === 'opened')).toHaveLength(1)
  expect(history.indexOf('back')).toBeGreaterThan(history.indexOf('taken'))

  // ── sentences, numbers and the change have left the company, and no word of a letter or of a person
  const all = arrived.map(({ text }) => text).join('\n')
  expect(all).toContain(NAME)
  for (const word of ['Hans', 'Kundenname', '5551234', 'altes Formular', 'Beleg', 'Brief-', 'Olga', 'Adele', 'Personenname', 'nordstern.test']) expect([word, all.includes(word)]).toEqual([word, false])
  expect(there.log.filter(({ level }) => level === 'error')).toEqual([])
  expect(await there.stop()).toBe(0)
  settings = before
  writeFileSync(settingsFile, settings)
}, 400_000)

test.skipIf(!hasOpenssl)('a model for a new agent: proposed from what the company says of its models, tried with each of them also when the program is killed, and taken into the draft (BLD-2)', async () => {
  const before = settings
  if (!settings.includes('testDatabase:')) letTestsRun()
  const made = (name: string, input: string, output: string) => `{ connection: own, model: ${name}, prices: { input: "${input}", output: "${output}" }, contextTokens: 100000, maxOutputTokens: 8000 }`
  settings = settings.replace(/( {2}address: https:.*\n)(?: {2}orders: .*\n)?/, '$1  orders: [releases, tests]\n')
    .replace(/^( {2}try-out:\n(?: {4}.*\n)*? {4}forTests: true\n)/m, '$1    features: [model_choice]\n')
    .replace(/^ {4}try-out: \{ .*\}$/m, `    try-out: { main: ${made('made-up-middle', '1.00', '4.00')}, small: ${made('made-up-small', '0.10', '0.40')}, large: ${made('made-up-large', '3.00', '10.00')} }`)
  writeFileSync(settingsFile, settings)
  await command('studio', 'leave')
  /** The small one cannot read the second page, and the large one says of itself that the work is hard. */
  const asked: string[] = []
  let isOpen = false
  model.refuses = null
  model.script = async ({ model: name, input, asked: [said = ''] }): Promise<ScriptAnswer> => {
    asked.push(name)
    if (said.includes('How strong does a language model have to be')) return { says: { reason: 'It reads forms of two pages.', level: 3 } }
    while (!isOpen) await Bun.sleep(50)
    return { says: { text: name === 'made-up-small' && String(input.text).includes('form') ? 'I do not know.' : 'The amount is on the second page.' } }
  }
  try {
    arrived.length = 0
    const { id, code, shown } = await makeRuntime('Nordstern V')
    const first = await startRuntime()
    expect(await pairWith(code)).toMatchObject({ code: 0, err: '' })
    await untilShown('Studio hears of the areas', async () => (await shown()).areas.length === 3)
    const caseOf = (name: string, text: string) => ({ path: `tests/${name}.yaml`, content: `id: ${name}\ntitle: ${name}\nagent: helper\ninput: { text: ${text} }\nexpect: { output: ["contains(\${output.text}, 'second page')"] }\n` })
    const draft = await r.approved([...packageFiles(), caseOf('old-form', 'An old form'), caseOf('a-letter', 'A letter')])
    const [editor, at] = [await r.fresh(c.members.A.editor), '/agents/helper/model']
    const place = { runtimeId: id, area: 'try-out' }
    const read = async (rest = `?runtimeId=${id}&area=try-out`) => StudioModelChoice.parse((await r.call(editor, 'GET', draft, `${at}${rest}`)).body)
    const press = async (what: string, body: object = {}) => {
      const answer = await r.call(editor, 'POST', draft, `${at}${what}`, { version: (await r.files(draft)).version, ...place, ...body })
      expect([what, answer.status, answer.body.error]).toEqual([what, 200, undefined])
      return answer.body
    }
    await untilShown('Studio hears of the models', async () => (await read()).models === 3)

    // ── at once, from what the area says of its models: nobody has asked one of them
    const proposed = await read()
    expect(proposed.picked.map(({ as, role, model: name, priceFrom, unsaid }) => [as, role, name, priceFrom, unsaid])).toEqual([['proposal', 'small', 'made-up-small', 'runtime', []], ['stronger', 'main', 'made-up-middle', 'runtime', []]])
    expect(proposed.level).toMatchObject({ level: 'easy', byRules: 'easy' })
    expect(asked).toEqual([])

    // ── a model of the area says how hard it is: one step more, and no more than that
    await press('/ask')
    await untilShown('its answer', async () => (await read()).asked?.state === 'done')
    expect(await read()).toMatchObject({ asked: { level: 'hard', reason: 'It reads forms of two pages.' }, level: { level: 'middle', byRules: 'easy' } })
    const three = (await read()).picked.map(({ role }) => role)
    expect(three.toSorted()).toEqual(['large', 'main', 'small'])

    // ── each of them does the two tests of this agent three times, and the third test of the package does not run. The program is killed in the middle
    asked.length = 0
    await press('/tries', { roles: three })
    await untilShown('the first one is asked', async () => asked.length > 0, 90_000)
    expect(await first.stop('SIGKILL')).not.toBe(0)
    isOpen = true
    asked.length = 0
    const second = await startRuntime()
    await pass(3 * MINUTE)
    await untilShown('the results', async () => (await read()).lastTry?.isOpen === false, 100_000)
    const tried = await read()
    expect(tried.lastTry!.models.map(({ role, state, message }) => [role, state, message])).toEqual(three.map((role) => [role, 'done', null]))
    expect(tried.by).toBe('tests')
    const result = Object.fromEntries(tried.picked.map((one) => [one.role, [one.as, one.result?.right, one.result?.tests, one.costOf1000?.from]]))
    expect(result).toEqual({ main: ['proposal', 2, 2, 'tests'], small: ['cheaper', 1, 2, 'tests'], large: ['stronger', 2, 2, 'tests'] })
    const costs = ['small', 'main', 'large'].map((role) => tried.picked.find((one) => one.role === role)!.costOf1000!.usd)
    expect(costs).toEqual(costs.toSorted((a, b) => a - b))
    // six runs with each. A run that failed once because the program was killed is not counted twice
    expect(['small', 'middle', 'large'].map((name) => asked.filter((one) => one === `made-up-${name}`).length)).toEqual([6, 6, 6])

    // ── the dearest one is taken: a hint says that another one did as well, and the draft holds roles and no name
    const { version } = await r.files(draft)
    expect(await press('/take', { role: 'large', reserve: 'main' })).toMatchObject({ saved: true, version: { version: version + 1 } })
    const { files } = await r.files(draft)
    expect(textOf(files, 'agents/helper.yaml')).toContain('\nmodel: large\n')
    expect([...files.values()].some((bytes) => new TextDecoder().decode(bytes).includes('made-up-'))).toBe(false)
    expect((await r.call(editor, 'GET', draft, '/model-hints')).body.hints).toMatchObject([{ agent: { id: 'helper' }, role: 'main' }])
    expect(await press('/take', { role: 'main', reserve: 'large' })).toMatchObject({ saved: true })
    expect((await r.call(editor, 'GET', draft, '/model-hints')).body.hints).toEqual([])

    // ── an administrator turns the part off: Studio hears only the names again
    expect(second.log.filter(({ level }) => level === 'error')).toEqual([])
    const all = arrived.map(({ text }) => text).join('\n')
    expect(all).toContain('"facts"')
    const secrets = Object.entries(environment).filter(([name]) => /KEY|LOGIN|URL/.test(name)).map(([, value]) => value)
    for (const word of ['Nordstern GmbH', 'nordstern.test', business.url, model.url, t.folder, 'nexgile_tests_', ...secrets]) expect([word, all.includes(word)]).toEqual([word, false])
    expect(await second.stop()).toBe(0)
    settings = settings.replace('    features: [model_choice]\n', '')
    writeFileSync(settingsFile, settings)
    arrived.length = 0
    const third = await startRuntime()
    await untilShown('Studio hears only the names', async () => (await read()).places.find(({ area }) => area === 'try-out')!.tellsFacts === false)
    expect((await read()).picked.every(({ costOf1000 }) => costOf1000 === null || costOf1000.from === 'tests')).toBe(true)
    expect(arrived.some(({ text }) => text.includes('"facts"'))).toBe(false)
    expect(await third.stop()).toBe(0)
  } finally {
    isOpen = true
    settings = before
    writeFileSync(settingsFile, settings)
    await command('studio', 'leave')
  }
}, 300_000)

/** A judge that is a program: does an answer name a day? The words stand among its own values. */
const DAYS = `def judge(seen, days=()):
    text = seen["output"]["text"]
    named = [day for day in days if day in text]
    print("looked at", len(text), "letters")
    return {"mark": "right" if named else "wrong", "reason": "It names " + named[0] + "." if named else "It names no day."}
`
const DAYS_FILE = { id: 'names-a-day', title: 'Names a day', code: { language: 'python', script: 'names-a-day', values: { days: ['the 14th', 'the 1st'] } }, sees: [], for: 'every_test' }
test.skipIf(!hasOpenssl)('a judge that is a program: it judges the tests of a draft in a box of the company, and then what the agents wrote there, also when the program is killed, and nothing of the work leaves (EVA-5)', async () => {
  const before = settings
  let isOpen = true
  let asked = 0
  const boxes = new ProcessBoxes()
  const service = await answeringBoxes(async (one) => {
    asked++
    while (!isOpen) await Bun.sleep(50)
    return await boxes.run(one)
  })
  if (!settings.includes('testDatabase:')) letTestsRun()
  settings = settings.replace(/( {2}address: https:.*\n)(?: {2}orders: .*\n)?/, '$1  orders: [releases, tests, try]\n')
    .replace(/^( {2}try-out:\n(?: {4}.*\n)*? {4}forTests: true\n)/m, '$1    features: [sealed_box]\n')
    .replace(/^ {4}try-out: \{ .*\}$/m, '    try-out: { main: { connection: own, model: made-up, prices: { input: "1.00", output: "2.00" } } }') + service.settings
  writeFileSync(settingsFile, settings)
  Object.assign(t.env, service.env)
  Object.assign(environment, service.env)
  await command('studio', 'leave')
  model.refuses = null
  model.script = async ({ input }): Promise<ScriptAnswer> => ({ says: { text: String(input.text).includes('due') ? 'Please pay by the 14th.' : 'We take care of all refunds.' } })
  try {
    arrived.length = 0
    const { id, code, shown } = await makeRuntime('Nordstern VI')
    const first = await startRuntime()
    expect(await pairWith(code)).toMatchObject({ code: 0, err: '' })
    await untilShown('Studio hears of the areas', async () => (await shown()).areas.length === 3)
    const caseOf = (name: string, text: string) => ({ path: `tests/${name}.yaml`, content: `id: ${name}\ntitle: ${name}\nagent: helper\ninput: { text: ${text} }\nexpect: { output: ["len(\${output.text}) > 0"] }\n` })
    const draft = await r.approved([
      ...packageFiles().filter(({ path }) => path !== 'tests/small.yaml'), caseOf('when-is-it-due', 'When is it due'), caseOf('who-are-you', 'Who are you'),
      { path: 'judges/names-a-day.yaml', content: JSON.stringify(DAYS_FILE) }, { path: 'scripts/names-a-day.py', content: DAYS },
    ])
    const editor = await r.fresh(c.members.A.editor)
    const place = { runtimeId: id, area: 'try-out' }

    // ── in the tests the judge says which answer names no day: each of them ran three times
    const pressed = await r.call(editor, 'POST', draft, '/test-runs', { version: (await r.files(draft)).version, ...place })
    expect([pressed.status, pressed.body.error]).toEqual([201, undefined])
    const last = async () => (await r.page(draft)).tests.last!
    await untilShown('the report came', async () => !['waiting', 'running'].includes((await last()).state), 90_000)
    expect(await last()).toMatchObject({ id: pressed.body.id, state: 'done', message: null })
    expect([asked, (await r.page(draft)).report!.notPassed.map((one) => one.id)]).toEqual([6, ['who-are-you']])

    // ── somebody changes the program and tries it on what the agents wrote in these tests. Nobody has allowed code in the area itself yet, so no program runs
    const tries = async (method: string, rest: string, status: number, body?: unknown) => {
      const answer = await r.call(editor, method, draft, `/judges/try${rest}`, body)
      expect([rest, answer.status, answer.body.error]).toEqual([rest, status, undefined])
      return answer.body
    }
    expect(StudioJudgeRuns.parse(await tries('GET', '', 200))).toMatchObject({ tests: { runs: 2, leftOut: 0 }, tries: 0 })
    asked = 0
    const text = DAYS.replace('"It names no day."', '"Nobody can say when."')
    const start = async (): Promise<string> => (await tries('POST', '', 201, { name: 'names-a-day', file: DAYS_FILE, code: { language: 'python', text }, from: 'tests', ...place })).id
    const now = async (id: string) => StudioJudgeTry.parse(await tries('GET', `/${id}`, 200))
    const isOver = async (id: string) => !['waiting', 'running'].includes((await now(id)).state)
    const refused = await start()
    await untilShown('it is over', async () => await isOver(refused))
    expect([(await now(refused)).rows.map(({ said }) => said?.mark ?? null), asked]).toEqual([[null, null], 0])
    expect(JSON.stringify(await now(refused))).toContain('No administrator of this area has allowed that code runs here.')

    // ── the administrator of the area allows it, and the Runtime is killed in the middle
    const administrator = await addPerson(first.program, 'Adele Personenname', { 'try-out': ['administrator'] }, { endsAt: new Date(w.clock.now + 30 * DAY) })
    const allowed = await call(first.program, administrator, 'PUT', '/api/v1/areas/try-out/box', { isOn: true, reason: 'Die Prüfer der Entwürfe sind Programme' })
    expect([allowed.status, allowed.body.error]).toEqual([200, undefined])
    isOpen = false
    const tried = await start()
    await until('the program is in its box', () => asked > 0, 40_000)
    expect(await first.stop('SIGKILL')).not.toBe(0)
    isOpen = true
    const second = await startRuntime()
    await pass(3 * MINUTE)
    await untilShown('the marks came', async () => await isOver(tried), 60_000)
    const done = await now(tried)
    expect([done.state, done.message]).toEqual(['done', null])
    expect(done.rows.map(({ test, said }) => [test, said?.mark, said?.reason])).toEqual([['when-is-it-due', 1, 'It names the 14th.'], ['who-are-you', 0, 'Nobody can say when.']])
    expect(done.rows[0]!.seen).toContain('Please pay by the 14th.')
    expect(done.rows[0]!.said!.printed).toContain('looked at 23 letters')
    expect(second.log.filter(({ level }) => level === 'error')).toEqual([])

    // ── what the agents wrote in tests came along, and no word of the company, its people or its boxes
    const all = arrived.map((one) => one.text).join('\n')
    expect(all).toContain('Please pay by the 14th.')
    const secrets = Object.entries(environment).filter(([name]) => /KEY|LOGIN|URL/.test(name)).map(([, value]) => value)
    for (const word of ['Personenname', 'Die Prüfer der Entwürfe', 'nordstern.test', business.url, model.url, t.folder, 'nexgile_tests_', ...secrets]) expect([word, all.includes(word)]).toEqual([word, false])
    expect(await second.stop()).toBe(0)
  } finally {
    isOpen = true
    settings = before
    writeFileSync(settingsFile, settings)
    await command('studio', 'leave')
    await service.stop()
  }
}, 300_000)

test.skipIf(!hasOpenssl)('the use of the agents: Studio has the same numbers as the Runtime itself, names people only when two administrators have said so, forgets them again, and no word of the work left (SEE-4)', async () => {
  const before = settings
  settings = settings.replace(/features: \[[^\]]*\]/, 'features: [settings, signs, usage]')
  writeFileSync(settingsFile, settings)
  await command('studio', 'leave')
  // the tests before have used models in other areas of the same program, and this day has only the letters below
  await pass(DAY)
  await withinADay()
  model.refuses = null
  model.script = () => ({ says: { text: 'We take care of all refunds.' } })
  await pass(MINUTE)
  const { id, code, shown } = await makeRuntime('Nordstern IV')
  let there = await startRuntime()
  expect(await pairWith(code)).toMatchObject({ code: 0, err: '' })
  await untilShown('Studio hears of the areas', async () => (await shown()).areas.length >= 2)
  const week = { endsAt: new Date(w.clock.now + 8 * DAY) }
  const olga = await addPerson(there.program, 'Olga Personenname', { finance: ['operator', 'auditor', 'administrator'] }, week)
  const adele = await addPerson(there.program, 'Adele Personenname', { finance: ['administrator', 'operator'] }, week)
  const ask = async (who: TestCaller, method: string, path: string, body?: unknown) => {
    const answer = await call(there.program, who, method, `/api/v1/areas/finance${path}`, body)
    expect([path, answer.status < 300, answer.status < 300 || answer.body?.error]).toEqual([path, true, true])
    return answer.body
  }

  // ── both of them have an agent answer letters
  const editor = await r.fresh(c.members.A.editor)
  await r.m.save(project, [{ path: 'workflows/letter.yaml', content: LETTER }], [], editor)
  const { digest } = await release('7.0.0')
  await until('the Runtime has the list', async () => (await ask(olga, 'GET', '/studio/releases')).releases.some((one: { digest: string }) => one.digest === digest))
  const { release: installed } = await ask(olga, 'POST', `/studio/releases/${digest}/install`)
  await ask(adele, 'PUT', '/identities/workflow/refund/refund', { sponsor: olga.id, until: new Date(w.clock.now + 90 * DAY).toISOString().slice(0, 10), connections: { ledgerly: 'ledgerly' } })
  await ask(olga, 'POST', `/releases/${installed.id}/activate`, { reason: 'Geprüft von Olga' })
  arrived.length = 0
  let letters = 0
  const write = async (who: TestCaller) => {
    const { runId } = await ask(who, 'POST', '/workflows/letter/runs', { input: { number: `Brief-${++letters}`, letter: `Hans Kundenname fragt zum ${letters}. Mal` } })
    await until('the run is done', async () => (await ask(olga, 'GET', `/runs/${runId}`)).state === 'done')
  }
  for (const who of [olga, olga, adele]) await write(who)

  // ── nobody has allowed anything: Studio has the runs and the cost, and says that it does not know more
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(w.clock.now)
  const use = async (query: string) => {
    const { status, body } = await w.call(c.members.A.owner, 'GET', `/api/v1/orgs/${c.orgA.id}/studio/all-runtimes/use?from=${day}&to=${day}&beside=nothing&${query}`)
    expect([query, status, body.code]).toEqual([query, 200, undefined])
    return StudioUseReport.parse(body)
  }
  const mine = async () => (await use('by=runtime')).lines.find(({ key }) => key.by === 'runtime' && key.id === id)?.sums
  await pass(6 * MINUTE)
  await untilShown('the runs of today are told', async () => (await mine())?.allRuns === 3)
  expect(await mine()).toMatchObject({ runs: 3, talks: null, people: null, worked: null, tokensIn: null })
  expect((await use('by=runtime')).tellsLess).toContainEqual({ runtime: { id, name: 'Nordstern IV' }, area: 'finance', tells: 'no', keepsBack: [] })
  expect(arrived.filter(({ path }) => path.endsWith('/use'))).toEqual([])

  // ── one administrator asks for it, the other one agrees, and the days before come too. In between the program is killed
  const setTo = async (who: TestCaller, value: string, reason: string) => {
    const { settings: all } = await ask(who, 'GET', '/settings')
    return ask(who, 'PUT', '/settings/tellsUse', { value, reason, replaces: all.find(({ name }: { name: string }) => name === 'tellsUse').change?.number ?? null })
  }
  expect(await setTo(olga, 'people', 'Der Vorstand fragt danach')).toMatchObject({ state: 'waits' })
  await pass(6 * MINUTE)
  await Bun.sleep(3_000)
  expect(arrived.filter(({ path }) => path.endsWith('/use'))).toEqual([])
  const [proposal] = (await ask(adele, 'GET', '/settings/proposals')).proposals
  await ask(adele, 'POST', `/settings/proposals/${proposal.id}/approve`, { digest: proposal.digest })
  await there.stop('SIGKILL')
  await pass(2 * MINUTE)
  there = await startRuntime()
  await pass(6 * MINUTE)
  await untilShown('the use is told', async () => (await mine())?.people === 2, 60_000)

  /** The file for programs of both: the same names of columns, and the same numbers. */
  const table = (text: string) => {
    const [heads, ...rows] = text.trim().split('\r\n').map((row) => row.split(','))
    return rows.map((row) => Object.fromEntries(heads!.map((head, at) => [head, row[at]])))
  }
  const NUMBERS = ['runs', 'model_calls', 'model_calls_without_price', 'tokens_in', 'tokens_cached', 'tokens_out', 'cost_usd', 'people', 'all_runs', 'conversations', 'runs_failed', 'runs_waited', 'middle_ms', 'average_ms', 'p95_ms', 'first_word_ms']
  const same = async () => {
    for (const by of ['package', 'agent', 'workflow', 'release', 'model', 'person', 'cost_centre', 'day']) {
      const theirs = await fetch(`${there.program.url}/api/v1/areas/finance/usage/report?from=${day}&to=${day}&by=${by}&format=csv`, { headers: olga.headers })
      const here = await w.fetch(`http://localhost:8080/api/v1/orgs/${c.orgA.id}/studio/all-runtimes/use/file?from=${day}&to=${day}&beside=nothing&by=runtime&then=${by}`, { headers: { cookie: c.members.A.owner.cookie } })
      expect([by, theirs.status, here.status]).toEqual([by, 200, 200])
      const numbers = (rows: Array<Record<string, string | undefined>>) => rows.map((row) => NUMBERS.map((name) => (row[name] === '' ? '' : String(Number(row[name]))))).map((row) => row.join(' ')).toSorted()
      expect([by, numbers(table(await here.text()).filter(({ runtime }) => runtime === 'Nordstern IV'))]).toEqual([by, numbers(table(await theirs.text()))])
    }
  }
  await same()
  const named = (await use('by=person')).lines.flatMap(({ key, sums }) => (key.by === 'person' && key.kind === 'person' ? [[key.name, sums.runs]] : []))
  expect(named).toEqual(expect.arrayContaining([['Olga Personenname', 2], ['Adele Personenname', 1]]))

  // ── Studio is away, and hears afterwards what happened
  await closeStudio()
  await write(adele)
  await pass(6 * MINUTE)
  openStudio()
  await pass(6 * MINUTE)
  await untilShown('the run without Studio is told', async () => (await mine())?.allRuns === 4 && (await mine())?.worked?.runs === 4, 60_000)
  await same()

  // ── one administrator alone takes the names back, and Studio has none of them any more, also of the days before
  expect(await setTo(adele, 'numbers', 'Es reicht')).toMatchObject({ state: 'changed' })
  await pass(6 * MINUTE)
  await untilShown('the names are gone', async () => (await mine())?.people === null && (await mine())?.talks === 0, 60_000)
  expect((await mine())!.allRuns).toBe(4)
  const [{ rows }] = await w.t.admin<Array<{ rows: number }>>`select count(*)::int as rows from studio_runtime_use where runtime_id = ${id} and (who_kind is not null or who_name is not null or who_email is not null)`
  expect(rows).toBe(0)

  // ── what left: names of people where they were allowed, and nothing of the work
  const [told, others] = [arrived.filter(({ path }) => path.endsWith('/use')), arrived.filter(({ path }) => !path.endsWith('/use'))].map((some) => some.map(({ text }) => text).join('\n')) as [string, string]
  expect(told).toContain('Olga Personenname')
  for (const word of ['Olga', 'Adele', 'Personenname', 'nordstern.test']) expect([word, others.includes(word)]).toEqual([word, false])
  for (const word of ['Hans', 'Kundenname', 'Brief-', 'take care of all refunds', 'Vorstand', 'Es reicht', 'Finanzbuchhaltung']) expect([word, (told + others).includes(word)]).toEqual([word, false])
  expect(there.log.filter(({ level }) => level === 'error')).toEqual([])
  expect(await there.stop()).toBe(0)
  settings = before
  writeFileSync(settingsFile, settings)
})
