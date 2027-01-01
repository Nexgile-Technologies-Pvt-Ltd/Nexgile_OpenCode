/**
 * CTL-5: which repositories people see and take in an organisation (docs/cloud/repository-rights.md): those of `list`, which the organisation chose, the
 * same for everybody; or for each `person` those that their own account may read at the Git host.
 *
 * The operator's switch is `cloud.repository_rights`. While it is off for an organisation, its list holds, whatever it chose before.
 */
import type { OrgTx } from '@nexgile/db'
import type { RepositoriesBy } from '@nexgile/platform-client'

export const REPOSITORY_RIGHTS_FLAG = 'cloud.repository_rights' as const

let isOn: (orgId: string) => boolean = () => false
/** Whether the switch is on for an organisation: the process says it once (http/deps.ts), so that every statement can ask. */
export function useRepositoryRightsSwitch(ask: (orgId: string) => boolean): void {
  isOn = ask
}
export const repositoryRightsOn = (orgId: string): boolean => isOn(orgId)

/** What the organisation chose, whatever the switch says. */
export async function chosenRule(tx: OrgTx): Promise<RepositoriesBy> {
  const [row] = await tx.named('repository_rights.rule')<{ by: RepositoriesBy }>`select repositories_by as by from org_git_settings where org_id = ${tx.orgId}`
  return row?.by ?? 'list'
}

export const repositoriesBy = async (tx: OrgTx): Promise<RepositoriesBy> => (repositoryRightsOn(tx.orgId) ? chosenRule(tx) : 'list')

/** Each person sees what they may read at the host. */
export const isByPerson = async (tx: OrgTx): Promise<boolean> => (await repositoriesBy(tx)) === 'person'

/** Writes it, and says what it was. The row is locked until the transaction ends. */
export async function putRepositoriesBy(tx: OrgTx, userId: string, by: RepositoriesBy, now: Date): Promise<RepositoriesBy> {
  const [before] = await tx.named('repository_rights.rule_lock')<{ by: RepositoriesBy }>`select repositories_by as by from org_git_settings where org_id = ${tx.orgId} for update`
  const was = before?.by ?? 'list'
  if (was !== by) {
    await tx.named('repository_rights.rule_put')`
      insert into org_git_settings (org_id, repositories_by, updated_by, updated_at) values (${tx.orgId}, ${by}, ${userId}, ${now})
      on conflict (org_id) do update set repositories_by = excluded.repositories_by, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  }
  return was
}
