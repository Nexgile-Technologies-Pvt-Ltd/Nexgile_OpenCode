/**
 * The desktop's Work items (HND-03, #435): the `workItems:*` channels, all local only. The service reads and changes
 * the person's items through the workspace's `nexgile-specs` source; `workItems:changed` tells the view an item (or
 * the list) changed.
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
} from '@nexgile/shared/cloud/work-items'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { WorkItemsService } from '../../work-items/service'
import { onCloudSpecsSignedOut } from './cloud-specs'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.workItems.LIST,
  RPC_CHANNELS.workItems.GET,
  RPC_CHANNELS.workItems.SET_STATUS,
  RPC_CHANNELS.workItems.LOCAL_TARGETS,
] as const

let service: WorkItemsService | null = null

/** The process's service (made by the handlers' registration). */
export function workItemsService(): WorkItemsService | null {
  return service
}

/** Tests: replace the service. */
export function setWorkItemsServiceForTests(next: WorkItemsService | null): void {
  service = next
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

export function registerWorkItemsHandlers(server: RpcServer, deps: HandlerDeps): void {
  const logger = deps.platform.logger
  service ??= new WorkItemsService({
    log: { info: message => logger.info(message), warn: message => logger.warn(message) },
    changed: (workspaceId, key) => pushTyped(server, RPC_CHANNELS.workItems.CHANGED, { to: 'workspace', workspaceId }, workspaceId, key),
  })
  const items = service
  onCloudSpecsSignedOut(workspaceId => items.signedOut(workspaceId))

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
}
