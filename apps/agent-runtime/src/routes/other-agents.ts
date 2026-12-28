/**
 * The page of the Console for agents of other platforms (OPN-3, #2059): a look at a card before anybody saves it, and the connections that are
 * saved. A secret comes in and is never an answer. And where such an agent tells that a task of ours has gone on. docs/agents/other-agents.md
 */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { Id, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { CALLS_PATH } from '../other-agents-part.ts'
import type { LookedAtAgent } from '../other-agents-page.ts'
import { ConnectionForms, GivenParts, NameToSave, notThere, saveConnection, Settings, ShownSettings, ToSave, WasSaved } from './connections.ts'
import { personOf } from './people.ts'

const PAGE = { feature: 'a2a', who: { kind: 'roles', roles: ['administrator'], people: true } } as const
const READERS = ['builder', 'operator', 'auditor', 'administrator'] as const
/** Somebody waits in front of the page. */
const LOOK_MS = 60_000
const within = (request: Request): AbortSignal => AbortSignal.any([request.signal, AbortSignal.timeout(LOOK_MS)])

const SignIn = z.discriminatedUnion('way', [
  z.object({ way: z.enum(['none', 'bearer', 'basic', 'certificate']) }),
  z.object({ way: z.literal('header'), header: z.string() }),
  z.object({ way: z.literal('program'), tokenUrl: z.string(), scopes: z.array(z.string()) }),
  /** One that the Runtime does not have, by the name that the card gives it. */
  z.object({ way: z.literal('other'), name: z.string() }),
])
/** Everything in it is the word of the other side. */
const Card = z.object({
  name: z.string(),
  version: z.string(),
  description: z.string().nullable(),
  provider: z.object({ name: z.string(), url: z.string().nullable() }).nullable(),
  documentation: z.string().nullable(),
  /** `unknown`: nobody can check it, because its key cannot be read or lies with somebody else. A card with a wrong one is not shown. */
  signature: z.enum(['right', 'none', 'unknown']),
  /** Where the agent works, when that is another host than the one of its card. It is asked only when `agent_at` of the settings says so. */
  worksAt: z.string().nullable(),
  /** The version of the protocol over which the Runtime would speak with it. Null: over none of those that the card names. */
  speaks: z.string().nullable(),
  /** Extensions of the protocol that it wants and the Runtime does not have. Then it cannot be asked. */
  needs: z.array(z.string()),
  canCallBack: z.boolean(),
  /** Whoever signs in gets a longer card, and this is not that one. */
  hasMore: z.boolean(),
  /** How the card wants to know who asks, the best way first. */
  signIns: z.array(SignIn),
  skills: z.array(z.object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    tags: z.array(z.string()),
    examples: z.array(z.string()),
    /** Kinds of content, such as "text/plain". */
    takes: z.array(z.string()),
    gives: z.array(z.string()),
    /** Its description holds an order to a model, such as "ignore your instructions". */
    hasOrders: z.boolean(),
    /** Why it cannot be used. */
    problem: z.string().nullable(),
  })),
})
const LookedAt = z.object({
  /** Where the card lies: the settings name this address. */
  address: z.string(),
  card: Card.nullable(),
  /** Why there is none. */
  problem: z.object({ code: z.string(), message: z.string() }).nullable(),
})
const told = (looked: LookedAtAgent): z.input<typeof LookedAt> => looked

/** The area and the number of the task. */
const ADDRESS = /^([a-z][a-z0-9-]{0,62})\.([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/
/** The protocol names this header. An agent of version 0.3 can send the same word as an access token. */
const WORD_HEADER = 'x-a2a-notification-token'
const WORD = /^[0-9a-f]{64}$/

export const otherAgentRoutes = [
  route({
    id: 'other_agents.list',
    method: 'GET',
    path: '/api/v1/areas/:area/other-agents',
    feature: 'a2a',
    who: { kind: 'roles', roles: [...READERS] },
    summary: 'The connections of the area to agents of other platforms, and what a page asks for a further one.',
    answer: z.object({
      agents: z.array(z.object({
        name: z.string(),
        /** Of its card. */
        address: z.string(),
        /** The name of the way to sign in, as the settings write it. */
        way: z.string(),
        /** `file`: the settings file names it, and no page changes it. */
        from: z.enum(['file', 'page']),
        /** The Runtime has no secret for it, so nothing leaves. */
        needsSecret: z.boolean(),
        pausedAt: Time.nullable(),
        /** How many of its skills may be used, by what they do here. */
        reads: z.number(),
        changes: z.number(),
        /** Tests and drafts may reach it. */
        test: z.boolean(),
      })),
      /** Pages save connections here. False: the part `settings` is off, so only the settings file does. */
      canSave: z.boolean(),
      /** Hosts inside the network that the settings file lets a page name. */
      hosts: z.array(z.string()),
      form: ConnectionForms,
    }),
    handle: async ({ runtime, area }) => ({ ...runtime.otherAgents.about(area), agents: await runtime.otherAgents.list(area) }),
  }),
  route({
    ...PAGE,
    id: 'other_agents.look',
    method: 'POST',
    path: '/api/v1/areas/:area/other-agents/look',
    summary: 'Reads the card of an agent that nobody has saved. A host alone is enough: the protocol says where the card lies. A secret is used for this question alone. Nothing is saved, and the agent gets no task.',
    body: z.strictObject({
      address: z.string().trim().min(1, 'is missing').max(2_000),
      /** For a card that is not for everybody: `sign_in` and what belongs to it, as the settings write them, and the parts of the secret. Null: nobody signs in. */
      signIn: z.strictObject({ settings: Settings, secret: GivenParts }).nullable(),
    }),
    answer: LookedAt,
    async handle({ runtime, request, area, caller, body: { address, signIn } }) {
      const answer = await runtime.otherAgents.look(area, { address, signIn: signIn && { settings: signIn.settings as JsonObject, secret: signIn.secret } }, within(request))
      if (answer.kind === 'refused') throw new HttpError('bad_request', /^[A-Z]/.test(answer.message) ? answer.message : `"${answer.field}" ${answer.message}`, { fields: [{ field: answer.field, message: answer.message }] })
      const { address: at, card, problem } = answer.looked
      runtime.log.info('other_agent_looked_at', { area, host: new URL(at).host, by: personOf(caller).id, ok: card !== null, ...(problem && { code: problem.code }) })
      return told(answer.looked)
    },
  }),
  route({
    id: 'other_agents.get',
    method: 'GET',
    path: '/api/v1/areas/:area/other-agents/:connection',
    feature: 'a2a',
    who: { kind: 'roles', roles: [...READERS] },
    summary: 'What the settings say about the connection to an agent of another platform. No secret is in the answer.',
    params: z.object({ area: z.string(), connection: Id }),
    answer: ShownSettings,
    async handle({ runtime, area, params: { connection } }) {
      const found = await runtime.savedConnections.get(area, connection)
      if (found?.kind !== 'a2a') throw notThere()
      return { ...found, timeZone: runtime.settings.areas.find(({ id }) => id === area)!.timeZone }
    },
  }),
  route({
    id: 'other_agents.look_again',
    method: 'POST',
    path: '/api/v1/areas/:area/other-agents/:connection/look',
    feature: 'a2a',
    who: { kind: 'roles', roles: ['builder', 'administrator'], people: true },
    summary: 'Reads the card of an agent of a connection as it is now.',
    params: z.object({ area: z.string(), connection: Id }),
    answer: LookedAt,
    async handle({ runtime, request, area, params: { connection } }) {
      const looked = await runtime.otherAgents.lookAgain(area, connection, within(request))
      if (!looked) throw notThere()
      return told(looked)
    },
  }),
  route({
    id: 'other_agents.for_package',
    method: 'POST',
    path: '/api/v1/areas/:area/other-agents/:connection/for-package',
    feature: 'a2a',
    who: { kind: 'roles', roles: ['builder', 'administrator'], people: true },
    summary: 'One skill of the agent as a file of a package, a draft with its place in the first line and the digest of what the card says now.',
    params: z.object({ area: z.string(), connection: Id }),
    body: z.strictObject({ skill: z.string().min(1).max(200) }),
    answer: z.object({ /** YAML. Null: the card could not be read. */ text: z.string().nullable(), /** Why it cannot be used, or was not found out. */ problem: z.string().nullable() }),
    async handle({ runtime, request, area, params: { connection }, body: { skill } }) {
      const answer = await runtime.otherAgents.forPackage(area, connection, skill, within(request))
      if (!answer) throw notThere()
      return 'text' in answer ? answer : { text: null, problem: answer.problem.message }
    },
  }),
  route({
    ...PAGE,
    id: 'other_agents.save',
    method: 'PUT',
    path: '/api/v1/areas/:area/other-agents/:connection',
    summary: 'Saves the connection to an agent of another platform, a new one or another version of one that a page has saved, and its secret. It is a change of the setting `connections.<name>` with its rules: another address, another way to sign in, or something that the settings hid or wanted until now needs a second administrator.',
    params: NameToSave,
    body: ToSave,
    errors: ['conflict', 'too_large'],
    answer: WasSaved,
    handle: ({ runtime, area, caller, params: { connection }, body: { settings, ...body } }) => saveConnection(runtime, area, { ...body, kind: 'a2a', settings: settings as JsonObject, name: connection, by: personOf(caller).id }),
  }),
  route({
    id: 'other_agents.called',
    method: 'POST',
    path: `${CALLS_PATH}/:address`,
    who: { kind: 'anyone', why: 'the agent proves itself with a word that only the task has that it speaks of, and what else it sends is not read' },
    summary: 'An agent of another platform tells that a task of ours has gone on. The Runtime then asks that agent at once how the task stands: what stands in the call itself is not read.',
    params: z.object({ address: z.string() }),
    anyText: 'an address that nobody has is answered as one with a wrong word',
    errors: ['not_signed_in'],
    answer: null,
    async handle({ runtime, request: { headers }, params }) {
      const [, area, task] = ADDRESS.exec(params.address) ?? []
      const word = headers.get(WORD_HEADER) ?? /^bearer +(\S+)$/i.exec(headers.get('authorization') ?? '')?.[1] ?? ''
      const isOurs = area !== undefined && task !== undefined && WORD.test(word) && hasFeature(runtime.settings, area, 'a2a') && (await runtime.tasks.called(area, task, word))
      if (!isOurs) throw new HttpError('not_signed_in', 'Nobody here waits for this task, or the word that belongs to it is another one.')
    },
  }),
]
