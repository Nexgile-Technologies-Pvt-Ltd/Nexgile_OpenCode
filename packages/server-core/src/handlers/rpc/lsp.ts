/**
 * Language server handlers (#28): the editor's open files go to LSP servers; their diagnostics and states are pushed
 * back. The desktop's main process and the cloud runner (RUN-13) both serve them from one `LspManager`.
 *
 * Pushes:
 * - `push: 'all'` (desktop): to every window, which keep their folder's.
 * - `push: 'attached'` (cloud): a folder's diagnostics and server states go only to the clients that have a file of
 *   that folder open. `lsp:didOpen` attaches a client to the file's folder; closing its last file there, or
 *   disconnecting ({@link detachLspClient}), detaches it, and a disconnect closes its files in the manager.
 */

import { RPC_CHANNELS, type LspAnswer, type LspAskRequest, type LspContentChange, type LspOpenResult, type LspRootState, type LspTextDocument } from '@nexgile/shared/protocol'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { LspManager } from '../../lsp/lsp-manager'
import { rememberNamedFiles } from './named-files'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.lsp.DID_OPEN,
  RPC_CHANNELS.lsp.DID_CHANGE,
  RPC_CHANNELS.lsp.DID_CLOSE,
  RPC_CHANNELS.lsp.GET_STATE,
  RPC_CHANNELS.lsp.ASK,
  RPC_CHANNELS.lsp.DID_SAVE,
] as const

/** Where diagnostics and server states go: every client (desktop) or the clients with files open in the folder (cloud) */
export type LspPushMode = 'all' | 'attached'

/** The manager parts the handlers use (the runner passes one that checks paths and sizes first; tests a fake) */
export interface LspHandlerManager {
  setEvents: LspManager['setEvents']
  didOpen(clientId: string, document: LspTextDocument): LspOpenResult | Promise<LspOpenResult>
  didChange(clientId: string, root: string, path: string, version: number, changes: LspContentChange[]): void | Promise<void>
  didClose(clientId: string, root: string, path: string): void | Promise<void>
  getState(root: string): LspRootState | Promise<LspRootState>
  ask(request: LspAskRequest): Promise<LspAnswer>
  didSave(root: string, paths: readonly string[]): void
  releaseClient(clientId: string): void
}

export interface LspHandlerOptions {
  manager: LspHandlerManager
  push: LspPushMode
  /** The editor may read a file that a server names, wherever it is: the source of a library (desktop) */
  readNamedFiles?: boolean
}

export interface LspHandlers {
  /** A client went away: detach it and close its files in the manager */
  detachClient(clientId: string): void
  /** The clients a folder's pushes go to, in `attached` mode */
  attachedClients(root: string): string[]
  /** Stops pushing and forgets the attachments (the server stops) */
  dispose(): void
}

/** The `attached` registrations' detach functions, for {@link detachLspClient} */
const detachers = new Set<(clientId: string) => void>()

/** Detaches a disconnected client everywhere (the runner's disconnect cleanup). Does nothing with `push: 'all'`. */
export function detachLspClient(clientId: string): void {
  for (const detach of detachers) detach(clientId)
}

export function registerLspHandlers(server: RpcServer, options: LspHandlerOptions): LspHandlers {
  const { manager, push } = options

  /** folder -> client -> the paths it has open there (`attached` mode only) */
  const attached = new Map<string, Map<string, Set<string>>>()

  const attach = (root: string, clientId: string, path: string): void => {
    let clients = attached.get(root)
    if (!clients) {
      clients = new Map()
      attached.set(root, clients)
    }
    let paths = clients.get(clientId)
    if (!paths) {
      paths = new Set()
      clients.set(clientId, paths)
    }
    paths.add(path)
  }

  const detachPath = (root: string, clientId: string, path: string): void => {
    const clients = attached.get(root)
    const paths = clients?.get(clientId)
    if (!clients || !paths) return
    paths.delete(path)
    if (paths.size === 0) clients.delete(clientId)
    if (clients.size === 0) attached.delete(root)
  }

  const detachClient = (clientId: string): void => {
    for (const [root, clients] of [...attached]) {
      clients.delete(clientId)
      if (clients.size === 0) attached.delete(root)
    }
    manager.releaseClient(clientId)
  }

  const attachedClients = (root: string): string[] => [...(attached.get(root)?.keys() ?? [])]

  const pushToRoot = (root: string, send: (target: { to: 'all' } | { to: 'client'; clientId: string }) => void): void => {
    if (push === 'all') {
      send({ to: 'all' })
      return
    }
    for (const clientId of attachedClients(root)) send({ to: 'client', clientId })
  }

  manager.setEvents({
    onDiagnostics: (diagnostics) => pushToRoot(diagnostics.root, target => pushTyped(server, RPC_CHANNELS.lsp.DIAGNOSTICS, target, diagnostics)),
    onStatus: (status) => pushToRoot(status.root, target => pushTyped(server, RPC_CHANNELS.lsp.STATUS, target, status)),
  })

  if (push === 'attached') detachers.add(detachClient)

  server.handle(RPC_CHANNELS.lsp.DID_OPEN, async (ctx, document: LspTextDocument) => {
    // Attached before the manager runs, so a server that starts at once already reaches this client
    const attachedNow = push === 'attached' && typeof document?.root === 'string' && typeof document?.path === 'string'
    if (attachedNow) attach(document.root, ctx.clientId, document.path)
    try {
      return await manager.didOpen(ctx.clientId, document)
    } catch (error) {
      if (attachedNow) detachPath(document.root, ctx.clientId, document.path)
      throw error
    }
  })

  server.handle(RPC_CHANNELS.lsp.DID_CHANGE, (ctx, root: string, path: string, version: number, changes: LspContentChange[]) =>
    manager.didChange(ctx.clientId, root, path, version, changes))

  server.handle(RPC_CHANNELS.lsp.DID_CLOSE, async (ctx, root: string, path: string) => {
    await manager.didClose(ctx.clientId, root, path)
    if (push === 'attached') detachPath(root, ctx.clientId, path)
  })

  server.handle(RPC_CHANNELS.lsp.GET_STATE, (_ctx, root: string) => manager.getState(root))

  server.handle(RPC_CHANNELS.lsp.ASK, async (_ctx, request: LspAskRequest) => {
    const answer = await manager.ask(request)
    if (options.readNamedFiles) rememberNamedFiles((answer.places ?? []).map(place => place.path))
    return answer
  })

  server.handle(RPC_CHANNELS.lsp.DID_SAVE, (_ctx, root: string, paths: string[]) => manager.didSave(root, paths))

  return {
    detachClient,
    attachedClients,
    dispose() {
      detachers.delete(detachClient)
      attached.clear()
      manager.setEvents({ onDiagnostics: () => {}, onStatus: () => {} })
    },
  }
}
