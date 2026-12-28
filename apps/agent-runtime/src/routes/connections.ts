/**
 * The connections of an area to its business systems. The settings of the installation make them; for one with `secret: stored`, an
 * administrator of the area gives the value here. No answer, no event and no line of the log ever holds it. (docs/agents/secrets.md)
 */
import type { Standing } from '@nexgile/agent-runtime/connectors/area'
import { TEST_QUESTIONS } from '@nexgile/agent-runtime/connectors/sql'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import { actorOf } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Id, Right, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const Kept = z.object({
  changedBy: ChangedBy,
  changedAt: Time,
  /** It is encrypted with an older key of `encryptionKeys`, which has to stay in the settings until `keys renew` has encrypted it anew. */
  hasOldKey: z.boolean(),
})
const params = z.object({ area: z.string(), connection: Id })

/** How a ready connection of the catalogue stands. */
const Ready = z.object({
  /** Its id in the catalogue, and its name for people. */
  app: z.string(),
  system: z.string(),
  /** How it signs in: with a key, as a program, with the account of the area to which an administrator agreed, or with the account of each person. */
  way: z.enum(['key', 'program', 'area', 'person']),
  /** Null: nobody agrees for the area here. `none`: nobody has yet. `over`: it has ended, and somebody has to connect it again. */
  account: z.object({ state: z.enum(['none', 'ready', 'over', 'taken_back']), agreedBy: ChangedBy.nullable(), connectedAt: Time.nullable() }).nullable(),
  /** What the system said the last time it was asked. Null: nobody has asked since the connection is as it is now. */
  look: z.object({ at: Time, account: z.object({ id: z.string(), name: z.string() }).nullable(), problem: z.object({ code: z.string(), message: z.string() }).nullable() }).nullable(),
  /** What the connection allows and its account may not do, with the page where an administrator of the system gives it. Null: nothing is missing, or the system does not say. */
  lacks: z.object({ rights: z.array(Right), page: z.string() }).nullable(),
})
const readyOf = ({ account, connection: _, ...one }: Standing, names: ReadonlyMap<string, string>): z.input<typeof Ready> => ({
  ...one,
  account: account && { ...account, agreedBy: account.agreedBy === null ? null : { id: account.agreedBy, name: names.get(account.agreedBy) ?? null } },
})
const agreedBy = (standing: readonly Standing[]): string[] => standing.flatMap(({ account }) => account?.agreedBy ?? [])

export const connectionRoutes = [
  route({
    id: 'connections.list',
    method: 'GET',
    path: '/api/v1/areas/:area/connections',
    who: { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
    summary: 'The connections of the area to its business systems, where the secret of each lies, and which one still waits for its value. No secret is in the answer.',
    answer: z.object({
      connections: z.array(
        z.object({
          name: z.string(),
          /** `http`, `mcp`, `sql`, or `app` for one of the catalogue. */
          kind: z.string(),
          pausedAt: Time.nullable(),
          /** Each person uses an account of their own, as `my-connections` shows. */
          isOfPeople: z.boolean(),
          /** Null: it signs in with nothing. `stored` without `kept`: no administrator has given the value yet, so calls do not leave. */
          secret: z.object({ source: z.enum(['stored', 'file', 'environment', 'vault', 'aws', 'azure']), kept: Kept.nullable() }).nullable(),
          /** Only for a connection of the kind `app`, and where the area has them switched on. */
          ready: Ready.optional(),
        }),
      ),
      /** Values that the Runtime keeps and no connection needs any more. They can be deleted. */
      unused: z.array(Kept.extend({ name: z.string() })),
    }),
    async handle({ runtime, area }) {
      const { connections, unused } = await runtime.keptSecrets.list(area)
      const standing = hasFeature(runtime.settings, area, 'connections') ? await runtime.readyConnections.list(area) : []
      const names = await namesIn(runtime, area, [...[...unused, ...connections.flatMap(({ secret }) => secret?.kept ?? [])].map(({ changedBy }) => changedBy), ...agreedBy(standing)])
      const ready = new Map(standing.map((one) => [one.connection, readyOf(one, names)]))
      const kept = <T extends { changedBy: string }>(one: T) => ({ ...one, changedBy: { id: one.changedBy, name: names.get(one.changedBy) ?? null } })
      return { connections: connections.map((one) => ({ ...one, secret: one.secret && { ...one.secret, kept: one.secret.kept && kept(one.secret.kept) }, ready: ready.get(one.name) })), unused: unused.map(kept) }
    },
  }),
  route({
    id: 'connections.test',
    method: 'POST',
    path: '/api/v1/areas/:area/connections/:connection/test',
    who: { kind: 'roles', roles: ['operator', 'administrator'] },
    feature: 'connections',
    summary: 'Asks a database whether the connection to it works: does it answer, is its certificate right, does it take the account, can the account read, and can it only read. For the last one it tries to make a table, which the database has to refuse. Asks a system of the catalogue whose account this is and what it may do, which changes nothing there.',
    params,
    errors: ['conflict'],
    answer: z.object({
      /** Every question has the right answer. */
      ok: z.boolean(),
      /** Such as `Oracle 19.24`. Null when nobody got so far. */
      version: z.string().nullable(),
      steps: z.array(
        z.object({
          question: z.enum(TEST_QUESTIONS),
          /** `not_tested`: a question before it has no right answer, or the connection is not encrypted. */
          state: z.enum(['yes', 'no', 'not_tested']),
          /** Why not, as the read of an agent would say it. */
          code: z.string().optional(),
          message: z.string(),
        }),
      ),
      warnings: z.array(z.string()),
      /** Of a database without `steps`: the settings or the secret are not right, so nothing was asked. Of a system of the catalogue: why it does not work, or `rights_missing`. */
      code: z.string().optional(),
      message: z.string().optional(),
      /** Of a system of the catalogue: how it stands now. */
      ready: Ready.optional(),
    }),
    async handle({ runtime, area, caller, params: { connection } }) {
      const row = (await runtime.keptSecrets.list(area)).connections.find(({ name }) => name === connection)
      if (!row) throw new HttpError('not_found', 'The area has no such connection.')
      if (row.kind === 'app') return testReady(runtime, area, connection, actorOf(caller).id)
      if (row.kind !== 'sql') throw new HttpError('conflict', 'Only a connection to a database or to a system of the catalogue can be tested so far.', { reason: 'no_database' })
      const result = await runtime.connectors.testDatabase(area, connection)
      runtime.log.info('connection_tested', { area, connection, by: actorOf(caller).id, ok: result.ok })
      return result
    },
  }),
  route({
    id: 'connections.put_secret',
    method: 'PUT',
    path: '/api/v1/areas/:area/connections/:connection/secret',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Gives the Runtime the secret of a connection with `secret: stored`, or another one in its place. The next call signs in with it. Nobody can read it back.',
    params,
    body: z.strictObject({ value: z.string() }),
    /** `wasCut`: it ended with a line break, which was cut. */
    errors: ['conflict'],
    answer: z.object({ wasCut: z.boolean() }),
    async handle({ runtime, area, caller, params: { connection }, body }) {
      const actor = personOf(caller)
      const result = await runtime.keptSecrets.put(area, connection, body.value, actor)
      if (result.kind === 'refused') {
        if (result.code === 'no_connection') throw new HttpError('not_found', result.message)
        if (result.code === 'not_stored') throw new HttpError('conflict', result.message, { reason: result.code })
        throw new HttpError('bad_request', `The value ${result.message}.`, { fields: [{ field: 'value', message: result.message }] })
      }
      runtime.log.info('secret_stored', { area, connection, by: actor.id })
      return { wasCut: result.wasCut }
    },
  }),
  route({
    id: 'connections.remove_secret',
    method: 'DELETE',
    path: '/api/v1/areas/:area/connections/:connection/secret',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'The Runtime forgets the secret that an administrator gave it. Calls that need it do not leave until there is another one.',
    params,
    answer: null,
    async handle({ runtime, area, caller, params: { connection } }) {
      const actor = personOf(caller)
      if (!(await runtime.keptSecrets.remove(area, connection, actor))) throw new HttpError('not_found', 'The Runtime keeps no secret for this connection.')
      runtime.log.info('secret_removed', { area, connection, by: actor.id })
    },
  }),
]

async function testReady(runtime: Runtime, area: string, connection: string, by: string) {
  const standing = await runtime.readyConnections.look(area, connection, AbortSignal.timeout(TEST_MS))
  if (!standing) throw new HttpError('conflict', 'Each person has an account of their own here, so there is no account of the area to ask about.', { reason: 'of_people' })
  const { look, lacks, system } = standing
  const problem = look?.problem ?? (lacks && { code: 'rights_missing', message: `The account works, but it lacks rights that the connection allows: ${lacks.rights.map(({ right }) => right).join(', ')}. An administrator of ${system} gives them.` })
  // it was changed while the system was asked
  const why = look ? problem : { code: 'changed_meanwhile', message: 'The connection was changed while it was tested. Test it again.' }
  runtime.log.info('connection_tested', { area, connection, by, ok: why === null, ...(why && { code: why.code }) })
  // it may have been repaired just now
  if (why === null) await runtime.appAsker.hurryConnection(area, connection)
  return { ok: why === null, version: null, steps: [], warnings: [], ...(why ?? {}), ready: readyOf(standing, await namesIn(runtime, area, agreedBy([standing]))) }
}
/** Somebody waits in front of the page. */
const TEST_MS = 20_000
