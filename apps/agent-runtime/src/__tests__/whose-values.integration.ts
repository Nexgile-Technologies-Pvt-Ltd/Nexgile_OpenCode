/**
 * Who reads which value, with made-up workflows in the running program. Every text that a system or a person gives carries a mark of its own,
 * and the steps hand it on in every way that a package knows. Then everybody asks for everything about these runs, while they go on and after
 * their end, and no mark may stand in an answer that is not for whoever asks (docs/agents/database.md, "Who reads what was read").
 */
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { newKeyText } from '@nexgile/protect'
import { startWorker, type RunningWorker } from '@nexgile/adk/worker'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { hasOwnBenches, type OwnBenches, ownBenches } from '@nexgile/agent-runtime/box/testing'
import { hasOpenssl } from '@nexgile/agent-runtime/testing'
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { answeringBoxes } from './made-up-boxes.ts'
import { type MadeUpMicrosoft, openMicrosoft } from './made-up-microsoft.ts'
import { ACCOUNTS, DOOR, FUNCTIONS, MadeUpValues, type Marks, PORTAL, SITE, WORKFLOWS } from './made-up-values.ts'
import { activate } from './orders.ts'
import { createInstallation, quietSignInService, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(300_000)

const AREA = '/api/v1/areas/finance'
const SEED = Number(process.env.WHOSE_VALUES_SEED ?? 1)

let t: TestInstallation
let program: Program
let values: MadeUpValues
let worker: RunningWorker
let microsoft: MadeUpMicrosoft
let boxes: Awaited<ReturnType<typeof answeringBoxes>>
let benches: OwnBenches | undefined
let doorKey: string
type Name = 'mia' | 'otto' | 'nora' | 'olga' | 'max' | 'lea' | 'rita' | 'ada' | 'key of an operator' | 'key of an auditor' | 'key of a builder'
const who = {} as Record<Name, TestCaller>

beforeAll(async () => {
  if (!hasOpenssl) return
  microsoft = await openMicrosoft()
  values = new MadeUpValues(SEED, microsoft)
  const { url } = values
  if (hasOwnBenches) benches = ownBenches()
  boxes = await answeringBoxes((call) => values.script(call))
  t = await createInstallation((text) => `${withFeatures('answer_sources', 'computers', 'connections', 'files', 'flows', 'knowledge', 'memory', 'sealed_box', 'web', 'workbench')(text).replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    connections:
      mine: { kind: http, settings: { url: "${url}", sign_in: { person: { authorize_url: "${url}/authorize", token_url: "${url}/token", client_id: agents, client_in: body } } }, secret: { env: CLIENT } }
      ours: { kind: http, settings: { url: "${url}", sign_in: bearer }, secret: { env: ACCOUNT } }
      far: { kind: worker }
      portal: { kind: web, settings: { sites: [${PORTAL}], forms: [${PORTAL}], browser: true, programs: true, packages: { pypi: { address: "https://pypi.example.test" } } } }
${microsoft.connection('books', [SITE])}    pageOwners: [shop-lead]
    secrets: { sealer: { place: { env: SEALER }, purposes: [lock] } }
    roles:
      administrator: { people: [owner@acme.test] }
`)}models:
  exchangeRates: { EUR: "1.10" }
  connections: { own: { kind: openai-compatible, address: "${url}/v1", key: none } }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "1.00", output: "1.00" } } }
${microsoft.network}${boxes.settings}`)
  // the proxy is a setting of the whole process, and this file has one of its own
  Object.assign(t.env, boxes.env)
  Object.assign(process.env, t.env, microsoft.env, { CLIENT: 'made-up', ACCOUNT: 'token-ours', SEALER: await newKeyText('secret', { at: new Date() }) })
  program = await t.start({ fetch: (address, init) => (address.startsWith(url) ? fetch(address, init) : quietSignInService(address, init)), computers: values.computers, benches: benches?.keeper ?? null, env: process.env as Record<string, string> })
  const admin = await addPerson(program, 'Olivia', { finance: ['administrator'] })
  await call(program, admin, 'PUT', `${AREA}/box`, { isOn: true, reason: 'For the scripts.' })
  // everybody who may search there reads what the workflows bring
  const shelf = await call(program, admin, 'POST', `${AREA}/knowledge-bases`, { id: 'shelf', title: 'Shelf', owner: 'auditor', agents: ['*'], writers: ['orders'] })
  if (shelf.status !== 201) throw new Error(`${shelf.status} ${JSON.stringify(shelf.body)}`)
  await activate(program, values.files())
  const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const one of [...[...values.workflows.keys()].map((id) => `workflow/orders/${id}`), 'agent/orders/clerk', 'agent/orders/looker', 'agent/orders/surfer', 'agent/orders/digger', 'agent/orders/decider']) expect((await call(program, admin, 'PUT', `${AREA}/identities/${one}`, { sponsor: admin.id, until, connections: { mine: 'mine', ours: 'ours', far: 'far', books: 'books' } })).status).toBe(200)

  who.mia = await addPerson(program, 'Mia', { finance: ['builder', 'staff'] }) // starts runs, and has no role for values
  who.otto = await addPerson(program, 'Otto', { finance: ['operator', 'staff'] }) // starts runs, and is an operator
  who.nora = await addPerson(program, 'Nora', { finance: ['staff'] }) // starts what is open to her role, and sees nothing else (#1617)
  who.olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  who.max = await addPerson(program, 'Max', { finance: ['builder', 'administrator'] })
  who.lea = await addPerson(program, 'Lea', { finance: ['shop-lead'] }) // says yes and no, and answers
  who.rita = await addPerson(program, 'Rita', { finance: ['reviewer'] }) // looks at decisions again
  who.ada = await addPerson(program, 'Ada', { finance: ['auditor'] })
  for (const role of ['operator', 'auditor', 'builder'] as const) who[`key of ${role === 'builder' ? 'a' : 'an'} ${role}` as Name] = await addKey(program, 'finance', role)
  for (const name of ['mia', 'otto', 'nora'] as const) await connect(name)
  for (const name of ['mia', 'otto', 'nora', 'lea'] as const) await microsoft.connect(program, who[name], 'books', ACCOUNTS[name])
  await approvePages()
  const { headers } = await addKey(program, 'finance', 'worker', { worker: { connection: 'far', functions: FUNCTIONS } })
  const made = await call(program, admin, 'POST', `${AREA}/access-keys`, { name: 'Another kit', role: 'agent', agent: { package: 'orders', agent: 'clerk', workflow: DOOR }, endsAt: `${until}T00:00:00.000Z` })
  if (made.status !== 201) throw new Error(`${made.status} ${JSON.stringify(made.body)}`)
  doorKey = made.body.key
  worker = startWorker({ address: program.url, key: headers.authorization!.slice(7), connection: 'far', functions: values.functions(), atOnce: 10, log: () => {}, stopsAtSignals: false })
})
afterAll(async () => {
  await worker?.stop()
  await t?.drop()
  await values?.stop()
  await microsoft?.close()
  await boxes?.stop()
  await benches?.stop()
})

const get = (name: Name, path: string) => call(program, who[name], 'GET', `${AREA}${path}`)

/** The person agrees at the made-up system. */
async function connect(name: 'mia' | 'otto' | 'nora'): Promise<void> {
  const { headers } = await call(program, who[name], 'POST', `${AREA}/my-connections/mine/connect`)
  const state = new URL(headers.get('location')!).searchParams.get('state')!
  const attempt = headers.getSetCookie().map((line) => line.split(';')[0]).join('; ')
  const done = await call(program, { ...who[name], headers: { ...who[name].headers, cookie: `${who[name].headers.cookie}; ${attempt}` } }, 'GET', `/connect/callback?${new URLSearchParams({ code: name, state })}`)
  expect([done.status, String(done.body).includes('Your account is connected')]).toEqual([200, true])
}

/** Lea approves every document that she can read, for a decision. */
async function approvePages(): Promise<number> {
  const { status, body } = await call(program, who.lea, 'POST', `${AREA}/pages/find`, { connection: 'books', question: 'handbook' })
  if (status !== 200) throw new Error(`${status} ${JSON.stringify(body)}`)
  for (const { page, version } of body.documents) {
    const { status, body } = await call(program, who.lea, 'PUT', `${AREA}/pages`, { connection: 'books', page, version, owner: 'shop-lead', from: '2026-01-01', until: '2099-12-31', holdsFor: {}, note: values.mark('said-lea') })
    if (status >= 300) throw new Error(`${status} ${JSON.stringify(body)}`)
  }
  return body.documents.length
}

/**
 * An agent of another kit, which has a case and calls its tools in it: it hands on what it has heard, and asks again for what waits for a person.
 * Returns whether it did something.
 */
class DoorCase {
  private client: Client | null = null
  private tools: string[] = []
  private readonly known: string[] = [values.mark('came-')]
  private waits: ReturnType<MadeUpValues['doorCall']> | null = null
  private left = 8
  constructor(private readonly id: string) {}

  async next(): Promise<boolean> {
    if (this.client === null) {
      this.client = new Client({ name: 'another-kit', version: '1.0.0' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } })
      await this.client.connect(new StreamableHTTPClientTransport(new URL(`${program.url}/api/v1/door/mcp`), { requestInit: { headers: { authorization: `Bearer ${doorKey}`, 'nexgile-case': this.id } } }))
      this.tools = (await this.client.listTools()).tools.map(({ name }) => name).filter((name) => /^(read|fail|find|act)-/.test(name))
    }
    if (this.waits === null && this.left-- <= 0) return false
    const asked = this.waits ?? values.doorCall(this.tools, this.known)
    const { structuredContent } = (await this.client.callTool(asked)) as { structuredContent?: { state: string } }
    const state = structuredContent!.state
    // it sees no tool that it can never use, because nobody stands behind its calls (#1607)
    if (JSON.stringify(structuredContent).includes('nobody is named')) found.set(`the door ${asked.name}`, 'needs a person')
    doorSaid.set(state, (doorSaid.get(state) ?? 0) + 1)
    this.waits = ['waits_for_approval', 'not_known_yet'].includes(state) ? asked : null
    // it works with an account of its own, so nothing that somebody's own account has read comes to it
    for (const { mark, at } of marksAt(structuredContent)) if (mark.startsWith('own-')) found.set(`the door ${asked.name} ${at}`, mark)
    this.known.push(...values.marksIn(JSON.stringify(structuredContent)))
    return true
  }
  close = () => this.client?.close()
}
/** What the door has answered, and how often. */
const doorSaid = new Map<string, number>()

/** The run of the workflow that is the same with each seed, and whether its step by documents has come to a decision. Before that, nobody says that none of two documents is right: else there could be no decision at all. */
let first: string | null = null
let isDecided = false
async function hasDecided(): Promise<boolean> {
  isDecided ||= first !== null && (await get('ada', `/runs/${first}/events`)).body.events.some(({ event }: { event: { type: string; result?: string } }) => event.type === 'sources.compared' && event.result === 'decided')
  return isDecided
}
/** Everything that waits for these people is answered, an operator says of some lost actions what became of them, and whoever waits for an event gets one. */
async function answerAll(): Promise<number> {
  const { status, body } = await call(program, who.olga, 'POST', `${AREA}/events`, { event: 'something-came', key: 'all', value: { text: values.mark('came-') } })
  if (status !== 200) throw new Error(`${status} ${JSON.stringify(body)}`)
  let count = body.heard as number
  for (const name of ['lea', 'mia', 'otto', 'nora'] as const) {
    const { body } = await get(name, '/inbox')
    for (const { kind, id } of body.entries as Array<{ kind: string; id: string }>) {
      const path = kind === 'approval' ? `/approvals/${id}/decide` : `/questions/${id}/answer`
      const word = values.mark(`said-${name}`)
      // which of two approved documents is right, what happens with a plan, or one of the questions of the workflows
      const asks = kind === 'question' ? (await get(name, `/questions/${id}`)).body.form.properties : {}
      const answer = asks.right !== undefined ? { right: values.random.pick((await hasDecided()) ? ['a', 'b', 'none'] : ['a', 'b']), note: word } : asks.words !== undefined ? { answer: values.random.pick(['start', 'start', 'change', 'stop']), words: word } : { text: word }
      const { status, body: said } = await call(program, who[name], 'POST', `${AREA}${path}`, kind === 'approval' ? { answer: values.random.below(5) === 0 ? 'no' : 'yes', reason: word } : { answer })
      if (status !== 200) throw new Error(`${name} ${path}: ${status} ${JSON.stringify(said)}`)
      count++
    }
  }
  for (const { id } of (await get('olga', '/unknown-results')).body.results as Array<{ id: string }>) {
    for (const name of ['olga', 'otto', 'ada'] as const) await look(name, `/unknown-results/${id}`)
    const saw = values.random.pick(['happened', 'not_happened', 'cannot_tell'])
    const { status, body } = await call(program, who.olga, 'POST', `${AREA}/unknown-results/${id}/answer`, { saw, where: values.mark('said-olga'), words: values.mark('said-olga') })
    if (status !== 200) throw new Error(`${id}: ${status} ${JSON.stringify(body)}`)
    count++
  }
  return count
}

/** The marks in an answer, each with its place in it. An event says of what type it is. */
function marksAt(body: unknown, at = ''): Array<{ mark: string; at: string }> {
  if (typeof body === 'string') return values.marksIn(body).map((mark) => ({ mark, at }))
  if (typeof body !== 'object' || body === null) return []
  if (Array.isArray(body)) return body.flatMap((one) => marksAt(one, at))
  const { type, tool } = body as { type?: unknown; tool?: { kind?: unknown } }
  const inside = typeof type !== 'string' ? at : `${at}.<${type}${type === 'action.asked' ? ` of a ${tool?.kind}` : ''}>`
  return Object.entries(body).flatMap(([key, one]) => [...values.marksIn(key).map((mark) => ({ mark, at: `${inside}.<key>` })), ...marksAt(one, `${inside}.${key}`)])
}

const OPERATORS: ReadonlySet<Name> = new Set(['otto', 'olga', 'key of an operator'])
const AUDITORS: ReadonlySet<Name> = new Set(['ada', 'key of an auditor'])
/** Whom a question names. The last one is of the Runtime itself: which of two approved documents is right. No package has decided what stands in it. */
const ASKED: Readonly<Record<string, readonly Name[]>> = { 'role:shop-lead': ['lea'], 'role:staff': ['mia', 'otto', 'nora'], 'shop-lead': ['lea'] }
/** What an action was called with, or why an agent wants a package, which whoever approves it and operators have to know: in the record of the run, and on the page of the approval, of the action, and of a result that nobody knows. */
const CALLED_WITH = /^\/runs\/\S+ .*<(action\.asked of a action>\.input|approval\.said>\.saw|approval\.decided>\.(saw|decisions\.saw))\b|^\/approvals\/\S+ (.*<(action\.asked of a action>\.input|approval\.said>\.saw|approval\.decided>\.(saw|decisions\.saw))|\.(earlier\.)?decisions\.saw|\.input|\.changes|\.workbench\.why)\b|^\/actions\/\S+ \.(undo\.)?input\b|^\/unknown-results\/\S+ \.(input|key)\b/
/** What a run is called by, which the package chooses: a name for lists, for everybody with a role in the area. */
const NAME = /\.(subject|caseKey)$/
/** The name of a document that its owner has approved, and why, and why one of two is right: for everybody with a role that sees the approved pages. */
const PAGE = /^\/pages \.pages\.(title|address|note)$|^\/pages\/answers \.answers\.(said\.(title|address)|note)$/
/** What a document of a base is called, and what is known about it beside its text: whoever may change its documents reads it there, and on the page of the run that has brought it. */
const SHELVED = /^\/runs\/[^/ ]+ \.knowledge\.documents\.title$|^\/knowledge-bases\/shelf\/documents?(\?\S*)? .*\.(title|fields\.from)$/
/** Whoever looks at a decision again sees on what it rests, and nothing else of the run. */
const DECISION = /^\/runs\/[^/ ]+\/decision(\/page)? /
const COMPUTER = /^\/runs\/[^/ ]+\/(computers|workbenches[^ ]*) /
/** Lea decides, so she reads on what it rests, on the page and in the files of the case. `asked`: the role that this question is for, when it is the page of one. */
function mayRead(name: Name, mark: string, place: string, asked: string | null): boolean {
  if (AUDITORS.has(name)) return true
  const [cls, person] = mark.split('-') as [keyof Marks, string]
  if (person.split('.').includes(name) || NAME.test(place) || PAGE.test(place)) return true
  // the text of a question is for whoever is asked, and whoever has the same role reads what was answered
  if (asked !== null && ASKED[asked]!.includes(name)) return true
  if (name === 'rita') return DECISION.test(place)
  // an administrator
  if (name === 'max' && SHELVED.test(place)) return cls !== 'own'
  // whoever is asked before an agent sends something may take its computer or its workbench over, so she watches it
  if (name === 'lea' && COMPUTER.test(place)) return true
  if (!OPERATORS.has(name) && !(name === 'lea' && /^\/(approvals|files)\//.test(place))) return false
  return cls !== 'own' || CALLED_WITH.test(place) || (asked?.startsWith('role:') === true && /^\S+ \.(text|title)\b/.test(place))
}

const AREA_PAGES = ['', '/runs', '/runs/in-trouble', '/troubles', '/inbox', '/inbox/count', '/unknown-results', '/agents', '/agents/orders/clerk', '/costs', '/starts', '/stops', '/connections', '/my-connections', '/identities', '/people', '/pages', '/pages/answers', '/recovery', '/releases', '/source-changes', '/tool-changes', '/workers', '/telemetry/content', '/knowledge-bases', '/knowledge-bases/shelf', '/knowledge-bases/shelf/documents']
const found = new Map<string, string>()
/** On which pages each of them has read a mark at all, so that a page that is empty by mistake is seen too. */
const read = new Set<string>()
/** What became of the decisions by approved documents. */
const compared = new Map<string, Set<string>>()
/** What was found out about the sentences of the agents. */
const sentences = new Set<string>()
async function look(name: Name, path: string, asked: string | null = null, method: 'GET' | 'POST' = 'GET'): Promise<void> {
  const { body } = await call(program, who[name], method, `${AREA}${path}`)
  const page = path.replace(/(?:file-)?[0-9a-f]{8}-[0-9a-f-]{27}/g, '…').replace(/programs\/\d+/, 'programs/…')
  for (const { mark, at } of marksAt(body)) {
    read.add(`${name} ${page}`)
    if (!mayRead(name, mark, `${path} ${at}`, asked)) found.set(`${name} ${page} ${at} ${mark.replace(/\d+/g, '')}`, `${path} ${mark}`)
  }
}

async function lookAt(run: string): Promise<void> {
  const { body } = await get('ada', `/runs/${run}/events`)
  const [approvals, actions, unknown, questions, made, programs] = [new Set<string>(), new Set<string>(), new Set<string>(), new Map<string, string>(), new Map<string, { number: number; isFirst: boolean }>(), new Set<number>()]
  const benchesIn = [...new Set((body.events as Array<{ event: { type: string; step: string } }>).flatMap(({ event }) => (event.type === 'workbench.opened' ? [event.step] : [])))]
  for (const { event, number, actor } of body.events) {
    if ((event.type === 'file.made' || event.type === 'file.written') && !made.has(event.file)) made.set(event.file, { number, isFirst: event.isNew !== false })
    if (event.type === 'code.ended' && actor.kind === 'agent') programs.add(number)
    if (event.approvalId) approvals.add(event.approvalId)
    if (event.type === 'question.asked') questions.set(event.questionId, event.role)
    if (event.type === 'action.done') actions.add(event.receipt)
    if (event.type === 'action.unknown') unknown.add(event.attemptId)
    if (event.type === 'sentences.checked') for (const one of event.output.sentences) sentences.add(one.is)
    if (event.type === 'sources.compared') compared.set(event.result, (compared.get(event.result) ?? new Set()).add(`${run} ${event.step}`))
  }
  for (const name of Object.keys(who) as Name[]) {
    for (const part of ['', '/events', '/agents', '/check', '/export', '/decision', '/decision/page', '/files', '/computers', '/workbenches', ...benchesIn.flatMap((step) => ['acts?', 'folder?', 'folder/file?path=notes.txt&'].map((path) => `/workbenches/${path}step=${encodeURIComponent(step)}`))]) await look(name, `/runs/${run}${part}`)
    for (const id of approvals) for (const part of ['', '/now', '/steps', '/alike']) await look(name, `/approvals/${id}${part}`)
    for (const [id, role] of questions) await look(name, `/questions/${id}`, role)
    for (const id of actions) await look(name, `/actions/${id}`)
    for (const id of unknown) await look(name, `/unknown-results/${id}`)
    const seen = made.size === 0 ? [] : ((await get(name, `/runs/${run}/events`)).body.events ?? [])
    for (const [id, { number, isFirst }] of made) {
      for (const part of ['', '/table', '/content']) await look(name, `/files/${id}${part}`)
      // whoever reads in the record what was written opens the file too, and nobody else does but Lea, who decides
      const [isSeen, isOpen] = [seen.some((one: { number: number; values: string }) => one.number === number && one.values === 'shown'), (await get(name, `/files/${id}`)).status === 200]
      // what another run of the case has written before is open to whoever reads it there
      if (isSeen !== isOpen && name !== 'lea' && !(isOpen && !isFirst)) found.set(`${name} /files/… is ${isOpen ? 'open' : 'closed'}, and its event is ${isSeen ? 'shown' : 'hidden'}`, `${run} ${number}`)
    }
    for (const number of programs) await look(name, `/runs/${run}/programs/${number}/again`, null, 'POST')
  }
}

/** An operator takes back some of what the run did, with an account of their own or that of the application. */
async function takeBack(run: string): Promise<void> {
  const { body } = await get('ada', `/runs/${run}/events`)
  const done = body.events.flatMap(({ event }: { event: { type: string; receipt: string } }) => (event.type === 'action.done' ? [event.receipt] : []))
  for (const receipt of done) if (values.random.below(3) === 0) undone.push(((await call(program, who.otto, 'POST', `${AREA}/actions/${receipt}/undo`)).body as { outcome?: string }).outcome ?? 'none')
}
const undone: string[] = []

test.skipIf(!hasOpenssl)('nobody reads a value that is not for them', async () => {
  const runs: string[] = []
  for (let index = 0; index < WORKFLOWS; index++) {
    const name = (['mia', 'otto', 'nora'] as const)[index % 3]!
    const input: JsonObject = { case: `case-${index}`, text: values.mark(`in-${name}`) }
    const { status, body } = await call(program, who[name], 'POST', `${AREA}/workflows/flow-${index}/runs`, { input, inMyName: true })
    if (status !== 201) throw new Error(`flow-${index}: ${status} ${JSON.stringify(body)}`)
    runs.push(body.runId)
    first ??= body.runId
  }
  const door = Array.from({ length: 5 }, (_, index) => new DoorCase(`door-${index}`))
  const stateOf = async (run: string) => (await get('ada', `/runs/${run}`)).body.state as string
  let open = runs
  for (let round = 0; open.length > 0 && round < 200; round++) {
    const moved = await Promise.all(door.map((one) => one.next()))
    if ((await answerAll()) === 0 && !moved.includes(true)) await Bun.sleep(100)
    // a new version of a document, which Lea has not approved yet
    if (round === 3) values.changeOne()
    if (round === 6) await approvePages()
    if (round % 5 === 2) await lookAt(values.random.pick(open))
    const states = await Promise.all(open.map(stateOf))
    open = open.filter((_, index) => !['done', 'failed', 'canceled', 'overdue'].includes(states[index]!))
  }
  expect(open).toEqual([])
  await Promise.all(door.map((one) => one.close()))
  const all = new Set(runs)
  for (const { id, caseKey } of (await get('ada', '/runs?limit=100')).body.runs) if (caseKey.startsWith('door-')) all.add(id)
  for (const run of all) for (const { id } of (await get('ada', `/runs/${run}`)).body.children) all.add(id)
  // of the runs, Nora finds what she has started and what that has started, and nothing else
  const hers = new Set(runs.filter((_, index) => index % 3 === 2))
  for (const run of hers) for (const { id } of (await get('ada', `/runs/${run}`)).body.children) hers.add(id)
  const answers = await Promise.all([...all].map(async (run) => [run, (await get('nora', `/runs/${run}`)).status] as const))
  expect(answers.filter(([run, status]) => status !== (hers.has(run) ? 200 : 404))).toEqual([])
  expect(new Set((await get('nora', '/runs?limit=100')).body.runs.map(({ id }: { id: string }) => id))).toEqual(hers)
  for (const run of all) await takeBack(run)
  for (const run of all) await lookAt(run)
  for (const name of Object.keys(who) as Name[]) for (const path of AREA_PAGES) await look(name, path)

  const { documents } = (await get('ada', '/knowledge-bases/shelf/documents?limit=100')).body as { documents: Array<{ name: string; title: string }> }
  for (const { name: document } of documents) for (const name of Object.keys(who) as Name[]) await look(name, `/knowledge-bases/shelf/document?name=${encodeURIComponent(document)}`)
  for (const { name: document, title } of documents) for (const { mark, at } of marksAt([title, (await get('ada', `/knowledge-bases/shelf/document?name=${encodeURIComponent(document)}`)).body])) if (mark.startsWith('own-')) found.set(`the base ${at}`, `${document} ${mark}`)

  const states = await Promise.all(runs.map(stateOf))
  console.log(`documents ${documents.length}, runs ${all.size}, done ${states.filter((state) => state === 'done').length} of ${runs.length}, marks ${values.count}, taken back ${undone.filter((outcome) => outcome === 'done').length}, by documents: ${[...compared].map(([result, steps]) => `${steps.size} ${result}`).join(', ')}, at the door: ${[...doorSaid].map(([state, count]) => `${count} ${state}`).join(', ')}`)
  const everywhere = ['/runs/…/events', '/runs/…/export', '/runs/…/decision', '/runs/…/decision/page', '/approvals/…', '/approvals/…/steps', '/questions/…', '/actions/…', '/unknown-results/…', '/pages', '/pages/answers'].map((page) => `ada ${page}`)
  const inPlaces = ['otto /runs/…/decision', 'olga /runs/…/events', 'olga /actions/…', 'olga /unknown-results/…', 'key of an operator /runs/…/export', 'mia /runs/…/events', 'mia /runs/…/export', 'nora /runs/…/events', 'nora /runs/…/export', 'lea /approvals/…', 'rita /runs/…/decision']
  expect([...everywhere, ...inPlaces].filter((page) => !read.has(page))).toEqual([])
  if (hasOwnBenches) for (const part of ['acts', 'folder?', 'folder/file']) for (const name of ['ada', 'olga', 'lea']) expect({ name, part, isRead: [...read].some((page) => page.startsWith(`${name} /runs/…/workbenches/${part}`)) }).toEqual({ name, part, isRead: true })
  expect([...sentences]).toEqual(expect.arrayContaining(['held', 'none']))
  expect([...compared.keys()]).toEqual(expect.arrayContaining(['conflict', 'decided']))
  expect([...found].map(([key, example]) => `${key} (${example})`)).toEqual([])
  expect(t.lines.flatMap((line) => values.marksIn(JSON.stringify(line)).map((mark) => `${line.event} ${mark}`))).toEqual([])
})
