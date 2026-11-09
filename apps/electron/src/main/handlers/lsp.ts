/**
 * Language server handlers (desktop only, #28): the editor's open files go to LSP servers in the
 * main process; their diagnostics and states are pushed to every window, which keep their folder's.
 */

import { RPC_CHANNELS, type LspContentChange, type LspTextDocument } from '@nexgile/shared/protocol'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from './handler-deps'
import { getLspManager } from '../lsp'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.lsp.DID_OPEN,
  RPC_CHANNELS.lsp.DID_CHANGE,
  RPC_CHANNELS.lsp.DID_CLOSE,
  RPC_CHANNELS.lsp.GET_STATE,
] as const

export function registerLspHandlers(server: RpcServer, _deps: HandlerDeps): void {
  const lsp = getLspManager()
  lsp.setEvents({
    onDiagnostics: (diagnostics) => pushTyped(server, RPC_CHANNELS.lsp.DIAGNOSTICS, { to: 'all' }, diagnostics),
    onStatus: (status) => pushTyped(server, RPC_CHANNELS.lsp.STATUS, { to: 'all' }, status),
  })

  server.handle(RPC_CHANNELS.lsp.DID_OPEN, (ctx, document: LspTextDocument) => lsp.didOpen(ctx.clientId, document))

  server.handle(RPC_CHANNELS.lsp.DID_CHANGE, (_ctx, root: string, path: string, version: number, changes: LspContentChange[]) =>
    lsp.didChange(root, path, version, changes))

  server.handle(RPC_CHANNELS.lsp.DID_CLOSE, (ctx, root: string, path: string) => lsp.didClose(ctx.clientId, root, path))

  server.handle(RPC_CHANNELS.lsp.GET_STATE, (_ctx, root: string) => lsp.getState(root))
}
