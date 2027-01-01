/**
 * Nexgile Cloud with a company map, for a chat of the desktop app that asks it (USE-2, `company-map-ask.e2e.ts`): the sign-in of `fake-specs-cloud.ts`, where somebody can ask, and answers to
 * questions in words. Each line of an answer goes out on its own, as the platform sends them. The real platform is in `apps/web/e2e/company-map-desktop.e2e.ts`.
 */
import type { CoworkRulesLine, MapAnswer, MapAskLine, MapPlace } from '@nexgile/platform-client'
import { FAKE_ORG, FakeSpecsCloud, ME, startFakeSpecsCloud, type ServedFakeSpecsCloud } from './fake-specs-cloud'

export const MAP_ORG: MapPlace['organisation'] = { id: FAKE_ORG.id, slug: FAKE_ORG.slug, name: FAKE_ORG.name }
/** Nothing else says it, so a test can look for it in files. */
export const TURNOVER = '48210.55'

const CARD: NonNullable<MapAnswer['card']> = {
  version: 1, kind: 'number', question: 'What was the turnover in December?', connection: 'ERP', value: TURNOVER, unit: 'EUR', period: '1 to 31 December 2026', dataUntil: null, askedAt: '2027-01-01T08:00:00.000Z',
  change: null, points: { labels: ['France', 'Spain'], series: [{ name: 'Turnover', values: ['30110.25', '18100.3'] }], isCut: false }, why: null,
  statement: 'SELECT sum(amount) FROM billing_ledger_7', tables: ['orders'], bytes: 4_096, usd: null, check: { state: 'same', statement: null, value: TURNOVER, how: 'from the days', because: null },
  notes: [], asked: null, checked: null, look: null, checkedNumber: 'turnover', mapAt: '2026-12-30T09:00:00.000Z',
  counted: [{ kind: 'number', id: 'turnover', title: 'Turnover', approvedAt: '2026-12-30T09:00:00.000Z', sources: 1 }, { kind: 'rule', id: 'cancelled', title: 'Cancelled orders do not count' }],
}
type Said = Omit<MapAnswer, 'id' | 'question' | 'follows'>
const rest = { connection: null, reasons: [], closest: [], which: null, no: null, isAgain: false, usd: 0.003, seconds: 2 } satisfies Partial<Said>
export const aNumber = (more: Partial<typeof CARD> = {}): Said => ({ ...rest, result: 'card', card: { ...CARD, ...more }, connection: { id: '0198a1b2-c3d4-7e5f-8a6b-0000000000e1', name: 'ERP' } })
export const several = (question: string, options: string[]): Said => ({ ...rest, result: 'which', card: null, which: { question, options } })
export const nothing = (of: string, closest: string): Said => ({ ...rest, result: 'none', card: null, reasons: [{ why: 'meaning', of }], closest: [{ kind: 'term', text: closest, connection: 'ERP' }] })

/** What a question gets: an answer, a line of its own, or a status with a code. `until`: it waits so long after its first step. */
export type Reply = { answer: Said } | { line: MapAskLine | CoworkRulesLine } | { status: number; code: string; details?: unknown }
export interface MapAskedThere { orgId: string; body: { id: string; question?: string; follows?: string | null; rules?: { said?: { goesOn: boolean } } }; token: string }

export class CloudWithMap extends FakeSpecsCloud {
  override scopes: readonly string[] = ['specs:read', 'specs:write', 'skills:read', 'workspaces:connect', 'data:read']
  places: MapPlace[] = [{ organisation: MAP_ORG, refused: null }]
  /** By a part of the question. The last one that fits counts. */
  readonly replies: Array<{ when: RegExp; reply: Reply | ((body: MapAskedThere['body']) => Reply); until?: Promise<unknown> }> = [{ when: /turnover/i, reply: { answer: aNumber() } }]
  readonly asked: MapAskedThere[] = []
  placesAsked = 0
  /** Questions whose line was closed before they had an answer. */
  stopped = 0
  /** Of each question, the words it was asked with: whoever opens it again sends only its id. */
  private readonly words = new Map<string, string>()

  override async handle(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url)
    const ask = /^\/api\/v1\/orgs\/([^/]+)\/company-map\/ask$/.exec(pathname)
    if (pathname !== '/api/v1/company-map/places' && !ask) return super.handle(request)
    const token = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? ''
    const scopes = this.scopesOf.get(token)
    if (!scopes) return problem(401, 'unauthenticated')
    const mayAsk = scopes.includes('data:read')
    if (!ask) {
      this.placesAsked += 1
      // whoever could ask, and signed in before there was something to ask
      return Response.json({ as: { kind: 'person', name: ME.name }, onlyNumbers: false, items: this.places.map((place) => (mayAsk || place.refused !== null ? place : { ...place, refused: 'sign_in' })) })
    }
    if (!mayAsk) return problem(403, 'forbidden', { requiredScopes: ['data:read'] })
    const body = await request.json() as MapAskedThere['body']
    this.asked.push({ orgId: ask[1]!, body, token })
    const question = body.question ?? this.words.get(body.id)
    if (question === undefined) return problem(404, 'not_found')
    this.words.set(body.id, question)
    const found = this.replies.findLast(({ when }) => when.test(question))
    const reply = typeof found?.reply === 'function' ? found.reply(body) : found?.reply ?? { answer: nothing(question, 'turnover') }
    if ('status' in reply) return problem(reply.status, reply.code, reply.details)
    const last = 'line' in reply ? reply.line : { answer: { ...reply.answer, ...(reply.answer.card && { card: { ...reply.answer.card, question } }), id: body.id, question, follows: body.follows ?? null } }
    return new Response(this.lines([{ step: { do: 'count', source: 'ERP' } }, last], found?.until), { headers: { 'content-type': 'application/x-ndjson' } })
  }

  private lines([first, ...others]: unknown[], until?: Promise<unknown>): ReadableStream<Uint8Array> {
    const bytes = (line: unknown) => new TextEncoder().encode(`${JSON.stringify(line)}\n`)
    let isOver = false
    return new ReadableStream({
      start: async (to) => {
        to.enqueue(bytes(first))
        await until
        if (isOver) return
        for (const line of others) to.enqueue(bytes(line))
        to.close()
      },
      cancel: () => { this.stopped += 1; isOver = true },
    })
  }
}

const problem = (status: number, code: string, details?: unknown): Response => Response.json({ error: { code, message: 'Made up.', requestId: 'req_map', ...(details === undefined ? {} : { details }) } }, { status })

export interface ServedMapCloud extends ServedFakeSpecsCloud { cloud: CloudWithMap }
export async function startMapCloud(): Promise<ServedMapCloud> {
  const cloud = new CloudWithMap()
  return { ...await startFakeSpecsCloud(cloud), cloud }
}
