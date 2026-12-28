/** Access keys: how a program calls this API. A key is shown once and kept as a hash, has one role in one area, and ends. */
import { randomBytes } from 'node:crypto'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { addAccessKey, getConnection, type KeyRole, listAccessKeys, revokeAccessKey, ROLES, sha256 } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { choicesForKeys } from '../agents/for-keys.ts'
import { keyStartOf } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Cursor, cursorOf, Id, Name, Search, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { personOf } from './people.ts'

const PAGE = 500
/** An approval is the decision of a person, so no program has this role. */
const KEY_ROLES = [...ROLES.filter((role) => role !== 'approver'), 'worker', 'agent', 'caller'] satisfies KeyRole[]

/** What the key of an action worker may offer. Its functions get the secrets that the settings give them, so somebody has to name them. */
const Worker = z.object({ connection: z.string().min(1).max(63), functions: z.array(z.string().min(1).max(200).regex(/^\P{Cc}*$/u, 'has signs in it that nobody can see')).min(1).max(200) })

/** The agent of another kit that a key is for: an agent of a package, and the workflow whose cases it works on. Their ids as the package has them. */
const PartId = z.string().regex(/^[a-z][a-z0-9-]{0,62}$/, 'is not an id of a package')
const Agent = z.object({ package: PartId, agent: PartId, workflow: PartId })

const Key = z.object({
  id: Id,
  name: z.string(),
  /** The first characters of the key, to know it again. */
  start: z.string(),
  role: z.enum([...ROLES, 'worker', 'agent', 'caller']),
  /** Only for the role `worker`. */
  worker: Worker.nullable(),
  /** Only for the role `agent`. */
  agent: Agent.nullable(),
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
      /** `next` of the page before. */
      before: Cursor.transform(({ at, id }) => ({ createdAt: at, id })).optional(),
      limit: z.coerce.number().int().min(1).max(PAGE).default(PAGE),
    }),
    answer: z.object({ keys: z.array(Key), /** There are more keys than this list has. */ more: z.boolean(), next: z.string().nullable() }),
    handle: async ({ runtime: { store, clock }, area, query: { search, only, before, limit } }) => {
      const found = await store.inArea(area, (tx) => listAccessKeys(tx, { search, before, workingAt: only && clock.now(), limit: limit + 1 }), 'access_keys.list')
      const [keys, last] = [found.slice(0, limit), found.length > limit ? found[limit - 1] : undefined]
      return { keys, more: last !== undefined, next: last ? cursorOf(last.createdAt, last.id) : null }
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
    }),
    handle: ({ runtime, area }) => choicesForKeys(runtime, area),
  }),
  route({
    id: 'access_keys.create',
    method: 'POST',
    path: '/api/v1/areas/:area/access-keys',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Makes an access key for a program. The answer has the key, and no later one does. It ends after a year at the latest. A key of the role `worker` names the connection and the functions of its action worker. A key of the role `agent` names the agent of another kit that comes with it to the open door. A key of the role `caller` does nothing but ask the agents of this Runtime over A2A, those that name it.',
    body: z
      .strictObject({
        name: Name,
        role: z.enum(KEY_ROLES, { error: `is not one of ${KEY_ROLES.join(', ')}: an approval is given by a person` }),
        worker: z.strictObject(Worker.shape).optional(),
        agent: z.strictObject(Agent.shape).optional(),
        endsAt: z.iso.datetime({ offset: true }),
      })
      .superRefine(({ role, worker, agent }, ctx) => {
        if (role === 'worker' && !worker) ctx.addIssue({ code: 'custom', path: ['worker'], message: 'is missing: { "connection", "functions" }' })
        if (role !== 'worker' && worker) ctx.addIssue({ code: 'custom', path: ['worker'], message: 'belongs to the role worker' })
        if (role === 'agent' && !agent) ctx.addIssue({ code: 'custom', path: ['agent'], message: 'is missing: { "package", "agent", "workflow" }' })
        if (role !== 'agent' && agent) ctx.addIssue({ code: 'custom', path: ['agent'], message: 'belongs to the role agent' })
      }),
    status: 201,
    answer: z.object({ id: Id, key: z.string(), endsAt: Time }),
    handle: async ({ runtime, area, caller, body }) => {
      const { store, clock } = runtime
      const actor = personOf(caller)
      const at = clock.now()
      const endsAt = new Date(body.endsAt)
      if (endsAt <= at) throw new HttpError('bad_request', 'The key would have ended already.', { fields: [{ field: 'endsAt', message: 'is over' }] })
      if (endsAt > yearAfter(at)) throw new HttpError('bad_request', 'An access key ends after a year at the latest.', { fields: [{ field: 'endsAt', message: 'is more than a year away' }] })
      const id = Bun.randomUUIDv7()
      const key = `${keyStartOf(body.role)}${randomBytes(32).toString('base64url')}`
      const worker = body.worker ? { connection: body.worker.connection, functions: [...new Set(body.worker.functions)] } : null
      await store.inArea(area, async (tx) => {
        if (worker && (await getConnection(tx, worker.connection))?.kind !== 'worker') {
          throw new HttpError('bad_request', `This area has no connection "${worker.connection}" of the kind "worker". The settings of the installation name it.`, { fields: [{ field: 'worker.connection', message: 'is no connection of the kind worker' }] })
        }
        const agent = body.agent ?? null
        await addAccessKey(tx, { id, name: body.name, hash: sha256(key), start: key.slice(0, keyStartOf(body.role).length + 6), role: body.role, worker, agent, by: actor.id, at, endsAt })
        await addAreaEvent(tx, clock, { type: 'key.created', v: 1, actor, details: { id, name: body.name, role: body.role, ...(worker ? { worker } : {}), ...(agent ? { agent } : {}), endsAt: endsAt.toISOString() } })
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
