/**
 * The page "Add an MCP server" (CNX-11, #2019): the list of well-known servers, a look at one before anybody saves it, and the connection that is
 * saved then. A secret comes in and is never an answer. docs/agents/mcp.md is the page.
 */
import { HeaderNameSchema } from '@nexgile/agent-spec/schema'
import { TOOL_EFFECTS } from '@nexgile/agent-spec/mcp'
import { SECRET_NAME } from '@nexgile/agent-runtime/secrets'
import { SERVER_GROUPS } from '@nexgile/agent-connectors/servers'
import { z } from 'zod'
import { CONNECTION_NAME } from '../connectors-part.ts'
import { hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { Id, reason, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Looked } from '../mcp-servers.ts'
import { settingRefusal } from './area-settings.ts'
import { personOf } from './people.ts'

const WAYS = ['none', 'key', 'header', 'program', 'person'] as const
const Address = z.string().trim().min(1, 'is missing').max(2_000)
const Secret = z.string().min(1, 'is empty').max(200_000)
const Client = z.strictObject({ id: z.string().trim().min(1, 'is missing').max(2_000), secret: Secret.nullable() })
const OfService = { /** The service that the person has seen. Null: whichever the server names. */ issuer: z.string().max(2_000).nullable(), /** A client that somebody has made at the service. Null: the Runtime makes itself known. */ client: Client.nullable() }
const SignIn = z.discriminatedUnion('way', [
  z.strictObject({ way: z.literal('none') }),
  z.strictObject({ way: z.literal('key'), secret: Secret.nullable() }),
  z.strictObject({ way: z.literal('header'), header: HeaderNameSchema, secret: Secret.nullable() }),
  z.strictObject({ way: z.literal('program'), ...OfService }),
  z.strictObject({ way: z.literal('person'), ...OfService }),
])

const KnownBy = z.enum(['document', 'registration', 'by_hand']).nullable()
const Problem = z.object({ code: z.string(), message: z.string() })
const LookedAt = z.object({
  /** How it was asked, or how it would be when nothing stops it. */
  way: z.enum(WAYS),
  /** Who signs in to it. Null: nobody has to, or nobody could say it. */
  service: z.object({
    issuer: z.string(),
    host: z.string(),
    /** How the service knows this Runtime when the program itself signs in: by the document at its address, by a client that it makes there when the connection is saved, or by one that somebody makes there. Null: it does not let programs in. */
    program: KnownBy,
    /** The same when each person signs in. */
    person: KnownBy,
    /** The rights that the server wants for the beginning. */
    scopes: z.array(z.string()),
  }).nullable(),
  /** Why nobody could say who signs in to it. */
  noService: z.string().nullable(),
  /** The Runtime has signed in, and so long its token holds. It renews it by itself. */
  tokenHoldsS: z.number().nullable(),
  /** Null: nobody has looked, because the sign-in is not possible before the connection is saved, or because of `problem`. */
  offer: z.object({
    name: z.string().nullable(),
    version: z.string().nullable(),
    /** The version of the protocol. */
    protocol: z.string(),
    instructions: z.string().nullable(),
    tools: z.array(z.object({
      name: z.string(),
      title: z.string().nullable(),
      description: z.string().nullable(),
      /** What the tool does, as far as its server and its form say it. `wide`: it takes a program or a query, so nobody can say it. */
      effect: z.enum(TOOL_EFFECTS),
      /** Its description holds an order to a model, such as "ignore your instructions". */
      hasOrders: z.boolean(),
      /** Why it cannot be used. */
      problem: z.string().nullable(),
    })),
    texts: z.array(z.object({
      /** With braces around the values that stand in it: `invoices://{id}`. */
      address: z.string(),
      name: z.string(),
      description: z.string().nullable(),
      fields: z.array(z.string()),
      mediaType: z.string().nullable(),
      /** In bytes. */
      size: z.number().nullable(),
      problem: z.string().nullable(),
    })),
    prompts: z.array(z.object({ name: z.string(), title: z.string().nullable(), description: z.string().nullable(), values: z.array(z.string()) })),
  }).nullable(),
  problem: Problem.nullable(),
})

const Names = (longest: number) => z.array(z.string().min(1).max(longest)).max(2_000)
const Allow = z.object({ tools: z.array(z.string()), texts: z.array(z.string()), prompts: z.array(z.string()) })

const params = z.object({ area: z.string(), connection: Id })
const CHANGES = { feature: 'mcp', who: { kind: 'roles', roles: ['administrator'], people: true } } as const
/** Somebody waits in front of the page. */
const LOOK_MS = 60_000
const within = (request: Request): AbortSignal => AbortSignal.any([request.signal, AbortSignal.timeout(LOOK_MS)])
const wrongField = ({ field, message }: { field: string; message: string }): HttpError => new HttpError('bad_request', `"${field}" ${message}`, { fields: [{ field, message }] })
/** What the setting calls a field, by the name that it has in the request. */
const FIELDS: ReadonlyArray<[string, string]> = [['value.settings.pass_on', 'passOn'], ['value.settings.url', 'address'], ['value.settings.sign_in', 'signIn'], ['value.settings.allow', 'allow'], ['value.test', 'test']]
const asOnThePage = ({ code, message, more }: HttpError): HttpError =>
  new HttpError(code, message, {
    ...more,
    ...(more.fields && { fields: more.fields.map((one) => {
      const known = FIELDS.find(([name]) => one.field === name || one.field.startsWith(`${name}.`))
      return known ? { ...one, field: known[1] + one.field.slice(known[0].length) } : one
    }) }),
  })
const noConnection = (): HttpError => new HttpError('not_found', 'The area has no such connection to an MCP server.')
const told = (looked: Looked): z.input<typeof LookedAt> => looked

export const mcpServerRoutes = [
  route({
    id: 'mcp_servers.list',
    method: 'GET',
    path: '/api/v1/areas/:area/mcp-servers',
    feature: 'mcp',
    who: { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
    summary: 'The connections of the area to MCP servers, and the well-known servers that it can add.',
    answer: z.object({
      connections: z.array(z.object({
        name: z.string(),
        address: z.string(),
        /** The id of the server in `servers`. Null: it is none of the list. */
        server: z.string().nullable(),
        way: z.enum(WAYS),
        /** The name of the header, with `way: header`. */
        header: z.string().nullable(),
        /** `file`: the settings file names it, and no page changes it. */
        from: z.enum(['file', 'page']),
        /** The Runtime has no secret for it, so nothing leaves. */
        needsSecret: z.boolean(),
        /** The secret of the area with which it is signed in to. Null: one of its own, or none. */
        named: z.string().nullable(),
        /** The Runtime keeps a secret of its own for it. */
        hasOwn: z.boolean(),
        pausedAt: Time.nullable(),
        /** What an administrator has opened. Null: whatever a package names and its owner has approved. */
        allow: Allow.nullable(),
        passOn: z.array(z.string()),
        /** Tests and drafts may reach it. */
        test: z.boolean(),
        /** The number of its newest change, which the next one names. Null: there was none. */
        change: z.number().nullable(),
      })),
      servers: z.array(z.object({
        id: z.string(),
        name: z.string(),
        group: z.enum(SERVER_GROUPS),
        address: z.string(),
        /** How it usually signs in, the best way first. */
        signIn: z.array(z.enum(WAYS)),
        about: z.object({ en: z.string(), de: z.string() }),
        /** The page of its vendor about it. */
        docs: z.string(),
      })),
      /** An address that is not on the list may be added too. */
      others: z.boolean(),
      /** Hosts inside the network that the settings file lets a page name. */
      hosts: z.array(z.string()),
      /** Pages save connections here. False: the part `settings` is off, so only the settings file does. */
      canSave: z.boolean(),
      /** What somebody types at a service where they make a client for this Runtime: where it sends the browser back to, and what the Runtime says about itself. */
      redirectUri: z.string(),
      document: z.string(),
    }),
    async handle({ runtime, area }) {
      const { servers, ...rest } = runtime.mcpServers.about(area)
      const rows = (await runtime.keptSecrets.list(area)).connections
      return { ...rest, servers: servers.map(({ id, name, group, address, signIn, about, docs }) => ({ id, name, group, address, signIn: [...signIn], about, docs })), connections: await runtime.mcpServers.list(area, rows) }
    },
  }),
  route({
    ...CHANGES,
    id: 'mcp_servers.look',
    method: 'POST',
    path: '/api/v1/areas/:area/mcp-servers/look',
    summary: 'Asks an MCP server that nobody has saved what it offers and how it wants a sign-in. Without `signIn`, the Runtime finds that out by itself. A secret is used for this question alone. Nothing is saved, and nothing is called there.',
    body: z.strictObject({ address: Address, signIn: SignIn.nullable() }),
    answer: LookedAt,
    async handle({ runtime, request, area, caller, body }) {
      const answer = await runtime.mcpServers.look(area, body, within(request))
      if (answer.kind === 'refused') throw wrongField(answer)
      const { way, offer, problem } = answer.looked
      runtime.log.info('mcp_server_looked_at', { area, host: new URL(body.address).host, by: personOf(caller).id, way, ok: offer !== null, ...(problem && { code: problem.code }) })
      return told(answer.looked)
    },
  }),
  route({
    id: 'mcp_servers.look_again',
    feature: 'mcp',
    who: { kind: 'roles', roles: ['builder', 'administrator'], people: true },
    method: 'POST',
    path: '/api/v1/areas/:area/mcp-servers/:connection/look',
    summary: 'Asks the server of a connection what it offers now. On a server where each person signs in, that is what the account of the caller sees.',
    params,
    answer: LookedAt,
    async handle({ runtime, request, area, caller, params: { connection } }) {
      const looked = await runtime.mcpServers.lookAgain(area, connection, personOf(caller).id, within(request))
      if (!looked) throw noConnection()
      return told(looked)
    },
  }),
  route({
    id: 'mcp_servers.for_package',
    method: 'POST',
    path: '/api/v1/areas/:area/mcp-servers/:connection/for-package',
    feature: 'mcp',
    who: { kind: 'roles', roles: ['builder', 'administrator'], people: true },
    summary: 'One tool, text or prompt of the server as a file of a package, a draft with its place in the first line and the digest of what the server says now. For a prompt, `fixed` has the values that are always the same.',
    params,
    body: z.union([z.strictObject({ tool: z.string().min(1).max(200) }), z.strictObject({ text: z.string().min(1).max(1_000) }), z.strictObject({ prompt: z.string().min(1).max(200), fixed: z.record(z.string().max(200), z.string().max(10_000)).default({}) })]),
    answer: z.object({ /** YAML. Null: the server could not be asked. */ text: z.string().nullable(), /** Why it cannot be used, or was not found out. */ problem: z.string().nullable() }),
    async handle({ runtime, request, area, caller, params: { connection }, body }) {
      const answer = await runtime.mcpServers.forPackage(area, connection, personOf(caller).id, body, within(request))
      if (!answer) throw noConnection()
      return 'text' in answer ? answer : { text: null, problem: answer.problem.message }
    },
  }),
  route({
    ...CHANGES,
    id: 'mcp_servers.save',
    method: 'PUT',
    path: '/api/v1/areas/:area/mcp-servers/:connection',
    summary: 'Saves a connection to an MCP server, a new one or another version of one that a page has saved. It is a change of the setting `connections.<name>` with its rules: another address or another sign-in of an existing one needs a second administrator. What is not in `allow` is refused to every agent.',
    params: z.object({ area: z.string(), connection: z.string().regex(CONNECTION_NAME, 'is not the name of a connection: small letters, digits and "-", at most 63, beginning with a letter') }),
    body: z.strictObject({
      address: Address,
      /** Null: as it is now. */
      signIn: SignIn.nullable(),
      /** The secret of the area (`secrets.list`) with which it is signed in to in place of one of its own. Null: its own again. Left out: as it is, unless `signIn` brings one. */
      named: z.string().regex(SECRET_NAME, 'is not the name of a secret: small letters, digits and "-", at most 63').nullable().optional(),
      /** Headers from the start of a run that go along with each call. */
      passOn: z.array(z.string().min(1).max(200)).max(20),
      allow: z.strictObject({ tools: Names(200), texts: Names(1_000), prompts: Names(200) }),
      /** Tests of packages and drafts may reach it. */
      test: z.boolean(),
      /** The number of its newest change. Null: there is no connection with this name. */
      replaces: z.int().min(1).max(2_147_483_647).nullable(),
      reason: reason('says nothing: write why, for the record'),
    }),
    errors: ['conflict', 'too_large'],
    answer: z.object({
      /** `waits`: another administrator has to agree first. */
      state: z.enum(['changed', 'waits']),
      number: z.number().nullable(),
      proposal: Id.nullable(),
      /** `missing`: the Runtime needs one and has none. After a change that waited, it is given when somebody has agreed. */
      secret: z.enum(['kept', 'missing', 'none']),
    }),
    async handle({ runtime, area, caller, params: { connection: name }, body }) {
      if (!hasFeature(runtime.settings, area, 'settings')) throw new HttpError('conflict', 'In this area only the settings file of the installation names connections: the part "settings" is off.', { reason: 'only_in_file' })
      const answer = await runtime.mcpServers.save(area, { ...body, name, by: personOf(caller).id })
      if (answer.kind === 'other_service') throw new HttpError('conflict', answer.message, { reason: answer.kind })
      if (answer.kind === 'no_sign_in') throw new HttpError('conflict', answer.message, { reason: answer.kind })
      if (answer.kind === 'refused') throw 'code' in answer ? asOnThePage(settingRefusal(answer)) : wrongField(answer)
      const { number, proposal, secret } = answer.saved
      return { state: proposal === null ? 'changed' as const : 'waits' as const, number, proposal, secret }
    },
  }),
]
