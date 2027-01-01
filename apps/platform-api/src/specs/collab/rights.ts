/**
 * Rights changes (SPC-02 step 10). When a member's project role changes or they are removed, a project's
 * visibility changes, a project is archived, the system of a project is switched off or opened again (RPL-9), a spec is
 * deleted, SPC-07 locks or unlocks a document, or a document is shared or unshared (EDT-7), the change's transaction calls `notifyRightsChanged(tx, projectId)`:
 * `NOTIFY spec_collab_rights, '<project_id>'`, delivered when it commits. Every instance listens (service.ts) and, within 2 s, checks the open connections of that
 * project's rooms again: a person who may no longer read the document is closed with 4403, one who may only read is
 * turned read-only (`role`), an approved document turns every connection read-only (`locked`; updates still
 * queued are refused by the next group commit, which reloads everyone with 4409), a deleted document closes with
 * 4404, and a person who may edit again (unlocked, promoted) gets write access back. A person removed from the
 * organisation, or with another role in it (PLT-04's `onMemberRemoved` and `onMemberRoleChanged`), checks every room of
 * the organisation (`org:<org_id>`): whoever only views the organisation only reads in each of its projects.
 *
 * A connection that is only just coming in is in no room yet, and its ticket says what its person might do when it was
 * given: `CollabService.open` reads their rights itself, and again when a notification arrives meanwhile.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { hasToSignInThere } from '../../authz/authorize.ts'
import { registerOnMemberRemoved, registerOnMemberRoleChanged, registerOnRightsLost } from '../../modules/orgs/hooks.ts'
import { documentAccess } from '../authz.ts'
import type { RoomRights } from './room.ts'

export const COLLAB_RIGHTS_CHANNEL = 'spec_collab_rights'

/** How long an instance gathers rights notifications of a project before it checks its connections once. */
export const RIGHTS_SETTLE_MS = 150

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** In the transaction of a change of rights in a project: every instance checks that project's connections after it commits. */
export async function notifyRightsChanged(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.collab.rights.notify')`select pg_notify(${COLLAB_RIGHTS_CHANNEL}, ${projectId})`
}

/** In the transaction of a change of rights across an organisation (a member removed, or their role changed): every room of it is checked. */
export async function notifyOrgRightsChanged(tx: OrgTx): Promise<void> {
  await tx.named('specs.collab.rights.notify_org')`select pg_notify(${COLLAB_RIGHTS_CHANNEL}, ${`org:${tx.orgId}`})`
}

export type RightsScope = { projectId: string } | { orgId: string }

export function parseRightsPayload(payload: string): RightsScope | null {
  if (UUID.test(payload)) return { projectId: payload.toLowerCase() }
  const org = /^org:(.+)$/.exec(payload)?.[1]
  return org && UUID.test(org) ? { orgId: org.toLowerCase() } : null
}

let isRegistered = false

/** PLT-04's hooks: the open connections of a member who was removed or has another role or fewer rights are checked once that commits (idempotent). */
export function registerCollabRightsHooks(): void {
  if (isRegistered) return
  isRegistered = true
  registerOnMemberRemoved('specs.collab.rights', (tx) => notifyOrgRightsChanged(tx))
  registerOnMemberRoleChanged('specs.collab.rights', (tx) => notifyOrgRightsChanged(tx))
  registerOnRightsLost('specs.collab.rights', (tx) => notifyOrgRightsChanged(tx))
}

/** The rights of a room's connected people now: one transaction of the document's organisation. */
export async function readRoomRights(db: Db, orgId: string, documentId: string, userIds: readonly string[]): Promise<RoomRights> {
  return db.withOrg(
    orgId,
    async (tx) => {
      const [doc] = await tx.named('specs.collab.rights.document')<{ lock: 'none' | 'approved'; gone: boolean }>`
        select d.lock, (d.deleted_at is not null or s.deleted_at is not null) as gone
        from spec_documents d left join specs s on s.id = d.spec_id
        where d.id = ${documentId} and d.org_id = ${tx.orgId}`
      if (!doc || doc.gone) return { gone: true, lock: 'none', access: new Map() }
      const access = new Map<string, 'write' | 'read' | 'none'>()
      // a share of the document counts (EDT-7): removing it closes that person's connection like a lost role
      for (const userId of new Set(userIds)) access.set(userId, await documentAccess(tx, { userId }, documentId, { shares: true }))
      return { gone: false, lock: doc.lock, access }
    },
    { name: 'specs.collab.rights.check', privateAreas: 'platform' },
  )
}

/** Whether a session is neither signed out nor taken back: a ticket opens nothing for a session that ended since. */
export async function isStillSignedIn(db: Db, userId: string, sessionId: string): Promise<boolean> {
  const rows = await db.withUser(userId, (tx) => tx.named('specs.collab.session_check')`select 1 from user_sessions where id = ${sessionId} and revoked_at is null`, { name: 'specs.collab.session_check' })
  return rows.length > 0
}

/** LST-3: whether the organisation turned its own sign-in on meanwhile, and this session came in elsewhere. */
export async function hasToSignInElsewhere(db: Db, orgId: string, userId: string, sessionId: string, options: { ssoEnforcementOff?: boolean } = {}): Promise<boolean> {
  const [session] = await db.withUser(
    userId,
    (tx) => tx.named('specs.collab.session_provider')<{ identity_provider_id: string | null }>`select identity_provider_id from user_sessions where id = ${sessionId}`,
    { name: 'specs.collab.session_provider' },
  )
  const principal = { kind: 'user' as const, userId, sessionId, identityProviderId: session?.identity_provider_id ?? null }
  return db.withOrg(orgId, (tx) => hasToSignInThere(tx, principal, options), { name: 'specs.collab.sso_check' })
}
