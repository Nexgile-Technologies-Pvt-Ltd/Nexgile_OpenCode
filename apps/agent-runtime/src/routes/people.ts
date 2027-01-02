/**
 * Who has which role in an area. A role comes from the settings, through a group or an address, or an administrator gave it by hand.
 * What the settings give, only the settings and the sign-in service take away, or an administrator who says that the person has left.
 */
import { dayAfter, dayOf, startOfDay } from '@nexgile/agent-runtime/ledger'
import { endedRole, VISITORS_ROLE } from '@nexgile/agent-runtime/people'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { type AreaTx, changedAt, countRoles, endSignInsOfLeaver, findPeople, forgetUsagePerson, getArea, getPerson, giveRole, hasOtherEverywhere, holdLeaver, listAbsences, listAreaPeople, listLeavers, listRoleTimes, namesOfIds, pageOf, ROLE_ENDS, ROLES, rolesOf, rolesOfOthers, takeEveryRole, takeRole, todayOf } from '@nexgile/agent-runtime/store'
import { forgetRunsOfLeavers } from '@nexgile/agent-runtime/usage'
import { z } from 'zod'
import type { Caller, PersonCaller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Cursor, cursorOf, Day, Id, reason, RoleName, Search, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { isCountedByPerson } from '../runs/of-one-person.ts'
import { packagesForTitles } from '../runs/workflow-titles.ts'
import { Absence, absenceOf } from './absence.ts'
import { namedRoles } from './roles-named.ts'

const PAGE = 500

/** The person of a route that only people may call. */
export function assertPerson(caller: Caller): asserts caller is PersonCaller {
  if (caller.kind !== 'person') throw new HttpError('forbidden', 'Only a person who is signed in may do this, and no access key.')
}

export function personOf(caller: Caller): { kind: 'person'; id: string } {
  assertPerson(caller)
  return { kind: 'person', id: caller.id }
}

/** The rules hold in every area, so a role in one of them is not enough. */
export function administersAll({ settings }: Runtime, caller: Caller): boolean {
  return caller.kind === 'person' && settings.areas.every(({ id }) => caller.areas.get(id)?.has('administrator') ?? false)
}

export const ChangedBy = z.object({ id: z.string(), /** Null: it was no person. */ name: z.string().nullable() })

/** The names of the people behind these ids, for whoever changed something. */
export async function namesIn({ store }: Pick<Runtime, 'store'>, area: string, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  const { people } = await store.inArea(area, (tx) => namesOfIds(tx, { people: [...new Set(ids)] }), 'people.names')
  return new Map(Object.entries(people))
}

const LastSeen = {
  /** When they signed in last. Null also where the area does not say what one person does (`usage.byPerson: false`): then only the day is told. */
  lastSeenAt: Time.nullable(),
  /** The same as a day of the area. */
  lastSeenOn: Day.nullable(),
}
function lastSeen(runtime: Runtime, area: string, { lastSeenAt: at }: { lastSeenAt: Date | null }): { lastSeenAt: Date | null; lastSeenOn: string | null } {
  return { lastSeenAt: isCountedByPerson(runtime, area) ? at : null, lastSeenOn: at && dayOf(at, runtime.settings.areas.find(({ id }) => id === area)!.timeZone) }
}

interface Given {
  personId: string
  role: string
  by: { kind: 'person'; id: string }
  why: string | null
  /** The last day of it, by the time zone of the area. Null: until somebody takes it. */
  untilDay: string | null
}

async function give(runtime: Runtime, area: string, { personId, role, by, why, untilDay }: Given): Promise<void> {
  const { store, clock } = runtime
  const person = await store.asAdministrator((tx) => getPerson(tx, personId))
  if (!person || person.deactivatedAt) throw new HttpError('not_found', 'Nobody with this id has signed in here.')
  await store.inArea(area, async (tx) => {
    const at = clock.now()
    if (untilDay !== null && untilDay < (await todayOf(tx, at))) throw new HttpError('bad_request', 'The last day is over already.', { reason: 'day_over' })
    const given = await giveRole(tx, { personId: person.id, role, by: by.id, at, reason: why, untilDay })
    if (given === 'last') throw new HttpError('conflict', 'This is the last administrator of the area who stays. Give somebody else the role without an end first.', { reason: 'last_administrator' })
    if (given === 'same') return
    await addAreaEvent(tx, clock, {
      type: 'role.given', v: 1, actor: by, details: { person: person.id, role, source: 'hand', ...(untilDay !== null && { untilDay }), ...(given === 'other_end' && { isOtherEnd: true }), ...(why !== null && { reason: why }) },
    })
  }, 'people.give_role')
}

async function take(runtime: Runtime, area: string, { personId, role, by, why }: { personId: string; role: string; by: { kind: 'person'; id: string }; why: string | null }): Promise<{ staysThroughSettings: boolean }> {
  return await runtime.store.inArea(area, async (tx) => {
    const ended = await takeRole(tx, { personId, role })
    if (ended === 'last') throw new HttpError('conflict', 'This is the last administrator of the area who stays. Give somebody else the role first, without an end.', { reason: 'last_administrator' })
    const staysThroughSettings = (await rolesOf(tx, personId)).some((one) => one.role === role && one.source === 'group')
    if (ended === 'not_there') {
      if (!staysThroughSettings) throw new HttpError('not_found', 'This person does not have this role.')
      throw new HttpError('conflict', 'This role comes from the settings of the Runtime, through a group of the sign-in service or an address. It ends there.', { reason: 'from_settings' })
    }
    await addAreaEvent(tx, runtime.clock, { type: 'role.taken', v: 1, actor: by, details: { person: personId, ...endedRole(ended), ...(why !== null && { reason: why }) } })
    return { staysThroughSettings }
  }, 'people.take_role')
}

/** Why somebody has a role. */
const RoleReason = {
  source: z.enum(['group', 'hand']),
  /** Of a role of the settings: `group:<group>` of the sign-in service, or `email`. Null: given by hand, or it was not kept yet. */
  through: z.string().nullable(),
  givenBy: ChangedBy.nullable(),
  reason: z.string().nullable(),
}
/** Of a role that was given until a day. Null: until somebody takes it. */
const UntilDay = Day.nullable()
const whoIs = (id: string | null, name: string | null) => (id === null ? null : { id, name })
const zoneOf = async (tx: AreaTx): Promise<string> => (await getArea(tx))!.timeZone

export const peopleRoutes = [
  route({
    id: 'people.list',
    method: 'GET',
    path: '/api/v1/areas/:area/people',
    who: { kind: 'roles', roles: ['administrator', 'auditor'] },
    summary: 'Everybody who has a role in the area, by name: since when they have each role, who gave it and why, or through what the settings give it.',
    query: z.object({
      role: RoleName.optional(),
      /** A part of the name or of the address, in any letters. */
      search: Search.optional(),
      /** `next` of the page before. */
      after: Id.optional(),
      limit: z.coerce.number().int().min(1).max(PAGE).default(PAGE),
    }),
    answer: z.object({
      people: z.array(z.object({ id: Id, name: z.string(), /** The name, and behind it the address when somebody else has the same name: for a sentence with nothing else beside it. */ shownName: z.string(), email: z.string().nullable(), /** Since when somebody else signs in with this address, when this person was not here since then. They get no email any more. */ addressTakenAt: Time.nullable(), ...LastSeen, /** They are away, or will be: what waits goes to those who are here. */ absence: Absence.nullable(), roles: z.array(z.object({ role: RoleName, since: Time, untilDay: UntilDay, ...RoleReason })) })),
      /** There are more people than this list has. */
      more: z.boolean(),
      next: Id.nullable(),
    }),
    handle: async ({ runtime, area, query }) => {
      // another copy of this program may have taken the change of whether people are counted
      await runtime.areaSettings.look()
      const found = await runtime.store.inArea(area, (tx) => listAreaPeople(tx, { ...query, limit: query.limit + 1 }), 'people.list')
      const [page, more] = [found.slice(0, query.limit), found.length > query.limit]
      const absences = await runtime.store.inArea(area, (tx) => listAbsences(tx, page.map(({ id }) => id), runtime.clock.now()), 'people.absences')
      const people = page.map((person) => ({ ...person, ...lastSeen(runtime, area, person), absence: absences.has(person.id) ? absenceOf(person.id, absences.get(person.id)!) : null, roles: person.roles.map(({ givenBy, givenByName, ...role }) => ({ ...role, givenBy: whoIs(givenBy, givenByName) })) }))
      return { people, more, next: more ? people.at(-1)!.id : null }
    },
  }),
  route({
    id: 'people.who_else',
    method: 'GET',
    path: '/api/v1/areas/:area/who-else',
    who: { kind: 'any_role', people: true },
    summary: 'The roles that somebody else than the caller has here. Where a second person has to agree to what the caller asked for, nobody can as long as the role is not among them.',
    answer: z.object({
      roles: z.array(z.string()),
      /** Somebody else is an administrator in every area of this Runtime. Null: the caller is not, and agrees to nothing that holds in all of them. */
      everywhere: z.boolean().nullable(),
    }),
    async handle({ runtime, area, caller }) {
      const { id } = personOf(caller)
      return {
        roles: await runtime.store.inArea(area, (tx) => rolesOfOthers(tx, id), 'people.who_else'),
        everywhere: administersAll(runtime, caller) ? await runtime.store.asAdministrator((tx) => hasOtherEverywhere(tx, { personId: id, role: 'administrator', areas: runtime.settings.areas.map((one) => one.id) })) : null,
      }
    },
  }),
  route({
    id: 'people.find',
    method: 'GET',
    path: '/api/v1/areas/:area/find-person',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Those who have signed in here with an email address, to give them a role.',
    query: z.object({ email: z.string().trim().min(3).max(320) }),
    answer: z.object({ people: z.array(z.object({ id: Id, name: z.string(), shownName: z.string(), email: z.string().nullable(), ...LastSeen })) }),
    async handle({ runtime, area, query }) {
      await runtime.areaSettings.look()
      return { people: (await runtime.store.asAdministrator((tx) => findPeople(tx, query.email))).map((person) => ({ ...person, ...lastSeen(runtime, area, person) })) }
    },
  }),
  route({
    id: 'people.give_role',
    method: 'PUT',
    path: '/api/v1/areas/:area/people/:person/roles/:role',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Gives a person a role in the area by hand, until somebody takes it. The person has to have signed in once.',
    params: z.object({ area: z.string(), person: Id, role: RoleName }),
    answer: null,
    handle: async ({ runtime, area, caller, params }) => await give(runtime, area, { personId: params.person, role: params.role, by: personOf(caller), why: null, untilDay: null }),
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
    handle: async ({ runtime, area, caller, params }) => await take(runtime, area, { personId: params.person, role: params.role, by: personOf(caller), why: null }),
  }),
  route({
    id: 'people.change_role',
    method: 'POST',
    path: '/api/v1/areas/:area/people/:person/roles',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Gives a person a role in the area by hand, or takes it back, with a reason that stands in the record. With `untilDay` the role ends by itself after that day; given again it has the other end, or none. The last administrator of an area stays.',
    params: z.object({ area: z.string(), person: Id }),
    body: z.strictObject({
      role: RoleName, do: z.enum(['give', 'take']), reason: reason('say why'),
      /** The last day of a role that is given, by the time zone of the area. Without it, the role stays until somebody takes it. */
      untilDay: Day.optional(),
    }),
    /** `last_administrator`, `from_settings`: the settings give this role, and only they take it. */
    errors: ['conflict'],
    /** `staysThroughSettings`: the settings give the person the same role, so they keep it. */
    answer: z.object({ staysThroughSettings: z.boolean() }),
    example: { body: { role: 'finance-lead', do: 'give', reason: 'Leads the team for refunds from today on.' }, answer: { staysThroughSettings: false } },
    handle: async ({ runtime, area, caller, params: { person: personId }, body: { role, do: what, reason: why, untilDay } }) => {
      const change = { personId, role, by: personOf(caller), why }
      if (what === 'take') {
        if (untilDay !== undefined) throw new HttpError('bad_request', 'A role that is taken ends at once. Give it again with its last day instead.')
        return await take(runtime, area, change)
      }
      await give(runtime, area, { ...change, untilDay: untilDay ?? null })
      return { staysThroughSettings: false }
    },
  }),
  route({
    id: 'people.roles',
    method: 'GET',
    path: '/api/v1/areas/:area/roles',
    who: { kind: 'roles', roles: ['administrator', 'auditor'] },
    summary: 'The roles of the area: the five that every area has, and those that its active packages ask for, that alone may choose a connection or that somebody has, with what each one is asked for.',
    answer: z.object({
      roles: z.array(z.object({
        role: RoleName,
        /** So many people have it now. With none, what asks for it waits for nobody. */
        people: z.int(),
        /** The packages that ask for it, by the titles of their steps, at most 20. */
        asks: z.array(z.object({ package: z.string(), title: z.string(), steps: z.array(z.string()) })),
        /** Whoever talks with an agent for people without an account has this one, so no person needs it, and `people` does not count them. */
        isOfVisitors: z.literal(true).optional(),
      })),
    }),
    handle: async ({ runtime, area }) => {
      const [named, counted, packages] = await Promise.all([namedRoles(runtime, area), runtime.store.inArea(area, countRoles, 'people.roles'), packagesForTitles(runtime, area)])
      const hasVisitors = packages.some(({ agents }) => Object.values(agents).some(({ chat }) => chat?.public !== undefined))
      const people = new Map(counted.map((one) => [one.role, one.people]))
      return { roles: [...new Set<string>([...ROLES, ...[...named.keys(), ...people.keys()].sort()])].map((role) => ({ role, people: people.get(role) ?? 0, asks: named.get(role) ?? [], ...(role === VISITORS_ROLE && hasVisitors && { isOfVisitors: true as const }) })) }
    },
  }),
  route({
    id: 'people.role_times',
    method: 'GET',
    path: '/api/v1/areas/:area/role-times',
    who: { kind: 'roles', roles: ['administrator', 'auditor'] },
    summary: 'Who had which role from when until when, who gave and took it and why. What changed last comes first. `day` leaves those that somebody had on that day.',
    query: z.object({
      person: Id.optional(),
      role: RoleName.optional(),
      /** A part of the name or of the address, in any letters. */
      search: Search.optional(),
      /** At any moment of this day, by the time zone of the area. */
      day: Day.optional(),
      /** `next` of the page before. */
      after: Cursor.optional(),
      limit: z.coerce.number().int().min(1).max(PAGE).default(50),
    }),
    answer: z.object({
      timeZone: z.string(),
      times: z.array(z.object({
        /** `name` is null for somebody who is not known here any more. */
        person: z.object({ id: Id, name: z.string().nullable(), email: z.string().nullable() }),
        role: RoleName,
        /** Null: it was given before the record of the area had it. */
        since: Time.nullable(),
        ...RoleReason,
        /** Null: they have it now. */
        until: Time.nullable(),
        untilDay: UntilDay,
        /**
         * `taken`: an administrator took it. `left`: one said that the person has left. `settings`: the settings or the group give it no more. `away`: the
         * person was not here for so long that nobody knows their groups. `closed`: the sign-in service has closed the account. `over`: it
         * was given until a day, and that day is over.
         */
        end: z.enum(ROLE_ENDS).nullable(),
        takenBy: ChangedBy.nullable(),
        takenReason: z.string().nullable(),
      })),
      next: z.string().nullable(),
    }),
    handle: async ({ runtime, area, query: { person, role, search, day, after, limit } }) =>
      await runtime.store.inArea(area, async (tx) => {
        const timeZone = await zoneOf(tx)
        const start = (text: string): Date => startOfDay(Number(text.slice(0, 4)), Number(text.slice(5, 7)), Number(text.slice(8, 10)), timeZone)
        const found = await listRoleTimes(tx, {
          ...(person !== undefined && { personId: person }), ...(role !== undefined && { role }), ...(search !== undefined && { search }), ...(day !== undefined && { during: { from: start(day), to: start(dayAfter(day, 1)) } }),
          ...(after !== undefined && { after: { at: after.at, key: after.id } }), limit: limit + 1,
        })
        const page = found.slice(0, limit)
        const last = page.at(-1)
        return {
          timeZone,
          times: page.map((one) => ({
            person: { id: one.personId, name: one.personName, email: one.personEmail }, role: one.role, since: one.since, source: one.source, through: one.through, givenBy: whoIs(one.givenBy, one.givenByName), reason: one.reason,
            until: one.until, untilDay: one.untilDay, end: one.end, takenBy: whoIs(one.takenBy, one.takenByName), takenReason: one.takenReason,
          })),
          next: found.length > limit && last ? cursorOf(changedAt(last)!, last.key) : null,
        }
      }, 'people.role_times'),
  }),
  route({
    id: 'people.has_left',
    method: 'DELETE',
    path: '/api/v1/areas/:area/people/:person',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Somebody has left: takes every role in the area away from them, also those of the settings, and signs them out when they have none in another area. Nothing gives them a role here before an administrator gives them one by hand or says that they are here again, also not a group in which they still are. Nobody can say it about themselves.',
    params: z.object({ area: z.string(), person: Id }),
    errors: ['conflict'],
    answer: null,
    handle: async ({ runtime, area, caller, params }) => {
      const actor = personOf(caller)
      if (params.person === actor.id) throw new HttpError('conflict', 'You cannot say this about yourself. Ask another administrator of the area.', { reason: 'yourself' })
      const at = runtime.clock.now()
      await runtime.store.inArea(area, async (tx) => {
        const roles = await takeEveryRole(tx, params.person)
        if (roles === 'last') throw new HttpError('conflict', 'This is the last administrator of the area who stays. Give somebody else the role first, without an end.', { reason: 'last_administrator' })
        if (roles.length === 0) throw new HttpError('not_found', 'This person has no role in the area.')
        for (const role of roles) await addAreaEvent(tx, runtime.clock, { type: 'role.taken', v: 1, actor, details: { person: params.person, ...endedRole(role), hasLeft: true } })
        // the reports of the use name them no more from this moment on
        await forgetUsagePerson(tx, params.person, at)
      })
      await runtime.store.asAdministrator((tx) => endSignInsOfLeaver(tx, params.person, at), 'people.sign_out_leaver')
      await forgetRunsOfLeavers(runtime.store, area)
      // the operators hear now for which agents nobody answers any more
      await runtime.identities.round(area)
    },
  }),
  route({
    id: 'people.leavers',
    method: 'GET',
    path: '/api/v1/areas/:area/people-who-left',
    who: { kind: 'roles', roles: ['administrator', 'auditor'] },
    summary: 'Of whom an administrator has said that they have left, the last one first, as long as nobody has given them a role here since or said that they are back.',
    query: z.object({
      /** A part of the name or of the address, in any letters. */
      search: Search.optional(),
      /** `next` of the page before. */
      before: z.coerce.number().int().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(PAGE).default(50),
    }),
    answer: z.object({
      people: z.array(z.object({
        id: Id, name: z.string(), shownName: z.string(), email: z.string().nullable(), leftAt: Time, saidBy: ChangedBy.nullable(),
        /** When they were here for the last time, if that was later: their account at the sign-in service is still open. */
        seenSince: Time.nullable(),
      })),
      next: z.int().nullable(),
    }),
    handle: async ({ runtime, area, query: { search, before, limit } }) => {
      const found = await runtime.store.inArea(area, (tx) => listLeavers(tx, { ...(search !== undefined && { search }), ...(before !== undefined && { before }), limit: limit + 1 }), 'people.leavers')
      const { page, last } = pageOf(found, limit)
      return { people: page.map(({ personId, name, shownName, email, leftAt, saidBy, saidByName, seenSince }) => ({ id: personId, name, shownName, email, leftAt, saidBy: whoIs(saidBy, saidByName), seenSince })), next: last?.number ?? null }
    },
  }),
  route({
    id: 'people.is_back',
    method: 'POST',
    path: '/api/v1/areas/:area/people/:person/back',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Somebody who had left is here again, or never left: from their next sign-in on they have the roles that the settings give to their groups and their address. Roles that were given by hand are given anew.',
    params: z.object({ area: z.string(), person: Id }),
    answer: null,
    handle: async ({ runtime, area, caller, params: { person } }) => {
      const actor = personOf(caller)
      await runtime.store.inArea(area, async (tx) => {
        if (!(await holdLeaver(tx, person))) throw new HttpError('not_found', 'Nobody has said of this person that they have left, or they are here again already.')
        await addAreaEvent(tx, runtime.clock, { type: 'person.back', v: 1, actor, details: { person } })
      }, 'people.is_back')
    },
  }),
]
