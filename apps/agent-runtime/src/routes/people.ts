/**
 * Who has which role in an area. A role comes from the settings, through a group or an address, or an administrator gave it by hand.
 * What the settings give, only the settings and the sign-in service take away, or an administrator who says that the person has left.
 */
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { findPeople, forgetUsagePerson, getPerson, getPersonInArea, giveRole, listAreaPeople, rolesOf, takeEveryRole, takeRole } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import type { Caller, PersonCaller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Id, RoleName, Search, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'

const PAGE = 500

/** The person of a route that only people may call. */
export function assertPerson(caller: Caller): asserts caller is PersonCaller {
  if (caller.kind !== 'person') throw new HttpError('forbidden', 'Only a person who is signed in may do this, and no access key.')
}

export function personOf(caller: Caller): { kind: 'person'; id: string } {
  assertPerson(caller)
  return { kind: 'person', id: caller.id }
}

export const ChangedBy = z.object({ id: z.string(), /** Null: it was no person. */ name: z.string().nullable() })

/** The names of the people behind these ids, for whoever changed something. */
export async function namesIn({ store }: Pick<Runtime, 'store'>, area: string, ids: readonly string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  await store.inArea(area, async (tx) => {
    for (const id of new Set(ids)) {
      const person = await getPersonInArea(tx, id)
      if (person) names.set(id, person.name)
    }
  }, 'people.names')
  return names
}

export const peopleRoutes = [
  route({
    id: 'people.list',
    method: 'GET',
    path: '/api/v1/areas/:area/people',
    who: { kind: 'roles', roles: ['administrator', 'auditor'] },
    summary: 'Everybody who has a role in the area, by name, and where each role comes from.',
    query: z.object({
      role: RoleName.optional(),
      /** A part of the name or of the address, in any letters. */
      search: Search.optional(),
      /** `next` of the page before. */
      after: Id.optional(),
      limit: z.coerce.number().int().min(1).max(PAGE).default(PAGE),
    }),
    answer: z.object({
      people: z.array(z.object({ id: Id, name: z.string(), email: z.string().nullable(), lastSeenAt: Time.nullable(), roles: z.array(z.object({ role: RoleName, source: z.enum(['group', 'hand']) })) })),
      /** There are more people than this list has. */
      more: z.boolean(),
      next: Id.nullable(),
    }),
    handle: async ({ runtime, area, query }) => {
      const found = await runtime.store.inArea(area, (tx) => listAreaPeople(tx, { ...query, limit: query.limit + 1 }), 'people.list')
      const [people, more] = [found.slice(0, query.limit), found.length > query.limit]
      return { people, more, next: more ? people.at(-1)!.id : null }
    },
  }),
  route({
    id: 'people.find',
    method: 'GET',
    path: '/api/v1/areas/:area/find-person',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Those who have signed in here with an email address, to give them a role.',
    query: z.object({ email: z.string().trim().min(3).max(320) }),
    answer: z.object({ people: z.array(z.object({ id: Id, name: z.string(), email: z.string().nullable(), lastSeenAt: Time.nullable() })) }),
    handle: async ({ runtime, query }) => ({ people: await runtime.store.asAdministrator((tx) => findPeople(tx, query.email)) }),
  }),
  route({
    id: 'people.give_role',
    method: 'PUT',
    path: '/api/v1/areas/:area/people/:person/roles/:role',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Gives a person a role in the area by hand. The person has to have signed in once.',
    params: z.object({ area: z.string(), person: Id, role: RoleName }),
    answer: null,
    handle: async ({ runtime, area, caller, params }) => {
      const { store, clock } = runtime
      const actor = personOf(caller)
      const person = await store.asAdministrator((tx) => getPerson(tx, params.person))
      if (!person || person.deactivatedAt) throw new HttpError('not_found', 'Nobody with this id has signed in here.')
      await store.inArea(area, async (tx) => {
        const isNew = await giveRole(tx, { personId: person.id, role: params.role, by: actor.id, at: clock.now() })
        if (isNew) await addAreaEvent(tx, clock, { type: 'role.given', v: 1, actor, details: { person: person.id, role: params.role } })
      })
    },
  }),
  route({
    id: 'people.take_role',
    method: 'DELETE',
    path: '/api/v1/areas/:area/people/:person/roles/:role',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Takes back a role that was given by hand. The last administrator of an area stays.',
    params: z.object({ area: z.string(), person: Id, role: RoleName }),
    /** `staysThroughSettings`: the settings give the person the same role, so they keep it. */
    errors: ['conflict'],
    answer: z.object({ staysThroughSettings: z.boolean() }),
    handle: async ({ runtime, area, caller, params }) => {
      const actor = personOf(caller)
      return runtime.store.inArea(area, async (tx) => {
        const end = await takeRole(tx, { personId: params.person, role: params.role })
        if (end === 'last') throw new HttpError('conflict', 'This is the last administrator of the area. Give somebody else the role first.')
        const staysThroughSettings = (await rolesOf(tx, params.person)).some((r) => r.role === params.role && r.source === 'group')
        if (end === 'not_there') {
          if (!staysThroughSettings) throw new HttpError('not_found', 'This person does not have this role.')
          throw new HttpError('conflict', 'This role comes from the settings of the Runtime, through a group of the sign-in service or an address. It ends there.')
        }
        await addAreaEvent(tx, runtime.clock, { type: 'role.taken', v: 1, actor, details: { person: params.person, role: params.role } })
        return { staysThroughSettings }
      })
    },
  }),
  route({
    id: 'people.has_left',
    method: 'DELETE',
    path: '/api/v1/areas/:area/people/:person',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Somebody has left: takes every role in the area away from them, also those of the settings. Those come back when they sign in again and are still in the group. Nobody can say it about themselves.',
    params: z.object({ area: z.string(), person: Id }),
    errors: ['conflict'],
    answer: null,
    handle: async ({ runtime, area, caller, params }) => {
      const actor = personOf(caller)
      if (params.person === actor.id) throw new HttpError('conflict', 'You cannot say this about yourself. Ask another administrator of the area.')
      await runtime.store.inArea(area, async (tx) => {
        const roles = await takeEveryRole(tx, params.person)
        if (roles === 'last') throw new HttpError('conflict', 'This is the last administrator of the area. Give somebody else the role first.')
        if (roles.length === 0) throw new HttpError('not_found', 'This person has no role in the area.')
        for (const role of roles) await addAreaEvent(tx, runtime.clock, { type: 'role.taken', v: 1, actor, details: { person: params.person, role, hasLeft: true } })
        // the reports of the use name them no more from this moment on
        await forgetUsagePerson(tx, params.person, runtime.clock.now())
      })
      // the operators hear now for which agents nobody answers any more
      await runtime.identities.round(area)
    },
  }),
]
