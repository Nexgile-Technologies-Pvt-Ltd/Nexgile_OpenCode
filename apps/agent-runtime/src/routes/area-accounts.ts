/**
 * The account of an area at a business system, for a connection with `sign_in: { area: ... }`: an administrator agrees once on a page of the
 * system's service, and everything that the area does there happens with this account. (docs/agents/ready-connections.md)
 */
import { orLater } from '@nexgile/agent-runtime/engine'
import { HttpError } from '../http/errors.ts'
import { route } from '../http/routes.ts'
import { beginConnecting, ConnectionPath, To } from './connect.ts'
import { personOf } from './people.ts'

const administrator = { who: { kind: 'roles', roles: ['administrator'], people: true }, feature: 'connections', params: ConnectionPath, errors: ['not_found'] } as const

export const areaAccountRoutes = [
  route({
    ...administrator,
    id: 'connections.connect',
    method: 'POST',
    path: '/api/v1/areas/:area/connections/:connection/connect',
    summary: 'Sends the browser to the sign-in service of the business system, where an administrator agrees for the area. It is the target of a form, not of a script. `to` is the page to come back to, a path below this Runtime.',
    query: To,
    answer: { own: 'The way to the service', status: 303 },
    async handle(ctx) {
      const { area, params: { connection }, query, caller } = ctx
      const way = await beginConnecting(ctx, { whose: 'area', area, connection, person: personOf(caller).id, to: query.to })
      if (way === null) throw new HttpError('not_found', 'There is no such connection in this area on which an administrator connects an account for the area.')
      return way
    },
  }),
  route({
    ...administrator,
    id: 'connections.take_back_account',
    method: 'DELETE',
    path: '/api/v1/areas/:area/connections/:connection/account',
    summary: 'Takes the account of the area back. It is deleted here, and the next call with it is refused. What the business system keeps about it, you end there.',
    answer: null,
    async handle({ runtime, area, params: { connection }, caller }) {
      const { id } = personOf(caller)
      if (!(await runtime.areaAccess.takeBack(area, connection, id))) throw new HttpError('not_found', 'No account of the area is connected to this.')
      // it is taken back already. The operators hear what does not work without it with the next round, when the database is away now
      await orLater(() => runtime.readyConnections.tell(area))
      runtime.log.info('account_taken_back', { area, connection, by: id })
    },
  }),
]
