/**
 * NXT-1: a person's own account in a connected system. What they approve is done there with it, and with nobody else's: neither the
 * connection's own, which only reads, nor the one that sends work items to tickets.
 *
 * - The other system says whose token it is, before it is kept. One that belongs to somebody else here is refused.
 * - It is encrypted with the organisation's key, and in no answer, log line or audit entry.
 * - A system behind a relay takes none: its credential is on the relay, and it is the organisation's.
 */
import type { OrgTx } from '@nexgile/db'
import { TRACKER_CONNECTION_KINDS, type KnowledgeConnectionKind, type OutsideActionAccount, type OutsideActionAccountBody } from '@nexgile/platform-client'
import { visibleLine } from '@nexgile/spec-model/outside-text'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { ConnectionProblem, isCloud, type ConnectionCredential } from '../../knowledge/connections/kinds.ts'
import { endOf, openConnectionWith, refusal, type ConnectionDeps } from '../../knowledge/connections/service.ts'
import type { ConnectionSession } from '../../knowledge/connections/session.ts'
import { objectOf, text } from '../../knowledge/connections/check.ts'
import { findConnection, listConnections, type ConnectionRow } from '../../knowledge/connections/store.ts'
import { packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import { viewableProjectCondition } from '../authz.ts'
import { memberStanding } from '../../authz/own-roles.ts'
import { accountOf, accountsOfPerson, dropAccount, keepAccount, nowOf, otherOwner, type AccountRow } from './store.ts'

export const OUTSIDE_ACCOUNT_LABEL = 'outside-action-account'
/** A person waits for these calls. */
const CALL_MS = 25_000
/** Nobody waits for one that writes, and an answer that comes late is better than looking there for what became of it. */
const WRITE_MS = 50_000

const PAGE_KINDS: readonly KnowledgeConnectionKind[] = ['confluence_cloud', 'confluence_datacenter']
export const isTrackerKind = (kind: KnowledgeConnectionKind) => (TRACKER_CONNECTION_KINDS as readonly string[]).includes(kind)
export const isPageKind = (kind: KnowledgeConnectionKind) => PAGE_KINDS.includes(kind)
/** Systems in which a person can write from here, with an account of their own. */
export const takesAccounts = (row: Pick<ConnectionRow, 'kind' | 'config'>): boolean => !row.config.relay && (isTrackerKind(row.kind) || isPageKind(row.kind))

/** Whose token it is, as the system says. */
export async function whoAmI(session: ConnectionSession): Promise<{ id: string; name: string }> {
  const { kind } = session
  const path = isPageKind(kind) ? '/rest/api/user/current' : kind === 'jira_cloud' ? '/rest/api/3/myself' : kind === 'jira_datacenter' ? '/rest/api/2/myself' : kind === 'azure_devops' ? '/_apis/connectionData?connectOptions=none&api-version=7.1-preview.1' : kind === 'gitlab_issues' ? '/api/v4/user' : '/user'
  const res = await session.request(path)
  if (res.status === 403 || res.status === 404) throw new ConnectionProblem('rights_missing', 'The token may not say whose it is.')
  const all = res.status === 200 ? objectOf(res) : null
  const me = kind === 'azure_devops' ? (all?.authenticatedUser as Record<string, unknown> | undefined) : all
  const id = me && (text(me.accountId, 300) ?? text(me.userKey, 300) ?? text(me.key, 300) ?? (typeof me.id === 'number' ? String(me.id) : text(me.id, 300)))
  // a token that nobody takes signs in as nobody in Confluence
  if (!me || !id || me.type === 'anonymous') throw new ConnectionProblem('credential_refused', 'The system did not say whose token this is.')
  const name = [me.displayName, me.providerDisplayName, me.name, me.login, me.username, id].map((n) => visibleLine(text(n, 200) ?? '')).find((n) => n !== '')!
  return { id, name: name.slice(0, 200) }
}

export interface AccountDeps {
  connections: ConnectionDeps
  auditSink: AuditSink
  now(): number
}
export interface AccountCaller {
  orgId: string
  userId: string
  meta?: { requestId?: string | null; ip?: string | null; userAgent?: string | null } | undefined
}

export const isOver = (a: Pick<AccountRow, 'endedAt' | 'expiresAt'>, now: number) => a.endedAt !== null || (a.expiresAt !== null && a.expiresAt.getTime() <= now)
const accountJson = (c: ConnectionRow, a: AccountRow | null, now: number): OutsideActionAccount => ({
  connectionId: c.id,
  name: c.name,
  kind: c.kind,
  address: c.config.address ?? null,
  state: a === null ? 'needed' : isOver(a, now) ? 'ended' : 'valid',
  account: a?.accountName ?? null,
  expiresAt: a?.expiresAt?.toISOString() ?? null,
  addedAt: a?.addedAt.toISOString() ?? null,
})

/** The connections that a project of this person reads: of the others nobody tells them. */
export async function connectionsOf(tx: OrgTx, userId: string): Promise<ConnectionRow[]> {
  const who = await memberStanding(tx, userId)
  const mine = tx.fragment`left join spec_project_members pm on pm.org_id = p.org_id and pm.project_id = p.id and pm.user_id = ${userId}`
  const own = new Set((await tx.named('specs.outside_actions.connections')<{ id: string }>`
    select t.connection_id as id from tracker_projects t join spec_projects p on p.org_id = t.org_id and p.id = t.project_id ${mine} where t.org_id = ${tx.orgId} and t.connection_id is not null and ${viewableProjectCondition(tx, who)}
    union select s.connection_id from knowledge_sources s join spec_projects p on p.org_id = s.org_id and p.id = s.project_id ${mine} where s.org_id = ${tx.orgId} and s.connection_id is not null and ${viewableProjectCondition(tx, who)}
    union select s.connection_id from knowledge_sources s where s.org_id = ${tx.orgId} and s.connection_id is not null and s.project_id is null`).map((r) => r.id))
  return (await listConnections(tx)).filter((c) => own.has(c.id) && takesAccounts(c))
}
/** These, each with their account. */
export async function accountsOf(tx: OrgTx, userId: string, now: number): Promise<OutsideActionAccount[]> {
  const own = new Map((await accountsOfPerson(tx, userId)).map((a) => [a.connectionId, a]))
  return (await connectionsOf(tx, userId)).map((c) => accountJson(c, own.get(c.id) ?? null, now))
}

async function record(tx: OrgTx, deps: Pick<AccountDeps, 'auditSink'>, caller: AccountCaller, action: 'specs.outside_actions.account_added' | 'specs.outside_actions.account_removed', connection: { id: string; kind: KnowledgeConnectionKind | null }): Promise<void> {
  await deps.auditSink.record(
    { action, orgId: caller.orgId, actor: { type: 'user', id: caller.userId }, target: { type: 'knowledge_connection', id: connection.id }, outcome: 'success', details: { kind: connection.kind }, requestId: caller.meta?.requestId ?? null, ip: caller.meta?.ip ?? null, userAgent: caller.meta?.userAgent ?? null },
    tx,
  )
}

/** Asks there whose it is, and keeps it. Nothing is stored when the system refuses it. */
export async function setAccount(deps: AccountDeps, caller: AccountCaller, connectionId: string, body: OutsideActionAccountBody): Promise<OutsideActionAccount> {
  const { orgId, userId } = caller
  const { db } = deps.connections
  const connection = await db.withOrg(orgId, async (tx) => (await connectionsOf(tx, userId)).find((c) => c.id === connectionId), { userId, name: 'specs.outside_actions.connection' })
  if (!connection) throw new ApiError('not_found')
  if (connection.state === 'paused') throw new ApiError('conflict', 'This connection is paused.', { details: { reason: 'connection_paused' } })
  const { credential } = body
  if (credential.email !== undefined && !isCloud(connection.kind)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'credential.email', message: "is only for Atlassian's cloud" }] })
  let expiresAt: Date | null
  let me: { id: string; name: string }
  try {
    expiresAt = endOf(null, credential as ConnectionCredential, body.expiresAt, deps.now())
    me = await whoAmI(await openConnectionWith(deps.connections, orgId, connectionId, { credential: credential as ConnectionCredential, expiresAt }, AbortSignal.timeout(CALL_MS)))
  } catch (err) {
    if (!(err instanceof ConnectionProblem)) throw err
    throw refusal(connection.kind, err, err.code === 'credential_expired' ? 'expiresAt' : 'credential')
  }
  return db.withOrg(
    orgId,
    async (tx) => {
      if (await otherOwner(tx, connectionId, me.id, userId)) throw new ApiError('conflict', 'This token belongs to the account of another member.', { details: { reason: 'not_yours' } })
      const id = Bun.randomUUIDv7()
      const sealed = packEncrypted(await deps.connections.encryptForOrg(tx, { label: OUTSIDE_ACCOUNT_LABEL, id }, JSON.stringify(credential)))
      await keepAccount(tx, { id, connectionId, userId, credential: sealed, accountId: me.id, accountName: me.name, expiresAt, addedAt: nowOf(deps.now()) })
      await record(tx, deps, caller, 'specs.outside_actions.account_added', connection)
      return accountJson(connection, await accountOf(tx, connectionId, userId), deps.now())
    },
    { userId, name: 'specs.outside_actions.account_set' },
  )
}

export async function removeAccount(tx: OrgTx, deps: Pick<AccountDeps, 'auditSink'>, caller: AccountCaller, connectionId: string): Promise<void> {
  if (!(await dropAccount(tx, connectionId, caller.userId))) throw new ApiError('not_found')
  await record(tx, deps, caller, 'specs.outside_actions.account_removed', { id: connectionId, kind: (await findConnection(tx, connectionId))?.kind ?? null })
}

/** Opens the system as this person. Only what a person approved goes through it. */
export async function openAs(deps: ConnectionDeps, orgId: string, account: AccountRow, signal: AbortSignal): Promise<ConnectionSession> {
  const credential = await deps.db.withOrg(orgId, async (tx) => JSON.parse(new TextDecoder().decode(await deps.decryptForOrg(tx, { label: OUTSIDE_ACCOUNT_LABEL, id: account.id }, unpackEncrypted(account.credential)))) as ConnectionCredential, { name: 'specs.outside_actions.open_as' })
  const session = await openConnectionWith(deps, orgId, account.connectionId, { credential, expiresAt: account.expiresAt }, signal)
  return { ...session, request: (path, init) => session.request(path, init?.method && init.method !== 'GET' ? { timeoutMs: WRITE_MS, ...init } : init) }
}
