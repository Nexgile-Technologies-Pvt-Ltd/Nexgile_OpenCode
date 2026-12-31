/**
 * Docker and system packages in workspaces (MCH-5, docs/cloud/docker-in-a-workspace.md), as the platform has them: whether an organisation has them
 * and with which limits (`offerFor`, told to each runner at its start and with every heartbeat), and what its workspaces said that they used
 * (the runner events `containers.used` and `containers.changed`). What runs is in the runner alone (apps/cloud-runner/src/containers). The same goes for the
 * databases beside a workspace (MCH-6, docs/cloud/databases-in-a-workspace.md), of which the platform hears only what a person changed.
 */
import type { OrgTx } from '@nexgile/db'
import { CONTAINERS_FLAG } from '@nexgile/platform-client'
import type { RunnerContainers, RunnerEventData } from '@nexgile/platform-client/internal'
import type { AuditSink } from '../audit/sink.ts'
import { registerRunnerEventSink } from '../modules/runners/event-sinks.ts'
import { addUse, offerOf } from './store.ts'

/** For the runner control service: absent while the organisation has no Docker in workspaces. */
export function containersOffer(flags: { isEnabled(flag: typeof CONTAINERS_FLAG, about: { orgId: string }): boolean }): (tx: OrgTx) => Promise<RunnerContainers | undefined> {
  return async (tx) => (flags.isEnabled(CONTAINERS_FLAG, { orgId: tx.orgId }) ? offerOf(tx) : undefined)
}

export function registerContainersSink(deps: { auditSink: AuditSink; now(): number }): () => void {
  return registerRunnerEventSink(['containers.used', 'containers.changed', 'side_service.changed'], async (event, ctx) => {
    if (event.type === 'containers.used') {
      await addUse(ctx.tx, ctx.workspaceId, event.data as RunnerEventData<'containers.used'>, new Date(event.at), new Date(deps.now()))
      return
    }
    const of = {
      orgId: ctx.orgId,
      actor: { type: 'runner' as const, id: event.userId ?? null },
      target: { type: 'workspace' as const, id: ctx.workspaceId },
      outcome: 'success' as const,
    }
    const from = { runner_event_id: event.id, runner_instance_id: ctx.runnerInstanceId }
    if (event.type === 'side_service.changed') {
      const { service, change, version } = event.data as RunnerEventData<'side_service.changed'>
      await deps.auditSink.record({ ...of, action: 'workspace.side_service_changed', details: { ...from, service, change, version } }, ctx.tx)
      return
    }
    const { change, packages, count } = event.data as RunnerEventData<'containers.changed'>
    await deps.auditSink.record({ ...of, action: 'workspace.containers_changed', details: { ...from, change, ...(packages ? { packages, count: count ?? packages.length } : {}) } }, ctx.tx)
  })
}
