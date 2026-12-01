/**
 * What single sign-on does when an organisation is deleted (PLT-18), registered by `registerSsoHooks` (main.ts):
 * PLT-04's `onOrgDeleted` (the retried `org.on_deleted` job) deletes every domain of the organisation, so a domain it
 * had verified is free for another organisation at once (`sso.domain.removed`), and every identity provider of it
 * (`sso.provider.removed`), after revoking the sessions each provider made; both audited with `reason: 'org_deleted'`,
 * actor `system`. Safe to run again: the sessions are revoked before the providers go, and a second run finds nothing.
 */
import type { AuditSink } from '../../audit/sink.ts'
import { registerOnOrgDeleted } from '../orgs/hooks.ts'
import { deleteOrgProviders, listProviders } from './providers-store.ts'
import { deleteOrgDomains } from './store.ts'

export interface SsoHookDeps {
  auditSink: AuditSink
  /** Revokes the live sessions a provider made (IdentityStore `revokeProviderSessions`); returns how many. */
  revokeProviderSessions?: (providerId: string) => Promise<number>
}

export function registerSsoHooks(deps: SsoHookDeps): () => void {
  return registerOnOrgDeleted('sso.org_domains', async (orgId, ctx) => {
    const providers = await ctx.db.withOrg(orgId, async (tx) => (await listProviders(tx)).map((p) => p.id), { name: 'sso.org_deleted_providers' })
    let sessions = 0
    if (deps.revokeProviderSessions) for (const id of providers) sessions += await deps.revokeProviderSessions(id)
    const n = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const system = { orgId, actor: { type: 'system' as const, id: null }, outcome: 'success' as const }
        const removed = await deleteOrgDomains(tx)
        for (const d of removed) {
          await deps.auditSink.record({ ...system, action: 'sso.domain.removed', target: { type: 'org_domain', id: d.id }, details: { domain: d.domain, state: d.state, reason: 'org_deleted' } }, tx)
        }
        const gone = await deleteOrgProviders(tx)
        for (const p of gone) {
          await deps.auditSink.record({ ...system, action: 'sso.provider.removed', target: { type: 'org_identity_provider', id: p.id }, details: { kind: p.kind, state: p.state, reason: 'org_deleted' } }, tx)
        }
        return { domains: removed.length, providers: gone.length }
      },
      { name: 'sso.org_deleted' },
    )
    if (n.domains + n.providers > 0) {
      ctx.log.info('Single sign-on of a deleted organisation removed', { event: 'sso_org_deleted', org_id: orgId, domains: n.domains, providers: n.providers, sessions_revoked: sessions })
    }
  })
}
