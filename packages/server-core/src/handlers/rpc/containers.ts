/**
 * The channels of Docker and the system packages of a workspace (`containers`, MCH-5), which the cloud runner has. The
 * desktop never registers them. What each needs of the caller's role stands in `cloud-availability.ts`.
 */
import { isSystemPackageName, RPC_CHANNELS, SYSTEM_PACKAGES_MAX } from '@nexgile/shared/protocol'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { IContainersHost } from '../containers-host-interface.ts'

export function registerContainersHandlers(server: RpcServer, host: IContainersHost): void {
  server.handle(RPC_CHANNELS.containers.STATE, () => host.state())
  server.handle(RPC_CHANNELS.containers.SET_ON, (ctx, isOn: unknown) => {
    if (typeof isOn !== 'boolean') throw new Error('Docker is either on or off.')
    return host.setOn(isOn, ctx.principal?.sub)
  })
  server.handle(RPC_CHANNELS.containers.RESET, ctx => host.reset(ctx.principal?.sub))
  server.handle(RPC_CHANNELS.containers.ADD_PACKAGES, (ctx, names: unknown) => host.addPackages(packageNames(names), ctx.principal?.sub))
  server.handle(RPC_CHANNELS.containers.REMOVE_PACKAGES, (ctx, names: unknown) => host.removePackages(packageNames(names), ctx.principal?.sub))
  server.handle(RPC_CHANNELS.containers.RESET_PACKAGES, ctx => host.resetPackages(ctx.principal?.sub))

  host.onState(state => pushTyped(server, RPC_CHANNELS.containers.STATE_CHANGED, { to: 'all' }, state))
}

function packageNames(value: unknown): string[] {
  const names = Array.isArray(value) ? [...new Set(value as unknown[])] : []
  if (names.length === 0 || names.length > SYSTEM_PACKAGES_MAX) throw new Error(`Name 1 to ${SYSTEM_PACKAGES_MAX} packages.`)
  const wrong = names.find(name => typeof name !== 'string' || !isSystemPackageName(name))
  if (wrong !== undefined) throw new Error(`“${String(wrong).slice(0, 60)}” is not the name of a package.`)
  return names as string[]
}
