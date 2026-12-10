/**
 * The global tables and cross-organisation reads of SAML single sign-on (PLT-18 M3), as system tasks
 * (SYSTEM_DB_USES.md):
 * - `sso.saml_replay`: the replay cache `sso_saml_assertions`. The ACS inserts each verified assertion's id with
 *   `on conflict do nothing`; no row inserted means the id was seen before (`replayed`), whichever instance saw it.
 * - `sso.cleanup`: the hourly job deletes the rows whose assertion could no longer be accepted anyway.
 * - `sso.certificates`: the daily certificate check lists the SAML providers that are not disabled (ids only); each is
 *   then read and updated in its organisation's `withOrg`.
 */
import type { Db } from '@nexgile/db'

/** Records an assertion id until `expiresAt`; false when it was recorded before (a replay). */
export async function recordAssertion(db: Db, providerId: string, assertionId: string, expiresAt: Date): Promise<boolean> {
  const rows = await db.system(
    'sso.saml_replay',
    (tx) => tx.sql<{ assertion_id: string }>`
      insert into sso_saml_assertions (provider_id, assertion_id, expires_at) values (${providerId}, ${assertionId}, ${expiresAt})
      on conflict do nothing returning assertion_id`,
    { name: 'sso.saml_replay.insert' },
  )
  return rows.length === 1
}

/** Deletes replay rows past their expiry; returns how many. */
export async function deleteExpiredAssertions(db: Db, now: Date): Promise<number> {
  const rows = await db.system('sso.cleanup', (tx) => tx.sql<{ assertion_id: string }>`delete from sso_saml_assertions where expires_at <= ${now} returning assertion_id`, {
    name: 'sso.cleanup.saml_assertions',
  })
  return rows.length
}

/** The SAML providers that are not disabled, of organisations not deleted (ids only). */
export async function samlProvidersToCheck(db: Db): Promise<Array<{ orgId: string; providerId: string }>> {
  const rows = await db.system(
    'sso.certificates',
    (tx) => tx.sql<{ org_id: string; id: string }>`
      select p.org_id, p.id from org_identity_providers p join organizations o on o.id = p.org_id and o.deleted_at is null
      where p.kind = 'saml' and p.state <> 'disabled' order by p.org_id, p.id`,
    { name: 'sso.certificates.list' },
  )
  return rows.map((r) => ({ orgId: r.org_id, providerId: r.id }))
}
