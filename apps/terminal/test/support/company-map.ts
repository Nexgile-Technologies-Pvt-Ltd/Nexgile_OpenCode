/**
 * The made-up API of the company map, for questions in words and for a token that asks numbers. What it answers is held against the same shapes as the real one. A test says with
 * `answers` what becomes of each question, and reads in `asked` what came.
 */
import type { MapAnswer, MapPlace } from '@nexgile/platform-client'
import type { CompanyMapNumberOffer } from '@nexgile/platform-client/schemas/company-map-numbers'
import { ACME, GLOBEX } from './cloud-threads'

export const MIA = { kind: 'person', name: 'Mia Member' } as const
export const PLACE: MapPlace = { organisation: ACME, refused: null }
export const PLACE_2: MapPlace = { organisation: GLOBEX, refused: null }
export const ASKED_AT = '2026-12-31T12:00:00.000Z'

type Card = NonNullable<MapAnswer['card']>
export const COUNTRIES = { labels: ['DE', 'FR', 'NL'], series: [{ name: 'revenue', values: ['168200.10', '104900', '81400.000'] }], isCut: false }

export function madeUpCard(more: Partial<Card> = {}): Card {
  return {
    version: 1, kind: 'rows', question: 'turnover of December by country', connection: 'ERP', value: null, unit: 'EUR', period: 'December 2026', dataUntil: null, askedAt: ASKED_AT, change: null, points: COUNTRIES, why: null,
    statement: 'SELECT country, SUM(total) FROM orders GROUP BY country', tables: ['orders'], bytes: null, usd: null, check: { state: 'none', statement: null, value: null, how: null, because: null }, notes: [], asked: null, checked: null, look: null,
    counted: [{ kind: 'number', id: 'revenue', title: 'Turnover' }], checkedNumber: 'revenue', mapAt: '2026-12-30T09:00:00.000Z', ...more,
  }
}
export function madeUpAnswer(more: Partial<MapAnswer> = {}): MapAnswer {
  return { id: '0198a1b2-c3d4-7e5f-8a6b-1c2d3e4f5a6b', question: 'turnover of December by country', follows: null, result: 'card', card: madeUpCard(), connection: null, reasons: [], closest: [], which: null, no: null, isAgain: false, usd: 0.004, seconds: 3, ...more }
}

const split = (by: string, title: string, isPrivate = false, way: string[] = []) => ({ by, title, way, isPrivate })
export const madeUpNumber = (more: Partial<CompanyMapNumberOffer> = {}): CompanyMapNumberOffer => ({
  id: 'revenue', title: 'Turnover', description: null, also: ['Umsatz', 'Sales'], unit: 'EUR', noDays: null, noToken: null,
  splits: [split('customer.country', 'Country (Customer)'), split('customer.region', 'Region (Customer)', false, ['Order', 'Shop']), split('customer.id', 'Number (Customer)', true)], ...more,
})

export interface MapAsked {
  route: 'places' | 'ask' | 'numbers' | 'value'
  path: string
  query: Record<string, string>
  body: { id: string; question: string; follows?: string | null; timeZone?: string; rules?: unknown } | null
  authorization: string | null
}
type Lines = object[] | 'breaks' | 'waits' | Response

const no = (status: number, code: string, message: string, details?: object): Response => Response.json({ error: { code, message, requestId: 'req_made_up', ...(details ? { details } : {}) } }, { status })
export { no as refusedBy }

export class MadeUpMap {
  places: { as: { kind: 'person' | 'token'; name: string }; onlyNumbers: boolean; items: MapPlace[] } = { as: MIA, onlyNumbers: false, items: [PLACE] }
  readonly asked: MapAsked[] = []
  /** What becomes of a question, which is asked for the `time`-th time in all. */
  answers: (question: string, time: number) => Lines = () => [{ answer: madeUpAnswer() }]
  numbers: CompanyMapNumberOffer[] = [madeUpNumber()]
  value: (id: string, query: Record<string, string>) => object | Response = (id, { from = null, to = null, by }) => ({
    number: { id, title: 'Turnover', unit: 'EUR' }, from, to, by: by?.split(',') ?? [], value: by ? null : '354500.1', lines: by ? [{ of: ['DE'], value: '168200.1' }, { of: [null], value: '12' }] : null, sources: ['ERP'], notes: [], version: null, askedAt: ASKED_AT, cameFrom: [], missing: [], notCounted: [],
  })
  /** The whole platform is away, or refuses */
  before: () => Response | null = () => null
  /** How many questions somebody waited for and went away from */
  left = 0

  of(route: MapAsked['route']): MapAsked[] { return this.asked.filter((one) => one.route === route) }

  /** Null: no address of the company map. */
  async answer(request: Request): Promise<Response | null> {
    const url = new URL(request.url)
    const [, orgId, path] = /^\/api\/v1\/(?:orgs\/([^/]+)\/)?company-map\/(.+)$/.exec(url.pathname) ?? []
    if (path === undefined) return null
    const number = /^numbers\/([^/]+)\/value$/.exec(path)?.[1]
    const route = path === 'places' ? 'places' : path === 'ask' ? 'ask' : path === 'numbers' ? 'numbers' : number ? 'value' : null
    if (!route) return no(404, 'not_found', 'Not made up')
    const query = Object.fromEntries(url.searchParams)
    this.asked.push({ route, path: url.pathname, query, body: request.method === 'POST' ? await request.json() as MapAsked['body'] : null, authorization: request.headers.get('authorization') })
    const refusal = this.before()
    if (refusal) return refusal
    if (route === 'places') return Response.json(this.places)
    if (!this.places.items.some(({ organisation }) => organisation.id === orgId)) return no(404, 'not_found', 'There is no such organisation')
    if (route === 'numbers') { const from = query.after === undefined ? 0 : this.numbers.findIndex(({ id }) => id === query.after) + 1; const page = this.numbers.slice(from, from + 2); return Response.json({ numbers: page, next: from + 2 < this.numbers.length ? page.at(-1)!.id : null, total: this.numbers.length }) }
    if (number) { const value = this.value(number, query); return value instanceof Response ? value : Response.json(value) }
    return this.lines(this.answers(this.asked.at(-1)!.body!.question, this.of('ask').length), request.signal)
  }

  private lines(lines: Lines, gone: AbortSignal): Response {
    if (lines instanceof Response) return lines
    const text = new TextEncoder()
    const headers = { 'content-type': 'application/x-ndjson' }
    if (lines === 'breaks') return new Response(`${JSON.stringify({ step: { do: 'read', source: null } })}\n`, { headers })
    if (lines !== 'waits') return new Response(lines.map((line) => `${JSON.stringify(line)}\n`).join('\n'), { headers })
    let beat: ReturnType<typeof setInterval>
    const leave = () => { clearInterval(beat); this.left++ }
    return new Response(new ReadableStream({
      start: (stream) => { beat = setInterval(() => { try { stream.enqueue(text.encode('\n')) } catch { /* nobody reads it any more */ } }, 100); gone.addEventListener('abort', leave, { once: true }) },
    }), { headers })
  }
}
