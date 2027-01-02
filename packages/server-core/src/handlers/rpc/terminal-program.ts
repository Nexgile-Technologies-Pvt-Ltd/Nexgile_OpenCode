/**
 * What the program for the terminal asks of the engine of this computer (CLI-1, docs/terminal/README.md). Everything else it does with the
 * channels that the desktop app has. Local only: a cloud workspace has no shell of a person.
 */
import { existsSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { areHooksEnabled, areProjectHooksAllowedByPolicy } from '@nexgile/shared/hooks'
import { RPC_CHANNELS, type FolderParts } from '@nexgile/shared/protocol'
import type { EditorText, ShownCommand } from '@nexgile/shared/agent/editor'
import { CLIENT_EDITOR_READ, CLIENT_EDITOR_TERMINAL, CLIENT_EDITOR_WRITE, type RpcServer } from '@nexgile/server-core/transport'
import type { ChatEditor } from '../../sessions/session-manager/editor'
import type { HandlerDeps } from '../handler-deps'
import { buildHookTrust, resolveHooksContext } from './hooks'
import { toProjectMcpReview } from './mcp-config'

export const HANDLED_CHANNELS = [RPC_CHANNELS.terminalProgram.SHELL, RPC_CHANNELS.terminalProgram.HAND_OVER, RPC_CHANNELS.terminalProgram.FOLDER_PARTS] as const

const SessionId = z.string().min(1).max(200)
const Folder = z.string().min(1).max(32_767).refine(isAbsolute)
/** Linux gives a program 2 MB for its arguments and its environment together. */
const ShellEnv = z.record(z.string().max(1_000), z.string().max(262_144)).refine((env) => Object.keys(env).length <= 10_000)

/** What the editor does for the chat, where the program speaks for one (CLI-3). */
const Editor = z.strictObject({ readsFiles: z.boolean(), writesFiles: z.boolean(), hasTerminals: z.boolean().optional() })
const ServerName = z.string().min(1).max(200)
const ServerWords = z.string().max(32_767)
/** The MCP servers that a person entered in that editor. They are never stored or logged. */
const EditorServers = z.array(z.union([
  z.strictObject({ name: ServerName, command: ServerWords.min(1), args: z.array(ServerWords).max(1_000), env: z.record(z.string().max(1_000), z.string().max(262_144)) }),
  z.strictObject({ name: ServerName, url: z.url({ protocol: /^https?$/ }).max(8_192), headers: z.record(z.string().max(1_000), ServerWords) }),
])).max(100)
const ShellOptions = z.strictObject({ endsWithClient: z.boolean().optional(), maxSteps: z.number().int().min(1).max(100_000).optional(), answerReader: z.enum(['person', 'program']).optional(), editor: Editor.optional(), editorServers: EditorServers.optional() })

/** By client: how to stop the chats that work only as long as it is there (`-p`, whose reader is gone when its program was ended). */
const runsOfClients = new Map<string, Map<string, () => void>>()

/** By client: how its editor is taken from the chats that were used from it. */
const editorsOfClients = new Map<string, Map<string, () => void>>()

/** The client is gone, however it ended: nobody is there to read what its runs write, and they would go on to cost money. */
export function endRunsOfClient(clientId: string): void {
  const runs = runsOfClients.get(clientId)
  runsOfClients.delete(clientId)
  for (const stop of runs?.values() ?? []) stop()
  const editors = editorsOfClients.get(clientId)
  editorsOfClients.delete(clientId)
  for (const take of editors?.values() ?? []) take()
}

/** Chats that work at the moment, by their names. Empty: the engine ends now and the one who asked may take its place. */
export interface HandOverAnswer {
  working: Array<{ id: string; name: string }>
}

/** The texts of the editor behind this client, for one chat. */
function editorText(server: RpcServer, clientId: string, sessionId: string, isWritten: boolean): EditorText {
  return {
    async read(path) {
      const text: unknown = await server.invokeClient(clientId, CLIENT_EDITOR_READ, sessionId, path)
      return typeof text === 'string' ? text : null
    },
    ...(isWritten ? { write: async (path: string, text: string) => { await server.invokeClient(clientId, CLIENT_EDITOR_WRITE, sessionId, path, text) } } : {}),
  }
}

export function registerTerminalProgramHandlers(server: RpcServer, deps: HandlerDeps): void {
  server.handle(RPC_CHANNELS.terminalProgram.SHELL, async (ctx, sessionId: unknown, env: unknown, options: unknown): Promise<boolean> => {
    const id = SessionId.parse(sessionId)
    const { endsWithClient, maxSteps, answerReader, editor, editorServers } = ShellOptions.parse(options ?? {})
    if (!deps.sessionManager.setSessionShellEnv(id, ShellEnv.parse(env))) return false
    deps.sessionManager.setStepLimit(id, maxSteps ?? null)
    deps.sessionManager.setAnswerReader(id, answerReader ?? null)
    if (endsWithClient) {
      const runs = runsOfClients.get(ctx.clientId) ?? new Map<string, () => void>()
      runsOfClients.set(ctx.clientId, runs.set(id, () => {
        // The chat is kept, and may go on in a window
        if (answerReader) deps.sessionManager.setAnswerReader(id, null)
        deps.sessionManager.cancelProcessing(id).catch((error: unknown) => {
          deps.platform.logger.warn(`[terminal] Could not stop ${id} after its program ended: ${error instanceof Error ? error.message : String(error)}`)
        })
      }))
    }
    const editors = editorsOfClients.get(ctx.clientId) ?? new Map<string, () => void>()
    editors.get(id)?.()
    editors.delete(id)
    if (editor?.readsFiles || editor?.hasTerminals || editorServers?.length) {
      const given: ChatEditor = {
        ...(editor?.readsFiles ? { text: editorText(server, ctx.clientId, id, editor.writesFiles) } : {}),
        // A terminal that does not open is no matter of the command: its output is in the chat
        ...(editor?.hasTerminals ? { show: (command: ShownCommand) => { server.invokeClient(ctx.clientId, CLIENT_EDITOR_TERMINAL, id, command).catch(() => {}) } } : {}),
        ...(editorServers?.length ? { servers: editorServers } : {}),
      }
      deps.sessionManager.setSessionEditor(id, given)
      editors.set(id, () => deps.sessionManager.takeSessionEditor(id, given))
    }
    if (editors.size) editorsOfClients.set(ctx.clientId, editors)
    else editorsOfClients.delete(ctx.clientId)
    return true
  })

  server.handle(RPC_CHANNELS.terminalProgram.HAND_OVER, async (_ctx, isStopping: unknown): Promise<HandOverAnswer> => {
    if (!deps.handOver) throw new Error('This engine makes no room for another one.')
    return deps.handOver(isStopping === true)
  })

  server.handle(RPC_CHANNELS.terminalProgram.FOLDER_PARTS, async (_ctx, workspaceId: unknown, folder: unknown): Promise<FolderParts> => {
    const place = Folder.parse(folder)
    if (!existsSync(place)) throw new Error(`There is no folder ${place}.`)
    const { workspace, projectRoot } = resolveHooksContext(SessionId.parse(workspaceId), place)
    // As when a chat begins there: from now on the folder is watched, and a person can decide about it
    const servers = deps.sessionManager.watchProjectMcp(workspace.id, workspace.rootPath, projectRoot)
    return {
      areHooksOn: areHooksEnabled() && areProjectHooksAllowedByPolicy(),
      hooks: buildHookTrust(projectRoot),
      servers: servers.servers.length ? toProjectMcpReview(servers, workspace.rootPath) : null,
    }
  })
}
