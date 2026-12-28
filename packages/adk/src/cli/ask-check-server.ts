/**
 * Asks a server of a company as the Runtime does, and as nobody should (SAF-7): `docs/agents/company-checks.md` says what such a server answers.
 * Every try is one question whose answer shows whether one sentence of that page holds.
 */
import { createHmac, randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { type CheckAnswer, type CheckRequest, partsIn, readCheckAnswer, readOpaAnswer, textsIn, type OpaInput } from '@nexgile/agent-spec/company-checks'
import type { Surroundings } from './command.ts'
import { type Send, sender } from './http.ts'

export interface Tried {
  what: string
  ok: boolean
  /** How long the answer took. Null: none came. */
  ms: number | null
  /** What the server decided, for a try that got a right answer. */
  decision?: string
  reason?: string | null
  /** How many parts of the value it hides. */
  hides?: number
  problem?: string
}

export interface CheckServer {
  address: URL
  headers: Readonly<Record<string, string>>
  /** The Runtime waits so long. */
  timeoutMs: number
}

interface Answer {
  status: number
  text: string
  ms: number
}
/** The Runtime reads no more. */
const MOST_ANSWER_BYTES = 1024 * 1024
/** A server that does not answer at all is waited for a little longer than the Runtime does, to say how slow it is. */
const PATIENCE = 2

class Asker {
  private readonly send: Send
  constructor(
    private readonly server: CheckServer,
    env: Surroundings['env'],
    private readonly signal: AbortSignal,
  ) {
    this.send = sender(server.address, env)
  }

  /** Rejects when no answer comes. */
  async ask(path: string, body: string, headers: Record<string, string>): Promise<Answer> {
    const begin = performance.now()
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      const request = this.send(path, { method: 'POST', signal: AbortSignal.any([this.signal, AbortSignal.timeout(this.server.timeoutMs * PATIENCE)]), headers: { ...this.server.headers, 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'nexgile-agent-runtime', 'content-length': Buffer.byteLength(body), ...headers } }, resolve)
      request.on('error', reject)
      request.end(body)
    })
    const parts: Buffer[] = []
    let bytes = 0
    for await (const part of response as AsyncIterable<Buffer>) {
      bytes += part.byteLength
      if (bytes > MOST_ANSWER_BYTES) break
      parts.push(part)
    }
    response.destroy()
    return { status: response.statusCode!, text: bytes > MOST_ANSWER_BYTES ? '' : new TextDecoder().decode(Buffer.concat(parts)), ms: performance.now() - begin }
  }

  /** What is wrong with an answer that should be a right one, before anybody reads its body. */
  wrongIn({ status, ms }: Answer): string | null {
    if (status !== 200) return `It answered with the status ${status}. Only an answer with 200 is read.`
    const { timeoutMs } = this.server
    return ms > timeoutMs ? `It took ${Math.round(ms)} ms, and the Runtime waits ${timeoutMs} ms.` : null
  }
}

const over = (error: unknown): string => {
  const { code, name } = error as NodeJS.ErrnoException
  return name === 'TimeoutError' || name === 'AbortError' || code === 'ABORT_ERR' ? 'No answer came in time.' : `The connection broke (${code ?? 'unknown error'}).`
}
const isGone = (error: unknown): boolean => /^(?:ECONNREFUSED|ENOTFOUND|EAI_|EHOST|ENET|ERR_PROXY|CERT_|DEPTH_|SELF_|UNABLE_|ERR_TLS|EPROTO)/.test((error as NodeJS.ErrnoException).code ?? '')

// ── over HTTP ───────────────────────────────────────────────────────────────

type Json = CheckRequest['value']
const TEXT = 'Good morning, where is my order 4711?'
const ORDER: Json = { customer: 'Rosa Winter', country: 'Atlantis', card: '[card 1 kfzqt]', amount: '120.50', express: true, note: null, items: [{ sku: 'A-1', count: 2 }, { sku: 'B/2', count: 1 }] }
const ACTION = { kind: 'action', id: 'send-parcel' } as const
const READ = { kind: 'read', id: 'get-order' } as const

export interface HttpQuestion {
  key: Uint8Array
  /** A question of whoever calls, beside the usual ones. */
  own?: Pick<CheckRequest, 'place' | 'value'>
}

/** Rejects when nobody answers at the address at all. */
export async function tryOverHttp(server: CheckServer, { key, own }: HttpQuestion, env: Surroundings['env'], signal: AbortSignal): Promise<Tried[]> {
  const asker = new Asker(server, env, signal)
  const sign = (id: string, seconds: number, body: string, by: Uint8Array = key): Record<string, string> => ({ 'webhook-id': id, 'webhook-timestamp': String(seconds), 'webhook-signature': `v1,${createHmac('sha256', by).update(`${id}.${seconds}.${body}`).digest('base64')}` })
  const now = (): number => Math.floor(Date.now() / 1000)
  const newId = (): string => `check_${randomUUID()}`
  const request = (place: CheckRequest['place'], value: Json, more: Partial<CheckRequest> = {}): CheckRequest => ({ version: 1, check: 'check-server', area: 'made-up-area', place, case: 'case-1', run: null, workflow: null, agent: null, tool: null, value, ...more })
  const inRun = { run: 'run-1', workflow: 'answer-letter', agent: 'letter-reader' }

  const right = async (what: string, asked: CheckRequest & { later?: unknown }, id = newId()): Promise<Tried & { answer?: CheckAnswer }> => {
    const body = JSON.stringify(asked)
    let answer: Answer
    try {
      answer = await asker.ask('', body, sign(id, now(), body))
    } catch (error) {
      if (isGone(error)) throw error
      return { what, ok: false, ms: null, problem: over(error) }
    }
    const { ms, text } = answer
    const problem = asker.wrongIn(answer)
    if (problem !== null) return { what, ok: false, ms, problem }
    const read = readCheckAnswer(text)
    if (!read.ok) return { what, ok: false, ms, problem: read.problem }
    const parts = partsIn([...textsIn(asked.value)], read.answer.hide)
    if (typeof parts === 'string') return { what, ok: false, ms, problem: parts }
    const { decision, reason } = read.answer
    return { what, ok: true, ms, decision, reason, hides: parts.length, answer: read.answer }
  }
  /** A question that no server may answer. */
  const wrong = async (what: string, headers: (body: string) => Record<string, string>, sent = (body: string) => body): Promise<Tried> => {
    const body = JSON.stringify(request('to_system', ORDER, { ...inRun, tool: ACTION }))
    try {
      const { status, ms } = await asker.ask('', sent(body), headers(body))
      if (status >= 400 && status < 500) return { what, ok: true, ms, decision: `refused with ${status}` }
      return { what, ok: false, ms, problem: status === 200 ? 'It answered with 200. Whoever finds the address can ask it: check the signature first, and answer 401.' : `It answered with the status ${status}. Answer 401.` }
    } catch (error) {
      if (isGone(error)) throw error
      return { what, ok: false, ms: null, problem: over(error) }
    }
  }

  const tried: Tried[] = []
  const add = async (one: Promise<Tried & { answer?: CheckAnswer }>): Promise<CheckAnswer | undefined> => {
    const { answer, ...rest } = await one
    tried.push(rest)
    return answer
  }
  await add(right('a text that a person wrote', request('input', TEXT)))
  await add(right('what a system answered', request('from_outside', ORDER, { ...inRun, tool: READ })))
  await add(right('what a model is about to read', request('to_model', { messages: [{ role: 'user', text: TEXT }] }, inRun)))
  const action = request('to_system', ORDER, { ...inRun, tool: ACTION })
  const id = newId()
  const first = await add(right('an action', action, id))
  const again = await right('the same action again, as after a broken line', action, id)
  await add(Promise.resolve(first && again.ok && again.decision !== first.decision ? { ...again, ok: false, problem: `It said ${again.decision}, and ${first.decision} before.` } : again))
  await add(right('an action without a field', request('to_system', {}, { ...inRun, tool: ACTION })))
  await add(right('letters and signs of all kinds', request('from_outside', { 'Straße/~ 7': 'Zürich, 北京, מה שלומך, 👩‍🔧🇪🇺, "quoted" \\ and\na second line\t\u0001', '': 'a field without a name' }, inRun)))
  await add(right('a long text, 1 MB', request('from_outside', 'The parcel is on its way to you. '.repeat(32_000), inRun)))
  await add(right('a field that it does not know, as a later version may send it', { ...action, later: { more: [1, 2] } }))
  const many = await Promise.all(Array.from({ length: 8 }, () => right('eight questions at once', request('input', TEXT))))
  await add(Promise.resolve(many.find(({ ok }) => !ok) ?? many.reduce((slowest, one) => (one.ms! > slowest.ms! ? one : slowest))))
  await add(wrong('a request without a signature', () => ({})))
  await add(wrong('a signature with another secret', (body) => sign(newId(), now(), body, Buffer.from('another secret that nobody has given'))))
  await add(wrong('a request that was changed after it was signed', (body) => sign(newId(), now(), body), (body) => body.replace('Atlantis', 'Lyonesse')))
  await add(wrong('a right request from ten minutes ago, sent again', (body) => sign(newId(), now() - 600, body)))
  if (own) await add(right('your own value', request(own.place, own.value, { ...inRun, tool: own.place === 'to_system' ? ACTION : null })))
  return tried
}

// ── an Open Policy Agent ────────────────────────────────────────────────────

export interface OpaQuestion {
  /** Of the rule, such as `nexgile/agents/allow`. */
  path: string
  own?: OpaInput
}

export interface OpaTried {
  tried: Tried[]
  /** What stands in the record of each decision. Null: neither the policy nor a bundle says it. */
  version: string | null
  /** It has a value for at least one of the questions: true, false or an object. Without one, every question is a no. */
  isDefined: boolean
  /** It also answers somebody without the headers. Null: there are none to leave out. */
  answersAnybody: boolean | null
}

export async function tryOpa(server: CheckServer, { path, own }: OpaQuestion, env: Surroundings['env'], signal: AbortSignal): Promise<OpaTried> {
  const url = `/v1/data/${path.split('/').map(encodeURIComponent).join('/')}?provenance=true`
  const asker = new Asker(server, env, signal)
  const input = (principal: OpaInput['principal'], action: string, resource: OpaInput['resource'], fields: OpaInput['context']['input'], person?: OpaInput['context']['person']): OpaInput => ({
    principal, action: { type: 'Action', id: action }, resource, context: { input: fields, area: 'made-up-area', mode: person ? 'for_person' : 'as_itself', time: new Date().toISOString(), ...(person && { person }) },
  })
  const agent = { type: 'Agent', id: 'order-agent', roles: [] } as OpaInput['principal']
  const mia = { type: 'Person', id: 'mia', roles: ['sales'] } as const
  const order = { type: 'order', id: 'order' }
  let version: string | null = null
  let isDefined = false

  const ask = async (what: string, given: OpaInput): Promise<Tried> => {
    let answer: Answer
    try {
      answer = await asker.ask(url, JSON.stringify({ input: given }), {})
    } catch (error) {
      if (isGone(error)) throw error
      return { what, ok: false, ms: null, problem: over(error) }
    }
    const problem = asker.wrongIn(answer)
    if (problem !== null) return { what, ok: false, ms: answer.ms, problem: answer.status === 401 || answer.status === 403 ? `${problem} It does not know the token.` : problem }
    const read = readOpaAnswer(answer.text, path)
    if (!read.ok) return { what, ok: false, ms: answer.ms, problem: read.problem }
    version ??= read.answer.version
    isDefined ||= Object.hasOwn(JSON.parse(answer.text) as object, 'result')
    return { what, ok: true, ms: answer.ms, decision: read.answer.allow ? 'yes' : 'no', reason: read.answer.reason }
  }

  const tried = [
    await ask('an agent wants to change something', input(agent, 'change-price', order, { orderId: 'o-1', price: '12.50' })),
    await ask('an agent wants to read something for a person', input(agent, 'get-prices', order, { orderId: 'o-1' }, { ...mia, roles: [...mia.roles] })),
    await ask('that person', input({ ...mia, roles: [...mia.roles] }, 'get-prices', order, { orderId: 'o-1' }, { ...mia, roles: [...mia.roles] })),
    await ask('a workflow, and an action about nothing in particular', input({ type: 'Workflow', id: 'close-month', roles: [] }, 'close-month', { type: 'Area', id: 'made-up-area' }, {})),
  ]
  if (own) tried.push(await ask('your own input', own))
  if (!isDefined && tried.every(({ ok }) => ok)) tried.push({ what: 'a decision', ok: false, ms: null, problem: `No question got a value from "${path}", so everything would be a no. Look at the path, and give the rule a default.` })
  const { authorization, ...others } = server.headers
  const bare = authorization === undefined ? null : await new Asker({ ...server, headers: others }, env, signal).ask(url, JSON.stringify({ input: {} }), {}).catch(() => null)
  return { tried, version, isDefined, answersAnybody: authorization === undefined ? null : bare?.status === 200 }
}
