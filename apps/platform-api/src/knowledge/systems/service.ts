/**
 * Any other system that has an MCP server, as a place where a project's agent may look (docs/specs/other-systems.md).
 *
 * An Owner or Admin of the organisation connects it (../connections, the kind `mcp`), says which of its tools are on and in which
 * projects. The agent then asks it while it writes or answers: nothing is copied, so nobody is told when something changes there.
 *
 * - **Only what reads.** A tool that says it writes is never on, and never called.
 * - **One account.** Everybody who asks the agent in such a project gets what the connection's account sees. So a guest of the
 *   organisation, and somebody with a role on a part of the project only, do not get it.
 * - **Kill switch** `specs.connected_systems`: while off nothing is asked; the list and switching a system off go on.
 */
import type { OrgTx } from '@nexgile/db'
import type { ConnectedSystems, FlagKey } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import type { ConnectionCaller } from '../connections/service.ts'
import { type ConnectionRow, findConnection, listConnections, stateOf } from '../connections/store.ts'
import { setSystem, systemsOf, type ToolRow } from './store.ts'

export const CONNECTED_SYSTEMS_FLAG = 'specs.connected_systems' satisfies FlagKey

/** Both are on: this one, and that of connections as such. */
export const systemsOn = (enabled: (key: typeof CONNECTED_SYSTEMS_FLAG | 'specs.knowledge_connections', scope: { orgId: string; userId?: string }) => boolean, orgId: string, userId?: string): boolean =>
  enabled(CONNECTED_SYSTEMS_FLAG, { orgId, ...(userId ? { userId } : {}) }) && enabled('specs.knowledge_connections', { orgId })

/** `mayChoose`: who connects systems sees all of them; anybody else those of the project. */
export async function connectedSystems(tx: OrgTx, projectId: string, mayChoose: boolean, enabled: boolean, now: number): Promise<ConnectedSystems> {
  const on = await systemsOf(tx, projectId)
  const all = on.size === 0 && !mayChoose ? [] : (await listConnections(tx)).filter((c) => c.kind === 'mcp')
  return {
    systems: all
      .filter((c) => mayChoose || on.has(c.id))
      .map((c) => ({ id: c.id, name: c.name, state: stateOf(c, now), on: on.has(c.id), tools: toolsOn(c).map((t) => t.title ?? t.name) })),
    enabled,
    mayChoose,
  }
}

const toolsOn = (row: Pick<ConnectionRow, 'tools'>): ToolRow[] => (row.tools ?? []).filter((t) => t.on)

export async function setConnectedSystem(tx: OrgTx, auditSink: Pick<AuditSink, 'record'>, caller: ConnectionCaller, projectId: string, connectionId: string, on: boolean): Promise<void> {
  // one at a time in a project; the connection stays until this is stored
  await tx.named('knowledge.systems.project_lock')`select 1 from spec_projects where id = ${projectId} and org_id = ${tx.orgId} for no key update`
  await tx.named('knowledge.systems.connection_share')`select 1 from knowledge_connections where id = ${connectionId} and org_id = ${tx.orgId} for share`
  if ((await findConnection(tx, connectionId))?.kind !== 'mcp') throw new ApiError('not_found')
  if (!(await setSystem(tx, projectId, connectionId, on))) return
  await auditSink.record(
    {
      action: 'specs.systems.changed',
      orgId: caller.orgId,
      actor: { type: 'user', id: caller.userId },
      target: { type: 'spec_project', id: projectId },
      outcome: 'success',
      details: { project_id: projectId, connection_id: connectionId, on },
      requestId: caller.meta?.requestId ?? null,
      ip: caller.meta?.ip ?? null,
      userAgent: caller.meta?.userAgent ?? null,
    },
    tx,
  )
}

/** What the project's agent may ask now: a paused system, one whose access ended and one without a tool are none. */
export interface AskableSystem {
  id: string
  name: string
  tools: ToolRow[]
}

export async function askableSystems(tx: OrgTx, projectId: string, now: number): Promise<AskableSystem[]> {
  const on = await systemsOf(tx, projectId)
  if (on.size === 0) return []
  return (await listConnections(tx))
    .filter((c) => c.kind === 'mcp' && on.has(c.id) && !['paused', 'expired'].includes(stateOf(c, now)))
    .map((c) => ({ id: c.id, name: c.name, tools: toolsOn(c) }))
    .filter((c) => c.tools.length > 0)
}

/** The same as an agent's instructions name them. */
export const systemsForPrompt = (systems: readonly AskableSystem[]): Array<{ name: string; tools: string[] }> => systems.map(({ name, tools }) => ({ name, tools: tools.map((t) => t.name) }))
