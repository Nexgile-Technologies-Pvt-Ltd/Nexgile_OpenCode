/**
 * BRN-4: the organisation's Git settings (`org_git_settings`; no row is every default). Today one:
 * `agentReadsPersonAccess`, "Agents read only repositories the person can open on the Git host", off by default
 * (person-access.ts says what it does). Whose name stands on commits (PRQ-6, person/service.ts), our bot's by default. And whether people
 * may approve what is their own (PRQ-5), not by default.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { OrgGitSettings } from '@nexgile/platform-client'
import { repositoryRightsOn } from '../repository-rights/rule.ts'
import type { CommitChoice } from './person/service.ts'

export async function orgGitSettings(tx: OrgTx): Promise<OrgGitSettings> {
  const rows = await tx.named('git.settings.get')<{ agentReadsPersonAccess: boolean; updatedAt: Date }>`
    select agent_reads_person_access as "agentReadsPersonAccess", updated_at as "updatedAt" from org_git_settings where org_id = ${tx.orgId}`
  const row = rows[0]
  return { agentReadsPersonAccess: row?.agentReadsPersonAccess ?? false, updatedAt: row ? row.updatedAt.toISOString() : null }
}

/** Nobody else writes them until this transaction ends. The first time there is no row to lock: then it is made, with every default. */
export async function lockGitSettings(tx: OrgTx): Promise<void> {
  await tx.named('git.settings.row')`insert into org_git_settings (org_id) values (${tx.orgId}) on conflict (org_id) do nothing`
  await tx.named('git.settings.row_lock')`select 1 from org_git_settings where org_id = ${tx.orgId} for update`
}

/** Writes the setting; returns the settings and whether the value changed. */
export async function putOrgGitSettings(tx: OrgTx, userId: string, value: boolean, now: Date): Promise<{ settings: OrgGitSettings; changed: boolean }> {
  const before = await tx.named('git.settings.lock')<{ agentReadsPersonAccess: boolean }>`
    select agent_reads_person_access as "agentReadsPersonAccess" from org_git_settings where org_id = ${tx.orgId} for update`
  const was = before[0]?.agentReadsPersonAccess ?? false
  if (was === value && before.length > 0) return { settings: await orgGitSettings(tx), changed: false }
  await tx.named('git.settings.put')`
    insert into org_git_settings (org_id, agent_reads_person_access, updated_by, updated_at) values (${tx.orgId}, ${value}, ${userId}, ${now})
    on conflict (org_id) do update set agent_reads_person_access = excluded.agent_reads_person_access, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  return { settings: await orgGitSettings(tx), changed: was !== value }
}

/** Writes whose name stands on commits, and says what it was. The row is locked until the transaction ends. */
export async function putCommitChoice(tx: OrgTx, userId: string, choice: CommitChoice, now: Date): Promise<CommitChoice> {
  const [before] = await tx.named('git.settings.commits_lock')<CommitChoice>`
    select commit_identity as identity, commit_identity_required as required from org_git_settings where org_id = ${tx.orgId} for update`
  const was = before ?? { identity: 'bot' as const, required: false }
  if (was.identity === choice.identity && was.required === choice.required) return was
  await tx.named('git.settings.commits_put')`
    insert into org_git_settings (org_id, commit_identity, commit_identity_required, updated_by, updated_at) values (${tx.orgId}, ${choice.identity}, ${choice.required}, ${userId}, ${now})
    on conflict (org_id) do update set commit_identity = excluded.commit_identity, commit_identity_required = excluded.commit_identity_required, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  return was
}

/** Whether people may approve a pull request of their own here, or one that an agent opened for them (PRQ-5). */
export async function mayApproveOwn(tx: OrgTx): Promise<boolean> {
  const [row] = await tx.named('git.settings.approve_own')<{ approveOwn: boolean }>`select approve_own as "approveOwn" from org_git_settings where org_id = ${tx.orgId}`
  return row?.approveOwn ?? false
}

/** Writes it, and answers whether it changed. */
export async function putApproveOwn(tx: OrgTx, userId: string, value: boolean, now: Date): Promise<boolean> {
  const { count = 0 } = await tx.named('git.settings.approve_own_put')`
    insert into org_git_settings as s (org_id, approve_own, updated_by, updated_at) values (${tx.orgId}, ${value}, ${userId}, ${now})
    on conflict (org_id) do update set approve_own = excluded.approve_own, updated_by = excluded.updated_by, updated_at = excluded.updated_at where s.approve_own <> excluded.approve_own`
  // no row before is the default
  return count > 0
}

/**
 * Whether code is read only for people who may open it at the Git host: by the agents of Specs and the pages of code, as the organisation chose for them
 * (BRN-4), or everywhere, because each person sees the repositories that they may read there (CTL-5, repository-rights/rule.ts).
 */
export async function isReadByPerson(tx: OrgTx): Promise<boolean> {
  const [row] = await tx.named('git.settings.by_person')<{ on: boolean }>`
    select agent_reads_person_access or (${repositoryRightsOn(tx.orgId)} and repositories_by = 'person') as on from org_git_settings where org_id = ${tx.orgId}`
  return row?.on ?? false
}

/** The same in a transaction of its own. */
export const codeIsReadByPerson = (db: Db, orgId: string): Promise<boolean> => db.withOrg(orgId, isReadByPerson, { name: 'git.settings.read' })
