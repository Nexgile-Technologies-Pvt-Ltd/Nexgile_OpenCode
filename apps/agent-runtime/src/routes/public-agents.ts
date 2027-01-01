/**
 * What an administrator does with agents for people without an account (#2177): open one with a reason, say where it stands and what it may cost in a
 * day, close it at once, and see how it goes. docs/agents/public-agents.md is the page. What a visitor can do stands in `visitors.ts`.
 */
import { MOST_TERMS, type PublicChange, type PublicToSee, USUAL_TERMS, type WrongTerm } from '@nexgile/agent-runtime/public-agents'
import { PUBLIC_COUNTS, UNANSWERED_WHY } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { Id, reason, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const FEATURE = { feature: 'public_agents' } as const
const ADMINISTRATOR = { kind: 'roles', roles: ['administrator'], people: true } as const
const SEES = { kind: 'roles', roles: ['administrator', 'operator', 'auditor'] } as const
const AREA = '/api/v1/areas/:area/public-agents'
const AgentPath = z.object({ area: z.string(), agent: Id })
const Why = reason('says why: it stands in the record of the area')

const Terms = {
  /** In its address: `help`. */
  name: z.string().trim().max(64),
  /** A page with a link. */
  byLink: z.boolean(),
  /** A window on the websites below. */
  byWindow: z.boolean(),
  /** Over A2A, without a key. */
  byA2a: z.boolean(),
  /** `https://shop.example`, or `https://*.shop.example` for all below it. */
  sites: z.array(z.string().max(300)).max(MOST_TERMS.sites),
  /** Messages of one visitor in a day. */
  perVisitor: z.int().min(1).max(MOST_TERMS.perVisitor),
  /** Messages of one network in a day: a household, or a company. */
  perNetwork: z.int().min(1).max(MOST_TERMS.perNetwork),
  /** Messages of all together in a day. Null: only the budget holds them. */
  forAll: z.int().min(1).max(MOST_TERMS.forAll).nullable(),
  /** US dollars in a day, `10.00`. */
  dayUsd: z.string().regex(/^\d{1,6}(?:\.\d{1,6})?$/, 'is not an amount such as 10.00').refine((text) => Number(text) > 0 && Number(text) <= MOST_TERMS.dayUsd, 'is not between 0.01 and 100000'),
  /** So many days a talk is kept after its last message, unless the package or the area say less. */
  keepDays: z.int().min(1).max(MOST_TERMS.keepDays),
}
const Release = z.object({
  package: z.string(),
  packageTitle: z.string(),
  version: z.string(),
  agent: z.string(),
  title: z.string(),
  /** What stands on top of the window. */
  name: z.string(),
  languages: z.array(z.string()),
  tools: z.array(z.object({ use: z.string(), title: z.string(), /** How a visitor proves who they are before they see something of it. Null: everybody sees it. */ proof: z.enum(['email', 'number']).nullable() })),
  /** The workflow that begins for whoever wants a person. */
  handOver: z.object({ workflow: z.string(), title: z.string() }).nullable(),
  maxTurns: z.int(),
  keepDays: z.int(),
})
const Count = z.object({ count: z.int(), /** By how many visitors or networks, or from how many websites. */ who: z.int() })
const Agent = z.object({
  id: Id,
  package: z.string(),
  agent: z.string(),
  state: z.enum(['open', 'closed']),
  ...Terms,
  /** For the next change: it is another one after each. */
  version: z.int(),
  /** Of the last change. */
  reason: z.string(),
  openedBy: ChangedBy,
  openedAt: Time,
  changedBy: ChangedBy,
  changedAt: Time,
  /** What the active release says. Null: none has this agent for people without an account. */
  release: Release.nullable(),
  /** Why nobody can talk with it, or not as it is meant. */
  troubles: z.array(z.enum(['gone', 'not_public', 'release_revoked', 'stopped', 'no_mail', 'no_harm_check', 'few_at_once', 'plain_http', 'proxy_unsaid', 'no_a2a'])),
  /** So many answers can be written at the same time, by the budget of a day. */
  atOnce: z.int().nullable(),
  /** So many days a talk is really kept. */
  kept: z.int(),
  /** Of this day, in the time zone of the area. */
  today: z.object({ talks: z.int(), /** Talks with a question that had no answer, or none that helped. */ unanswered: z.int(), usd: z.string(), counts: z.partialRecord(z.enum(PUBLIC_COUNTS), Count) }),
  refusedSites: z.array(z.object({ site: z.string(), times: z.int() })),
})
const agentOf = (one: PublicToSee, names: ReadonlyMap<string, string>): z.input<typeof Agent> => ({ ...one, openedBy: { id: one.openedBy, name: names.get(one.openedBy) ?? null }, changedBy: { id: one.changedBy, name: names.get(one.changedBy) ?? null } })

const WORDS: Record<`${WrongTerm['field']}.${WrongTerm['code']}` & string, string> | Record<string, string> = {
  'name.missing': 'say how it is called in its address',
  'name.wrong': 'small letters, digits and "-", at most 64',
  'name.taken': 'another opened agent of this area has this name',
  'doors.missing': 'say where people find it: a page, a window or A2A',
  'sites.missing': 'say which website may show the window',
  'sites.wrong': 'is not a website such as https://shop.example',
  'sites.too_many': `no more than ${MOST_TERMS.sites} websites`,
  'reason.missing': 'says why: it stands in the record of the area',
}
function done(change: PublicChange): { id: string } {
  switch (change.kind) {
    case 'done':
      return { id: change.id }
    case 'wrong': {
      const fields = change.terms.map(({ field, code, what }) => ({ field, code, message: `${what === undefined ? '' : `${JSON.stringify(what)} `}${WORDS[`${field}.${code}`]}` }))
      throw new HttpError(fields.some(({ code }) => code === 'taken') ? 'conflict' : 'bad_request', `The request is wrong: ${fields.map(({ field, message }) => `${field}: ${message}`).join('; ')}`, { fields, reason: 'terms_wrong' })
    }
    case 'there_already':
      throw new HttpError('conflict', 'This agent is in the list already. Open it again there.', { reason: change.kind })
    case 'changed':
      throw new HttpError('conflict', 'Somebody has changed this in the meantime. Load it again, and then change it.', { reason: change.kind })
    case 'no_such_agent':
      throw new HttpError('conflict', 'No active release has this agent for people without an account.', { reason: change.kind })
    default:
      throw new HttpError('not_found', 'There is no such agent here.')
  }
}
const Written = z.object({ id: Id })
const EXAMPLE = { name: 'help', byLink: true, byWindow: true, byA2a: false, sites: ['https://shop.example'], perVisitor: 30, perNetwork: 200, forAll: null, dayUsd: '10.00', keepDays: 30, reason: 'The shop asks for it from Monday on.' }

export const publicAgentRoutes = [
  route({
    id: 'public_agents.list',
    method: 'GET',
    path: AREA,
    who: SEES,
    ...FEATURE,
    summary: 'The agents that people without an account talk with or did once, how this day goes for each, and those that an administrator can open: a release says that they are made for it.',
    answer: z.object({
      agents: z.array(Agent),
      /** Not opened yet. */
      choices: z.array(Release),
      /** The address below which they stand: `<address>/talk/<area>/<name>`. */
      address: z.string(),
      /** Programs of others can come over A2A: the part `a2a` of this area is on. */
      hasA2a: z.boolean(),
      usual: z.object({ perVisitor: z.int(), perNetwork: z.int(), dayUsd: z.string(), keepDays: z.int() }),
    }),
    async handle({ runtime, area }) {
      const { desk } = runtime.publicAgents
      const [agents, choices] = await Promise.all([desk.list(area), desk.choices(area)])
      const { origin, path } = runtime.settings.address
      const { perVisitor, perNetwork, dayUsd, keepDays } = USUAL_TERMS
      const names = await namesIn(runtime, area, agents.flatMap(({ openedBy, changedBy }) => [openedBy, changedBy]))
      return { agents: agents.map((one) => agentOf(one, names)), choices, address: `${origin}${path}`, hasA2a: hasFeature(runtime.settings, area, 'a2a'), usual: { perVisitor, perNetwork, dayUsd, keepDays } }
    },
  }),
  route({
    id: 'public_agents.open',
    method: 'POST',
    path: AREA,
    who: ADMINISTRATOR,
    ...FEATURE,
    summary: 'Lets people without an account talk with an agent whose release says that it is made for them. Who did it and why stands in the record of the area.',
    body: z.strictObject({ package: Id, agent: Id, ...Terms, reason: Why }),
    answer: Written,
    status: 201,
    example: { body: { package: 'shop', agent: 'help', ...EXAMPLE }, answer: { id: '01991c1e' } },
    errors: ['conflict'],
    async handle({ runtime, area, caller, body: { package: name, agent, reason: why, ...terms } }) {
      const opened = done(await runtime.publicAgents.desk.open(area, { package: name, agent }, terms, { actor: personOf(caller), reason: why }))
      runtime.namesGone.soon(area)
      return opened
    },
  }),
  route({
    id: 'public_agents.change',
    method: 'PUT',
    path: `${AREA}/:agent`,
    who: ADMINISTRATOR,
    ...FEATURE,
    summary: 'Says anew where an agent stands and how much it may do. With "open", one that was closed is open again.',
    params: AgentPath,
    body: z.strictObject({ ...Terms, open: z.boolean().default(false), /** What the person has before them. */ version: z.int().min(1), reason: Why }),
    answer: Written,
    example: { body: { ...EXAMPLE, version: 3 }, answer: { id: '01991c1e' } },
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { agent }, body: { reason: why, open, ...terms } }) {
      const changed = done(await runtime.publicAgents.desk.change(area, agent, { ...terms, opens: open }, { actor: personOf(caller), reason: why }))
      runtime.namesGone.soon(area)
      return changed
    },
  }),
  route({
    id: 'public_agents.close',
    method: 'POST',
    path: `${AREA}/:agent/close`,
    who: ADMINISTRATOR,
    ...FEATURE,
    summary: 'Closes an agent at once: nobody without an account begins a talk or gets an answer any more, and answers on their way end. Twice is once.',
    params: AgentPath,
    body: z.strictObject({ reason: z.string().trim().max(2000).default('') }),
    answer: Written,
    async handle({ runtime, area, caller, params: { agent }, body }) {
      const closed = done(await runtime.publicAgents.desk.close(area, agent, { actor: personOf(caller), reason: body.reason }))
      runtime.namesGone.soon(area)
      return closed
    },
  }),
  route({
    id: 'public_agents.unanswered',
    method: 'GET',
    path: `${AREA}/:agent/unanswered`,
    who: SEES,
    ...FEATURE,
    summary: 'Questions of visitors that had no answer, or none that helped, the newest first: which talk and which message, and why it counts as one.',
    params: AgentPath,
    query: z.strictObject({ /** `next` of the page before. */ after: z.string().max(300).optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }),
    answer: z.object({ questions: z.array(z.object({ conversation: Id, turn: z.int(), why: z.enum(UNANSWERED_WHY), at: Time })), next: z.string().nullable() }),
    async handle({ runtime, area, params: { agent }, query: { after, limit } }) {
      const found = await runtime.publicAgents.desk.unanswered(area, agent, { limit: limit + 1, ...(after !== undefined && { after: placeIn(after) }) })
      if (!found) throw new HttpError('not_found', 'There is no such agent here.')
      const questions = found.slice(0, limit)
      const last = questions.at(-1)
      return { questions, next: found.length > limit && last ? `${last.at.toISOString()}~${last.conversation}~${last.turn}` : null }
    },
  }),
]

function placeIn(after: string): { at: Date; conversation: string; turn: number } {
  const [time = '', conversation = '', turn = '', ...more] = after.split('~')
  const at = new Date(time)
  if (more.length > 0 || Number.isNaN(at.getTime()) || conversation === '' || !/^\d{1,6}$/.test(turn)) throw new HttpError('bad_request', 'The query of the request is wrong: after: is not a place that this address has given', { fields: [{ field: 'after', message: 'is not a place that this address has given' }] })
  return { at, conversation, turn: Number(turn) }
}
