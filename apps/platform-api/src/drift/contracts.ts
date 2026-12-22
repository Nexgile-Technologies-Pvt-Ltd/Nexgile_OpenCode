/**
 * DSI-1: the project's API contracts compared with the repository's API files, at the commit a drift check reads.
 *
 * A contract takes part when it names an API file of this repository ("compared with"). The file at the pull request's
 * head commit is compared with the contract as it is now (`specs/contracts/compare.ts`): a breaking difference is what
 * a client that follows the contract does not find in the code's API. The contracts of the linked items' specs come
 * first; at most `DRIFT_CONTRACTS_MAX` are compared, the rest are counted.
 *
 * A pull request that changes an API file so that it breaks the contract is a difference: the check does not succeed
 * (`conclusion.ts`). A file the pull request leaves alone is information only, because the code may not have come as
 * far as the contract yet.
 *
 * It is read once, when the agent's verdict arrives (`drift-check-kind.ts`), without a model, and kept in the job's
 * report (`verdict.contracts`, masked) and the count `counts.contractChanges`. When the files cannot be read the check
 * goes on without it (`drift.contracts_unread`, logged with the error's class only).
 */
import { DRIFT_CONTRACT_CHANGES_MAX, DRIFT_CONTRACTS_MAX, type DriftReport } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { contractAgainstFile, cutTo } from '../specs/contracts/compare.ts'
import { uuidArray } from '../specs/work-items/rules.ts'
import type { DriftEnv } from './env.ts'
import { readChangedFiles, type ChangedFile } from './uncovered.ts'

export type DriftContracts = NonNullable<NonNullable<DriftReport['verdict']>['contracts']>
export type DriftContract = DriftContracts['items'][number]

/** Whether a contract is a difference of this pull request (see the file comment). */
export const contractDiffers = (c: Pick<DriftContract, 'changed' | 'state' | 'breaking'>): boolean => c.changed && (c.breaking > 0 || c.state === 'file_missing' || c.state === 'file_unreadable')

interface LinkedContract {
  documentId: string
  name: string
  spec: string
  path: string
  connectionId: string
  total: number
}

/** The contracts that name an API file of the check's repository, those of the linked items' specs first. */
async function linkedContracts(env: DriftEnv, orgId: string, check: { projectId: string; repositoryId: string }, itemIds: readonly string[]): Promise<LinkedContract[]> {
  return env.db.withOrg(
    orgId,
    (tx) => tx.named('drift.contracts')<LinkedContract>`
      select d.id as "documentId", d.name, s.slug as spec, d.repository_path as path, d.repository_id as "connectionId", (count(*) over ())::int as total
      from spec_documents d
        join specs s on s.id = d.spec_id and s.org_id = d.org_id
        join spec_project_repositories c on c.id = d.repository_id and c.org_id = d.org_id
      where d.org_id = ${tx.orgId} and d.project_id = ${check.projectId} and d.kind = 'contract' and d.deleted_at is null and s.deleted_at is null
        and c.git_repository_id = ${check.repositoryId} and d.repository_path is not null
      order by exists (select 1 from work_items w where w.org_id = d.org_id and w.spec_id = s.id and w.id = any(${uuidArray([...itemIds])}::uuid[])) desc, s.slug, lower(d.name)
      limit ${DRIFT_CONTRACTS_MAX}`,
    { name: 'drift.contracts' },
  )
}

/** The contracts of a check against the code (see the file comment); null when none names a file of the repository, or nothing could be read. */
export async function readContractDrift(env: DriftEnv, orgId: string, check: { projectId: string; repositoryId: string; prNumber: number; headSha: string }, itemIds: readonly string[]): Promise<DriftContracts | null> {
  const contracts = env.contracts
  if (!contracts) return null
  try {
    const linked = await linkedContracts(env, orgId, check, itemIds)
    if (linked.length === 0) return null
    const changed = await readChangedFiles(env, orgId, check)
    const items: DriftContract[] = []
    for (const c of linked) {
      const found = await contractAgainstFile(contracts, orgId, c.documentId, c.connectionId, c.path, check.headSha)
      if (!found) continue
      items.push({
        documentId: c.documentId,
        spec: c.spec,
        name: c.name,
        path: redactSecretsInText(c.path),
        changed: changed.files.some((f: ChangedFile) => f.path === c.path),
        state: found.state,
        breaking: found.breaking,
        notes: found.notes,
        changes: found.changes.slice(0, DRIFT_CONTRACT_CHANGES_MAX).map((x) => ({ breaking: x.breaking, message: cutTo(redactSecretsInText(x.message), 500) })),
      })
    }
    return items.length > 0 ? { items, total: Math.max(linked[0]!.total, items.length) } : null
  } catch (err) {
    env.logger.warn('The API contracts of a drift check could not be compared', { event: 'drift.contracts_unread', org_id: orgId, repository_id: check.repositoryId, pr_number: check.prNumber, error: err instanceof Error ? err.name : 'unknown' })
    return null
  }
}
