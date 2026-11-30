/**
 * The desktop's Run and Debug handlers: server-core's (#22, RUN-13) with the app's debug manager in the main
 * process, state and output pushed to every window; views filter by key.
 */

import type { RpcServer } from '@nexgile/server-core/transport'
import { registerDebugHandlers as registerSharedDebugHandlers } from '@nexgile/server-core/handlers/rpc/debug'
import type { HandlerDeps } from './handler-deps'
import { getDebugManager, readLaunchConfigs } from '../debug'

export { HANDLED_CHANNELS } from '@nexgile/server-core/handlers/rpc/debug'

export function registerDebugHandlers(server: RpcServer, _deps: HandlerDeps): void {
  registerSharedDebugHandlers(server, { manager: getDebugManager(), launchConfigs: readLaunchConfigs, push: 'all' })
}
