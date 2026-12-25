/** Who the caller is, and what they may do where. The first request of the console, and of a program that tests its key. */
import { getArea, rolesInAreas, ROLES } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Id, RoleName } from '../http/fields.ts'
import { route } from '../http/routes.ts'

const Area = z.object({ id: Id, name: z.string(), roles: z.array(RoleName) })

export const meRoutes = [
  route({
    id: 'me.get',
    method: 'GET',
    path: '/api/v1/me',
    who: { kind: 'signed_in' },
    summary: 'Who is signed in or whose access key this is, with the areas and the roles there.',
    answer: z.object({ kind: z.enum(['person', 'access_key']), id: Id, name: z.string(), email: z.string().nullable(), areas: z.array(Area), version: z.string() }),
    handle: async ({ runtime, caller }) => {
      const { store, version } = runtime
      if (caller.kind === 'access_key') {
        const area = await store.inArea(caller.area, (tx) => getArea(tx))
        return { kind: 'access_key' as const, id: caller.id, name: caller.name, email: null, areas: area ? [{ id: area.id, name: area.name, roles: [caller.role] }] : [], version }
      }
      if (caller.kind !== 'person') throw new HttpError('not_signed_in', 'Sign in first.')
      const areas = new Map<string, { id: string; name: string; roles: string[] }>()
      for (const { area, areaName, role } of await store.asAdministrator((tx) => rolesInAreas(tx, caller.id))) {
        const entry = areas.get(area) ?? { id: area, name: areaName, roles: [] }
        entry.roles.push(role)
        areas.set(area, entry)
      }
      return { kind: 'person' as const, id: caller.id, name: caller.name, email: caller.email, areas: [...areas.values()], version }
    },
  }),
  route({
    id: 'area.get',
    method: 'GET',
    path: '/api/v1/areas/:area',
    who: { kind: 'roles', roles: ROLES },
    summary: 'The name and the time zone of an area.',
    answer: z.object({ id: Id, name: z.string(), timeZone: z.string() }),
    handle: async ({ runtime, area }) => {
      const found = await runtime.store.inArea(area, (tx) => getArea(tx))
      if (!found) throw new HttpError('not_found', 'There is no such area, or you have no role in it.')
      return found
    },
  }),
]
