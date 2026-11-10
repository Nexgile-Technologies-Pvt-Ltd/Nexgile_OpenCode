/**
 * Threads in projects (THR-01, issue #142): the `threads.*` settings and a project's chat and
 * threads for the project page's Chat, Threads and Overview tabs.
 *
 * Registering these handlers reads nothing: the threads service starts on the first request
 * that needs it (lazy start, so app start-up does not change with the number of projects).
 */

import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getThreadsSettings, getWorkspaceByNameOrId } from '@nexgile/shared/config'
import type { ThreadsSettings } from '@nexgile/shared/threads/settings'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { configureThreadsService, getThreadsService } from '../../threads/service'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.threads.GET_SETTINGS,
  RPC_CHANNELS.threads.SET_SETTINGS,
  RPC_CHANNELS.threads.GET_PROJECT,
  RPC_CHANNELS.threads.GET_SUMMARIES,
  RPC_CHANNELS.threads.CHECK_GITHUB_CLI,
  RPC_CHANNELS.threads.SEND_MESSAGE,
  RPC_CHANNELS.threads.OPEN_PROJECT,
  RPC_CHANNELS.threads.STOP_THREAD,
] as const

export function registerThreadsHandlers(server: RpcServer, deps: HandlerDeps): void {
  const log = deps.platform.logger

  configureThreadsService(() => ({
    resolveWorkspaceRoot: (workspaceId) => getWorkspaceByNameOrId(workspaceId)?.rootPath ?? null,
    sessions: deps.sessionManager,
    settings: getThreadsSettings,
    onChanged: (event) => {
      pushTyped(server, RPC_CHANNELS.threads.CHANGED, { to: 'workspace', workspaceId: event.workspaceId }, event)
    },
    log: { info: (m) => log.info(m), warn: (m) => log.warn(m) },
  }))

  server.handle(RPC_CHANNELS.threads.GET_SETTINGS, async () => {
    const { getThreadsSettings } = await import('@nexgile/shared/config/storage')
    return getThreadsSettings()
  })

  server.handle(RPC_CHANNELS.threads.SET_SETTINGS, async (_ctx, patch: Partial<ThreadsSettings> | null) => {
    const { setThreadsSettings } = await import('@nexgile/shared/config/storage')
    const next = setThreadsSettings(patch ?? {})
    pushTyped(server, RPC_CHANNELS.threads.SETTINGS_CHANGED, { to: 'all' }, next)
    return next
  })

  // The project page's Chat, Threads and Overview: the project's chat, its threads, and whether
  // its folder may take a thread. Starts the threads service on first use.
  server.handle(RPC_CHANNELS.threads.GET_PROJECT, async (_ctx, workspaceId: string, projectIdOrSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    return getThreadsService().getProjectState(workspace.id, projectIdOrSlug)
  })

  // THR-02: each project's line on the Projects page ("2 working · 1 needs you").
  server.handle(RPC_CHANNELS.threads.GET_SUMMARIES, async (_ctx, workspaceId: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    return getThreadsService().getSummaries(workspace.id)
  })

  // THR-02: New project's "Before you start" while "Threads open pull requests on GitHub" is
  // ticked: is gh installed and signed in. Runs where the workspace lives, like the folder check.
  server.handle(RPC_CHANNELS.threads.CHECK_GITHUB_CLI, async (_ctx, _workspaceId: string, folder?: string) => {
    const { checkGitHubCli } = await import('../../threads/github-cli-check')
    return checkGitHubCli(folder)
  })

  // THR-03: the person writes to the project's coordinator. The message is recorded at once and
  // the coordinator answers in the background (its reply and thread cards arrive as threads:changed).
  server.handle(RPC_CHANNELS.threads.SEND_MESSAGE, async (_ctx, workspaceId: string, projectIdOrSlug: string, text: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    if (typeof text !== 'string' || !text.trim()) throw new Error('The message is empty')
    return getThreadsService().coordinator.postMessage(workspace.id, projectIdOrSlug, text)
  })

  // THR-03: a project page opened. A project made while Threads was on takes its first look once.
  server.handle(RPC_CHANNELS.threads.OPEN_PROJECT, async (_ctx, workspaceId: string, projectIdOrSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const service = getThreadsService()
    const result = service.coordinator.firstOpen(workspace.id, projectIdOrSlug)
    // THR-04: Queued threads start once they have a place (after a restart, or once the folder is trusted).
    void service.runner.schedule(workspace.id, projectIdOrSlug)
    return result
  })

  // THR-04: Stop on a thread's card. A Working thread is interrupted; a Queued one leaves the queue.
  server.handle(RPC_CHANNELS.threads.STOP_THREAD, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    await getThreadsService().runner.stop(workspace.id, projectIdOrSlug, threadId)
  })
}
