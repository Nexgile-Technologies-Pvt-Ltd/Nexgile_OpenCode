/**
 * Every place where a text comes in or goes out, in the whole program (epic #1969): a case with all that people, systems and files say in it, a
 * conversation, a chat program, the agent of another company, what agents remember, and what somebody can take along.
 *
 * Each of them gets a word of its own. The organization hides all of these words, and then none of them stands in a row of the database, reaches
 * a model or leaves with an export. The same ways are gone once before without that rule: there every word comes through, so a way that has
 * lost its text on the road does not pass for one that is checked.
 *
 * Then the same with the kinds that an organisation chooses itself (GRD-7): each way gets a town, a job, an organisation, a day and a link.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { CONTENT_PLACES, type OrganizationRules } from '@nexgile/agent-spec/content-rules'
import { rulesFile } from '@nexgile/agent-runtime/organization-rules/testing'
import { linkChannelPerson } from '@nexgile/agent-runtime/store'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
import { startReceiver } from '@nexgile/agent-runtime/telemetry/testing'
import { DEV_TELEGRAM_BOT, type FakeApps, FREIGHT_HOST, FREIGHT_KEY_HEADER, FREIGHT_KEYS, startFakeApps, type World } from '../../../../infra/dev/fake-apps.ts'
import { AREA_FEATURES } from '../features.ts'
import { type Script, type ScriptAnswer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { type MadeUpKind, saidWith, valuesOfKinds } from './every-place-kinds.ts'
import { everyRow } from './killed-letters.ts'
import { installedRelease } from './installed-release.ts'
import { activate } from './orders.ts'
import { parcelsFiles } from './parcels-world.ts'
import { createInstallation, RELEASE_KEY, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(120_000)

/** One word for each way, and others in the second round, when the rule holds. */
const WAYS = [
  // a case
  'start', 'question', 'event', 'read', 'tool', 'file', 'askback', 'reason', 'result', 'agent', 'address', 'again', 'whyagain', 'trystep', 'mark',
  // a conversation, and one in a chat program
  'said', 'handed', 'found', 'answered', 'later', 'title', 'telegram',
  // the agent of another company
  'told', 'other',
  // what agents remember
  'corrected',
] as const
type Way = (typeof WAYS)[number]
let round = 1
/** The rounds in which each way gets one value of every kind, and not a word: as they are, hidden, and with days that are moved. */
const [KINDS_COME, KINDS_HIDDEN, DAYS_MOVED] = [4, 5, 6]
const kindsOf = (way: Way) => valuesOfKinds(WAYS.indexOf(way) + (round - KINDS_COME) * WAYS.length)
const wordOf = (way: Way): string => (round < KINDS_COME ? `Falkenhorst${way}${round}` : saidWith(kindsOf(way)))

const END = 'state: approved\nsource: { kind: service, ref: desk }\nowner: role:finance-lead\nvalid: { from: 2026-01-01, until: null }\n'
const NUMBER = 'number: { type: string, maxLength: 100 }'
const WORDS = 'words: { type: string, maxLength: 4000 }'
const both = `{ type: object, properties: { ${NUMBER}, ${WORDS} }, required: [number, words] }`
const FILES: Record<string, string> = {
  'workflows/ways.yaml': `id: ways
title: Every way
time_zone: Europe/Berlin
case: { key: "\${input.number}" }
triggers: [{ id: by-hand, kind: manual }, { id: by-program, kind: api }, { id: by-event, kind: event, proof: access_key }]
input: { type: object, properties: { ${NUMBER}, ${WORDS}, paper: { type: string, format: file, types: [text/plain], nullable: true } }, required: [number, words] }
steps:
  - { id: ask, title: What do you know?, kind: ask, to: role:employee, question: "\${input.words}", form: [{ id: words, label: Words, kind: text, required: true, max_length: 2000 }], deadline: 5h }
  - { id: told, title: The bank says it, kind: wait, event: bank-told, key: "\${input.number}", deadline: 5h, output: { type: object, properties: { ${WORDS} }, required: [words] } }
  - { id: look, title: Look, kind: read, read: get-note, with: { number: "\${input.number}" } }
  - { id: think, title: Think, kind: agent, agent: writer, with: { number: "\${input.number}", words: "\${input.words} \${steps.ask.output.words} \${steps.told.output.words} \${steps.look.output.words}", paper: "\${input.paper}" } }
  - { id: send, title: Send it, kind: action, action: send-note, with: { number: "\${input.number}", words: "\${steps.think.output.words}" }, on_failure: stop }
output: { words: "\${steps.think.output.words}", said: "\${steps.send.output.words}" }
deadline: 2d
`,
  'agents/writer.yaml': `id: writer
title: Writes a note
role: You write notes.
instructions: Write down what you have read.
model: main
mode: read
tools: [read:get-note]
memory: { about: number, what: What the customer wants., keep: 30d }
input: { type: object, properties: { ${NUMBER}, ${WORDS}, paper: { type: string, format: file, types: [text/plain], nullable: true } }, required: [number, words] }
output: { type: object, properties: { ${WORDS} }, required: [words] }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 8
`,
  'agents/talker.yaml': `id: talker
title: Talks
role: You answer questions.
instructions: Look things up before you answer.
model: main
mode: read
tools: [read:get-note]
output: { type: object, properties: { answer: { type: string, maxLength: 5000 } }, required: [answer] }
chat:
  open_to: [role:employee]
  time_zone: Europe/Berlin
  keep: 30d
  max_turns: 100
  budget: { money: { amount: "2.00", currency: EUR }, tokens: 400000 }
  history: { last: 8, older: summary, model: main }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 8
`,
  'models.yaml': 'models:\n  main: { description: Writes. }\n',
  'connections.yaml': 'connections:\n  desk: { kind: http, title: Desk, access: itself }\n',
  'ontology/objects/note.yaml': `id: note\ntitle: Note\ndescription: What stands there.\nkey: [number]\nfields:\n  number: { type: string, title: Number }\n  words: { type: string, title: Words }\n${END}`,
  'ontology/reads/get-note.yaml': `id: get-note\ntitle: Look at a note\nobject: note\nconnection: desk\ncall: { method: GET, path: "/notes/{number}" }\ninput: { type: object, properties: { ${NUMBER} }, required: [number] }\noutput: ${both}\n${END}`,
  'ontology/actions/send-note.yaml': `id: send-note
title: Send a note
object: note
connection: desk
call: { method: POST, path: "/sent/{number}", body: { words: "\${input.words}" } }
input: ${both}
output: { type: object, properties: { ${WORDS} }, required: [words] }
key: ["\${input.number}"]
key_sent_as: none
check: { read: get-note, expect: "\${output.number} == \${input.number}" }
effect: final
undo: null
limit: { max: none, reason: It moves no money. }
approval: { when: "\${input.number} != \\"\\"", by: role:finance-lead, deadline: 48h, stand_in: role:finance-head }
${END}`,
  'policies/desk.cedar': 'permit (principal is Person, action, resource);\npermit (principal is Workflow, action, resource);\npermit (principal is Agent, action, resource);\n',
  'tests/comes-back.yaml': 'id: comes-back\ntitle: A note\nworkflow: ways\ninput: { number: N-1, words: Hello }\nmust: true\nexpect: { actions: [{ action: send-note, times: 1 }] }\n',
}

/** What the model was sent, and what the desk was given. */
const heard: string[] = []
const given: string[] = []
/** What an auditor or an operator can take along, what a person takes along of their own conversation, and what the bot has written to them. */
const exports: unknown[] = []
const own: unknown[] = []
const chats: string[] = []
const model = startScriptedModel()
/** It looks itself, keeps what it has read, and says all of it again. */
const saysAll: Script = (request): ScriptAnswer => {
  const { tools, asked, answers } = request
  if (tools.includes('ask-freight')) return answers.length === 0 ? { tool: 'ask-freight', input: { question: String(request.input.question) } } : { says: { answer: answers.at(-1)!.slice(0, 1_900) } }
  if (!tools.includes('remember')) return answers.length === 0 ? { tool: 'get-note', input: { number: 'N-found' } } : { says: `${asked.join(' ')} ${answers.join(' ')} ${wordOf('answered')}`.slice(0, 4_900) }
  if (answers.length === 0) return { tool: 'get-note', input: { number: `${request.input.number}-tool` } }
  if (answers.length === 1) return { tool: 'remember', input: { text: `The customer wants ${/"words": "([^"]+)"/.exec(answers[0]!)![1]}.` } }
  return { says: { words: `${asked.join(' ')} ${answers.join(' ')} ${wordOf('agent')}`.slice(0, 3_900) } }
}
model.script = (request) => (heard.push(JSON.stringify([request.system, request.asked, request.answers])), saysAll(request))
const desk = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(request) {
    const [, kind, number] = new URL(request.url).pathname.split('/')
    if (kind === 'sent') given.push(await request.text())
    return Response.json({ number: decodeURIComponent(number!), words: kind === 'sent' ? `Booked, says ${wordOf('result')}.` : wordOf(number === 'N-found' ? 'found' : number!.endsWith('-tool') ? 'tool' : 'read') })
  },
})

/** Hears the traces of all runs, and an administrator lets them hold what goes in and out. */
const collector = startReceiver()
/** The address of the Runtime, to which the chat program sends what people write. */
const door = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  fetch: async (request) => (program ? fetch(program.url + new URL(request.url).pathname, { method: request.method, headers: request.headers, body: await request.arrayBuffer() }) : new Response(null, { status: 503 })),
})

let apps: FakeApps
let telegram: World
let t: TestInstallation
let program: Program
let otto: TestCaller
let mia: TestCaller
let lea: TestCaller
let ada: TestCaller
let shop: TestCaller
beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  telegram = apps.openWorld()
  telegram.limits(false)
  await apps.do('a2a', 'card', { sign_in: 'key' })
  const freight = { url: `${apps.at(FREIGHT_HOST)}/.well-known/agent-card.json`, sign_in: { header: FREIGHT_KEY_HEADER }, seconds: 5, skills: { 'find-shipment': 'reads', 'change-delivery-day': 'changes' } }
  t = await createInstallation((text) => `${text.replace('https://tools.example.com/agents', door.url.origin).replace(/^( {4})timeZone: /m, `$1features: [${AREA_FEATURES.join(', ')}]\n$1timeZone: `).replace('    roles:\n', `    connections:\n      desk: { kind: http, settings: { url: "${desk.url.origin}", sign_in: none } }\n      freight: { kind: a2a, settings: ${JSON.stringify(freight)}, secret: { env: FREIGHT_KEY } }\n    roles:\n`)}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
network: { noProxy: [127.0.0.1] }
telemetry: { openTelemetry: { url: "${collector.url}" } }
`)
  t.env.FREIGHT_KEY = Object.keys(FREIGHT_KEYS)[0]!
  program = await t.start({ fetch: undefined, env: t.env, channels: { madeUp: telegram.url } })
  await activate(program, FILES)
  const parcels = await installedRelease(program, { files: parcelsFiles() })
  expect(await program.runtime.releases.activate({ areaId: 'finance', releaseId: parcels, actor: { kind: 'person', id: 'test' }, reason: 'New' })).not.toHaveProperty('message')
  for (const { digest } of (await t.owner`select digest from releases`) as Array<{ digest: string }>) await openConnections(program.runtime.store, 'finance', (await program.runtime.releases.load('finance', digest))!)
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  mia = await addPerson(program, 'Mia', { finance: ['employee'] })
  lea = await addPerson(program, 'Lea', { finance: ['finance-lead', 'approver'] })
  ada = await addPerson(program, 'Ada', { finance: ['administrator', 'auditor'], sales: ['administrator'] })
  shop = await addKey(program, 'finance', 'builder')
  await ask(ada, 'PUT', '/telemetry/content', { until: new Date(Date.now() + 86_400_000).toISOString(), reason: 'For a test' })
  // the bot, and Mia who has linked her account there
  await ask(ada, 'PUT', '/channels/telegram', { settings: { agents: ['orders.talker'] }, secrets: { botToken: DEV_TELEGRAM_BOT.token }, agrees: true, replaces: null, reason: 'For a test' })
  await until('the bot has told its address', () => telegram.state('telegram').webhook.url !== '')
  await telegram.do('telegram', 'say', { person: 'mia', text: 'Hello' })
  await until('the bot has answered', () => shown().at(-1)?.bot === true)
  const [link] = (await t.owner`select id from channel_people where person_id is null`) as [{ id: string }]
  await program.runtime.store.inArea('finance', (tx) => linkChannelPerson(tx, link.id, mia.id, new Date()))
})
afterAll(async () => {
  await t?.drop()
  await Promise.all([apps.stop(), model.stop(), desk.stop(true), door.stop(true), collector.stop()])
})

const at = (path: string) => `/api/v1/areas/finance${path}`
/** Whatever is refused is a mistake of this test. */
async function ask(who: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
  const answer = await call(program, who, method, at(path), body)
  if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
const waitsFor = async (run: string, about: string): Promise<string> => {
  let found: { about: string; id: string } | undefined
  await until(`it waits for the ${about}`, async () => {
    const { waitsFor, error } = await ask(otto, 'GET', `/runs/${run}`)
    if (error) throw new Error(JSON.stringify(error))
    return (found = waitsFor.find((one: { about: string }) => one.about === about)) !== undefined
  }, 30_000)
  return found!.id
}

/** Goes all the ways once, and says what can be read afterwards. */
async function allTheWays(): Promise<void> {
  heard.length = given.length = exports.length = own.length = chats.length = 0
  await aCase(`N-${round}`)
  await whatIsRemembered()
  await aConversation()
  await aChatProgram()
  await anotherCompany(`Q-${round}`)
}
async function aCase(number: string): Promise<void> {
  const file = await ask(otto, 'POST', '/files?name=letter.txt', new Blob([`In the file stands ${wordOf('file')}.`], { type: 'application/octet-stream' }))
  const { runId: run } = await ask(otto, 'POST', '/workflows/ways/runs', { input: { number, words: `It began with ${wordOf('start')}.`, paper: file.id } })
  await ask(mia, 'POST', `/questions/${await waitsFor(run, 'question')}/answer`, { answer: { words: `Mia says ${wordOf('question')}.` } })
  await waitsFor(run, 'event')
  await ask(shop, 'POST', '/events', { event: 'bank-told', key: number, value: { words: `The bank says ${wordOf('event')}.` } })
  const approval = await waitsFor(run, 'approval')
  await ask(lea, 'POST', `/approvals/${approval}/ask-back`, { question: `Is it about ${wordOf('askback')}?` })
  await ask(lea, 'POST', `/approvals/${approval}/decide`, { answer: 'yes', reason: `Because of ${wordOf('reason')}.` })
  await isOver(run)
  exports.push(await ask(ada, 'GET', `/runs/${run}/export`))
  // once more from the second step, with other words
  const { releases: [{ digest }] } = await ask(otto, 'GET', `/runs/${run}/repeat?step=think`)
  const { runId: again } = await ask(otto, 'POST', `/runs/${run}/repeat`, { step: 'think', release: digest, input: { number, words: `Now it is about ${wordOf('again')}.`, paper: file.id }, reason: `Because ${wordOf('whyagain')} was missing.` })
  // it ends at the action: the same key was sent with other words before
  await isOver(again)
  await ask(otto, 'POST', `/runs/${again}/retry-step`, { step: 'send', reason: `Somebody has looked after ${wordOf('trystep')}.` })
  await until('its step was tried again', async () => (exports.push(await ask(ada, 'GET', `/runs/${again}/export`)), JSON.stringify(exports.pop()).includes('step.retried')))
  await isOver(again)
  await ask(otto, 'PUT', `/runs/${run}/mark`, { good: false, why: `It forgot ${wordOf('mark')}.` })
  exports.push(await ask(ada, 'GET', `/runs/${again}/export`), await ask(otto, 'GET', `/runs/${run}/quality`))
  // and one that an event has begun
  const event = await call(program, shop, 'POST', '/api/v1/events/finance.orders.ways.by-event', { number: `${number}-event`, words: `The shop tells of ${wordOf('address')}.` }, { 'webhook-id': `event-${round}` })
  expect([event.status, event.body]).toEqual([202, expect.anything()])
}
/** What an agent has remembered, and what a person makes of it. */
async function whatIsRemembered(): Promise<void> {
  const { memories } = await ask(otto, 'GET', '/memory?search=N-1')
  const whole = await ask(ada, 'GET', `/memory/${memories[0].id}`)
  const { version } = whole.entries[0].versions[0]
  const changed = await call(program, otto, 'PUT', at(`/memory/${memories[0].id}/entries/1`), { version, text: `She wants ${wordOf('corrected')}.`, reason: 'She called.' })
  exports.push(whole, await ask(ada, 'GET', `/memory/${memories[0].id}`))
  expect([changed.status, changed.body?.error?.reason]).toEqual([1, KINDS_COME].includes(round) ? [204, undefined] : [409, 'hidden'])
}

const answered = async (conversation: string, turn: number) => {
  let answer: any
  await until('the agent has answered', async () => {
    answer = (await ask(mia, 'GET', `/conversations/${conversation}/messages?after=${turn - 1}&limit=1`)).messages[1]
    if (answer?.state === 'failed') throw new Error(JSON.stringify(answer))
    return answer?.state === 'answered'
  }, 30_000)
}
async function aConversation(): Promise<void> {
  const file = await ask(mia, 'POST', '/files?name=note.txt', new Blob([`In the note stands ${wordOf('handed')}.`], { type: 'application/octet-stream' }))
  const { conversation, turn } = await ask(mia, 'POST', '/conversations', { package: 'orders', agent: 'talker', text: `Tell me about ${wordOf('said')}.`, files: [file.id] })
  await answered(conversation, turn)
  await answered(conversation, (await ask(mia, 'POST', `/conversations/${conversation}/messages`, { text: `And about ${wordOf('later')}?` })).turn)
  await ask(mia, 'PATCH', `/conversations/${conversation}`, { title: `About ${wordOf('title')}` })
  own.push(await ask(mia, 'GET', `/conversations/${conversation}/export`), await ask(mia, 'GET', '/conversations'))
}

async function aChatProgram(): Promise<void> {
  await telegram.do('telegram', 'say', { person: 'mia', text: `What about ${wordOf('telegram')}?` })
  await until('the bot has answered', () => shown().at(-1)?.bot === true, 30_000)
  chats.push(...shown().filter(({ bot }) => bot).map(({ text }) => text))
}
const shown = () => telegram.state('telegram').messages as Array<{ bot: boolean; text: string }>

async function anotherCompany(number: string): Promise<void> {
  await apps.do('a2a', 'next', { steps: [{ state: 'completed', text: `It is in ${wordOf('other')}.` }] })
  const { runId } = await ask(otto, 'POST', '/workflows/parcel/runs', { input: { questionId: number, question: `Where is my parcel for ${wordOf('told')}?` } })
  await isOver(runId)
  exports.push(await ask(ada, 'GET', `/runs/${runId}/export`))
  // it ends last, and the traces go out in the order in which the runs end
  await until('its trace is there', () => traces().some((trace) => trace.includes(runId)), 30_000)
}
const traces = () => collector.lines().map((line) => JSON.stringify(line))
const isOver = (run: string) => until('it is over', async () => (await ask(otto, 'GET', `/runs/${run}`)).endedAt !== null, 30_000)

/** Where a word of a way can be read: `model`, `system`, `other agent`, `export`, `traces`, `own`, or the name of the table. */
async function whereSeen(one: (way: Way) => string = wordOf): Promise<Record<string, string[]>> {
  const seen = new Map<Way, Set<string>>()
  const look = (where: string, text: string) => {
    for (const way of WAYS) if (text.includes(one(way))) seen.set(way, (seen.get(way) ?? new Set()).add(where))
  }
  look('model', heard.join('\n'))
  look('system', given.join('\n'))
  look('export', JSON.stringify(exports))
  look('traces', traces().join('\n'))
  look('own', JSON.stringify([own, chats]))
  look('other agent', JSON.stringify(apps.state('a2a')))
  for await (const { table, text } of everyRow(t.owner)) look(table, text)
  return Object.fromEntries([...seen].map(([way, places]) => [way, [...places].sort()]))
}

/** The rules of the organisation, as somebody carries them into this Runtime. */
const rule = (number: number, then: 'hide' | 'refuse') => rulesAre(number, { content: { own: [{ name: 'Project names', words: WAYS.map(wordOf), then }] } })
const rulesAre = async (number: number, rules: OrganizationRules) => {
  await ask(ada, 'POST', '/organization-rules/versions', new Blob([(await rulesFile(RELEASE_KEY.signer, number, rules)) as never], { type: 'application/json' }))
}

/** What goes in and out of a step and of a tool stands in the traces, as long as an administrator lets it. */
const IN_TRACES: Way[] = ['start', 'question', 'event', 'read', 'tool', 'file', 'result', 'agent', 'again', 'found', 'told', 'other']
/** Where a hidden value may still stand, and nowhere else. */
const STAYS: Record<string, string[]> = {
  // an action gets the true value back in the moment in which it goes out
  ...Object.fromEntries((['start', 'question', 'event', 'read', 'tool', 'file'] as const).map((way) => [way, ['system']])),
  // Mia reads and takes along what she has written herself, here and in her chat program
  ...Object.fromEntries((['said', 'later', 'title', 'telegram'] as const).map((way) => [way, ['own']])),
  // the agent of the other company has said it
  other: ['other agent'],
  // what a model writes by itself, without having read it: the engine keeps its answer until the run is forgotten, and nothing shows it
  agent: ['operation_outputs', 'system'],
  answered: ['operation_outputs'],
}

describe('a word of the organisation', () => {
  test('comes through on every way as long as no rule says otherwise', async () => {
    await allTheWays()
    const seen = await whereSeen()
    expect(Object.keys(seen).sort()).toEqual([...WAYS].sort())
    // what a model reads and what somebody can take along: each way leads to one of them, but for what waits for its first answer
    expect(WAYS.filter((way) => !seen[way]!.some((place) => ['model', 'export', 'own'].includes(place)))).toEqual(['address'])
    expect(WAYS.filter((way) => seen[way]!.includes('traces'))).toEqual(IN_TRACES)
  })

  test('that is hidden stands in no table, reaches no model and leaves with no export', async () => {
    round = 2
    await rule(1, 'hide')
    await allTheWays()
    expect(await whereSeen()).toEqual(STAYS)
  })

  test('that is refused does not get in, whoever writes it, and nothing of it is kept', async () => {
    const { runId: waits } = await ask(otto, 'POST', '/workflows/ways/runs', { input: { number: 'N-3', words: 'Nothing special.' } })
    const { conversation, turn } = await ask(mia, 'POST', '/conversations', { package: 'orders', agent: 'talker', text: 'Good morning.' })
    await answered(conversation, turn)
    const { runs: [{ id: failed }] } = await ask(otto, 'GET', '/runs?state=failed&limit=1')
    round = 3
    await rule(2, 'refuse')
    heard.length = given.length = exports.length = own.length = chats.length = 0
    const says = async (who: TestCaller, method: string, path: string, body: unknown, headers = {}) => {
      const { status, body: answer } = await call(program, who, method, path.startsWith('/api') ? path : at(path), body, headers)
      return [status, answer.error?.reason ?? answer.problem?.code ?? null]
    }
    const tried = {
      start: await says(otto, 'POST', '/workflows/ways/runs', { input: { number: 'N-4', words: wordOf('start') } }),
      address: await says(shop, 'POST', '/api/v1/events/finance.orders.ways.by-event', { number: 'N-5', words: wordOf('address') }, { 'webhook-id': 'event-3' }),
      question: await says(mia, 'POST', `/questions/${await waitsFor(waits, 'question')}/answer`, { answer: { words: wordOf('question') } }),
      said: await says(mia, 'POST', '/conversations', { package: 'orders', agent: 'talker', text: wordOf('said') }),
      later: await says(mia, 'POST', `/conversations/${conversation}/messages`, { text: wordOf('later') }),
      title: await says(mia, 'PATCH', `/conversations/${conversation}`, { title: wordOf('title') }),
      trystep: await says(otto, 'POST', `/runs/${failed}/retry-step`, { step: 'send', reason: wordOf('trystep') }),
      together: await says(otto, 'POST', '/runs/retry-steps', { runs: [failed], reason: wordOf('trystep') }),
      mark: await says(otto, 'PUT', `/runs/${failed}/mark`, { good: false, why: wordOf('mark') }),
    }
    expect(tried).toEqual({ ...Object.fromEntries(Object.keys(tried).map((way) => [way, [400, 'content_refused']])), address: [422, 'content_refused'], question: [200, 'content_refused'] } as unknown as typeof tried)
    // the bank says it to a case that waits: the step ends there
    await ask(mia, 'POST', `/questions/${await waitsFor(waits, 'question')}/answer`, { answer: { words: 'I know nothing.' } })
    await waitsFor(waits, 'event')
    await ask(shop, 'POST', '/events', { event: 'bank-told', key: 'N-3', value: { words: wordOf('event') } })
    await isOver(waits)
    expect((await ask(otto, 'GET', `/runs/${waits}`)).error).toEqual({ code: 'content_refused', step: 'told' })
    await aChatProgram()
    expect(chats.at(-1)).toStartWith('The rules of this area do not let this message in.')
    expect(await whereSeen()).toEqual({})
  })
})

describe('a town, a job, an organisation, a day and a link', () => {
  const kinds = Object.keys(valuesOfKinds(0)) as MadeUpKind[]
  const seenOf = async () => Object.fromEntries(await Promise.all(kinds.map(async (kind) => [kind, await whereSeen((way) => kindsOf(way)[kind])])))

  test('come through on every way as long as nobody has chosen them', async () => {
    round = KINDS_COME
    await rulesAre(3, {})
    await allTheWays()
    const seen = await seenOf()
    for (const kind of kinds) expect([kind, WAYS.filter((way) => !seen[kind]![way]), WAYS.filter((way) => seen[kind]![way]?.includes('traces'))]).toEqual([kind, [], IN_TRACES])
  })

  /** More than of a word of the organisation: what an agent makes up itself in a case is looked at only for own words, as with the kinds of before (`email`). */
  const STAYS_OF_EMAIL = { ...STAYS, agent: ['export', 'operation_outputs', 'run_steps', 'runs', 'system', 'traces'] }
  /** And these kinds an area shows at first to the person who talks (`shownToPeople`). */
  const STAYS_OF_KIND = { ...STAYS_OF_EMAIL, found: ['own'], handed: ['own'], answered: ['operation_outputs', 'own'] }
  const everywhere = <Rule extends string>(chosen: readonly MadeUpKind[], rule: Rule) => Object.fromEntries(CONTENT_PLACES.map((place) => [place, Object.fromEntries(chosen.map((kind) => [kind, rule]))]))

  test('that are hidden stand in no table, reach no model and leave with no export: not one of the kinds, on not one of the ways', async () => {
    round = KINDS_HIDDEN
    await rulesAre(4, { content: { places: everywhere(kinds, 'hide') } })
    await allTheWays()
    const seen = await seenOf()
    for (const kind of kinds) expect([kind, seen[kind]]).toEqual([kind, kind === 'email' ? STAYS_OF_EMAIL : STAYS_OF_KIND])
  })

  test('a day that a model reads moved stands nowhere as it was, and the system gets the true one', async () => {
    round = DAYS_MOVED
    await rulesAre(5, { content: { places: everywhere(['date'], 'hide'), hiddenAs: { date: 'moved' } } })
    await allTheWays()
    expect(await whereSeen((way) => kindsOf(way).date)).toEqual(STAYS_OF_KIND)
    // it reads another day behind the sign, and only there
    expect(heard.join('\n')).toMatch(/, of \[date \d+ \w{5} \d{1,2} [A-Z][a-z]+ \d{4}\], from/)
    expect(heard.join('\n')).not.toMatch(/, of \d{1,2} [A-Z][a-z]+ \d{4}, from/)
  })
})
