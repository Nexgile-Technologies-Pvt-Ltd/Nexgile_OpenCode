/**
 * BRN-4: the organisation's Git settings (`org_git_settings`; no row is every default). Today one:
 * `agentReadsPersonAccess`, "Agents read only repositories the person can open on the Git host", off by default
 * (person-access.ts says what it does).
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { OrgGitSettings } from '@nexgile/platform-client'

export async function orgGitSettings(tx: OrgTx): Promise<OrgGitSettings> {
  const rows = await tx.named('git.settings.get')<{ agentReadsPersonAccess: boolean; updatedAt: Date }>`
    select agent_reads_person_access as "agentReadsPersonAccess", updated_at as "updatedAt" from org_git_settings where org_id = ${tx.orgId}`
  const row = rows[0]
  return { agentReadsPersonAccess: row?.agentReadsPersonAccess ?? false, updatedAt: row ? row.updatedAt.toISOString() : null }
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

/** Whether the organisation's agents read with the asking person's access (read in its own transaction). */
export async function agentReadsPersonAccess(db: Db, orgId: string): Promise<boolean> {
  return db.withOrg(orgId, async (tx) => (await orgGitSettings(tx)).agentReadsPersonAccess, { name: 'git.settings.read' })
}
