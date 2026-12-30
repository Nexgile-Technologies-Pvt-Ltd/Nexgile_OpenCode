/**
 * HND-03 (#435): the `workItems:*` handlers register every channel they serve, start nothing at app start (the threads
 * service starts only when something asks for it; the runs follow their threads from then on), check what Start takes
 * from the view, and hand it to the service.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { WorkItemStartOptions } from '@nexgile/shared/cloud/work-items'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { configureThreadsService, getThreadsService, resetThreadsServiceForTests, threadsServiceStarted, type ThreadsServiceHost } from '../../../threads/service'
import type { WorkItemThreadChanged } from '../../../threads/work-item-events'
import { DesktopWorkItemsService } from '../../../work-items/desktop-service'
import { HANDLED_CHANNELS, registerWorkItemsHandlers, setWorkItemsServiceForTests } from '../work-items'

function fakeServer() {
  const handlers = new Map<string, HandlerFn>()
  const server: RpcServer = {
    handle: (channel, handler) => { handlers.set(channel, handler) },
    push: () => {},
    invokeClient: async () => undefined,
    hasClientCapability: () => false,
    findClientsWithCapability: () => [],
  }
  const call = (channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`no handler for ${channel}`)
    const ctx: RequestContext = { clientId: 'renderer', workspaceId: 'ws-1', webContentsId: null }
    return Promise.resolve(handler(ctx, ...args))
  }
  return { server, handlers, call }
}

class RecordingService extends DesktopWorkItemsService {
  readonly started: Array<[string, string, WorkItemStartOptions]> = []
  readonly changes: WorkItemThreadChanged[] = []
  override async startThread(workspaceId: string, key: string, options: WorkItemStartOptions = {}) {
    this.started.push([workspaceId, key, options])
    return { ok: true as const, projectId: 'p', threadId: 't' }
  }
  override async threadChanged(change: WorkItemThreadChanged) {
    this.changes.push(change)
  }
}

const deps = { platform: { logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } } } as never

// An earlier file of the same run may have left a service started (seen after `registration-profiles.test.ts`)
beforeEach(resetThreadsServiceForTests)
afterEach(() => {
  setWorkItemsServiceForTests(null)
  resetThreadsServiceForTests()
})

describe('workItems handlers', () => {
  it('serve every workItems channel but the push, and start nothing at registration', async () => {
    const service = new RecordingService({ workspace: () => null })
    setWorkItemsServiceForTests(service)
    configureThreadsService(() => ({ resolveWorkspaceRoot: () => null, workspaceRoots: () => [], onChanged: () => {} }) as unknown as ThreadsServiceHost)
    const { server, handlers, call } = fakeServer()
    registerWorkItemsHandlers(server, deps)

    const expected = Object.values(RPC_CHANNELS.workItems).filter(channel => channel !== RPC_CHANNELS.workItems.CHANGED).sort()
    expect([...HANDLED_CHANNELS].sort()).toEqual(expected)
    expect([...handlers.keys()].sort()).toEqual(expected)
    expect(threadsServiceStarted()).toBe(false)

    // Start takes only what it knows, checked
    await call(RPC_CHANNELS.workItems.START_THREAD, 'ws-1', 'NEX-2', { projectId: 'p1', takeOver: true, wholeStory: true, openPullRequest: false, mode: 'chat', extra: 1 })
    expect(service.started).toEqual([['ws-1', 'NEX-2', { projectId: 'p1', takeOver: true, wholeStory: true, openPullRequest: false }]])
    await expect(call(RPC_CHANNELS.workItems.START_THREAD, 'ws-1', 'NEX-2', 'folder')).rejects.toThrow('must be an object')
    await expect(call(RPC_CHANNELS.workItems.START_THREAD, 'ws-1', '', {})).rejects.toThrow('work item key')
    await expect(call(RPC_CHANNELS.workItems.START_THREAD, 'ws-1', 'NEX-2', { folder: 'x'.repeat(5000) })).rejects.toThrow('at most 4096')

    // Once something starts the threads service, the runs hear their threads
    const threads = getThreadsService()
    const change: WorkItemThreadChanged = { workspaceId: 'ws-1', projectId: 'p', runId: 'desktop-1', threadId: 't', state: 'working', spentUsd: 0, at: '' }
    ;(threads as unknown as { workItemListeners: Set<(c: WorkItemThreadChanged) => void> }).workItemListeners.forEach(listener => listener(change))
    expect(service.changes).toEqual([change])
    expect(threads.workItemEvents).not.toBeNull()
    threads.workItemEvents?.dispose()
  })
})
