/**
 * The rule of an organisation about SSH into its workspaces (CLI-4, migration 0786_tunnel_rules.sql), who was there (0789_tunnel_visits.sql), and whether a sign-in
 * still holds.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { TUNNEL_RULES, type TunnelRules } from '@nexgile/platform-client'
import { ownRolesOn } from '../../authz/own-roles.ts'
import type { Principal } from '../../http/context.ts'
import { rightsOfToken } from '../api-tokens/store.ts'
import { isFamilyAlive } from '../oauth/store.ts'

export interface KeptRules extends TunnelRules { revision: number }

export async function readRules(tx: OrgTx): Promise<KeptRules> {
  const [row] = await tx.named('tunnels.rules')<KeptRules>`select is_on as "isOn", own_keys as "ownKeys", revision from tunnel_rules where org_id = ${tx.orgId}`
  return row ?? { ...TUNNEL_RULES, revision: 0 }
}

export async function lockRules(tx: OrgTx): Promise<void> {
  await tx.named('tunnels.rules_lock')`select pg_advisory_xact_lock(hashtextextended(${`tunnel-rules:${tx.orgId}`}, 0))`
}

export async function writeRules(tx: OrgTx, { isOn, ownKeys }: TunnelRules, by: string, at: Date): Promise<void> {
  await tx.named('tunnels.rules_save')`
    insert into tunnel_rules (org_id, is_on, own_keys, updated_at, updated_by) values (${tx.orgId}, ${isOn}, ${ownKeys}, ${at}, ${by})
    on conflict (org_id) do update set is_on = excluded.is_on, own_keys = excluded.own_keys, revision = tunnel_rules.revision + 1, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
}

/**
 * A person has a line into a workspace: what its runner asks for in their name is answered from now on (`worksHere`), as for somebody who came with the browser.
 */
export async function noteVisit(tx: OrgTx, workspaceId: string, userId: string, at: Date): Promise<void> {
  await tx.named('tunnels.visit')`
    insert into tunnel_visits (org_id, workspace_id, user_id, last_at)
    select m.org_id, ${workspaceId}, m.user_id, ${at} from memberships m where m.org_id = ${tx.orgId} and m.user_id = ${userId}
    on conflict (org_id, workspace_id, user_id) do update set last_at = greatest(tunnel_visits.last_at, excluded.last_at)`
}

/** Nobody asks for a visit of more than a day ago. */
const VISIT_DAYS = 2

/** The daily clean-up (system task `retention.sweep`): visits of more than {@link VISIT_DAYS} days ago, over all organisations. */
export async function forgetVisits(db: Db, now: Date, batchRows = 5_000): Promise<number> {
  const before = new Date(now.getTime() - VISIT_DAYS * 86_400_000)
  for (let deleted = 0; ;) {
    const rows = await db.system('retention.sweep', (tx) => tx.named('tunnels.forget_visits')`
      delete from tunnel_visits where (org_id, workspace_id, user_id) in (select org_id, workspace_id, user_id from tunnel_visits where last_at < ${before} limit ${batchRows}) returning 1`, { name: 'tunnels.forget_visits' })
    deleted += rows.length
    if (rows.length < batchRows) return deleted
  }
}

/** What somebody wants of the workspace. `running`: it runs, or starts, also again after its container died. */
export async function wantedState(db: Db, orgId: string, workspaceId: string): Promise<'running' | 'stopped' | 'deleted'> {
  const [row] = await db.withOrg(orgId, (tx) => tx.named('tunnels.wanted')<{ wanted: string }>`select desired_state as wanted from workspaces where org_id = ${tx.orgId} and id = ${workspaceId}`)
  return row?.wanted === 'running' ? 'running' : row?.wanted === 'stopped' ? 'stopped' : 'deleted'
}

/** With what somebody asked for a ticket: the sign-in of a program on one computer, or a token. It has to hold as long as the line is open. */
export type SignIn = { grant: string; family: string } | { token: string }

/**
 * Whoever this sign-in belongs to, as they would come to a route now; null: it is over, or the person is not there any more. Without a `family` the sign-in of the
 * program counts on any computer (modules/computers, whose app ends a share by itself when its person signs out there).
 */
export async function whoIsIt(db: Db, orgId: string, userId: string, by: SignIn | { grant: string; family?: undefined }, at: Date): Promise<Principal | null> {
  if ('grant' in by) {
    const [row] = await db.withUser(userId, (tx) => tx.named('tunnels.grant')<{ clientId: string; clientName: string; scopes: string[]; providerId: string | null; providerUntil: Date | null }>`
      select g.client_id as "clientId", c.client_name as "clientName", g.scopes, g.identity_provider_id as "providerId", g.identity_provider_until as "providerUntil"
      from oauth_grants g join oauth_clients c on c.id = g.client_id join users u on u.id = g.user_id
      where g.id = ${by.grant} and g.user_id = ${userId} and g.revoked_at is null and c.disabled_at is null
        and u.disabled_at is null and u.suspended_at is null and u.deleted_at is null`, { name: 'tunnels.grant' })
    // who signs out on a computer ends this sign-in, and keeps what the app may do on the others
    if (!row || (by.family !== undefined && !(await isFamilyAlive(db, by.grant, by.family, at)))) return null
    const { clientId, clientName, scopes, providerId, providerUntil } = row
    return { kind: 'oauth', userId, clientId, clientName, grantId: by.grant, familyId: by.family ?? '', scopes, resource: '', expiresAt: 0, identityProviderId: providerUntil && providerUntil > at ? providerId : null }
  }
  const [row] = await db.withOrg(orgId, (tx) => tx.named('tunnels.token')<{ kind: 'personal' | 'service'; scopes: string[]; role: 'admin' | 'editor' | 'viewer' | null; isPersonThere: boolean }>`
    select t.kind, t.scopes, t.service_role as role, coalesce(u.disabled_at is null and u.suspended_at is null and u.deleted_at is null, false) as "isPersonThere"
    from api_tokens t left join users u on u.id = case when t.user_id is null then t.created_by else t.user_id end
    where t.org_id = ${tx.orgId} and t.id = ${by.token} and t.revoked_at is null and t.expires_at > ${at} and coalesce(t.user_id, t.created_by) = ${userId}`, { name: 'tunnels.token' })
  if (!row || (row.kind === 'personal' && !row.isPersonThere)) return null
  const rights = row.kind === 'service' && ownRolesOn(orgId) ? await rightsOfToken(db, orgId, by.token) : []
  return { kind: 'api_token', tokenId: by.token, orgId, tokenKind: row.kind, userId, scopes: row.scopes, serviceRole: row.kind === 'service' ? row.role : null, ...(rights.length > 0 && { serviceRights: rights }) }
}
