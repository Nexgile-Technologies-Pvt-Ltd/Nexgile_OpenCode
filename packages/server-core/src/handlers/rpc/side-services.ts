/**
 * The channels of the databases beside a workspace (`sideServices`, MCH-6), which the cloud runner has. The desktop never registers them. What each
 * needs of the caller's role stands in `cloud-availability.ts`.
 */
import { isSideServiceKind, RPC_CHANNELS, SIDE_SERVICE_LIMITS, type SideServiceChoice, type SideServiceKind } from '@nexgile/shared/protocol'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { ISideServicesHost } from '../side-services-host-interface.ts'

export function registerSideServicesHandlers(server: RpcServer, host: ISideServicesHost): void {
  server.handle(RPC_CHANNELS.sideServices.STATE, () => host.state())
  server.handle(RPC_CHANNELS.sideServices.SET, (ctx, kind: unknown, choice: unknown, seen: unknown) => host.set(kindOf(kind), choiceOf(choice), ctx.principal?.sub, seen === undefined || seen === null ? undefined : choiceOf(seen)))
  server.handle(RPC_CHANNELS.sideServices.EMPTY, (ctx, kind: unknown) => host.empty(kindOf(kind), ctx.principal?.sub))
  server.handle(RPC_CHANNELS.sideServices.LOG, (_ctx, kind: unknown) => ({ lines: host.log(kindOf(kind)) }))

  host.onState(state => pushTyped(server, RPC_CHANNELS.sideServices.STATE_CHANGED, { to: 'all' }, state))
}

function kindOf(value: unknown): SideServiceKind {
  if (!isSideServiceKind(value)) throw new Error('There is PostgreSQL, MySQL and Redis.')
  return value
}

/** Its shape alone: which versions, ports and names there can be is the host's to say. Nothing else of it is kept. */
function choiceOf(value: unknown): SideServiceChoice {
  const { isOn, version, port, fill, variables } = (value !== null && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const isShort = (text: unknown, max: number): text is string => typeof text === 'string' && text.length <= max
  if (
    typeof isOn !== 'boolean' || !isShort(version, 20) || typeof port !== 'number' || !isShort(fill, SIDE_SERVICE_LIMITS.fillPath)
    || !Array.isArray(variables) || variables.length > SIDE_SERVICE_LIMITS.variables || !variables.every(name => isShort(name, 100))
  ) throw new Error('A database is chosen with on or off, a version, a port, a file that fills it and the names of variables.')
  return { isOn, version, port, fill, variables: variables as string[] }
}
