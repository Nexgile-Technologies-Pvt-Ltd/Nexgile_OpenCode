/**
 * The desktop's language server handlers: server-core's (#28, RUN-13) with the app's one LSP manager, diagnostics
 * and server states pushed to every window, which keep their folder's.
 */

import type { RpcServer } from '@nexgile/server-core/transport'
import { registerLspHandlers as registerSharedLspHandlers } from '@nexgile/server-core/handlers/rpc/lsp'
import type { HandlerDeps } from './handler-deps'
import { getLspManager } from '../lsp'

export { HANDLED_CHANNELS } from '@nexgile/server-core/handlers/rpc/lsp'

export function registerLspHandlers(server: RpcServer, _deps: HandlerDeps): void {
  registerSharedLspHandlers(server, { manager: getLspManager(), push: 'all', readNamedFiles: true })
}
