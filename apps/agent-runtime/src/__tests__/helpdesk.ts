/**
 * The example "helpdesk", an agent with which people talk, in the area `finance`. Its finance system and its model are made up and answer over
 * HTTP, so that a program of its own process reaches them too. The model follows a script.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { Conversations } from '@nexgile/agent-runtime/conversations'
import { activateRelease, getRelease, markStartsGiven, moveRun } from '@nexgile/agent-runtime/store'
import { type LikelyText, logprobsOf } from '@nexgile/agent-runtime/testing'
import { followRelease } from '@nexgile/agent-runtime/triggers'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { quietSignInService, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

const HELPDESK = resolve(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/helpdesk')
export const helpdeskFiles = (): Map<string, Uint8Array> => new Map([...new Bun.Glob('**/*').scanSync(HELPDESK)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(HELPDESK, file)))]))
/** For an area. Many tests open the agent to other people there, and its own test talks with it as an employee. */
export const filesOfArea = (): Map<string, Uint8Array> => new Map([...helpdeskFiles()].filter(([path]) => path !== 'tests/a-talk-about-a-refund.yaml'))

export interface Heard {
  /** The messages of the person, as the model gets them, the oldest first. */
  asked: string[]
  /** The answers of the agent before this one. */
  said: string[]
  /** What the tools have answered to the last message so far. */
  answers: string[]
  /** How often it has asked for tools since that message. */
  turns: number
  tools: string[]
  /** What it was told before all of them: how to work, and with what. */
  told: string
  /** It is asked for the summary of a long conversation, and not for an answer. */
  isSummary: boolean
}
export type Says =
  | string
  | { tool: string; input: JsonObject }
  /** Several at once. */
  | { tools: Array<{ tool: string; input: JsonObject }> }
  | { status: number }
  /** Comes piece by piece, `everyMs` apart. A function between them is waited for. `tool`: then it asks for one. `breaks`: then it ends without a last word. */
  | { pieces: ReadonlyArray<string | (() => unknown)>; everyMs?: number; tool?: { tool: string; input: JsonObject }; breaks?: true }
  /** Each piece says how likely it was, to a request that asks for it. */
  | { likely: readonly LikelyText[] }

interface Sent { role: string; content: string | null | Array<{ text?: string }>; tool_calls?: unknown[] }
const textOf = ({ content }: Sent): string => (typeof content === 'string' ? content : (content ?? []).map((part) => part.text ?? '').join('\n'))

/** The outside world of the help desk: its model at `/v1`, and the finance system at `/ledgerly`. */
export class HelpdeskWorld {
  /** What the model says. A text is the answer to the person. */
  script: (heard: Heard) => Says | Promise<Says> = () => 'Good morning.'
  /** What the service calls the model that answers. The settings name it otherwise. */
  versionOf: (model: string) => string = () => 'made-up'
  readonly heard: Heard[] = []
  readonly invoices = new Map([['INV-1', { invoiceId: 'INV-1', customerId: 'C-1', amount: '120.00', status: 'paid' }], ['INV-2', { invoiceId: 'INV-2', customerId: 'C-1', amount: '80.00', status: 'open' }]])
  /** Every refund that was booked, also a second one for the same invoice. */
  readonly refunds: Array<{ invoiceId: string; amount: string; key: string | null }> = []
  /** What was sent to customers, for an action of a test. */
  readonly letters: string[] = []
  /** The customers that a search finds by their name, and whose address was changed, for a test that has such tools. */
  customers: Array<{ id: string; name: string } & JsonObject> = []
  readonly moved: Array<{ customer: string; street: string }> = []
  /** What stands on the card of a customer, which people change by hand too. */
  readonly cards = new Map<string, JsonObject>()
  /** What the system of the cards makes of what it gets, such as a text that it cuts. */
  cardKeeps: (fields: JsonObject) => JsonObject = (fields) => fields
  /** What was sold, by month and product, for the example "turnover". Amounts as the system writes them. */
  turnover: Array<{ month: string; product: string; amount: string }> = []
  /** It books what it is asked to, and nobody hears of it. */
  isSilent = false
  private readonly server = Bun.serve({ port: 0, hostname: '127.0.0.1', idleTimeout: 0, fetch: (request) => this.answer(request) })
  private calls = 0

  get origin(): string {
    return this.server.url.origin
  }

  /** The settings of an area with this model and this system, and with the part switched on. */
  settings = (text: string): string => {
    const model = (name: string) => `{ connection: own, model: ${name}, prices: { input: "3.00", output: "15.00" } }`
    return withFeatures('chat')(text).replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    connections:\n      ledgerly: { kind: http, settings: { url: "${this.origin}/ledgerly", sign_in: none } }\n$&`)
      + `models:\n  exchangeRates: { EUR: "1.10" }\n  connections:\n    own: { kind: openai-compatible, address: "${this.origin}/v1", key: none }\n  areas:\n    finance: { main: ${model('made-up')}, reserve: ${model('made-up-too')} }\nnetwork: { noProxy: [127.0.0.1] }\n`
  }

  /** The same for a program of its own process, which reaches nothing else: this is its sign-in service too, and there is no Studio. */
  settingsOfProcess = (text: string): string => this.settings(text).replace('https://sign-in.example.com', `${this.origin}/issuer`).replace('https://studio.example.com', 'http://127.0.0.1:1')

  fetch: typeof quietSignInService = (url, init) => (String(url).startsWith(this.origin) ? fetch(url, init) : quietSignInService(url, init))

  stop(): Promise<void> {
    return this.server.stop(true)
  }

  private async answer(request: Request): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname.startsWith('/issuer')) return Response.json({ issuer: `${this.origin}/issuer`, authorization_endpoint: `${this.origin}/issuer/authorize`, token_endpoint: `${this.origin}/issuer/token`, jwks_uri: `${this.origin}/issuer/keys` })
    if (url.pathname === '/v1/chat/completions') return this.say((await request.json()) as Parameters<HelpdeskWorld['say']>[0])
    const [, , kind, id] = url.pathname.split('/')
    if (kind === 'invoices' && this.invoices.has(id!)) return Response.json(this.invoices.get(id!))
    if (kind === 'turnover') {
      const [from, to] = [url.searchParams.get('from') ?? '', url.searchParams.get('to') ?? '']
      if (![from, to].every((one) => /^\d{4}-\d{2}$/.test(one))) return Response.json({ error: 'a month is written 2026-05' }, { status: 400 })
      return Response.json(this.turnover.filter(({ month }) => month >= from && month <= to))
    }
    if (kind === 'refunds' && request.method === 'POST') {
      const refund = (await request.json()) as { invoiceId: string; amount: string }
      const key = request.headers.get('idempotency-key')
      if (key === null || !this.refunds.some((one) => one.key === key)) this.refunds.push({ ...refund, key })
      if (this.isSilent) return Response.json({ error: 'away' }, { status: 502 })
      return Response.json({ refundId: `R-${refund.invoiceId}` })
    }
    if (kind === 'letters' && request.method === 'POST') return Response.json({ letterId: `L-${this.letters.push(((await request.json()) as { text: string }).text)}` })
    if (kind === 'customers') return Response.json({ customers: this.customers.filter(({ name }) => name === url.searchParams.get('name')).slice(0, Number(url.searchParams.get('limit') ?? 100)) })
    if (kind === 'addresses' && request.method === 'POST') return Response.json({ changeId: `A-${this.moved.push((await request.json()) as { customer: string; street: string })}` })
    if (kind === 'cards' && request.method === 'POST') {
      const { customer, ...fields } = (await request.json()) as { customer: string } & JsonObject
      this.cards.set(customer, { ...this.cards.get(customer), ...this.cardKeeps(fields) })
      return Response.json({})
    }
    if (kind === 'cards') return Response.json(this.cards.get(url.searchParams.get('customer') ?? '') ?? { limit: '0.00', contact: '' })
    if (kind === 'refunds' && this.isSilent) return Response.json({ error: 'away' }, { status: 503 })
    if (kind === 'refunds') return Response.json(this.refunds.some(({ invoiceId }) => invoiceId === url.searchParams.get('invoiceId')) ? { refundId: `R-${url.searchParams.get('invoiceId')}`, status: 'booked' } : { status: 'none' })
    return Response.json({ error: 'not_found' }, { status: 404 })
  }

  private async say({ model, messages, tools = [], logprobs }: { model: string; messages: Sent[]; logprobs?: boolean; tools?: Array<{ function: { name: string } }> }): Promise<Response> {
    const number = ++this.calls
    const last = messages.findLastIndex(({ role }) => role === 'user')
    const heard: Heard = {
      asked: messages.filter(({ role }) => role === 'user').map(textOf), said: messages.slice(0, last).filter(({ role }) => role === 'assistant').map(textOf),
      answers: messages.slice(last).filter(({ role }) => role === 'tool').map(textOf), turns: messages.slice(last).filter(({ role }) => role === 'assistant').length, tools: tools.map((tool) => tool.function.name),
      told: messages.filter(({ role }) => role === 'system').map(textOf).join('\n\n'),
      isSummary: messages.some(({ role, content }) => role === 'system' && typeof content === 'string' && content.startsWith('You keep the minutes')),
    }
    this.heard.push(heard)
    const says = await this.script(heard)
    if (typeof says === 'object' && 'status' in says) return Response.json({ error: { message: 'Not now' } }, { status: says.status })
    const piece = (value: object) => `data: ${JSON.stringify({ id: `c${number}`, object: 'chat.completion.chunk', model: this.versionOf(model), ...value })}\n\n`
    const { pieces, everyMs = 0, breaks = false, tools: calls = [] } = typeof says === 'string' ? { pieces: [says] } : 'pieces' in says ? { ...says, tools: says.tool ? [says.tool] : [] } : { pieces: [], tools: 'tools' in says ? says.tools : 'likely' in says ? [] : [says] }
    const delta = (words: object, more: object = {}) => piece({ choices: [{ index: 0, delta: { role: 'assistant', ...words }, finish_reason: null, ...more }] })
    const likely = typeof says === 'object' && 'likely' in says ? says.likely : []
    const written = async function* () {
      for (const one of pieces) {
        if (typeof one === 'function') await one()
        else yield delta({ content: one })
        if (everyMs > 0) await Bun.sleep(everyMs)
      }
      for (const one of likely) yield delta({ content: typeof one === 'string' ? one : one.text }, logprobs ? { logprobs: { content: logprobsOf(one) } } : {})
      if (breaks) return
      for (const [index, { tool, input }] of calls.entries()) yield delta({ tool_calls: [{ index, id: `call_${number}${index || ''}`, type: 'function', function: { name: tool, arguments: JSON.stringify(input) } }] })
      yield `${piece({ choices: [{ index: 0, delta: {}, finish_reason: calls.length > 0 ? 'tool_calls' : 'stop' }] })}${piece({ choices: [], usage: { prompt_tokens: 1000, completion_tokens: 50, total_tokens: 1050 } })}data: [DONE]\n\n`
    }
    const [words, encoder] = [written(), new TextEncoder()]
    const body = new ReadableStream<Uint8Array>({
      async pull(stream) {
        const { done, value } = await words.next()
        if (done) stream.close()
        else stream.enqueue(encoder.encode(value))
      },
    })
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
  }
}

/** An action with a text that goes to somebody outside. */
export const LETTER_ACTION = `id: write-to-customer
title: Write to the customer
object: invoice
connection: ledgerly
call: { method: POST, path: /letters }
input:
  type: object
  properties:
    invoiceId: { type: string, title: Number of the invoice, minLength: 1, maxLength: 40 }
    text: { type: string, title: The letter, maxLength: 2000 }
  required: [invoiceId, text]
output: { type: object, properties: { letterId: { type: string } }, required: [letterId] }
effect: final
undo: null
key: ["\${input.invoiceId}", "\${input.text}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-refund, expect: "one_of(\${output.status}, 'booked', 'none')" }
limit: { count_of: actions, max: 40, per: day, for: area }
approval: { when: always, by: role:employee, deadline: 24h, stand_in: role:finance-lead, own: { reason: Whoever asks for a letter answers for it. } }
state: approved
source: { kind: document, ref: returns.md, quote: "A refund of at most 500 euros is booked by whoever is asked for it." }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`
/** The agent can write to a customer too, and whoever talks with it says yes to each letter. */
export function withLetters(files: Map<string, Uint8Array>): Map<string, Uint8Array> {
  const change = (path: string, from: string, to: string) => files.set(path, new TextEncoder().encode(new TextDecoder().decode(files.get(path)).replaceAll(from, to)))
  change('agents/refunds.yaml', 'read:find-rules, action:', 'read:find-rules, action:write-to-customer, action:')
  change('policies/helpdesk.cedar', 'Action::"book-refund",', 'Action::"book-refund", Action::"write-to-customer",')
  return files.set('ontology/actions/write-to-customer.yaml', new TextEncoder().encode(LETTER_ACTION))
}

/** A rule that a person decides, with a form of every kind of field that a rule can have. */
const DAMAGE = `id: damage
title: Is the parcel damaged?
description: Look at the picture of the parcel and say what you see.
input: { type: object, properties: { invoiceId: { type: string } }, required: [invoiceId] }
output:
  type: object
  properties:
    seen: { type: string, title: What do you see?, enum: [whole, dented, broken] }
    lost: { type: string, title: What is lost, format: decimal, currency: EUR, maximum: "500.00" }
    words: { type: string, title: In your words, maxLength: 200 }
  required: [seen]
decided_by: role:employee
state: approved
source: { kind: document, ref: returns.md }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`
/** The agent asks a person about the parcel too. */
export const withDamage = (): NonNullable<Parameters<typeof installedRelease>[1]> => ({
  files: new Map([...filesOfArea(), ['ontology/rules/damage.yaml', new TextEncoder().encode(DAMAGE)]]),
  change: { 'agents/refunds.yaml': ['tools: [read:get-invoice,', 'tools: [rule:damage, read:get-invoice,'] },
})

export const HELPER = { package: 'helpdesk', agent: 'refunds' }

/** Installs and activates it. `change`: as `testRelease` has it. */
export async function helpdeskIn(program: Program, change: Parameters<typeof installedRelease>[1] = {}, areaId = 'finance'): Promise<string> {
  const { releases, identities, clock } = program.runtime
  const releaseId = await installedRelease(program, { files: filesOfArea(), models: { main: 'made-up', reserve: 'made-up-too' }, ...change }, areaId)
  const result = await releases.activate({ areaId, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
  const sponsor = await addPerson(program, 'Sponsor', { [areaId]: ['builder'] })
  const given = await identities.put(areaId, { kind: 'agent', package: HELPER.package, id: HELPER.agent, sponsor: sponsor.id, until: new Date(clock.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10), connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'test' })
  if (given.kind === 'refused') throw new Error(given.message)
  return releaseId
}

/** The same for an area that has neither its model nor its finance system: nobody can get an answer there. */
export async function helpdeskWithoutSystems(program: Program, change: Parameters<typeof installedRelease>[1] = {}): Promise<void> {
  const { store, releases, clock } = program.runtime
  const releaseId = await installedRelease(program, { files: filesOfArea(), models: { main: 'made-up', reserve: 'made-up-too' }, ...change })
  const { digest } = (await store.inArea('finance', (tx) => getRelease(tx, releaseId)))!
  const pkg = await releases.load('finance', digest)
  await store.inArea('finance', async (tx) => {
    await activateRelease(tx, { releaseId, instead: null, by: 'test', reason: 'For a test', at: clock.now() })
    await followRelease(tx, HELPER.package, pkg, clock.now())
  })
}

/** A conversation of this person whose first message nobody answers: no engine has its run. They need no role for it now. */
export async function quietConversation(program: Program, person: string, opensTo: string): Promise<string> {
  const { store, releases, content, settings, clock } = program.runtime
  const talks = new Conversations({
    store, releases, content, keys: settings.encryptionKeys, clock, settingsOf: () => ({ releaseDays: 30, recordDays: null, messageDays: null, summaryDays: null, shownToPeople: [] }), onReady: () => {}, onWaits: () => {}, cancel: async () => false, goOn: async () => 'not_failed',
  })
  const taken = await talks.begin({ areaId: 'finance', person: { id: person, roles: [opensTo] }, ...HELPER, text: 'Is INV-1 paid?' })
  if (taken.kind === 'refused') throw new Error(taken.message)
  await store.inArea('finance', async (tx) => {
    await markStartsGiven(tx, [taken.runId], clock.now())
    await moveRun(tx, taken.runId, { from: ['queued'], to: 'running', at: clock.now() })
  })
  return taken.conversation
}

export interface Took { conversation: string; turn: number; run: string; isNew: boolean }

/** What a person does with conversations, over HTTP. */
export class Talker {
  constructor(private readonly program: () => Program, readonly who: TestCaller, private readonly area = 'finance', private readonly agent = HELPER) {}

  ask(method: string, path: string, body?: unknown, headers?: Record<string, string>) {
    return call(this.program(), this.who, method, `/api/v1/areas/${this.area}${path}`, body, headers)
  }

  async begin(text: string, key?: string): Promise<Took> {
    return this.took(await this.ask('POST', '/conversations', { ...this.agent, text }, key === undefined ? {} : { 'idempotency-key': key }))
  }

  async send({ conversation }: Pick<Took, 'conversation'>, text: string, key?: string): Promise<Took> {
    return this.took(await this.ask('POST', `/conversations/${conversation}/messages`, { text }, key === undefined ? {} : { 'idempotency-key': key }))
  }

  private took({ status, body }: { status: number; body: any }): Took {
    if (status !== 200 && status !== 201) throw new Error(`${status} ${JSON.stringify(body)}`)
    return body as Took
  }

  /** The answer to a message, as soon as it is in one of these states. */
  async answer({ conversation, turn }: Pick<Took, 'conversation' | 'turn'>, states: readonly string[] = ['answered', 'failed', 'stopped'], ms = 10_000): Promise<any> {
    let answer: any
    await until(`the answer is ${states.join(' or ')}`, async () => {
      answer = (await this.ask('GET', `/conversations/${conversation}/messages?after=${turn - 1}&limit=1`)).body.messages[1]
      return states.includes(answer.state)
    }, ms).catch((err: Error) => {
      throw new Error(`${err.message}: ${JSON.stringify(answer)}`)
    })
    return answer
  }
}

/** Waits for the approval that an answer needs, and gives its id. */
export async function asksFor(talker: Talker, took: Took): Promise<string> {
  const { parts } = await talker.answer(took, ['waits'])
  return parts.find(({ kind }: { kind: string }) => kind === 'approval').id
}
export const decide = (who: Talker, approval: string, body: object) => who.ask('POST', `/approvals/${approval}/decide`, body)

export const wordsOf = ({ parts }: { parts: Array<{ kind: string; text?: string }> }): string | undefined => parts.find(({ kind }) => kind === 'text')?.text
