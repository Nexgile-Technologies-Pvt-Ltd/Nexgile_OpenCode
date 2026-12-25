/** Access keys: how a program calls this API. A key is shown once and kept as a hash, has one role in one area, and ends. */
import { randomBytes } from 'node:crypto'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { addAccessKey, getConnection, type KeyRole, listAccessKeys, revokeAccessKey, ROLES, sha256 } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { KEY_START } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Id, Name, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { personOf } from './people.ts'

const PAGE = 500
/** An approval is the decision of a person, so no program has this role. */
const KEY_ROLES = [...ROLES.filter((role) => role !== 'approver'), 'worker'] satisfies KeyRole[]

/** What the key of an action worker may offer. Its functions get the secrets that the settings give them, so somebody has to name them. */
const Worker = z.object({ connection: z.string().min(1).max(63), functions: z.array(z.string().min(1).max(200).regex(/^\P{Cc}*$/u, 'has signs in it that nobody can see')).min(1).max(200) })

const Key = z.object({
  id: Id,
  name: z.string(),
  /** The first characters of the key, to know it again. */
  start: z.string(),
  role: z.enum([...ROLES, 'worker']),
  /** Only for the role `worker`. */
  worker: Worker.nullable(),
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
    answer: z.object({ keys: z.array(Key), more: z.boolean() }),
    handle: async ({ runtime, area }) => {
      const keys = await runtime.store.inArea(area, (tx) => listAccessKeys(tx, PAGE + 1))
      return { keys: keys.slice(0, PAGE), more: keys.length > PAGE }
    },
  }),
  route({
    id: 'access_keys.create',
    method: 'POST',
    path: '/api/v1/areas/:area/access-keys',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Makes an access key for a program. The answer has the key, and no later one does. It ends after a year at the latest. A key of the role `worker` names the connection and the functions of its action worker.',
    body: z
      .strictObject({
        name: Name,
        role: z.enum(KEY_ROLES, { error: `is not one of ${KEY_ROLES.join(', ')}: an approval is given by a person` }),
        worker: z.strictObject(Worker.shape).optional(),
        endsAt: z.iso.datetime({ offset: true }),
      })
      .superRefine(({ role, worker }, ctx) => {
        if (role === 'worker' && !worker) ctx.addIssue({ code: 'custom', path: ['worker'], message: 'is missing: { "connection", "functions" }' })
        if (role !== 'worker' && worker) ctx.addIssue({ code: 'custom', path: ['worker'], message: 'belongs to the role worker' })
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
      const key = `${KEY_START}${randomBytes(32).toString('base64url')}`
      const worker = body.worker ? { connection: body.worker.connection, functions: [...new Set(body.worker.functions)] } : null
      await store.inArea(area, async (tx) => {
        if (worker && (await getConnection(tx, worker.connection))?.kind !== 'worker') {
          throw new HttpError('bad_request', `This area has no connection "${worker.connection}" of the kind "worker". The settings of the installation name it.`, { fields: [{ field: 'worker.connection', message: 'is no connection of the kind worker' }] })
        }
        await addAccessKey(tx, { id, name: body.name, hash: sha256(key), start: key.slice(0, KEY_START.length + 6), role: body.role, worker, by: actor.id, at, endsAt })
        await addAreaEvent(tx, clock, { type: 'key.created', v: 1, actor, details: { id, name: body.name, role: body.role, ...(worker ? { worker } : {}), endsAt: endsAt.toISOString() } })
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
