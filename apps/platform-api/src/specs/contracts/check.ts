/**
 * The checks of a spec's API contracts for its Checks tab (DSI-1): each contract against its standard, its references,
 * the requirements its routes name and ART-23's credential rules, as findings at their lines (`contractFindings`), on worker threads. One contract
 * whose check is stopped or fails gives a finding that says so: the other documents' findings are still shown.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { contractPath } from '@nexgile/spec-model/contracts/files'
import { contractNotChecked } from '@nexgile/spec-model/contracts/findings'
import type { SpecCheckFinding } from '@nexgile/spec-model/checks'
import type { Logger } from '../../observability/logger.ts'
import type { Counter } from '../../observability/metrics.ts'
import { criteriaTextOf } from '../../testing/store.ts'
import { ChecksStopped, ChecksUnavailable } from '../checks/runner.ts'
import { knownRequirements } from './draft-reading.ts'
import { contractWork, type ContractWork } from './runner.ts'
import { currentText, projectFiles, TooManyReferences, withReferences, type Query } from './texts.ts'
import { nameOrder } from '../../text-search/name-order.ts'

/** A contract that could not be checked is not tried again for this long. */
const NOT_CHECKED_MS = 60_000

export interface CheckedContract {
  id: string
  revision: number
}

export interface ContractFindings {
  documents: CheckedContract[]
  findings: SpecCheckFinding[]
  omitted: number
}

export interface ContractChecksEnv {
  now: () => number
  logger: Logger
  stopped: Pick<Counter, 'inc'>
  /** `specs_checks_findings_total{code}`, once per text. */
  counted?: Pick<Counter, 'inc'>
  work?: ContractWork
}

/** The findings of every live contract of a spec, contract by contract in the order of their names. */
export async function contractFindingsOf(env: ContractChecksEnv, query: Query, spec: { id: string; projectId: string; slug: string }): Promise<ContractFindings> {
  const { contracts, criteria } = await query(async (tx) => {
    const contracts = await tx.named('specs.contracts.checked')<{ id: string; name: string; sha: string; revision: number; bytes: number }>`
      select id, name, markdown_sha256 as sha, revision::float8 as revision, size_bytes as bytes from spec_documents
      where org_id = ${tx.orgId} and spec_id = ${spec.id} and kind = 'contract' and deleted_at is null order by ${nameOrder(tx, tx.fragment`name`)}`
    return { contracts: [...contracts], criteria: contracts.length > 0 ? (await criteriaTextOf(tx, [spec.id])).get(spec.id) : undefined }
  })
  if (contracts.length === 0) return { documents: [], findings: [], omitted: 0 }
  const work = env.work ?? contractWork()
  // what the routes may name in `x-requirements`: a result is kept for these ids too, since they change without the file
  const requirements = [...knownRequirements(criteria?.keys() ?? [])]
  const heldAgainst = `#${createHash('sha256').update(JSON.stringify(requirements)).digest('hex')}`
  const files = projectFiles(query, spec.projectId)
  const runs: Array<Promise<{ findings: SpecCheckFinding[]; omitted: number }>> = []
  for (const contract of contracts) {
    const path = contractPath(spec.slug, contract.name)
    const own = `${path}@${contract.sha}`
    const failed = (err: unknown) => {
      if (err instanceof ChecksStopped) env.stopped.inc()
      if (err instanceof ChecksStopped || (err instanceof ChecksUnavailable && err.reason === 'failed')) work.notChecked.set(own, env.now() + NOT_CHECKED_MS)
      env.logger.warn('An API contract was not checked', { event: err instanceof ChecksStopped ? 'specs.contracts.stopped' : 'specs.contracts.unavailable', document_id: contract.id, size_bytes: contract.bytes, reason: err instanceof Error ? err.name : 'Error' })
      return { findings: [contractNotChecked(contract.name, err instanceof TooManyReferences ? 'files' : 'time')], omitted: 0 }
    }
    if ((work.notChecked.get(own) ?? 0) > env.now()) {
      runs.push(Promise.resolve({ findings: [contractNotChecked(contract.name)], omitted: 0 }))
      continue
    }
    // the texts are read one after the other, each in a transaction of its own; the threads work at the same time
    try {
      const target = await withReferences(work, { path, sha: contract.sha, bytes: contract.bytes, text: () => currentText(query, contract.id) }, files)
      const key = target.key + heldAgainst
      const going = work.findings.going(key)
      if (going) {
        runs.push(going.catch(failed))
        continue
      }
      const input = await target.input()
      if (!input) continue
      const run = work.findings.once(key, async () => {
        const result = await work.runner.run({ task: 'check', name: contract.name, contract: input, requirements })
        const codes = new Map<string, number>()
        for (const f of result.findings) codes.set(f.code, (codes.get(f.code) ?? 0) + 1)
        for (const [code, count] of codes) env.counted?.inc({ code }, count)
        return result
      })
      runs.push(run.catch(failed))
    } catch (err) {
      // a query that failed ends the request; a run that failed is this contract's own
      if (!(err instanceof TooManyReferences) && !(err instanceof ChecksStopped) && !(err instanceof ChecksUnavailable)) throw err
      runs.push(Promise.resolve(failed(err)))
    }
  }
  const results = await Promise.all(runs)
  return {
    documents: contracts.map((c) => ({ id: c.id, revision: c.revision })),
    findings: results.flatMap((r) => r.findings),
    omitted: results.reduce((sum, r) => sum + r.omitted, 0),
  }
}
