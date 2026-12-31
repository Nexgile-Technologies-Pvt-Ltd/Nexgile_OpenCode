/**
 * The automatic review of pull requests (PRQ-1) in the export of an organisation: which repositories have it, each review with what it cost,
 * what was found, and which kinds of finding people do not want (PRQ-2). Each is `tables/<table>.jsonl` like the other table files (export-tables.ts, which takes them in).
 *
 * Left out, each with its reason in `docs/privacy/data-inventory.md`: what one step of a review leaves for the next, digests of lines, and who works on it.
 */
import { afterKey } from './export-spec-tables.ts'
import type { TableFile } from './export-tables.ts'

type Row = Record<string, unknown>

/** Written as `tables/<table>.jsonl`, in this order. */
export const REVIEW_TABLE_FILES: Record<string, TableFile> = {
  review_repositories: {
    columns: [
      'org_id', 'repository_id', 'is_on', 'forks', 'drafts', 'branches', 'authors', 'authors_not', 'paths_not', 'strictness', 'language', 'holds_merge', 'limit_pr_usd', 'limit_day_usd', 'limit_month_usd', 'version',
      'changed_by', 'changed_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_review_repositories')<Row>`
      select org_id, repository_id, is_on, forks, drafts, branches, authors, authors_not, paths_not, strictness, language, holds_merge, limit_pr_usd::float8 as limit_pr_usd, limit_day_usd::float8 as limit_day_usd,
        limit_month_usd::float8 as limit_month_usd, version, changed_by, changed_at from review_repositories
      where org_id = ${tx.orgId} and (${(after?.repository_id as string | undefined) ?? null}::uuid is null or repository_id > ${(after?.repository_id as string | undefined) ?? null}::uuid)
      order by repository_id limit ${limit}`,
  },
  pull_request_reviews: {
    columns: [
      'id', 'org_id', 'repository_id', 'pr_number', 'head_sha', 'base_ref', 'is_private', 'from_fork', 'trigger', 'requested_by', 'status', 'reason', 'limited_by', 'rules', 'not_read', 'summary', 'counts', 'model', 'input_tokens',
      'output_tokens', 'cost_usd', 'max_cost_usd', 'created_at', 'started_at', 'finished_at',
    ],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_pull_request_reviews')<Row>`
      select id, org_id, repository_id, pr_number, head_sha, base_ref, is_private, from_fork, trigger, requested_by, status, reason, limited_by, rules, not_read, summary, counts, model, input_tokens::float8 as input_tokens,
        output_tokens::float8 as output_tokens, cost_usd::float8 as cost_usd, max_cost_usd::float8 as max_cost_usd, created_at, started_at, finished_at
      from pull_request_reviews where org_id = ${tx.orgId} and (${afterKey(after)}::uuid is null or id > ${afterKey(after)}::uuid)
      order by id limit ${limit}`,
  },
  pull_request_review_findings: {
    columns: [
      'id', 'org_id', 'repository_id', 'pr_number', 'review_id', 'path', 'side', 'line', 'start_line', 'said_line', 'code', 'severity', 'category', 'certainty', 'title', 'reason', 'failure', 'suggestion',
      'kind', 'rule', 'rule_path', 'status', 'status_at', 'solved_sha', 'closed_by', 'created_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_pull_request_review_findings')<Row>`
      select id, org_id, repository_id, pr_number, review_id, path, side, line, start_line, said_line, code, severity, category, certainty, title, reason, failure, suggestion,
        kind, rule, rule_path, status, status_at, solved_sha, closed_by, created_at
      from pull_request_review_findings where org_id = ${tx.orgId} and (${afterKey(after)}::uuid is null or id > ${afterKey(after)}::uuid)
      order by id limit ${limit}`,
  },
  review_kinds: {
    columns: ['org_id', 'repository_id', 'kind', 'state', 'since', 'line', 'pr_number', 'pr_url', 'decided_by', 'decided_at', 'created_at'],
    page: (tx, after, limit) => {
      const [repository, kind] = [(after?.repository_id as string | undefined) ?? null, (after?.kind as string | undefined) ?? '']
      return tx.named('privacy.export_t_review_kinds')<Row>`
        select org_id, repository_id, kind, state, since, line, pr_number, pr_url, decided_by, decided_at, created_at from review_kinds
        where org_id = ${tx.orgId} and (${repository}::uuid is null or (repository_id, kind) > (${repository}::uuid, ${kind}))
        order by repository_id, kind limit ${limit}`
    },
  },
}
