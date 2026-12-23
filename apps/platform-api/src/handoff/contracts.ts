/**
 * The API contracts a cloud run's thread gets as files (DSI-1): those of the work item's spec as they are now, and the
 * project's contracts they refer to, by the path contracts name each other by (`<spec>/api/<file name>`). The runner
 * puts them in the thread's checkout and tells the thread to follow them (`@nexgile/shared/threads/work-items`).
 *
 * The spec's own come first, by name. What does not fit in `WORK_ITEM_CONTRACTS_MAX_BYTES` is named instead of sent. A
 * contract whose references cannot be read now (too many, or a run past its time) goes without them: the run starts.
 */
import type { StartWorkItemThreadRequest, WorkItemContract } from '@nexgile/shared/threads/work-items'
import { WORK_ITEM_CONTRACTS_MAX, WORK_ITEM_CONTRACTS_MAX_BYTES } from '@nexgile/shared/threads/work-items'
import type { Db } from '@nexgile/db'
import { contractPath } from '@nexgile/spec-model/contracts/files'
import type { Logger } from '../observability/logger.ts'
import { contractWork, type ContractWork } from '../specs/contracts/runner.ts'
import { currentText, fileOf, projectFiles, withReferences, type Query } from '../specs/contracts/texts.ts'

type Input = NonNullable<StartWorkItemThreadRequest['input']>

export async function runContracts(env: { db: Pick<Db, 'withOrg'>; logger: Logger; contractWork?: ContractWork }, run: { id: string; orgId: string; projectId: string }, specId: string): Promise<Pick<Input, 'contracts' | 'contractsLeftOut'>> {
  const query: Query = (read) => env.db.withOrg(run.orgId, read, { name: 'handoff.contracts' })
  const own = await query(
    (tx) => tx.named('handoff.contracts')<{ id: string; slug: string; name: string }>`
      select d.id, s.slug, d.name from spec_documents d join specs s on s.id = d.spec_id and s.org_id = d.org_id
      where d.org_id = ${tx.orgId} and d.project_id = ${run.projectId} and d.spec_id = ${specId} and d.kind = 'contract' and d.deleted_at is null and s.deleted_at is null
      order by lower(d.name)`,
  )
  if (own.length === 0) return {}
  const files = new Map<string, WorkItemContract>()
  const leftOut: string[] = []
  const references: Array<[path: string, text: string]> = []
  let bytes = 0
  const add = (file: WorkItemContract): boolean => {
    const size = Buffer.byteLength(file.text)
    if (files.size >= WORK_ITEM_CONTRACTS_MAX || bytes + size > WORK_ITEM_CONTRACTS_MAX_BYTES) return false
    bytes += size
    files.set(file.path, file)
    return true
  }
  for (const contract of own) {
    const text = await currentText(query, contract.id)
    if (text === null) continue
    const path = contractPath(contract.slug, contract.name)
    if (!add({ path, text })) {
      leftOut.push(contract.name)
      continue
    }
    try {
      const read = await withReferences(env.contractWork ?? contractWork(), fileOf(path, text), projectFiles(query, run.projectId))
      references.push(...((await read.input())?.others ?? []))
    } catch (err) {
      env.logger.warn('A cloud run gets an API contract without the files it refers to', { event: 'handoff.contract_references_unread', run_id: run.id, org_id: run.orgId, document_id: contract.id, reason: err instanceof Error ? err.name : 'Error' })
    }
  }
  const ownPaths = new Set(own.map((c) => contractPath(c.slug, c.name)))
  for (const [path, text] of references) if (!files.has(path) && !ownPaths.has(path)) add({ path, text, reference: true })
  return { ...(files.size > 0 ? { contracts: [...files.values()] } : {}), ...(leftOut.length > 0 ? { contractsLeftOut: leftOut } : {}) }
}
