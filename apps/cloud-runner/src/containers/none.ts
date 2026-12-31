import type { IContainersHost } from '@nexgile/server-core/handlers'
import { CONTAINERS_LIMITS } from '@nexgile/shared/protocol'

/** A runner whose commands have no sandbox (a development runner): it has neither Docker nor packages of its own. */
export function noMachine(): IContainersHost {
  const refuse = () => { throw new Error('This workspace has no Docker and no system packages of its own.') }
  return {
    state: () => ({ docker: { status: 'off', memoryMb: CONTAINERS_LIMITS.memoryMb.usual, diskGb: CONTAINERS_LIMITS.diskGb.usual, diskBytes: 0, ports: [] }, packages: { status: 'off', names: [], bytes: 0 } }),
    setOn: refuse, reset: refuse, addPackages: refuse, removePackages: refuse, resetPackages: refuse,
    onState: () => {},
  }
}
