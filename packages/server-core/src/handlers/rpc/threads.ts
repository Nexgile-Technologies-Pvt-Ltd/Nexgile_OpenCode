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
import type { ThreadMarksPatch } from '@nexgile/shared/threads/types'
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
  RPC_CHANNELS.threads.SET_THREAD_MARKS,
  RPC_CHANNELS.threads.MARK_READ,
  RPC_CHANNELS.threads.RESOLVE_THREAD,
  RPC_CHANNELS.threads.REOPEN_THREAD,
  RPC_CHANNELS.threads.UPDATE_FROM_BASE,
  RPC_CHANNELS.threads.RETRY_SETUP,
  RPC_CHANNELS.threads.START_ANYWAY,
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

  // THR-18: the person's Rename…, Pin, Color and Snooze on a thread's Overview row. Only the page
  // sends these; the coordinator has no tool that sets them.
  server.handle(RPC_CHANNELS.threads.SET_THREAD_MARKS, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, patch: ThreadMarksPatch | null) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    if (!patch || typeof patch !== 'object') throw new Error('Nothing to change')
    return getThreadsService().setThreadMarks(workspace.id, projectIdOrSlug, threadId, patch)
  })

  // THR-18: a thread opened from the Overview, or Mark all as read.
  server.handle(RPC_CHANNELS.threads.MARK_READ, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadIds: string[]) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const ids = Array.isArray(threadIds) ? threadIds.filter((id): id is string => typeof id === 'string') : []
    getThreadsService().markThreadsRead(workspace.id, projectIdOrSlug, ids)
  })

  // THR-05: a thread's worktree. Resolve removes it unless it must stay; Reopen brings it back;
  // Update from base merges the base into its branch; a failed setup is retried or skipped.
  const threadAction = <T>(channel: string, run: (workspaceId: string, projectIdOrSlug: string, threadId: string) => Promise<T>) => {
    server.handle(channel, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string) => {
      const workspace = getWorkspaceByNameOrId(workspaceId)
      if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
      if (typeof threadId !== 'string' || !threadId) throw new Error('No thread named')
      return run(workspace.id, projectIdOrSlug, threadId)
    })
  }
  threadAction(RPC_CHANNELS.threads.RESOLVE_THREAD, (ws, p, t) => getThreadsService().runner.resolveThread(ws, p, t, 'person'))
  threadAction(RPC_CHANNELS.threads.REOPEN_THREAD, (ws, p, t) => getThreadsService().runner.reopenThread(ws, p, t))
  threadAction(RPC_CHANNELS.threads.UPDATE_FROM_BASE, (ws, p, t) => getThreadsService().runner.updateFromBase(ws, p, t))
  threadAction(RPC_CHANNELS.threads.RETRY_SETUP, (ws, p, t) => getThreadsService().runner.retrySetup(ws, p, t))
  threadAction(RPC_CHANNELS.threads.START_ANYWAY, (ws, p, t) => getThreadsService().runner.startAnyway(ws, p, t))
}
