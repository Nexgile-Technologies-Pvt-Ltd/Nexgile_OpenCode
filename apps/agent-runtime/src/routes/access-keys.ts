/** Access keys: how a program calls this API. A key is shown once and kept as a hash, has one role in one area, and ends. */
import { randomBytes } from 'node:crypto'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { addAccessKey, freeEndedClients, getConnection, hashOfClient, isKeyThere, type KeyRole, listAccessKeys, PROGRAM_MAY, type ProgramGrant, revokeAccessKey, ROLES, sha256 } from '@nexgile/agent-runtime/store'
import { GUARD_ID, GUARD_LIMITS } from '@nexgile/agent-runtime/guard'
import { z } from 'zod'
import { choicesForKeys } from '../agents/for-keys.ts'
import { hasFeature } from '../features.ts'
import { keyStartOf, type PersonCaller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Cursor, cursorOf, Id, Name, Search, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { checkGrant, letAsk } from '../ready-code/grant.ts'
import { personOf } from './people.ts'

const PAGE = 500
/** An approval is the decision of a person, so no program has this role. */
const KEY_ROLES = [...ROLES.filter((role) => role !== 'approver'), 'worker', 'agent', 'caller', 'costs', 'memory', 'guard', 'program'] satisfies KeyRole[]

/** What the key of an action worker may offer. Its functions get the secrets that the settings give them, so somebody has to name them. */
const Worker = z.object({ connection: z.string().min(1).max(63), functions: z.array(z.string().min(1).max(200).regex(/^\P{Cc}*$/u, 'has signs in it that nobody can see')).min(1).max(200) })

/** The agent of another kit that a key is for: an agent of a package, and the workflow whose cases it works on. Their ids as the package has them. */
const PartId = z.string().regex(/^[a-z][a-z0-9-]{0,62}$/, 'is not an id of a package')
const Agent = z.object({ package: PartId, agent: PartId, workflow: PartId })

/** What the key of a program may do with what agents remember: about which kinds of owners it reads, and about which it writes. */
const Kinds = z.array(z.string().min(1).max(60)).max(100).transform((kinds) => [...new Set(kinds)])
const Memory = z.object({ read: Kinds, write: Kinds })

/** What a program may ask with that only asks for checks (GRD-6): the policies by name, or null for each one of the area, also those of later. And how often in a minute. */
const Guard = z.object({ policies: z.array(z.string().regex(GUARD_ID, 'is not the name of a policy such as "shop"')).min(1).max(GUARD_LIMITS.policies).nullable(), perMinute: z.int().min(1).max(GUARD_LIMITS.requestsPerMinute).nullable() })

/** What the key of one example may do (TLK-3): these things with one workflow or one agent, and nothing else. `answer` and `talk`, and `tool` with an agent, are in the name of the person who makes it. */
const Program = z.object({ package: PartId, kind: z.enum(['workflow', 'agent']), name: PartId, may: z.array(z.enum(PROGRAM_MAY)).min(1).max(PROGRAM_MAY.length) })

const Key = z.object({
  id: Id,
  name: z.string(),
  /** The first characters of the key, to know it again. Empty: it comes with a token and no key. */
  start: z.string(),
  role: z.enum([...ROLES, 'worker', 'agent', 'caller', 'costs', 'memory', 'guard', 'program']),
  /** Only for the role `worker`. */
  worker: Worker.nullable(),
  /** Only for the role `agent`. */
  agent: Agent.nullable(),
  /** Only for the role `memory`. */
  memory: z.object({ read: z.array(z.string()), write: z.array(z.string()), /** One of these kinds of owners is about people who sign in here. */ people: z.boolean() }).nullable(),
  /** Only for the role `guard`. */
  guard: Guard.nullable(),
  /** Only for the role `program`. */
  program: Program.nullable(),
  /** Only for the role `caller`: the name that the sign-in service of the company has for the program, which then comes with a token and no key. */
  clientId: z.string().nullable(),
  createdBy: Id,
  createdByName: z.string().nullable(),
  createdAt: Time,
  endsAt: Time,
  lastUsedAt: Time.nullable(),
  revokedAt: Time.nullable(),
})

/** The same day a year later. */
export function yearAfter(at: Date): Date {
  const end = new Date(at)
  end.setUTCFullYear(end.getUTCFullYear() + 1)
  return end
}

export const accessKeyRoutes = [
  route({
    id: 'access_keys.list',
    method: 'GET',
    path: '/api/v1/areas/:area/access-keys',
    who: { kind: 'roles', roles: ['administrator', 'auditor'] },
    summary: 'The access keys of the area, the newest first, also those that have ended. Never the key itself.',
    query: z.object({
      /** A part of the name, in any letters, or the first characters of the key. */
      search: Search.optional(),
      /** `working`: only those that still work. */
      only: z.enum(['working']).optional(),
      role: Key.shape.role.optional(),
      /** `next` of the page before. */
      before: Cursor.transform(({ at, id }) => ({ createdAt: at, id })).optional(),
      limit: z.coerce.number().int().min(1).max(PAGE).default(PAGE),
    }),
    answer: z.object({ keys: z.array(Key), /** There are more keys than this list has. */ more: z.boolean(), next: z.string().nullable() }),
    handle: async ({ runtime: { store, clock, programMemories }, area, query: { search, only, role, before, limit } }) => {
      const found = await store.inArea(area, (tx) => listAccessKeys(tx, { search, before, workingAt: only && clock.now(), role, limit: limit + 1 }), 'access_keys.list')
      const [keys, last] = [found.slice(0, limit), found.length > limit ? found[limit - 1] : undefined]
      const ofPeople = new Set(programMemories.kindsOf(area).owners.flatMap(({ name, isPeople }) => (isPeople ? [name] : [])))
      return { keys: keys.map((key) => ({ ...key, memory: key.memory && { ...key.memory, people: [...key.memory.read, ...key.memory.write].some((kind) => ofPeople.has(kind)) } })), more: last !== undefined, next: last ? cursorOf(last.createdAt, last.id) : null }
    },
  }),
  route({
    id: 'access_keys.choices',
    method: 'GET',
    path: '/api/v1/areas/:area/access-keys/choices',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'What a new key can be for: the connections of the kind `worker` with the functions that the active packages call and the settings name, and the agents of the active packages with the workflows in which they work and those of their tools that the open door does not give, because they need a person.',
    answer: z.object({
      workers: z.array(
        z.object({
          connection: z.string(),
          /** Those that a package calls or the settings name. A worker may offer others too. */
          functions: z.array(z.object({ name: z.string(), usedBy: z.array(z.object({ package: z.string(), title: z.string() })), /** The names of the secrets that it gets, never a value. */ secrets: z.array(z.string()) })),
        }),
      ),
      agents: z.array(z.object({ package: z.string(), packageTitle: z.string(), agent: z.string(), title: z.string(), workflows: z.array(z.object({ id: Id, title: z.string() })), /** Its tools that need a person: through the open door it does not get them. */ forPerson: z.array(z.object({ kind: z.enum(['read', 'action']), id: Id, title: z.string() })) })),
      /** What a key of the role `memory` can be for: the kinds of owners that the area has. `isPeople`: it names people who sign in here. Null: the part `memory` is off, so there is no such key. */
      memory: z.object({ owners: z.array(z.object({ name: z.string(), isPeople: z.boolean() })) }).nullable(),
      /** The settings say for whom the sign-in service makes the tokens of programs, so a program can be added by the name that it has there. */
      clients: z.boolean(),
    }),
    handle: async ({ runtime, area }) => ({ ...(await choicesForKeys(runtime, area)), memory: hasFeature(runtime.settings, area, 'memory') ? { owners: runtime.programMemories.kindsOf(area).owners.map(({ name, isPeople }) => ({ name, isPeople })) } : null, clients: Boolean(runtime.settings.signIn?.programs) }),
  }),
  route({
    id: 'access_keys.create',
    method: 'POST',
    path: '/api/v1/areas/:area/access-keys',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Makes an access key for a program. The answer has the key, and no later one does. It ends after a year at the latest. A key of the role `worker` names the connection and the functions of its action worker. A key of the role `agent` names the agent of another kit that comes with it to the open door. A key of the role `caller` does nothing but ask the agents of this Runtime over A2A, those that name it. A key of the role `memory` names about which kinds of owners its program reads and writes what agents remember, and does nothing else. A key of the role `program` does what one example needs, with one workflow or one agent, and does nothing else (docs/agents/ready-code.md); its rights `answer` and `talk`, and `tool` with an agent, are used in the name of the person who makes it.',
    body: z
      .strictObject({
        name: Name,
        role: z.enum(KEY_ROLES, { error: `is not one of ${KEY_ROLES.join(', ')}: an approval is given by a person` }),
        worker: z.strictObject(Worker.shape).optional(),
        agent: z.strictObject(Agent.shape).optional(),
        memory: z.strictObject(Memory.shape).optional(),
        guard: z.strictObject(Guard.shape).optional(),
        program: z.strictObject(Program.shape).optional(),
        /** Of the role `caller`: a program that the sign-in service of the company knows under this name. It comes with a token of that service, and gets no key. */
        client: z.strictObject({ id: z.string().regex(/^[\x21-\x7e]{1,300}$/, 'is not the number or the name of a program at a sign-in service') }).optional(),
        endsAt: z.iso.datetime({ offset: true }),
      })
      .superRefine(({ role, worker, agent, memory, guard, program, client }, ctx) => {
        if (role !== 'caller' && client) ctx.addIssue({ code: 'custom', path: ['client'], message: 'belongs to the role caller' })
        if (role === 'worker' && !worker) ctx.addIssue({ code: 'custom', path: ['worker'], message: 'is missing: { "connection", "functions" }' })
        if (role !== 'worker' && worker) ctx.addIssue({ code: 'custom', path: ['worker'], message: 'belongs to the role worker' })
        if (role === 'agent' && !agent) ctx.addIssue({ code: 'custom', path: ['agent'], message: 'is missing: { "package", "agent", "workflow" }' })
        if (role !== 'agent' && agent) ctx.addIssue({ code: 'custom', path: ['agent'], message: 'belongs to the role agent' })
        if (role === 'memory' && !memory) ctx.addIssue({ code: 'custom', path: ['memory'], message: 'is missing: { "read", "write" }' })
        if (role === 'guard' && !guard) ctx.addIssue({ code: 'custom', path: ['guard'], message: 'is missing: { "policies", "perMinute" }' })
        if (role !== 'memory' && memory) ctx.addIssue({ code: 'custom', path: ['memory'], message: 'belongs to the role memory' })
        if (memory && memory.read.length + memory.write.length === 0) ctx.addIssue({ code: 'custom', path: ['memory'], message: 'names no kind of owner, so the key could do nothing' })
        if (role === 'program' && !program) ctx.addIssue({ code: 'custom', path: ['program'], message: 'is missing: { "package", "kind", "name", "may" }' })
        if (role !== 'program' && program) ctx.addIssue({ code: 'custom', path: ['program'], message: 'belongs to the role program' })
        if (role !== 'guard' && guard) ctx.addIssue({ code: 'custom', path: ['guard'], message: 'belongs to the role guard' })
      }),
    status: 201,
    errors: ['conflict'],
    answer: z.object({ id: Id, /** Null: a program that comes with a token of the sign-in service has none. */ key: z.string().nullable(), endsAt: Time }),
    handle: async ({ runtime, area, caller, body }) => {
      const { store, clock, settings: { signIn } } = runtime
      const actor = personOf(caller)
      const at = clock.now()
      if (body.client && !signIn?.programs) {
        throw new HttpError('bad_request', 'This Runtime takes no tokens of a sign-in service. Its settings name it with "signIn.programs". Make a key without "client" instead.', { fields: [{ field: 'client', message: 'needs "signIn.programs" in the settings' }] })
      }
      const endsAt = new Date(body.endsAt)
      if (endsAt <= at) throw new HttpError('bad_request', 'The key would have ended already.', { fields: [{ field: 'endsAt', message: 'is over' }] })
      if (endsAt > yearAfter(at)) throw new HttpError('bad_request', 'An access key ends after a year at the latest.', { fields: [{ field: 'endsAt', message: 'is more than a year away' }] })
      const memory = body.memory ?? null
      if (memory) {
        // another copy of the Runtime may have turned the part on a moment ago
        await runtime.areaSettings.look()
        if (!hasFeature(runtime.settings, area, 'memory')) throw new HttpError('bad_request', 'The part "memory" is off in this area, so a program can do nothing with such a key.', { fields: [{ field: 'role', message: 'needs the part memory' }] })
        const known = runtime.programMemories.kindsOf(area).owners.map(({ name }) => name)
        const fields = (['read', 'write'] as const).flatMap((does) => memory[does].filter((kind) => !known.includes(kind)).map((kind) => ({ field: `memory.${does}`, message: `has "${kind}", which is not one of ${known.join(', ')}` })))
        if (fields.length > 0) throw new HttpError('bad_request', 'This area does not know one of these kinds of owners. Its settings name them.', { fields })
      }
      const program: ProgramGrant | null = body.program ? { ...body.program, may: PROGRAM_MAY.filter((one) => body.program!.may.includes(one)) } : null
      if (program) await checkGrant(runtime, area, program, caller as PersonCaller)
      const id = Bun.randomUUIDv7()
      const key = body.client ? null : `${keyStartOf(body.role)}${randomBytes(32).toString('base64url')}`
      const hash = key === null ? hashOfClient(area, signIn!.issuer, body.client!.id) : sha256(key)
      const worker = body.worker ? { connection: body.worker.connection, functions: [...new Set(body.worker.functions)] } : null
      await store.inArea(area, async (tx) => {
        if (worker && (await getConnection(tx, worker.connection))?.kind !== 'worker') {
          throw new HttpError('bad_request', `This area has no connection "${worker.connection}" of the kind "worker". The settings of the installation name it.`, { fields: [{ field: 'worker.connection', message: 'is no connection of the kind worker' }] })
        }
        const agent = body.agent ?? null
        const guard = body.guard ? { policies: body.guard.policies && [...new Set(body.guard.policies)], perMinute: body.guard.perMinute } : null
        const clientId = body.client?.id ?? null
        if (clientId !== null) {
          await freeEndedClients(tx, hash, at)
          if (await isKeyThere(tx, hash)) throw new HttpError('conflict', 'This program of the sign-in service is here already. Take that one back first.', { reason: 'there_already' })
        }
        await addAccessKey(tx, { id, name: body.name, hash, start: key?.slice(0, keyStartOf(body.role).length + 6) ?? '', role: body.role, worker, agent, memory, guard, program, clientId, by: actor.id, at, endsAt })
        if (program) await letAsk(tx, runtime, { key: { id, name: body.name }, grant: program, by: { kind: 'person', id: actor.id } })
        await addAreaEvent(tx, clock, { type: 'key.created', v: 1, actor, details: { id, name: body.name, role: body.role, ...(worker ? { worker } : {}), ...(agent ? { agent } : {}), ...(memory ? { memory } : {}), ...(guard ? { guard } : {}), ...(program ? { program: { ...program } } : {}), ...(clientId !== null ? { client: clientId } : {}), endsAt: endsAt.toISOString() } })
      })
      return { id, key, endsAt }
    },
  }),
  route({
    id: 'access_keys.revoke',
    method: 'DELETE',
    path: '/api/v1/areas/:area/access-keys/:key',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Ends an access key at once. It stays in the list.',
    params: z.object({ area: z.string(), key: Id }),
    answer: null,
    handle: async ({ runtime, area, caller, params }) => {
      const { store, clock } = runtime
      const actor = personOf(caller)
      await store.inArea(area, async (tx) => {
        const ended = await revokeAccessKey(tx, params.key, { by: actor.id, at: clock.now() })
        if (!ended) throw new HttpError('not_found', 'There is no such key in this area, or it was revoked before.')
        await addAreaEvent(tx, clock, { type: 'key.revoked', v: 1, actor, details: { id: ended.id } })
      })
    },
  }),
]
