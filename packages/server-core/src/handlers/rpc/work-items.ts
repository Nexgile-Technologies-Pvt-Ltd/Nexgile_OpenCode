/**
 * The desktop's Work items (HND-03, #435): the `workItems:*` channels, all local only. The service reads and changes
 * the person's items through the workspace's `nexgile-specs` source and starts them here as threads or spec tasks;
 * `workItems:changed` tells the view an item (or the list) changed. The runs follow their threads once the threads
 * service started (nothing here starts it) and their tasks through the specs handler.
 */

import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import {
  DESKTOP_SET_STATUSES,
  type DesktopSetStatus,
  type WorkItemGetResult,
  type WorkItemLocalTarget,
  type WorkItemsListFilter,
  type WorkItemsListResult,
  type WorkItemsResult,
  type WorkItemSetStatusResult,
  type WorkItemStartOptions,
  type WorkItemStartResult,
} from '@nexgile/shared/cloud/work-items'
import { getThreadsSettings } from '@nexgile/shared/config/storage'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { DesktopWorkItemsService } from '../../work-items/desktop-service'
import { whenThreadsServiceStarts } from '../../threads/service'
import { onCloudSpecsSignedIn, onCloudSpecsSignedOut } from './cloud-specs'
import { onSpecTasksChanged, startSpecTasks } from './specs'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.workItems.LIST,
  RPC_CHANNELS.workItems.GET,
  RPC_CHANNELS.workItems.SET_STATUS,
  RPC_CHANNELS.workItems.START_THREAD,
  RPC_CHANNELS.workItems.START_SPEC_TASK,
  RPC_CHANNELS.workItems.LOCAL_TARGETS,
  RPC_CHANNELS.workItems.RETRY,
] as const

let service: DesktopWorkItemsService | null = null

/** The process's service (made by the handlers' registration). */
export function workItemsService(): DesktopWorkItemsService | null {
  return service
}

/** Tests: replace the service. */
export function setWorkItemsServiceForTests(next: DesktopWorkItemsService | null): void {
  service = next
}

/** The diagnostics export's counts: sync calls, the outbox's size and sends, runs going (null before registration). */
export function workItemsDiagnostics(): ReturnType<DesktopWorkItemsService['diagnostics']> | null {
  return service?.diagnostics() ?? null
}

function workspaceIdOf(ctx: { workspaceId?: string | null }, value: unknown): string {
  const id = typeof value === 'string' && value ? value : ctx.workspaceId
  if (!id) throw new Error('No workspace given')
  return id
}

/** A work item key (`NEX-12`) or id, as HND-01 takes it. */
function keyOf(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 100) throw new Error('A work item key such as NEX-12 is needed')
  return value
}

function organisationOf(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string' || value.length > 40) throw new Error('The organisation must be its slug')
  return value
}

function filterOf(value: unknown): WorkItemsListFilter {
  if (value === undefined || value === null) return {}
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('The filter must be an object')
  const raw = value as Record<string, unknown>
  const filter: WorkItemsListFilter = {}
  if (raw.assignee === 'me' || raw.assignee === 'unassigned' || raw.assignee === 'anyone') filter.assignee = raw.assignee
  if (Array.isArray(raw.status)) filter.status = raw.status.filter((s): s is NonNullable<WorkItemsListFilter['status']>[number] => typeof s === 'string') as WorkItemsListFilter['status']
  if (typeof raw.project === 'string' && raw.project) filter.project = raw.project
  const organisation = organisationOf(raw.organisation)
  if (organisation) filter.organisation = organisation
  if (typeof raw.cursor === 'string' && raw.cursor) filter.cursor = raw.cursor
  return filter
}

/** What **Start** takes from the view. */
function startOptionsOf(value: unknown): WorkItemStartOptions {
  if (value === undefined || value === null) return {}
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('The start options must be an object')
  const raw = value as Record<string, unknown>
  const organisation = organisationOf(raw.organisation)
  const text = (v: unknown, name: string, max: number): string | undefined => {
    if (v === undefined || v === null || v === '') return undefined
    if (typeof v !== 'string' || v.length > max) throw new Error(`${name} must be text of at most ${max} characters`)
    return v
  }
  const projectId = text(raw.projectId, 'The project', 200)
  const folder = text(raw.folder, 'The folder', 4096)
  return {
    ...(organisation ? { organisation } : {}),
    ...(projectId ? { projectId } : {}),
    ...(folder ? { folder } : {}),
    ...(raw.takeOver === true ? { takeOver: true } : {}),
    ...(raw.wholeStory === true ? { wholeStory: true } : {}),
    ...(raw.openPullRequest === false ? { openPullRequest: false } : {}),
  }
}

export function registerWorkItemsHandlers(server: RpcServer, deps: HandlerDeps): void {
  const logger = deps.platform.logger
  service ??= new DesktopWorkItemsService({
    log: { info: message => logger.info(message), warn: message => logger.warn(message) },
    changed: (workspaceId, key) => pushTyped(server, RPC_CHANNELS.workItems.CHANGED, { to: 'workspace', workspaceId }, workspaceId, key),
    threadsEnabled: () => getThreadsSettings().enabled,
    runSpecTask: async (workspaceId, specName, input) => {
      await startSpecTasks(workspaceId, specName, input)
    },
  })
  const items = service
  onCloudSpecsSignedOut(workspaceId => items.signedOut(workspaceId))
  onCloudSpecsSignedIn(workspaceId => items.signedIn(workspaceId))
  // A run's thread tells its item what it does: only once something started the threads service (a start here does)
  whenThreadsServiceStarts(threads => {
    threads.onWorkItemThreadChanged(change => {
      void items.threadChanged(change).catch(error => logger.warn(`[work-items] thread change not synced: ${error instanceof Error ? error.message : String(error)}`))
    })
  })
  onSpecTasksChanged((workspaceId, tasksMdPath) => {
    void items.specTasksChanged(workspaceId, tasksMdPath).catch(error => logger.warn(`[work-items] spec task change not synced: ${error instanceof Error ? error.message : String(error)}`))
  })

  server.handle(RPC_CHANNELS.workItems.LIST, async (ctx, workspaceId: unknown, filter?: unknown): Promise<WorkItemsListResult> =>
    items.list(workspaceIdOf(ctx, workspaceId), filterOf(filter)))

  server.handle(RPC_CHANNELS.workItems.GET, async (ctx, workspaceId: unknown, key: unknown, organisation?: unknown): Promise<WorkItemGetResult> =>
    items.get(workspaceIdOf(ctx, workspaceId), keyOf(key), organisationOf(organisation)))

  server.handle(RPC_CHANNELS.workItems.SET_STATUS, async (ctx, workspaceId: unknown, key: unknown, status: unknown, options?: unknown): Promise<WorkItemSetStatusResult> => {
    if (!(DESKTOP_SET_STATUSES as readonly unknown[]).includes(status)) throw new Error(`Status must be ${DESKTOP_SET_STATUSES.join(' or ')}`)
    const raw = options && typeof options === 'object' ? options as Record<string, unknown> : {}
    const organisation = organisationOf(raw.organisation)
    return items.setStatus(workspaceIdOf(ctx, workspaceId), keyOf(key), status as DesktopSetStatus, {
      ...(organisation ? { organisation } : {}),
      ...(raw.takeOver === true ? { takeOver: true } : {}),
    })
  })

  server.handle(RPC_CHANNELS.workItems.LOCAL_TARGETS, async (ctx, workspaceId: unknown, key: unknown, organisation?: unknown): Promise<WorkItemsResult<{ targets: WorkItemLocalTarget[] }>> =>
    items.localTargets(workspaceIdOf(ctx, workspaceId), keyOf(key), organisationOf(organisation)))

  // Only the person's press starts work here (HND-03 step 14): nothing from the cloud calls these
  server.handle(RPC_CHANNELS.workItems.START_THREAD, async (ctx, workspaceId: unknown, key: unknown, options?: unknown): Promise<WorkItemStartResult> =>
    items.startThread(workspaceIdOf(ctx, workspaceId), keyOf(key), startOptionsOf(options)))

  server.handle(RPC_CHANNELS.workItems.START_SPEC_TASK, async (ctx, workspaceId: unknown, key: unknown, options?: unknown): Promise<WorkItemStartResult> =>
    items.startSpecTask(workspaceIdOf(ctx, workspaceId), keyOf(key), startOptionsOf(options)))

  server.handle(RPC_CHANNELS.workItems.RETRY, async (ctx, workspaceId: unknown, key: unknown, organisation?: unknown): Promise<WorkItemsResult<{ sent: boolean }>> =>
    items.retry(workspaceIdOf(ctx, workspaceId), keyOf(key), organisationOf(organisation)))
}
