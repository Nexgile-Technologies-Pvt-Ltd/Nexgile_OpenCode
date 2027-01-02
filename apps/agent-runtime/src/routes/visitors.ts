/**
 * What a person without an account can do (#2177): talk with one agent that an administrator has opened, and nothing else. docs/agents/public-agents.md
 * is the page. The page with a link and the window on a website of the company ask here, and so can any other program.
 *
 * Whatever is not open is as if it were not there: an area that nobody has, a part that is off, an agent that is closed and a website that nobody has
 * named all get the same answer. A visitor is known by a secret that their browser has made, in the header `X-Visitor`. No cookie is set.
 */
import { firstWords } from '@nexgile/agent-runtime/for-tests'
import { isSiteOf, MOST_ASKS_IN_A_MINUTE, MOST_CONTACT, MOST_IN_A_MINUTE, MOST_LETTERS, networkOf, type NotTaken, type Visit, type VisitRefusal } from '@nexgile/agent-runtime/public-agents'
import { asRuntime, type PublicDoor } from '@nexgile/agent-runtime/store'
import { PUBLIC_LANGUAGES } from '@nexgile/agent-spec/public-agents'
import { markOfSite } from '@nexgile/agent-spec/public-window'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import { noteVisitor } from '../http/caller.ts'
import { cameFrom, isProxyUnsaid } from '../http/came-from.ts'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import type { StreamEvent } from '../http/event-streams.ts'
import { Id, Time } from '../http/fields.ts'
import { isOwnPage } from '../http/handler.ts'
import { route, type RouteContext } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'

const HERE = '/api/v1/public/:place/:name'
/** What a person opens. */
const PAGE = '/talk/:place/:name'
const Place = { place: z.string().max(200), name: z.string().max(200) }
const TalkPath = z.object({ ...Place, talk: Id })
const ProofPath = z.object({ ...Place, talk: Id, proof: Id })
const From = {
  /** `page`: the page with a link. `window`: the window on a website. */
  door: z.enum(['page', 'window']).default('page'),
  /** Of a window: the website around it, `https://shop.example`. */
  site: z.string().max(300).optional(),
  /** The language of the page around it. */
  language: z.string().max(35).optional(),
}
const FromHere = z.strictObject(From)
/** A program over A2A has no address of the protocol to say this, so it says it here. */
const FromAnywhere = z.strictObject({ ...From, /** `a2a`: a program that talks with it over A2A. Its `contextId` is what `X-Visitor` wants. */ door: z.enum(['page', 'window', 'a2a']).default('page') })
/** What a browser makes for itself: 32 random bytes. */
const VISITOR = 'x-visitor'

export const nothingOpen = (): HttpError => new HttpError('not_found', 'There is nothing at this address.')

const Riddle = z.object({ text: z.string(), /** With so many zeros the SHA-256 of `<text>:<answer>` has to begin. */ bits: z.int() })
const Solved = z.strictObject({ text: z.string().max(300), /** Small letters and digits. */ answer: z.string().max(12) })
const Key = z.string().max(100)
const Letters = z.string().max(MOST_LETTERS * 4)
const State = z.enum(['in_line', 'works', 'waits', 'held', 'answered', 'stopped', 'failed'])
const Proof = z.object({ id: Id, kind: z.enum(['email', 'number']), /** What stands above the field for a number. */ label: z.string().nullable(), /** From then on another code can be sent. */ nextAt: Time.nullable() })
const Face = z.object({
  /** `used_up`: no talk begins before tomorrow. `stopped`: somebody has stopped the agent. */
  state: z.enum(['open', 'used_up', 'stopped']),
  name: z.string(),
  greeting: z.string(),
  data: z.string(),
  questions: z.array(z.string()),
  closed: z.string().nullable(),
  otherWay: z.string().nullable(),
  language: z.enum(PUBLIC_LANGUAGES),
  languages: z.array(z.enum(PUBLIC_LANGUAGES)),
  look: z.object({ color: z.string().nullable(), sign: z.string().nullable() }),
  privacy: z.string().nullable(),
  canHandOver: z.boolean(),
  takesTalk: z.boolean(),
  keepDays: z.int(),
  mostLetters: z.int(),
  /** The area of the agent is there for tests, and its page says so. */
  isForTests: z.literal(true).optional(),
})
const Taken = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('taken'), /** Its number for all other addresses here. */ talk: Id, turn: z.int(), /** False: the same message came before. */ isNew: z.boolean() }),
  /** Many come from there. The browser counts for a moment, and sends the same once more with its answer. */
  z.object({ kind: z.literal('riddle'), riddle: Riddle }),
])
const Frame = z.discriminatedUnion('type', [
  z.object({ type: z.literal('turn.began'), number: z.int(), turn: z.int() }),
  /** From the character `from` on, the answer is `text`. */
  z.object({ type: z.literal('text'), number: z.int(), turn: z.int(), from: z.int(), text: z.string() }),
  z.object({ type: z.literal('turn.ended'), number: z.int(), turn: z.int(), state: z.enum(['answered', 'stopped']) }),
  z.object({ type: z.literal('turn.failed'), number: z.int(), turn: z.int(), canTryAgain: z.boolean() }),
  z.object({ type: z.literal('state'), turn: z.int(), state: State }),
  z.object({ type: z.literal('again'), number: z.int() }),
])

const CODES: Record<VisitRefusal, HttpErrorCode> = {
  gone: 'not_found', stopped: 'unavailable', used_up: 'too_many', too_fast: 'too_many', limit: 'too_many', later: 'unavailable', over: 'conflict', empty: 'bad_request', too_long: 'bad_request', content: 'bad_request', away: 'unavailable',
  wrong: 'bad_request',
}
export const SAYS: Record<VisitRefusal, string> = {
  gone: 'There is nothing at this address.',
  stopped: 'This agent pauses at the moment.',
  used_up: 'This agent answers nobody any more today. Come back tomorrow.',
  too_fast: 'That was too fast. Wait a moment.',
  limit: 'That is all for today. Come back tomorrow.',
  later: 'Many people write at the moment. Send the same once more in a moment.',
  over: 'This talk is over. Begin a new one.',
  empty: 'The message is empty.',
  too_long: `A message has at most ${MOST_LETTERS} letters.`,
  content: 'This message cannot be taken.',
  away: 'This agent cannot answer at the moment.',
  wrong: 'Something in the request is wrong.',
}
function notTaken({ reason, seconds, say, field }: NotTaken): HttpError {
  if (reason === 'gone') return nothingOpen()
  return new HttpError(CODES[reason], SAYS[reason], {
    reason, ...(say !== undefined && { say }), ...(field !== undefined && { fields: [{ field, message: 'is wrong' }] }), ...(seconds !== undefined && { headers: { 'retry-after': String(seconds) } }),
  })
}

/** Counts the request, and says who comes to what. Throws the same for everything that is not open. */
export function visitOf({ runtime, request, params, query }: Pick<RouteContext<{ place: string; name: string }, { door: PublicDoor; site?: string | undefined; language?: string | undefined }>, 'runtime' | 'request' | 'params' | 'query'>): Visit {
  const { settings, publicAgents } = runtime
  assertMayAsk(runtime, request, params.place)
  if (!hasFeature(settings, params.place, 'public_agents') || !hasFeature(settings, params.place, 'chat') || (query.door === 'a2a' && !hasFeature(settings, params.place, 'a2a'))) throw nothingOpen()
  if (isProxyUnsaid(request, settings)) publicAgents.seen.isProxyUnsaid = true
  noteVisitor(request, params.place)
  return { areaId: params.place, name: params.name, door: query.door, site: query.site ?? null, address: cameFrom(request, settings), secret: request.headers.get(VISITOR), languages: languagesOf(request, query.language) }
}
const originOf = (address: string | null): string | null => {
  try {
    return address === null ? null : new URL(address).origin
  } catch {
    return null
  }
}
/** Areas that are not there share one count: whoever tries names fills no memory with them. */
export function assertMayAsk({ settings, publicAgents }: Runtime, request: Request, place: string): void {
  const full = publicAgents.limit.take(`net ${settings.areas.some(({ id }) => id === place) ? place : '-'} ${networkOf(cameFrom(request, settings))}`, MOST_ASKS_IN_A_MINUTE)
  if (full) throw new HttpError('too_many', SAYS.too_fast, { reason: 'too_fast', headers: { 'retry-after': String(full.seconds) } })
}
/** That of the page around it first, and then those of the browser. */
export const languagesOf = (request: Request, first?: string): string[] => [
  ...(first === undefined ? [] : [first]),
  ...(request.headers.get('accept-language') ?? '').split(',').slice(0, 10).map((one) => one.split(';')[0]!.trim()).filter((one) => one !== ''),
]
/** What changes something comes from a page of this Runtime, or from a program. */
export function assertHere({ request, runtime }: Pick<RouteContext, 'request' | 'runtime'>): void {
  if (request.headers.has('origin') && !isOwnPage(request, runtime)) throw nothingOpen()
}

const why = 'an administrator has opened this one agent for everybody, and nothing else can be reached here'
const ANYONE = { kind: 'anyone', why } as const
const ERRORS = ['not_found', 'too_many'] as const

const addressIn = ({ place, name }: { place: string; name: string }): string => `${encodeURIComponent(place)}/${encodeURIComponent(name)}`

export const visitorRoutes = [
  route({
    id: 'visitors.page',
    method: 'GET',
    path: PAGE,
    who: ANYONE,
    summary: 'The page on which a visitor talks with an opened agent. With "door=window" it is for a frame on one of the websites that an administrator has named, and a browser shows it only there.',
    params: z.object(Place),
    // whoever passes a link on often hangs something of theirs behind it
    query: z.object({ ...From, /** Of a window: the colours of the website around it. */ look: z.enum(['light', 'dark']).optional() }),
    answer: { own: 'The page', type: 'text/html' },
    errors: [...ERRORS],
    async handle(ctx) {
      const { runtime: { publicAgents: { visits }, visitorPages }, request, params } = ctx
      const visit = visitOf(ctx)
      const found = visitorPages === null ? null : await visits.face(visit)
      if (!found) {
        if (visit.door === 'window' && visit.site !== null) await visits.noteSite(visit.areaId, visit.name, visit.site)
        throw nothingOpen()
      }
      const { face } = found
      return visitorPages!.talk(request, { settings: { api: `api/v1/public/${addressIn(params)}`, door: ctx.query.door, site: ctx.query.door === 'window' ? visit.site : null, face }, language: face.language, title: firstWords(face.isForTests, face.name) })
    },
  }),
  route({
    id: 'visitors.window',
    method: 'GET',
    path: `${PAGE}/window.js`,
    who: ANYONE,
    summary: 'The line of script for a website of the company: a button that opens the talk in a window.',
    params: z.object(Place),
    answer: { own: 'A script', type: 'text/javascript', or: { 304: 'It is still the one of `if-none-match`' } },
    errors: ['not_found'],
    async handle({ runtime, request, params }) {
      const { publicAgents: { windowOf, visits, limit }, visitorPages, settings } = runtime
      const found = visitorPages === null || !hasFeature(settings, params.place, 'chat') ? null : await windowOf(params.place, params.name)
      if (!found) throw nothingOpen()
      const { sites, byLink, ...looks } = found
      const site = originOf(request.headers.get('referer'))
      // how often one stands there says nothing, so a flood of them is not written down
      if (site !== null && site !== settings.address.origin && !isSiteOf(sites, site) && limit.take(`site ${params.place} ${params.name}`, MOST_IN_A_MINUTE * 5) === null) await visits.noteSite(params.place, params.name, site)
      return visitorPages!.script({ page: `${settings.address.origin}${settings.address.path}/talk/${addressIn(params)}`, isPage: byLink, sites: sites.map(markOfSite), ...looks })(request)
    },
  }),
  route({
    id: 'visitors.look',
    method: 'GET',
    path: HERE,
    who: ANYONE,
    summary: 'What an opened agent says before the first word, and with which talk the visitor goes on. "used_up": nobody begins a talk before tomorrow.',
    params: z.object(Place),
    query: FromHere,
    answer: z.object({ face: Face, talk: Id.nullable(), /** This visitor gave a message to a person of the company today. */ handedOver: z.boolean() }),
    errors: [...ERRORS],
    async handle(ctx) {
      const { visits } = ctx.runtime.publicAgents
      const visit = visitOf(ctx)
      const found = await visits.face(visit)
      if (!found) {
        if (visit.door === 'window' && visit.site !== null) await visits.noteSite(visit.areaId, visit.name, visit.site)
        throw nothingOpen()
      }
      const last = visit.secret === null ? null : await visits.last(visit)
      return { face: found.face, talk: last?.conversation ?? null, handedOver: last?.handedOver ?? false }
    },
  }),
  route({
    id: 'visitors.say',
    method: 'POST',
    path: `${HERE}/messages`,
    who: ANYONE,
    summary: 'Sends a message. Without "talk" a new one begins. The same "key" once more is the same message, so nothing is said twice.',
    params: z.object(Place),
    query: FromHere,
    body: z.strictObject({ text: Letters, key: Key, talk: Id.nullable().default(null), riddle: Solved.optional() }),
    maxBody: 65_536,
    answer: Taken,
    errors: [...ERRORS, 'conflict', 'unavailable'],
    async handle(ctx) {
      assertHere(ctx)
      const { text, key, talk, riddle } = ctx.body
      const said = await ctx.runtime.publicAgents.visits.say(visitOf(ctx), { text, key, conversation: talk, ...(riddle && { riddle }) })
      if (said.kind === 'refused') throw notTaken(said)
      return said.kind === 'riddle' ? said : { kind: 'taken' as const, talk: said.conversation, turn: said.turn, isNew: said.isNew }
    },
  }),
  route({
    id: 'visitors.messages',
    method: 'GET',
    path: `${HERE}/talks/:talk`,
    who: ANYONE,
    summary: 'What was said in a talk of this visitor, and what the window asks for: a code that was sent by email, or a number.',
    params: TalkPath,
    query: z.strictObject({ ...From, /** Those before this one. */ before: z.coerce.number().int().min(1).optional() }),
    answer: z.object({
      messages: z.array(z.object({ turn: z.int(), at: Time, said: z.string(), answer: z.string(), state: State, canTryAgain: z.boolean() })),
      hasEarlier: z.boolean(),
      proofs: z.array(Proof),
      /** For `after` of the events. */
      events: z.int(),
    }),
    errors: [...ERRORS],
    async handle(ctx) {
      const { before } = ctx.query
      const talk = await ctx.runtime.publicAgents.visits.messages(visitOf(ctx), ctx.params.talk, before === undefined ? {} : { before })
      if (!talk) throw nothingOpen()
      return talk
    },
  }),
  route({
    id: 'visitors.follow',
    method: 'GET',
    path: `${HERE}/talks/:talk/events`,
    who: ANYONE,
    summary: 'Follows the answers of a talk while they are written, as text/event-stream.',
    params: TalkPath,
    query: z.strictObject({ ...From, /** `events` of the messages, or the number of the last event that came. */ after: z.coerce.number().int().min(0).optional() }),
    answer: { own: 'A text/event-stream: each event has its type as its name, its number as its id, and as its data one of these without both.', type: 'text/event-stream', json: { 200: Frame }, or: {} },
    errors: [...ERRORS],
    async handle(ctx) {
      const { runtime, request, query, params } = ctx
      const visit = visitOf(ctx)
      const { visits } = runtime.publicAgents
      const whose = await visits.who(visit)
      if (!whose) throw nothingOpen()
      const answer = await runtime.streams.answer(request, { kind: 'visitor', id: whose.visitor, agent: whose.agent }, (out) =>
        visits.follow(visit, params.talk, query.after, {
          send: (frames) => out.send(frames.map((frame): StreamEvent => ({ ...('number' in frame && { id: frame.number }), type: frame.type, data: frame }))),
          end: () => out.end(),
        }), { isOn: () => hasFeature(runtime.settings, visit.areaId, 'public_agents') })
      if (!answer) throw nothingOpen()
      return answer
    },
  }),
  route({
    id: 'visitors.stop',
    method: 'POST',
    path: `${HERE}/talks/:talk/stop`,
    who: ANYONE,
    summary: 'Ends the answer that is being written.',
    params: TalkPath,
    query: FromHere,
    answer: null,
    errors: [...ERRORS],
    async handle(ctx) {
      assertHere(ctx)
      if (!(await ctx.runtime.publicAgents.visits.stop(visitOf(ctx), ctx.params.talk))) throw nothingOpen()
    },
  }),
  route({
    id: 'visitors.again',
    method: 'POST',
    path: `${HERE}/talks/:talk/again`,
    who: ANYONE,
    summary: 'Lets the last message be answered once more, when its answer has failed.',
    params: TalkPath,
    query: FromHere,
    answer: z.object({ turn: z.int() }),
    errors: [...ERRORS, 'conflict', 'unavailable'],
    async handle(ctx) {
      assertHere(ctx)
      const said = await ctx.runtime.publicAgents.visits.again(visitOf(ctx), ctx.params.talk)
      if (said.kind === 'refused') throw notTaken(said)
      return { turn: said.turn }
    },
  }),
  route({
    id: 'visitors.prove',
    method: 'POST',
    path: `${HERE}/talks/:talk/proofs/:proof`,
    who: ANYONE,
    summary: 'The code from the email, or the number that only this person knows. Whether there is such a person at all is told to nobody.',
    params: ProofPath,
    query: FromHere,
    body: z.strictObject({ typed: z.string().max(200) }),
    answer: z.object({ /** `over`: too many were wrong, or the time is over. `wait`: no more today. */ result: z.enum(['proven', 'wrong', 'over', 'wait']), /** So many more tries. */ left: z.int().nullable() }),
    errors: [...ERRORS],
    async handle(ctx) {
      assertHere(ctx)
      const typed = await ctx.runtime.publicAgents.visits.prove(visitOf(ctx), ctx.params.proof, ctx.body.typed)
      if (typed.kind === 'unknown') throw nothingOpen()
      return { result: typed.kind, left: typed.kind === 'wrong' ? typed.left : null }
    },
  }),
  route({
    id: 'visitors.code_again',
    method: 'POST',
    path: `${HERE}/talks/:talk/proofs/:proof/again`,
    who: ANYONE,
    summary: 'Sends another code. The one before opens nothing any more.',
    params: ProofPath,
    query: FromHere,
    answer: z.object({ /** From then on another one can be sent. */ nextAt: Time }),
    errors: [...ERRORS],
    async handle(ctx) {
      assertHere(ctx)
      const sent = await ctx.runtime.publicAgents.visits.codeAgain(visitOf(ctx), ctx.params.proof)
      if (sent.kind === 'unknown') throw nothingOpen()
      if (sent.kind === 'wait') throw new HttpError('too_many', SAYS.too_fast, { reason: 'too_fast', headers: { 'retry-after': String(Math.max(1, Math.ceil((sent.until.getTime() - ctx.runtime.clock.now().getTime()) / 1000))) } })
      return { nextAt: sent.nextAt }
    },
  }),
  route({
    id: 'visitors.hand_over',
    method: 'POST',
    path: `${HERE}/person`,
    who: ANYONE,
    summary: 'Gives a message to a person of the company, with a way to answer. A case begins with it.',
    params: z.object(Place),
    query: FromHere,
    body: z.strictObject({ contact: z.string().max(MOST_CONTACT * 4), message: Letters, key: Key, talk: Id.nullable().default(null), riddle: Solved.optional() }),
    maxBody: 65_536,
    answer: z.discriminatedUnion('kind', [z.object({ kind: z.literal('handed_over'), /** For whoever may hurt themselves: where help is, also before a person answers. */ say: z.string().optional() }), z.object({ kind: z.literal('riddle'), riddle: Riddle })]),
    errors: [...ERRORS, 'conflict', 'unavailable'],
    async handle(ctx) {
      assertHere(ctx)
      const { contact, message, key, talk, riddle } = ctx.body
      const said = await ctx.runtime.publicAgents.visits.handOver(visitOf(ctx), { contact, message, key, conversation: talk, ...(riddle && { riddle }) })
      if (said.kind === 'refused') throw notTaken(said)
      return said
    },
  }),
  route({
    id: 'visitors.forget',
    method: 'DELETE',
    path: `${HERE}/visitor`,
    who: ANYONE,
    summary: 'Deletes everything that this visitor has said and proven. What was given to a person of the company stays with them.',
    params: z.object(Place),
    query: FromAnywhere,
    answer: z.object({ /** So many talks have to stay for a legal case. */ kept: z.int() }),
    errors: [...ERRORS],
    async handle(ctx) {
      assertHere(ctx)
      const visit = visitOf(ctx)
      // also a talk that they may no longer read because of its class (GRD-3)
      const gone = await asRuntime(() => ctx.runtime.publicAgents.visits.forget(visit))
      if (!gone) throw nothingOpen()
      return gone
    },
  }),
]
