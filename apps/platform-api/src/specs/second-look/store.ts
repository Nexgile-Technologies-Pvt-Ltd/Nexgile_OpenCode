/**
 * RUL-6: what a second look keeps. It is the report of its agent job (`agent_jobs.result`), which is cleared 90 days after
 * the job ended: the rules of both sides beside each other, where the second one's stand in the code, and what somebody
 * made of them. No line of code is kept. Whoever changes a pair holds the job's row.
 */
import type { OrgTx } from '@nexgile/db'
import type { AgentJobErrorCode, AgentJobStatus, SecondLookDifference } from '@nexgile/platform-client'
import type { FeatureRuleSection } from '@nexgile/spec-model/feature-rules'
import { REPORT_MAX_BYTES, reportBytes } from '../agent-jobs/kinds/report.ts'

export const SECOND_LOOK_KIND = 'feature_second_look'
export const SECOND_LOOK_FLAG = 'specs.second_look'

/** A rule of the document as it was compared. */
export interface FirstRule {
  ruleId: string
  ref: string | null
  text: string
  /** `wordingKey` of its words. */
  key: string
}

/** What the second look wrote. */
export interface SecondRule {
  section: FeatureRuleSection
  text: string
  code: Array<{ path: string; from: number; to: number }>
  concluded: string | null
}

export interface StoredPair {
  first: FirstRule | null
  second: SecondRule | null
  by: 'code' | 'words' | null
  difference: SecondLookDifference | null
  /** Only the document has the rule, and its code is in a repository that was not read. */
  elsewhere: boolean
  suggestionId: string | null
  /** The number of the open point about it. */
  point: number | null
  /** When somebody began to take it over: a second press at that time makes nothing. */
  taking?: string
}

/** The job's report. The job routes answer its counts only (`reportJson`): what was found is read here, by who may read the repository. */
export interface SecondLookReport {
  kind: typeof SECOND_LOOK_KIND
  /** `id`: the project's connection. */
  repository: { id: string; gitRepositoryId: string; fullName: string }
  /** Repositories with code of the feature that are not read. */
  others: string[]
  counts: Record<string, number>
  commit?: string
  pairs?: StoredPair[]
  /** Rules that did not fit. */
  left?: number
}

export const reportOf = (result: Record<string, unknown> | null): Partial<SecondLookReport> => (result ?? {}) as Partial<SecondLookReport>

const isSame = (p: StoredPair) => p.first !== null && p.second !== null && p.difference === null

/** The report within the size a report may have: rules that both have go first, then those at the end. */
export function fitPairs(report: SecondLookReport): SecondLookReport {
  const out = { ...report, pairs: [...(report.pairs ?? [])], left: report.left ?? 0 }
  // what is written into it later: a suggestion or a point for each pair
  const room = REPORT_MAX_BYTES - out.pairs.length * 100
  let size = reportBytes(out)
  const drop = (at: number) => {
    size -= reportBytes(out.pairs[at]) + 2
    out.pairs.splice(at, 1)
    out.left++
  }
  for (let i = out.pairs.length - 1; i >= 0 && size > room; i--) if (isSame(out.pairs[i]!)) drop(i)
  while (size > room && out.pairs.length > 0) drop(out.pairs.length - 1)
  return out
}

export interface LookJob {
  id: string
  projectId: string
  status: AgentJobStatus
  errorCode: AgentJobErrorCode | null
  requestedBy: string | null
  requestedByName: string | null
  createdAt: Date
  finishedAt: Date | null
  costUsd: number
  /** The one that worked on it. */
  model: string | null
}

export interface LookWithResult extends LookJob {
  report: Partial<SecondLookReport>
}

const JOB = (tx: OrgTx) => tx.fragment`
  j.id, j.project_id as "projectId", j.status, j.error_code as "errorCode", j.requested_by as "requestedBy", left(u.display_name, 200) as "requestedByName", j.created_at as "createdAt", j.finished_at as "finishedAt",
  coalesce(j.cost_usd, 0)::float8 as "costUsd", regexp_replace(j.model, '^pi/', '') as model`

/** The newest look at a feature, whatever became of it. */
export async function newestLook(tx: OrgTx, documentId: string): Promise<LookJob | null> {
  const [row] = await tx.named('specs.second_look.newest')<LookJob>`
    select ${JOB(tx)} from agent_jobs j left join users u on u.id = j.requested_by
    where j.org_id = ${tx.orgId} and j.document_id = ${documentId} and j.kind = 'feature_second_look' order by j.created_at desc, j.id desc limit 1`
  return row ?? null
}

/** The newest look that found something out, with its report; `except`: another one than that. */
export async function newestResult(tx: OrgTx, documentId: string, except: string | null = null): Promise<LookWithResult | null> {
  const [row] = await tx.named('specs.second_look.result')<LookJob & { result: Record<string, unknown> }>`
    select ${JOB(tx)}, j.result from agent_jobs j left join users u on u.id = j.requested_by
    where j.org_id = ${tx.orgId} and j.document_id = ${documentId} and j.kind = 'feature_second_look' and j.status = 'succeeded' and j.result ? 'pairs' and j.id is distinct from ${except}::uuid
    order by j.created_at desc, j.id desc limit 1`
  if (!row) return null
  const { result, ...job } = row
  return { ...job, report: reportOf(result) }
}

/** Changes the pairs of a look under its row lock. Null when it has none (any more). */
export async function changePairs<T>(tx: OrgTx, jobId: string, change: (pairs: StoredPair[]) => T | Promise<T>): Promise<T | null> {
  const [row] = await tx.named('specs.second_look.lock')<{ pairs: StoredPair[] | null }>`
    select result -> 'pairs' as pairs from agent_jobs where org_id = ${tx.orgId} and id = ${jobId} and kind = 'feature_second_look' for no key update`
  if (!row?.pairs) return null
  const answer = await change(row.pairs)
  await tx.named('specs.second_look.pairs')`
    update agent_jobs set result = jsonb_set(result, '{pairs}', (${{ v: row.pairs }}::jsonb) -> 'v') where org_id = ${tx.orgId} and id = ${jobId}`
  return answer
}
