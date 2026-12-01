/**
 * What single sign-on does when an organisation is deleted (PLT-18), registered by `registerSsoHooks` (main.ts):
 * PLT-04's `onOrgDeleted` (the retried `org.on_deleted` job) deletes every domain of the organisation, so a domain it
 * had verified is free for another organisation at once. Each is audited `sso.domain.removed` with
 * `reason: 'org_deleted'`, actor `system`. Safe to run again: a second run finds nothing to delete.
 */
import type { AuditSink } from '../../audit/sink.ts'
import { registerOnOrgDeleted } from '../orgs/hooks.ts'
import { deleteOrgDomains } from './store.ts'

export function registerSsoHooks(deps: { auditSink: AuditSink }): () => void {
  return registerOnOrgDeleted('sso.org_domains', async (orgId, ctx) => {
    const n = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const removed = await deleteOrgDomains(tx)
        for (const d of removed) {
          await deps.auditSink.record(
            {
              action: 'sso.domain.removed',
              orgId,
              actor: { type: 'system', id: null },
              target: { type: 'org_domain', id: d.id },
              outcome: 'success',
              details: { domain: d.domain, state: d.state, reason: 'org_deleted' },
            },
            tx,
          )
        }
        return removed.length
      },
      { name: 'sso.org_deleted' },
    )
    if (n > 0) ctx.log.info('Email domains of a deleted organisation removed', { event: 'sso_domains_org_deleted', org_id: orgId, removed: n })
  })
}
