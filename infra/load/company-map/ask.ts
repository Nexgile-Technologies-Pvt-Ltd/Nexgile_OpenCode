/**
 * How each of them asks in the walk over the company map (PRV-4, #2479), and what came out. Somebody in front of the page whose line is cut sends the same question once more with its id, to the
 * program that answers then, as the page does it. What came is held against what is known: an answer is the right one, or there is none, and a sentence says why.
 */
import { MapAnswer, MapAskLine } from '@nexgile/platform-client'
import { authHeaders } from '../../../apps/platform-api/test/helpers/sign-in.ts'
import { BASE, type Person } from '../../../apps/platform-api/test/helpers/two-orgs.ts'
import { isNotTaken } from '../cowork/way.ts'
import type { MapWorld } from './world.ts'

/**
 * `answer`: a number or rows, which `is` holds. `no`: none, and `said` has the sentence. `closed`: what this person may not ask. `error`: the page says it in its own words, by this code.
 * `lost`: nothing came, however often it was asked.
 */
export type End = 'answer' | 'no' | 'closed' | 'error' | 'lost'
export interface Came {
  id: string
  end: End
  /** What it holds, as a text to compare. */
  is: string | null
  said: string | null
  /** By the id of the question over several sources, where that is another one. */
  across: string | null
  /** Since 1970, and how long the person waited. */
  at: number
  ms: number
  /** How often it was sent. */
  sent: number
}

const ORIGIN = new URL(BASE).origin
/** As long as somebody waits in front of the page. */
const PATIENCE_MS = 150_000

/** Each person from an address of their own, as in an office without a proxy: the limits for one address are not what is tried here. */
const addressOf = (key: string): string => { let n = 0; for (const char of key) n = (n * 31 + char.charCodeAt(0)) >>> 0; return `10.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}` }

export class Asks {
  private next = 0
  constructor(private readonly world: Pick<MapWorld, 'api' | 'orgId' | 'runner'>, private readonly over: AbortSignal) {}

  /** The answer of the first program that takes the connection, as behind a load balancer. */
  private async send(path: string, init: BunFetchRequestInit, toInside = false): Promise<Response> {
    const { api } = this.world
    const from = this.next++
    let last: unknown
    for (let n = 0; n < api.length; n++) {
      const program = api[(from + n) % api.length]!
      try {
        return await fetch(`${toInside ? `http://127.0.0.1:${program.internalPort}` : program.address}${path}`, { ...init, keepalive: false, signal: AbortSignal.any([this.over, AbortSignal.timeout(PATIENCE_MS), ...(init.signal ? [init.signal] : [])]) })
      } catch (error) {
        if (!isNotTaken(error)) throw error
        last = error
      }
    }
    throw last
  }

  async call(who: Person | string | null, method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<{ status: number; text: string; retryAfter: number }> {
    const headers = { 'x-forwarded-for': addressOf(typeof who === 'string' ? who : (who?.userId ?? 'nobody')), ...(typeof who === 'string' ? { authorization: `Bearer ${who}` } : who ? (method === 'GET' ? { cookie: who.cookie } : authHeaders(who, ORIGIN)) : {}) }
    const got = await this.send(`/api/v1/orgs/${this.world.orgId}${path}`, { method, headers: { ...headers, ...(body !== undefined && { 'content-type': 'application/json' }) }, ...(body !== undefined && { body: JSON.stringify(body) }), ...(signal && { signal }) })
    return { status: got.status, text: await got.text(), retryAfter: Number(got.headers.get('retry-after') ?? 1) }
  }

  /** Again and again until there is an end: a line that is cut, a program that is not there, a limit that says when to come back. */
  private async patiently(once: () => Promise<Omit<Came, 'id' | 'at' | 'ms' | 'sent'> | null>, id: string): Promise<Came> {
    const [at, from] = [Date.now(), performance.now()]
    for (let sent = 1; ; sent++) {
      const came = await once().catch(() => null)
      const ms = Math.round(performance.now() - from)
      if (came) return { id, at, ms, sent, ...came }
      if (ms > PATIENCE_MS || this.over.aborted) return { id, at, ms, sent, end: 'lost', is: null, said: null, across: null }
      await Bun.sleep(Math.min(5_000, 250 * 2 ** sent))
    }
  }

  /** On the Ask page. */
  page(who: Person, question: string, id: string = Bun.randomUUIDv7()): Promise<Came> {
    return this.patiently(async () => {
      const { status, text, retryAfter } = await this.call(who, 'POST', '/company-map/ask', { question, id, timeZone: 'Europe/Berlin' })
      if (status === 429) { await Bun.sleep(retryAfter * 1_000); return null }
      if (status >= 500) return null
      if (status !== 200) return { end: 'error', is: null, said: `${status} ${text.slice(0, 200)}`, across: null }
      const lines = text.split('\n').filter((line) => line.trim() !== '').map((line) => MapAskLine.parse(JSON.parse(line)))
      const answer = lines.flatMap((line) => ('answer' in line ? [MapAnswer.parse(line.answer)] : []))[0]
      if (answer) return endOf(answer)
      const error = lines.flatMap((line) => ('error' in line ? [line.error] : []))[0]
      // the page says that the service does not answer, and the person tries it once more
      return error === undefined || error === 'unavailable' ? null : { end: 'error', is: null, said: error, across: null }
    }, id)
  }

  /** A program with a token that asks a number of the map. */
  number(secret: string, number: string, query: string): Promise<Came> {
    return this.patiently(async () => {
      const { status, text, retryAfter } = await this.call(secret, 'GET', `/company-map/numbers/${number}/value${query}`)
      if (status === 429) { await Bun.sleep(retryAfter * 1_000); return null }
      const body = parsed(text)
      if (status === 200) return { end: 'answer', is: JSON.stringify([body.value, body.lines]), said: null, across: null }
      const message = (body.error as { message?: string } | undefined)?.message ?? null
      // it says that the source, or the service, is away, and the program asks again at its next time
      return message === null ? null : { end: 'no', is: null, said: message, across: null }
    }, Bun.randomUUIDv7())
  }

  /** The agent of a chat. When its runner is gone, `signal`, nobody waits for the answer any more. */
  async chat(question: string, id: string = Bun.randomUUIDv7(), signal?: AbortSignal): Promise<Came> {
    const { runner } = this.world
    return this.patiently(async () => {
      try {
        const got = await this.send('/internal/v1/runner/data/ask-across', {
          method: 'POST', headers: { authorization: `Bearer ${runner.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ personId: runner.personId, id, sessionId: 'a-chat', title: 'A question of a chat', question }), ...(signal && { signal }),
        }, true)
        const text = await got.text()
        if (got.status >= 500) return null
        if (got.status !== 200) return { end: 'error', is: null, said: `${got.status} ${text.slice(0, 200)}`, across: id }
        const line = text.split('\n').filter(Boolean).map(parsed).find((one) => one.line === 'answer' || one.line === 'no')
        if (!line || line.line === 'no') return line?.why === 'no_right' ? { end: 'closed', is: null, said: 'no_right', across: id } : null
        const { rows, message, state } = line.answer as { rows: { rows: unknown } | null; message: string | null; state: string }
        // it was answered, and the line was cut before the rows came: they are kept nowhere, so the agent asks anew
        if (!rows && state === 'ok') return { end: 'lost', is: null, said: 'its rows were given once', across: id }
        return rows ? { end: 'answer', is: JSON.stringify(rows.rows), said: null, across: id } : { end: 'no', is: null, said: message, across: id }
      } catch (error) {
        if (signal?.aborted) return { end: 'lost', is: null, said: null, across: id }
        throw error
      }
    }, id)
  }
}

/** So a question over several sources says that one of them gave none (apps/platform-api/src/company-map/across/ask.ts). */
const OF_A_SOURCE = 'gave no answer, so there is none to the whole question'

const parsed = (text: string): Record<string, unknown> => { try { return JSON.parse(text) as Record<string, unknown> } catch { return {} } }

export function endOf({ result, card, no, reasons }: MapAnswer): Omit<Came, 'id' | 'at' | 'ms' | 'sent'> {
  const across = card?.across?.id ?? null
  if (card) return { end: 'answer', is: JSON.stringify({ kind: card.kind, value: card.value, unit: card.unit, points: card.points }), said: null, across }
  // a table that the source closed to the account of the connection is no answer of the source. What this person may not see is something else
  if (no) return { end: no.why === 'closed' && !no.message.includes(OF_A_SOURCE) ? 'closed' : 'no', is: null, said: no.message, across }
  return { end: 'closed', is: null, said: `${result}: ${reasons.map(({ why }) => why).join()}`, across }
}
