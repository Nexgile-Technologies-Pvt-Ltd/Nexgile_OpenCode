/**
 * The connections to models that administrators of an area set up themselves (MDL-1, #2029): where one leads, how the Runtime signs in, and its key,
 * which no answer, no event and no line of the log ever holds. Whoever takes one away goes back to "nothing" with the setting `modelConnections.<name>`.
 */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { Id, reason } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { KEY_STATES } from '../model-connections.ts'
import { settingRefusal } from './area-settings.ts'
import { personOf } from './people.ts'

export const ConnectionName = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'is not the name of a connection: small letters, digits and "-", at most 64')
const params = z.object({ area: z.string(), connection: ConnectionName })
/** By the names of its parts: `key`, or `certificate` and `password`. */
export const Keys = z.record(z.string().max(100), z.string().max(200_000))
const Replaces = z.int().min(1).max(2_147_483_647).nullable()
const CHANGES = { kind: 'roles', roles: ['administrator'], people: true } as const

export const wrongKey = (part: string, message: string): HttpError => new HttpError('bad_request', `The key cannot be used: ${part} ${message}.`, { reason: 'wrong_key', fields: [{ field: `keys.${part}`, message }] })

export const modelConnectionRoutes = [
  route({
    id: 'models.connection',
    method: 'GET',
    path: '/api/v1/areas/:area/models/connections/:connection',
    feature: 'models',
    who: { kind: 'roles', roles: ['administrator'] },
    summary: 'A connection to models, for whoever changes it: what a page has saved, and which keys it needs. Of one that the settings file names, only that is shown. Never a key.',
    params,
    answer: z.object({
      from: z.enum(['file', 'page']),
      /** The number of its newest change. The next one names it. Null: there was none. */
      change: z.number().nullable(),
      /** As the settings file writes it, with `stored` in place of each key. Null: it stands in the settings file. */
      value: z.record(z.string(), z.unknown()).nullable(),
      /** What an administrator gives for it, such as `key`, or `certificate` and `password`. */
      parts: z.array(z.string()),
      /** `elsewhere`: the settings file names the place of its key. */
      key: z.enum(KEY_STATES),
    }),
    async handle({ runtime, area, params: { connection } }) {
      const found = await runtime.modelConnections.get(area, connection)
      if (!found) throw new HttpError('not_found', 'The area has no such connection to models.')
      return found
    },
  }),
  route({
    id: 'models.save_connection',
    method: 'PUT',
    path: '/api/v1/areas/:area/models/connections/:connection',
    feature: 'models',
    who: CHANGES,
    summary: 'Saves a connection to models, a new one or another version of one that a page has saved, and its key. It is a change of the setting `modelConnections.<name>` with its rules: another address of an existing one, or a new label, needs a second administrator. The key is held to the connection first: one that is cut, that belongs to a person, or a certificate that has ended, is not taken.',
    params,
    body: z.strictObject({
      /** As the settings file writes it, with `stored` in place of each key. */
      value: z.record(z.string(), z.unknown()),
      /** Null: what is kept stays, as long as the connection leads to the same place and signs in as the same client. */
      keys: Keys.nullable(),
      /** The number of its newest change. Null: there is no connection with this name. */
      replaces: Replaces,
      reason: reason('says nothing: write why, for the record'),
    }),
    errors: ['conflict', 'too_large'],
    answer: z.object({
      /** `waits`: another administrator has to agree first. */
      state: z.enum(['changed', 'waits']),
      number: z.number().nullable(),
      proposal: Id.nullable(),
      /** `missing`: it needs one and has none. After a change that waited, it is given when somebody has agreed. */
      key: z.enum(['kept', 'missing', 'none', 'named']),
    }),
    async handle({ runtime, area, caller, params: { connection: name }, body }) {
      if (!hasFeature(runtime.settings, area, 'settings')) throw new HttpError('conflict', 'In this area only the settings file of the installation names connections: the part "settings" is off.', { reason: 'only_in_file' })
      const by = personOf(caller).id
      const answer = await runtime.modelConnections.save(area, { ...body, value: body.value as JsonObject, name, by })
      if (answer.kind === 'wrong_key') throw wrongKey(answer.part, answer.message)
      if (answer.kind === 'refused') throw settingRefusal(answer)
      const { number, proposal, key } = answer.saved
      runtime.log.info('model_connection_saved', { area, connection: name, by, waits: proposal !== null, key })
      return { state: proposal === null ? ('changed' as const) : ('waits' as const), number, proposal, key }
    },
  }),
  route({
    id: 'models.give_key',
    method: 'PUT',
    path: '/api/v1/areas/:area/models/connections/:connection/key',
    feature: 'models',
    who: CHANGES,
    summary: 'Gives the Runtime the key of a connection to models that says `stored`, or another one in its place. The next call signs in with it. All parts of a sign-in are given together. No route gives them out again.',
    params,
    body: z.strictObject({
      keys: Keys,
      /** The number of the newest change of the connection that the person has seen: a key is given for one address. Null: there was none. */
      seen: Replaces,
    }),
    errors: ['conflict', 'too_large'],
    answer: null,
    async handle({ runtime, area, caller, params: { connection: name }, body: { keys, seen } }) {
      const by = personOf(caller).id
      const answer = await runtime.modelConnections.give(area, name, keys, seen, by)
      if (answer.kind === 'wrong_key') throw wrongKey(answer.part, answer.message)
      if (answer.kind === 'refused') throw answer.code === 'not_there' ? new HttpError('not_found', answer.message) : new HttpError('conflict', answer.message, { reason: answer.code })
      runtime.log.info('model_key_given', { area, connection: name, by })
    },
  }),
]
