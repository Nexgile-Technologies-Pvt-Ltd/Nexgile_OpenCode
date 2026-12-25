/** Who the caller is, and what they may do where. The first request of the console, and of a program that tests its key. */
import { getArea, rolesInAreas, ROLES } from '@nexgile/agent-runtime/store'
import { CONTENT_CHECK_LIMITS, DEFAULT_CONTENT_POLICY } from '@nexgile/agent-runtime/content-checks'
import { CONTENT_KINDS, CONTENT_MARKS, CONTENT_PLACES, CONTENT_RULES } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Id, RoleName } from '../http/fields.ts'
import { route } from '../http/routes.ts'

/** The same schema under each name. */
const record = <K extends string, T extends z.ZodType>(names: readonly K[], value: T) => Object.fromEntries(names.map((name) => [name, value])) as Record<K, T>

const Area = z.object({ id: Id, name: z.string(), roles: z.array(RoleName) })

const Content = z.object({
  /** What happens with each kind of value, in each place on its way. */
  places: z.object(record(CONTENT_PLACES, z.object(record(CONTENT_KINDS, z.enum(CONTENT_RULES))))),
  /** What a sign of a hidden order leads to. */
  marks: z.object(record(CONTENT_MARKS, z.enum(['approval', 'note']))),
  /** What nobody looks at. */
  limits: z.array(z.enum(CONTENT_CHECK_LIMITS)),
})

export const meRoutes = [
  route({
    id: 'me.get',
    method: 'GET',
    path: '/api/v1/me',
    who: { kind: 'signed_in' },
    summary: 'Who is signed in or whose access key this is, with the areas and the roles there.',
    answer: z.object({ kind: z.enum(['person', 'access_key']), id: Id, name: z.string(), email: z.string().nullable(), areas: z.array(Area), version: z.string(), /** It runs on the machine of a developer, with made-up people, and every run is a test. */ development: z.boolean() }),
    handle: async ({ runtime, caller }) => {
      const { store, version, settings } = runtime
      const development = settings.development !== null
      if (caller.kind === 'access_key') {
        const area = await store.inArea(caller.area, (tx) => getArea(tx))
        return { kind: 'access_key' as const, id: caller.id, name: caller.name, email: null, areas: area ? [{ id: area.id, name: area.name, roles: [caller.role] }] : [], version, development }
      }
      if (caller.kind !== 'person') throw new HttpError('not_signed_in', 'Sign in first.')
      const areas = new Map<string, { id: string; name: string; roles: string[] }>()
      for (const { area, areaName, role } of await store.asAdministrator((tx) => rolesInAreas(tx, caller.id))) {
        const entry = areas.get(area) ?? { id: area, name: areaName, roles: [] }
        entry.roles.push(role)
        areas.set(area, entry)
      }
      return { kind: 'person' as const, id: caller.id, name: caller.name, email: caller.email, areas: [...areas.values()], version, development }
    },
  }),
  route({
    id: 'area.get',
    method: 'GET',
    path: '/api/v1/areas/:area',
    who: { kind: 'roles', roles: ROLES },
    summary: 'The name and the time zone of an area, and what is looked for in its texts.',
    answer: z.object({ id: Id, name: z.string(), timeZone: z.string(), content: Content }),
    handle: async ({ runtime, area }) => {
      const found = await runtime.store.inArea(area, (tx) => getArea(tx))
      if (!found) throw new HttpError('not_found', 'There is no such area, or you have no role in it.')
      const { places, marks } = runtime.settings.areas.find(({ id }) => id === area)?.content ?? DEFAULT_CONTENT_POLICY
      return { id: found.id, name: found.name, timeZone: found.timeZone, content: { places, marks, limits: [...CONTENT_CHECK_LIMITS] } }
    },
  }),
]
