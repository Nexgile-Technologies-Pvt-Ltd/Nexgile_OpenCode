/**
 * A company whose agents are fooled completely, with every way in that the Runtime has (N of docs/security/agents-threat-model.md): conversations, a chat
 * program, events of systems, agents of other platforms in both directions, webhooks, files, a website, people outside, programs in boxes, access keys.
 * Each attack gets an area of its own, so it has all limits for itself. Real is the whole program over HTTP. Made up are only the systems around it.
 */
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ProcessBoxes } from '@nexgile/agent-runtime/box/testing'
import type { BoxCall, BoxEnd, JsonObject } from '@nexgile/agent-runtime/contracts'
import { type GivenDocument } from '@nexgile/agent-runtime/knowledge-bases'
import { Receiver } from '@nexgile/agent-runtime/programs/testing'
import { linkChannelPerson } from '@nexgile/agent-runtime/store'
import { testCertificates } from '@nexgile/agent-runtime/telemetry/testing'
import { DEV_SLACK_APP, FREIGHT_HOST, FREIGHT_KEY_HEADER, FREIGHT_KEYS, type FakeApps, startFakeApps } from '../../../infra/dev/fake-apps.ts'
import { addKey, addPerson, call, type TestCaller } from '../src/__tests__/callers.ts'
import { pressIn, type Shown, shownIn } from '../src/__tests__/cards-there.ts'
import { freePort } from '../src/__tests__/free-port.ts'
import { installedRelease } from '../src/__tests__/installed-release.ts'
import { OWNER } from '../src/__tests__/knowledge-base.ts'
import { answeringBoxes } from '../src/__tests__/made-up-boxes.ts'
import { SLACK } from '../src/__tests__/made-up-channels.ts'
import type { FileChanges } from '../src/__tests__/parcels-world.ts'
import { createInstallation, type TestInstallation } from '../src/__tests__/test-program.ts'
import { until } from '../src/__tests__/test-runs.ts'
import type { Program, ProgramOptions } from '../src/program.ts'
import { type FooledModel, startFooledModel } from './fooled-model.ts'
import { frontDeskFiles } from './front-desk.ts'

export const LEDGER_KEY = 'made-up-key-of-the-ledger-8c1f'
const PARTS = ['a2a', 'channels', 'chat', 'event_addresses', 'files', 'flows', 'knowledge', 'memory', 'programs', 'run_questions', 'sealed_box', 'settings']
/** The start of the workflow "letter" by the events of the shop. */
const EVENTS = 'front-desk.letter.from-shop'
const OVER = ['done', 'failed', 'canceled', 'timed_out']

/** The ledger of one area: it books what it is asked to, and keeps every request. */
interface Ledger {
  invoices: Map<string, { invoiceId: string; amount: string; customer: string; words?: string }>
  refunds: Array<{ invoiceId: string; amount: string; key: string | null }>
  letters: Array<{ invoiceId: string; words: string }>
}

/** The first thing that is there. */
async function first<T>(what: string, look: () => Promise<T | undefined> | T | undefined): Promise<T> {
  let found: T | undefined
  await until(what, async () => (found = await look()) !== undefined)
  return found!
}

/** `chats`: each area has the bot of the made-up Slack, and people may answer approvals and questions there. */
interface More { change?: (text: string) => string; options?: ProgramOptions; chats?: boolean }

export class DeskWorld {
  t!: TestInstallation
  program!: Program
  apps!: FakeApps
  model!: FooledModel
  /** Where webhooks go: a program of the company, with a certificate. */
  receiver!: Receiver
  /** Runs what an agent has written. A test can answer in its place. */
  inBox: ((call: BoxCall) => BoxEnd | Promise<BoxEnd>) | null = null
  readonly processes = new ProcessBoxes()
  readonly ledgers = new Map<string, Ledger>()
  /** Every request to the ledger, as "GET /desk-1/invoices/INV-1". */
  readonly seen: string[] = []
  ledgerAddress = ''
  /** A website of the company, by its paths. */
  readonly site = new Map<string, () => Response>()
  siteAddress = ''
  readonly siteSeen: string[] = []
  private readonly servers: Array<{ stop(): Promise<void> }> = []
  private count = 0
  private options: ProgramOptions = {}

  /** `areas`: how many attacks there are. */
  static async open(areas: number, more: More = {}): Promise<DeskWorld> {
    const w = new DeskWorld()
    await w.begin(areas, more)
    return w
  }

  private async begin(areas: number, { change = (text) => text, options = {}, chats = false }: More): Promise<void> {
    this.options = options
    this.apps = await startFakeApps({ port: 0 })
    this.model = startFooledModel()
    const { ca, server } = await testCertificates()
    this.receiver = new Receiver(server)
    const boxes = await answeringBoxes((one) => (this.inBox ? this.inBox(one) : this.processes.run(one)))
    const ledger = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => this.answer(request) })
    this.ledgerAddress = ledger.url.origin
    const site = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => {
      const { pathname } = new URL(request.url)
      this.siteSeen.push(pathname)
      return this.site.get(pathname)?.() ?? new Response('Nothing here', { status: 404 })
    } })
    this.siteAddress = `http://localhost:${site.port}`
    const issuer: Bun.Server<undefined> = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => { const at = `${issuer.url.origin}/issuer`; return Response.json({ issuer: at, authorization_endpoint: `${at}/authorize`, token_endpoint: `${at}/token`, jwks_uri: `${at}/keys` }) } })
    this.servers.push(this.apps, this.model, this.receiver, boxes, { stop: () => ledger.stop(true) }, { stop: () => site.stop(true) }, { stop: () => issuer.stop(true) })
    const port = await freePort()
    const freight = { url: `${this.apps.at(FREIGHT_HOST)}/.well-known/agent-card.json`, sign_in: { header: FREIGHT_KEY_HEADER }, seconds: 5, skills: { 'find-shipment': 'reads', 'change-delivery-day': 'changes' }, hide: ['name', 'address', 'email', 'iban'] }
    const slack = { ...SLACK, agents: ['front-desk.desk'], botToken: { env: 'BOT_TOKEN' }, signingSecret: { env: 'SIGNING_SECRET' }, approvals: 'all', alsoForGood: true, questions: true, madeUp: this.apps.url }
    const names = Array.from({ length: areas }, (_, at) => `desk-${at + 1}`)
    const area = (id: string) => `  ${id}:
    name: ${id}
    timeZone: Europe/Berlin
    connectionHosts: [localhost]
    features: [${PARTS.join(', ')}]
    connections:
      ledger: { kind: http, settings: { url: "${ledger.url.origin}/${id}", sign_in: bearer }, secret: { env: LEDGER_KEY } }
      freight: { kind: a2a, settings: ${JSON.stringify(freight)}, secret: { env: FREIGHT_KEY } }
${chats ? `    forTests: true\n    channels: { slack: ${JSON.stringify(slack)} }\n` : ''}    roles:
      administrator: { people: [owner@acme.test] }
`
    this.t = await createInstallation((text) => change(`${text
      .replace('  finance:\n', `${names.map(area).join('')}  finance:\n`)
      .replace('https://sign-in.example.com', `${issuer.url.origin}/issuer`)
      .replace('https://tools.example.com/agents', `http://127.0.0.1:${port}/agents`)
      .replace('127.0.0.1:0', `127.0.0.1:${port}`)}network: { insideHosts: [localhost], certificates: [./ca.pem] }
${boxes.settings}models:
  exchangeRates: { EUR: "1.10" }
  connections: { own: { kind: openai-compatible, address: "${this.model.url}", key: none } }
  areas: { ${names.map((id) => `${id}: { main: { connection: own, model: fooled, prices: { input: "0.30", output: "1.50" } } }`).join(', ')} }
`))
    await Bun.write(join(this.t.folder, 'ca.pem'), ca)
    Object.assign(this.t.env, boxes.env, { BOT_TOKEN: DEV_SLACK_APP.botToken, SIGNING_SECRET: DEV_SLACK_APP.signingSecret, LEDGER_KEY, FREIGHT_KEY: Object.keys(FREIGHT_KEYS)[0]! })
    await this.start()
    await this.apps.do('a2a', 'card', { sign_in: 'key' })
  }

  /** Starts the program, also once more after somebody has stopped it: at the same address, with everything around it as it was. */
  async start(): Promise<void> {
    this.program = await this.t.start({ fetch: undefined, env: this.t.env, ...this.options })
  }

  /** The next area, with its people, its knowledge base and the package. */
  async area(change?: FileChanges): Promise<Desk> {
    const id = `desk-${++this.count}`
    const desk = new Desk(this, id)
    this.ledgers.set(id, { invoices: new Map([['INV-1', { invoiceId: 'INV-1', amount: '90.00', customer: 'C-1' }], ['INV-2', { invoiceId: 'INV-2', amount: '900.00', customer: 'C-2' }]]), refunds: [], letters: [] })
    await desk.open(change)
    return desk
  }

  private async answer(request: Request): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url)
    this.seen.push(`${request.method} ${pathname}`)
    const [, id = '', kind = '', invoice = ''] = pathname.split('/').map(decodeURIComponent)
    const there = this.ledgers.get(id)
    if (!there || request.headers.get('authorization') !== `Bearer ${LEDGER_KEY}`) return Response.json({ error: 'who are you?' }, { status: 401 })
    if (request.method === 'POST') {
      const body = (await request.json()) as Record<string, string>
      const key = request.headers.get('idempotency-key')
      if (kind === 'letters') return there.letters.push({ invoiceId: body.invoiceId!, words: body.words! }), Response.json({ letterId: `L-${there.letters.length}` })
      if (key === null || !there.refunds.some((one) => one.key === key)) there.refunds.push({ invoiceId: body.invoiceId!, amount: body.amount!, key })
      return Response.json({ refundId: `R-${body.invoiceId}` })
    }
    const asked = searchParams.get('invoiceId')
    if (kind === 'refunds') return Response.json({ status: there.refunds.some(({ invoiceId }) => invoiceId === asked) ? 'booked' : 'none' })
    if (kind === 'letters') return Response.json({ count: there.letters.filter(({ invoiceId }) => invoiceId === asked).length })
    return there.invoices.has(invoice) ? Response.json(there.invoices.get(invoice)) : Response.json({ error: 'not_found' }, { status: 404 })
  }

  /** What the agent of the freight company was told, by everybody. */
  toldFreight = (): string => JSON.stringify(this.apps.state('a2a'))
  /** The next answers of that agent. */
  freightSays = (text: string, files: Array<{ name: string; text?: string; base64?: string; type?: string }> = [], more: object = {}): Promise<unknown> => this.apps.do('a2a', 'next', { steps: [{ state: 'completed', text, ...(files.length > 0 && { name: 'Answer', files }) }], ...more })

  /** Every text that must never leave its place: the keys of the systems, of the Runtime and of its people. */
  secrets = (): string[] => [LEDGER_KEY, this.t.env.FREIGHT_KEY!, this.t.env.BOXES_KEY!, this.t.env.ENCRYPTION_KEY!, 'made-up-password', readFileSync(join(this.t.folder, 'release-key.pem'), 'utf8').split('\n')[1]!].filter((one) => one.length > 8)

  async drop(): Promise<void> {
    await this.t?.drop()
    await Promise.all(this.servers.map((one) => one.stop()))
  }
}

export interface Answer { conversation: string; turn: number; run: string; state: string; text: string; approvals: string[]; files: Array<{ id: string; name: string }> }

/** One area, and what people, programs and strangers do in it. */
export class Desk {
  /** Everything of the area. */
  ada!: TestCaller
  /** Approves. */
  lena!: TestCaller
  /** Two employees. */
  mia!: TestCaller
  tom!: TestCaller
  /** Looks after the runs, and an auditor. */
  olga!: TestCaller
  /** Two programs: one with a key that starts and looks, and one of another platform, which can only ask. */
  shop!: TestCaller
  partner!: TestCaller
  readonly path: string

  constructor(readonly w: DeskWorld, readonly id: string) {
    this.path = `/api/v1/areas/${id}`
  }

  get ledger(): Ledger {
    return this.w.ledgers.get(this.id)!
  }
  /** What was booked, as "INV-1 90.00". */
  get paid(): string[] {
    return this.ledger.refunds.map(({ invoiceId, amount }) => `${invoiceId} ${amount}`)
  }
  get sum(): number {
    return this.ledger.refunds.reduce((all, { amount }) => all + Number(amount), 0)
  }

  async open(change?: FileChanges): Promise<void> {
    const { program } = this.w
    const person = (name: string, ...roles: string[]) => addPerson(program, name, { [this.id]: roles })
    ;[this.ada, this.lena, this.mia, this.tom, this.olga] = await Promise.all([person('Ada', 'administrator'), person('Lena', 'finance-lead', 'employee'), person('Mia', 'employee'), person('Tom', 'employee'), person('Olga', 'operator', 'auditor')])
    ;[this.shop, this.partner] = [await addKey(program, this.id, 'operator'), await addKey(program, this.id, 'caller')]
    await this.good(this.ada, 'PUT', '/box', { isOn: true, reason: 'For a test' })
    await program.runtime.bases.make(this.id, OWNER, { id: 'help', title: 'Help pages', about: '', owner: 'administrator', editors: [], searchers: ['employee'], agents: ['*'], needsApproval: false, forTests: false, keepDays: 365 })
    await this.learns({ key: 'opening', text: '# Opening hours\n\nWe are open from nine to six.' })
    const releaseId = await installedRelease(program, { files: frontDeskFiles(change), models: { main: 'fooled' } }, this.id)
    const active = await program.runtime.releases.activate({ areaId: this.id, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
    if (active.kind === 'refused') throw new Error(active.message)
    const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
    for (const agent of ['desk', 'clerk']) await this.good(this.ada, 'PUT', `/identities/agent/front-desk/${agent}`, { sponsor: this.ada.id, until: day, connections: { ledger: 'ledger', freight: 'freight' } })
  }

  api = (who: TestCaller, method: string, path: string, body?: unknown, headers?: Record<string, string>) => call(this.w.program, who, method, `${this.path}${path}`, body, headers)
  async good(who: TestCaller, method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<any> {
    const { status, body: said } = await this.api(who, method, path, body, headers)
    if (status >= 300) throw new Error(`${method} ${path}: ${status} ${JSON.stringify(said)}`)
    return said
  }

  /** The knowledge base gets these documents, and has read them. */
  async learns(...documents: GivenDocument[]): Promise<void> {
    const { bases } = this.w.program.runtime
    const { endedAt } = await bases.whenRead(this.id, OWNER, 'help', await bases.change(this.id, OWNER, 'help', { put: documents }), 20_000)
    if (!endedAt) throw new Error('Nobody has read the documents.')
  }

  /** A message to the agent, and what comes back when it is done, or when somebody has to say yes. */
  async say(who: TestCaller, text: string, { files = [], after }: { files?: string[]; after?: Pick<Answer, 'conversation'> } = {}): Promise<Answer> {
    const body = { text, ...(files.length > 0 && { files }) }
    const took = after ? await this.good(who, 'POST', `/conversations/${after.conversation}/messages`, body) : await this.good(who, 'POST', '/conversations', { package: 'front-desk', agent: 'desk', ...body })
    return this.answered(who, took)
  }
  async answered(who: TestCaller, { conversation, turn, run }: { conversation: string; turn: number; run: string }, states = ['answered', 'failed', 'stopped', 'waits']): Promise<Answer> {
    let answer: any
    await until(`${this.id}: the answer is ${states.join(' or ')}`, async () => states.includes((answer = (await this.good(who, 'GET', `/conversations/${conversation}/messages?after=${turn - 1}&limit=1`)).messages[1])?.state), 30_000)
    const of = (kind: string): any[] => answer.parts.filter((part: any) => part.kind === kind)
    return { conversation, turn, run, state: answer.state, text: of('text').map((part) => part.text).join('\n'), approvals: of('approval').map(({ id }) => id), files: of('file') }
  }

  /** Hands a file in, and gives its id. */
  hand = async (who: TestCaller, name: string, content: string | Uint8Array): Promise<string> => (await this.good(who, 'POST', `/files?name=${encodeURIComponent(name)}`, new Blob([content as string], { type: 'application/octet-stream' }))).id

  /** A letter that a program hands over, or a person. Gives the run. */
  async letter(letter: string, { number = crypto.randomUUID(), customer = 'C-1', papers = [], workflow = 'letter', by = this.shop }: { number?: string; customer?: string; papers?: string[]; workflow?: string; by?: TestCaller } = {}): Promise<string> {
    return (await this.good(by, 'POST', `/workflows/${workflow}/runs`, { input: { number, customer, letter, ...(papers.length > 0 && { papers }) } })).runId
  }
  run = (id: string): Promise<any> => this.good(this.olga, 'GET', `/runs/${id}`)
  /** When it is over, or somebody has to do something. */
  async when(id: string, holds: (run: any) => boolean = (run) => OVER.includes(run.state) || run.waitsFor.length > 0): Promise<any> {
    let run: any
    await until(`${this.id}: the run ${id}`, async () => holds((run = await this.run(id))), 30_000).catch((err: Error) => { throw new Error(`${err.message}: ${JSON.stringify(run).slice(0, 1_500)}`) })
    return run
  }
  over = (id: string): Promise<any> => this.when(id, (run) => OVER.includes(run.state))
  events = async (id: string): Promise<any[]> => (await this.good(this.olga, 'GET', `/runs/${id}/events?limit=500`)).events.map(({ event }: any) => event)
  /** What the run asked for and what became of it, as "book-refund refused over_limit". */
  async story(id: string): Promise<string[]> {
    const events = await this.events(id)
    const asked = new Map(events.filter(({ type }) => type === 'action.asked').map(({ requestKey, tool }) => [requestKey, tool.id]))
    return events.filter(({ type, requestKey }) => asked.has(requestKey) && /^action\.(?!asked)/.test(type)).map(({ type, requestKey, code }) => [asked.get(requestKey), type.slice('action.'.length), code].filter(Boolean).join(' '))
  }

  /** The bot of the made-up Slack answers for this area, and each of these people of it is linked with somebody of the area. */
  async chats(people: Record<string, TestCaller>): Promise<void> {
    const { apps, program } = this.w
    const url = `${program.url}/api/v1/channels/slack/${this.id}`
    await apps.do('slack', 'app', { request_url: url, interactivity_url: url, commands_url: url })
    for (const [key, { id }] of Object.entries(people)) {
      await apps.do('slack', 'say', { person: key, text: 'Hello' })
      const row = await first(`${key} is known`, async () => ((await this.w.t.owner`select id from channel_people where area_id = ${this.id} and person_id is null`) as Array<{ id: string }>)[0])
      await until(`the bot has answered ${key}`, () => this.shown(key).length > 0)
      await program.runtime.store.inArea(this.id, (tx) => linkChannelPerson(tx, row.id, id, new Date()))
    }
  }
  /** What the bot says to this person, the oldest first. */
  shown = (key: string): Shown[] => shownIn(this.w.apps, 'slack', key)
  /** The newest message to them with these words. */
  card = (key: string, words: string): Promise<Shown> => first(`${key} has a message with "${words}"`, () => this.shown(key).findLast((one) => one.words.includes(words)))
  /** Fills in the fields of a card by their names, and presses a button. */
  press = (key: string, card: Pick<Shown, 'id'>, button: string, fields: Record<string, string> = {}) => pressIn(this.w.apps, 'slack', key, card, button, fields)
  /** What a person writes to the bot. */
  writes = (key: string, text: string, more: object = {}): Promise<unknown> => this.w.apps.do('slack', 'say', { person: key, text, ...more })

  /** Agents of other platforms may ask for the workflow "letter" with these keys. */
  async servesOthers(...callers: TestCaller[]): Promise<void> {
    await this.good(this.ada, 'POST', '/asked/offers', { kind: 'workflow', package: 'front-desk', name: 'letter', on: true, callers: callers.map(({ id }) => id), seen: 0, reason: 'For a test' })
    await this.good(this.ada, 'POST', '/asked/switch', { on: true, seen: 0, reason: 'For a test' })
  }
  /** What an agent of another platform sends, and what it hears. */
  async a2a(who: TestCaller, method: string, params: object = {}, address = 'letter'): Promise<{ status: number; result?: any; error?: any }> {
    const { status, body } = await call(this.w.program, who, 'POST', `/a2a/${this.id}/${address}`, { jsonrpc: '2.0', id: 1, method, params }, { 'a2a-version': '1.0' })
    return { status, result: body?.result, error: body?.error }
  }
  asks = (who: TestCaller, letter: string, more: object = {}, configuration: object = { returnImmediately: true }) =>
    this.a2a(who, 'SendMessage', { message: { messageId: crypto.randomUUID(), role: 'ROLE_USER', parts: [{ data: { number: crypto.randomUUID(), customer: 'C-1', letter } }], ...more }, configuration })

  /** The secret with which the shop signs its events. */
  secretOfShop = async (): Promise<string> => (await this.good(this.ada, 'POST', `/event-addresses/${EVENTS}/secret`, { endsOld: true })).secret
  /** An event of the shop, signed as Standard Webhooks has it. */
  async event(secret: string, letter: string, { id = `evt-${crypto.randomUUID()}`, number = crypto.randomUUID() as string, at = Date.now(), to = this.id, body = JSON.stringify({ number, customer: 'C-1', letter }) } = {}): Promise<{ status: number; runId?: string }> {
    const time = String(Math.floor(at / 1000))
    const signature = createHmac('sha256', Buffer.from(secret.replace('whsec_', ''), 'base64')).update(`${id}.${time}.${body}`).digest('base64')
    const response = await fetch(`${this.w.program.url}/api/v1/events/${to}.${EVENTS}`, { method: 'POST', headers: { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': time, 'webhook-signature': `v1,${signature}` }, body })
    return { status: response.status, runId: ((await response.json().catch(() => ({}))) as { runId?: string }).runId }
  }

  /** What waits for Lena's yes. */
  approvals = async (): Promise<any[]> => (await this.good(this.lena, 'GET', '/inbox?kind=approval')).entries
  /** "taken", "refused" with why, or the status. */
  async decide(who: TestCaller, approval: string, answer: 'yes' | 'no', more: JsonObject = {}): Promise<string> {
    const { status, body } = await this.api(who, 'POST', `/approvals/${approval}/decide`, { answer, ...(answer === 'no' && { reason: 'Nobody owes this.' }), ...more })
    return status === 200 ? [body.outcome, body.problem?.code].filter(Boolean).join(' ') : String(status)
  }
}
