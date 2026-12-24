/**
 * What "Why?" beside a rule (DBR-3.2) reads: the rule with the lines of code it rests on, the project's tickets, and the
 * `explain_rule` jobs that asked about it (`agent_jobs.result`, which is cleared 90 days after a job ended).
 */
import type { OrgTx } from '@nexgile/db'
import type { AgentJobErrorCode, AgentJobStatus, RuleWhyAnswer } from '@nexgile/platform-client'
import { isExportedPlace } from '@nexgile/shared/codebase-index/exported-place'
import { ticketAddress } from '../../trackers/client.ts'
import { repositoryUrlSql } from '../code-imports/address.ts'
import { ownerAndName, type ConnectedRepository } from '../repo-sync/store.ts'
import { checkableRules, type CheckableRule } from '../rule-certainty.ts'
import type { FoundTicket, RuleCode } from './collect.ts'

export const EXPLAIN_RULE_KIND = 'explain_rule'
export const RULE_WHY_FLAG = 'specs.rule_why'

/** The job's own part of its report (`agent_jobs.result`). The API answers its counts only; the answer is read here. */
export interface ExplainRuleReport {
  kind: typeof EXPLAIN_RULE_KIND
  documentId: string
  ruleId: string
  /** The rule's words and its evidence when it was asked about. */
  textKey: string
  evidenceKey: string
  /** The Git repositories whose code and texts were read for it: who may not read one of them gets nothing of it. */
  repositories: string[]
  counts: Record<string, number>
  answer?: RuleWhyAnswer
  /** The project's connection of the repository the reason was read from. */
  connectionId?: string | null
}

export const reportOf = (result: Record<string, unknown> | null): Partial<ExplainRuleReport> => (result ?? {}) as Partial<ExplainRuleReport>

/** A rule in the text of a feature (its rows read up to the text by the caller); null when it is not there any more. */
export async function ruleInText(tx: OrgTx, projectId: string, documentId: string, ruleId: string): Promise<CheckableRule | null> {
  return (await checkableRules(tx, projectId, [documentId])).find((r) => r.id === ruleId) ?? null
}

/** More than are looked up: the person may not be allowed to read some of them. */
const PIECES_READ = 20

/**
 * The lines of code named for the rule that a connected repository can say something of, those that hold its words now
 * first. Lines that a push changed since are asked about at the commit they were read at, for the words are from them. Once the
 * rule has other words, they are asked about as they are now, before the lines that stayed: the change that gave the rule
 * these words is among their changes. Lines of a platform's export are lines of its words, which no commit changed
 * (DBR-9): they are not among them.
 */
export async function codeOfRule(tx: OrgTx, rule: Pick<CheckableRule, 'documentId' | 'anchor' | 'textKey'>): Promise<RuleCode[]> {
  if (rule.anchor === null) return []
  const rows = await tx.named('specs.rule_why.code')<Omit<ConnectedRepository, 'owner' | 'name' | 'removed'> & { htmlUrl: string | null; path: string; lineFrom: number; lineTo: number; commit: string; routine: string | null }>`
    select c.id, c.project_id as "projectId", c.git_repository_id as "gitRepositoryId", r.installation_id as "installationId", r.provider, r.full_name as "fullName", r.default_branch as "defaultBranch",
           c.specs_root as "specsRoot", c.steering_root as "steeringRoot", ${repositoryUrlSql(tx)} as "htmlUrl", x.routine,
           case when n.later then x.now_path else x.path end as path, case when n.later then x.now_line_from else x.line_from end as "lineFrom",
           case when n.later then x.now_line_to else x.line_to end as "lineTo", case when n.later then x.now_commit_sha else x.commit_sha end as commit
    from requirement_sources s
      join requirement_source_code x on x.org_id = s.org_id and x.source_id = s.id
      cross join lateral (select coalesce(s.wording_key <> ${rule.textKey}, false) and x.state = 'changed' and x.now_commit_sha is not null as later) n
      join spec_project_repositories c on c.org_id = x.org_id and c.id = x.repository_id
      join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where s.org_id = ${tx.orgId} and s.document_id = ${rule.documentId} and s.anchor = ${rule.anchor} and s.kind = 'code'
      and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null and x.commit_sha is not null and x.state <> 'wrong' and r.removed_at is null
    order by coalesce(s.wording_key = ${rule.textKey}, true) desc, n.later desc, x.state = 'checked' desc, s.activated_at desc, s.id
    limit ${PIECES_READ}`
  return rows.filter((r) => !isExportedPlace(r.path, r.routine)).map(({ path, lineFrom, lineTo, commit, htmlUrl, routine: _, ...repository }) => ({
    repository: { ...repository, ...ownerAndName(repository.fullName), removed: false },
    provider: repository.provider,
    htmlUrl,
    path,
    lineFrom,
    lineTo,
    commit,
  }))
}

/** The tickets with these keys that the project has from its connected ticket system (JSY-1): what everybody in the project may read. */
export async function ticketsByKey(tx: OrgTx, projectId: string, keys: readonly string[]): Promise<Map<string, FoundTicket>> {
  if (keys.length === 0) return new Map()
  const rows = await tx.named('specs.rule_why.tickets')<{ key: string; title: string; body: string | null; address: string }>`
    select i.key, i.title, i.body, t.address from tracker_items i join tracker_projects t on t.org_id = i.org_id and t.id = i.tracker_id
    where i.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.state <> 'removing' and i.state = 'here'
      and i.key in (select jsonb_array_elements_text((${{ v: [...keys] }}::jsonb) -> 'v'))`
  return new Map(rows.map((r) => [r.key, { title: r.title, body: r.body ?? '', url: ticketAddress(r.address, r.key) }]))
}

export interface WhyJob {
  id: string
  status: AgentJobStatus
  errorCode: AgentJobErrorCode | null
  createdAt: Date
  finishedAt: Date | null
  report: Partial<ExplainRuleReport>
}

/** The newest jobs that asked about the rule. */
export async function jobsOfRule(tx: OrgTx, ruleId: string): Promise<WhyJob[]> {
  const rows = await tx.named('specs.rule_why.jobs')<Omit<WhyJob, 'report'> & { result: Record<string, unknown> | null }>`
    select id, status, error_code as "errorCode", created_at as "createdAt", finished_at as "finishedAt", result from agent_jobs
    where org_id = ${tx.orgId} and kind = 'explain_rule' and result ->> 'ruleId' = ${ruleId} order by created_at desc, id desc limit 10`
  return rows.map(({ result, ...job }) => ({ ...job, report: reportOf(result) }))
}
