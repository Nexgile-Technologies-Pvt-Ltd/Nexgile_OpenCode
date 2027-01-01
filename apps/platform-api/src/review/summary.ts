/** The summary of a pull request as its rows say it (PRQ-1): the same text whether the review has just ended or a person closed a finding since. */
import type { OrgTx } from '@nexgile/db'
import { pullRequestUrl } from './hosts.ts'
import { productOf, wordsOfHost } from './hosts/words.ts'
import { findingsOf, type FindingCounts, type FindingRow, type ReviewRepositoryRow, type ReviewRow } from './store.ts'
import { reasonWords, summaryComment, type FindingWords } from './texts.ts'

export const wordsOf = (f: FindingRow): FindingWords => ({
  id: f.id, path: f.path, line: f.line ?? f.saidLine, startLine: f.startLine, severity: f.severity, category: f.category, certainty: f.certainty, title: f.title, reason: f.reason, failure: f.failure, suggestion: f.suggestion, code: f.code, rule: f.rule, rulePath: f.rulePath,
})

const EMPTY: FindingCounts = { must: 0, should: 0, note: 0, solved: 0, dropped: 0, files: 0, filesRead: 0, lines: 0 }

/** What is open now, and what this commit solved, over what the review counted. A finding that was never shown is no one's yet. */
export function countsNow(row: Pick<ReviewRow, 'counts' | 'headSha'>, findings: readonly FindingRow[]): FindingCounts {
  const open = findings.filter((f) => f.status === 'open')
  const of = (severity: FindingRow['severity']) => open.filter((f) => f.severity === severity).length
  return { ...EMPTY, ...row.counts, must: of('must'), should: of('should'), note: of('note'), solved: findings.filter((f) => f.status === 'solved' && f.solvedSha === row.headSha).length }
}

export interface Summary {
  text: string
  counts: FindingCounts
  findings: FindingRow[]
}

export async function summaryOf(tx: OrgTx, row: ReviewRow, repository: Pick<ReviewRepositoryRow, 'provider' | 'htmlUrl'>, missing?: string | null): Promise<Summary> {
  const words = wordsOfHost(productOf(repository))
  const findings = await findingsOf(tx, row.repositoryId, row.prNumber)
  const counts = countsNow(row, findings)
  const text = summaryComment({
    headSha: row.headSha,
    says: row.summary,
    counts,
    open: findings.filter((f) => f.status === 'open').map((f) => ({ ...wordsOf(f), url: f.commentId !== null && f.written !== 'summary' ? pullRequestUrl(repository, row.prNumber, { finding: f.commentId }) : null })),
    solved: findings.filter((f) => f.status === 'solved' && f.solvedSha === row.headSha).map((f) => f.title),
    notRead: row.notRead ?? [],
    moreFiles: counts.moreFiles === true,
    missing: missing !== undefined ? missing : row.status === 'failed' || row.status === 'skipped' ? reasonWords(row.reason, words, row.finishedAt) : null,
    isLeftOut: row.status === 'skipped',
    rules: row.rules,
    url: null,
  }, words)
  return { text, counts, findings }
}
