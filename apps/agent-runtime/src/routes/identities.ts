/** Who acts in an area, who answers for it, and which connections it may use. docs/agents/identities.md says what follows from it. */
import { missingFor, needsOf } from '@nexgile/agent-runtime/identity'
import { listConnections } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Id, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const KIND = z.enum(['agent', 'workflow'])
/** An agent, or a workflow whose steps call a system themselves. */
const Key = z.object({ kind: KIND, package: z.string(), id: z.string() })
/** By the name of the package: the connection of the area that stands behind it. */
const Connections = z.record(z.string(), z.string())
const Shared = z.object({ account: z.string(), usedBy: z.array(Key) })
/** The last day, in the time zone of the area. */
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'is not a day such as 2027-12-31')

const nameOf = ({ kind, package: name, id }: z.infer<typeof Key>): string => JSON.stringify([kind, name, id])

const params = z.object({ area: z.string(), kind: KIND, package: Id, id: Id })
const MOST_CONNECTIONS = 100

export const identityRoutes = [
  route({
    id: 'identities.list',
    method: 'GET',
    path: '/api/v1/areas/:area/identities',
    who: { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
    summary: 'The agents and workflows that may use connections of the area, who answers for each, and which ones of the active packages still have no access.',
    answer: z.object({
      identities: z.array(
        Key.extend({
          /** Of the active release. Null: no active package has it any more. */
          title: z.string().nullable(),
          /** What the active release uses, by the names of the package. */
          needs: z.array(z.string()),
          sponsor: z.object({ id: Id, name: z.string(), /** False: this person has no access to the area any more. */ isHere: z.boolean() }),
          until: Day,
          connections: Connections,
          /** `sponsor_gone`: it works until `pausesAt`. `paused`: its runs wait. */
          state: z.enum(['active', 'sponsor_gone', 'paused']),
          pausesAt: Time.nullable(),
          changedBy: ChangedBy,
          changedAt: Time,
        }),
      ),
      /** Several act with one account, so the business system cannot say who did what. */
      shared: z.array(Shared),
      /** Of the active packages: whoever uses a connection and may not. Their calls are refused. In an area for tests, nobody needs an identity. */
      missing: z.array(Key.extend({ title: z.string(), connections: z.array(z.string()) })),
    }),
    async handle({ runtime, area }) {
      const [{ identities, shared }, packages] = await Promise.all([runtime.identities.list(area), runtime.releases.inUse(area, { active: true })])
      const isForTests = runtime.settings.areas.some(({ id, forTests }) => id === area && forTests)
      const open = isForTests ? (await runtime.store.inArea(area, (tx) => listConnections(tx), 'identities.open')).map(({ name }) => name) : []
      const needs = new Map(packages.flatMap(needsOf).map((need) => [nameOf(need), need]))
      const names = await namesIn(runtime, area, identities.map(({ changedBy }) => changedBy))
      return {
        identities: identities.map(({ sponsor, sponsorName, sponsorIsHere, changedBy, sponsorGoneAt: _, ...rest }) => ({
          ...rest,
          title: needs.get(nameOf(rest))?.title ?? null,
          needs: needs.get(nameOf(rest))?.connections ?? [],
          sponsor: { id: sponsor, name: sponsorName, isHere: sponsorIsHere },
          changedBy: { id: changedBy, name: names.get(changedBy) ?? null },
        })),
        shared,
        missing: missingFor(packages, identities, open),
      }
    },
  }),
  route({
    id: 'identities.put',
    method: 'PUT',
    path: '/api/v1/areas/:area/identities/:kind/:package/:id',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Says who answers for an agent or a workflow, until which day, and which connections it may use. It holds from the next call on.',
    params,
    body: z.strictObject({
      /** The id of a person with a role in the area. */
      sponsor: Id,
      until: Day,
      connections: z.record(Id, Id).refine((all) => Object.keys(all).length <= MOST_CONNECTIONS, `are more than ${MOST_CONNECTIONS}`),
      /**
       * `changedAt` of the entry that you have before you, and null when there is none. When another one stands there by now, nothing is
       * changed (`conflict`, `changed`). Without it, whatever stands there is replaced.
       */
      seen: z.iso.datetime().nullable().optional(),
    }),
    /** With whom it shares an account: allowed, and the operators are told. */
    errors: ['conflict'],
    answer: z.object({ shared: z.array(Shared) }),
    async handle({ runtime, area, caller, params: { kind, package: name, id }, body: { seen, ...body } }) {
      const actor = personOf(caller)
      const result = await runtime.identities.put(area, { kind, package: name, id, ...body, ...(seen !== undefined && { seen: seen === null ? null : new Date(seen) }) }, actor)
      if (result.kind === 'changed') throw new HttpError('conflict', 'Somebody has changed this meanwhile. Read it again.', { reason: 'changed' })
      if (result.kind === 'refused') throw new HttpError('bad_request', result.message, { fields: [{ field: result.field, message: result.message }] })
      runtime.log.info('identity_changed', { area, kind, package: name, id, by: actor.id })
      return { shared: result.shared }
    },
  }),
  route({
    id: 'identities.remove',
    method: 'DELETE',
    path: '/api/v1/areas/:area/identities/:kind/:package/:id',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'From now on the agent or the workflow may use no connection. What is out at a system comes to its end.',
    params,
    answer: null,
    async handle({ runtime, area, caller, params: { kind, package: name, id } }) {
      const actor = personOf(caller)
      if (!(await runtime.identities.remove(area, { kind, package: name, id }, actor))) throw new HttpError('not_found', 'There is no such identity in this area.')
      runtime.log.info('identity_removed', { area, kind, package: name, id, by: actor.id })
    },
  }),
]
