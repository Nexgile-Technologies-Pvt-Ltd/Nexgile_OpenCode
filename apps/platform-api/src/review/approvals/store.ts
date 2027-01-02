/** The rows of the approvals by a rule (PRQ-9, migration "review_approvals"). Every function works in a transaction of the organisation. */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { ApprovalConditions, ApprovalRuleState, ApprovalState, ApprovalWhy } from '@nexgile/platform-client'
import { textArray } from '../../modules/directory/store.ts'
import type { HostCheck } from '../../specs/repo-sync/request-to-read.ts'
import { DAY_MS, type Judgement, type RecordedFindings } from './rules.ts'

export interface RuleRow extends ApprovalConditions {
  id: string
  repositoryId: string
  state: ApprovalRuleState
  watchSince: Date
  approveSince: Date | null
  version: number
  createdBy: string | null
  createdAt: Date
  changedBy: string | null
  changedAt: Date
}

export type Decided = 'agreed' | 'differed'
export type DecidedHow = 'merged' | 'closed' | 'changes_requested' | 'taken_back'

export interface ApprovalRow {
  id: string
  repositoryId: string
  ruleId: string | null
  /** The conditions as they were then. */
  rule: ApprovalConditions
  prNumber: number
  headSha: string
  reviewId: string | null
  state: ApprovalState
  why: ApprovalWhy | null
  about: string | null
  files: number | null
  lines: number | null
  findings: RecordedFindings | null
  checks: Array<Pick<HostCheck, 'name' | 'state'>> | null
  hostRef: string | null
  hostSays: string | null
  givenAt: Date | null
  takenBy: string | null
  takenAt: Date | null
  decided: Decided | null
  decidedHow: DecidedHow | null
  decidedAt: Date | null
  supersededAt: Date | null
  lookedAt: Date
  createdAt: Date
  changedAt: Date
}

const ruleColumns = (tx: OrgTx) => tx.fragment`
  id, repository_id as "repositoryId", paths, max_lines as "maxLines", authors, checks, max_per_day::int as "maxPerDay", state, watch_since as "watchSince", approve_since as "approveSince", version, created_by as "createdBy", created_at as "createdAt", changed_by as "changedBy", changed_at as "changedAt"`
export const approvalColumns = (tx: OrgTx) => tx.fragment`
  id, repository_id as "repositoryId", rule_id as "ruleId", rule, pr_number as "prNumber", head_sha as "headSha", review_id as "reviewId", state, why, about, files, lines, findings, checks, host_ref as "hostRef", host_says as "hostSays", given_at as "givenAt",
  taken_by as "takenBy", taken_at as "takenAt", decided, decided_how as "decidedHow", decided_at as "decidedAt", superseded_at as "supersededAt", looked_at as "lookedAt", created_at as "createdAt", changed_at as "changedAt"`

export const conditionsOf = ({ paths, maxLines, authors, checks, maxPerDay }: ApprovalConditions): ApprovalConditions => ({ paths, maxLines, authors, checks, maxPerDay })

// ── the lock ────────────────────────────────────────────────────────────────

export interface LockRow {
  isOpen: boolean
  changedBy: string | null
  changedAt: Date | null
}

/** `share`: nobody closes it until this transaction ends. No row: locked. */
export async function lockOf(tx: OrgTx, how: 'read' | 'share' | 'update' = 'read'): Promise<LockRow> {
  const [row] = await tx.named('review.approvals_lock')<LockRow>`
    select approvals_open as "isOpen", approvals_open_by as "changedBy", approvals_open_at as "changedAt" from org_git_settings where org_id = ${tx.orgId}
    ${how === 'share' ? tx.fragment`for share` : how === 'update' ? tx.fragment`for update` : tx.fragment``}`
  return row ?? { isOpen: false, changedBy: null, changedAt: null }
}

export async function putLock(tx: OrgTx, isOpen: boolean, by: string, at: Date): Promise<void> {
  await tx.named('review.approvals_lock_put')`
    insert into org_git_settings (org_id, approvals_open, approvals_open_by, approvals_open_at, updated_by, updated_at) values (${tx.orgId}, ${isOpen}, ${by}, ${at}, ${by}, ${at})
    on conflict (org_id) do update set approvals_open = excluded.approvals_open, approvals_open_by = excluded.approvals_open_by, approvals_open_at = excluded.approvals_open_at`
}

// ── rules ───────────────────────────────────────────────────────────────────

/** Those that approve first, then the oldest: of several that fit, the first one approves. */
export async function rulesOf(tx: OrgTx, repositoryId: string): Promise<RuleRow[]> {
  return [...(await tx.named('review.approval_rules_of')<RuleRow>`
    select ${ruleColumns(tx)} from review_approval_rules where org_id = ${tx.orgId} and repository_id = ${repositoryId} and state <> 'off' order by state, created_at, id`)]
}

export async function allRules(tx: OrgTx): Promise<RuleRow[]> {
  return [...(await tx.named('review.approval_rules')<RuleRow>`select ${ruleColumns(tx)} from review_approval_rules where org_id = ${tx.orgId} order by created_at, id`)]
}

export async function readRule(tx: OrgTx, id: string, opts: { lock?: boolean } = {}): Promise<RuleRow | null> {
  const [row] = await tx.named('review.approval_rule')<RuleRow>`select ${ruleColumns(tx)} from review_approval_rules where org_id = ${tx.orgId} and id = ${id} ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

export async function setRule(tx: OrgTx, r: Pick<RuleRow, 'id'>, to: { conditions: ApprovalConditions; state: ApprovalRuleState; watchSince: Date; approveSince: Date | null }, by: string, at: Date): Promise<void> {
  const c = to.conditions
  await tx.named('review.approval_rule_put')`
    update review_approval_rules set paths = ${textArray(c.paths)}::text[], max_lines = ${c.maxLines}, authors = ${textArray(c.authors)}::text[], checks = ${textArray(c.checks)}::text[], max_per_day = ${c.maxPerDay}, state = ${to.state}, watch_since = ${to.watchSince},
      approve_since = ${to.approveSince}, version = version + 1, changed_by = ${by}, changed_at = ${at} where org_id = ${tx.orgId} and id = ${r.id}`
}

export interface PullRequestRef {
  repositoryId: string
  prNumber: number
}

/** The lock was closed: each rule that approved watches anew. Returns how many, and the pull requests whose lines went with it: they are to be looked at again. */
export async function stopApproving(tx: OrgTx, by: string, at: Date): Promise<{ rules: number; forgotten: PullRequestRef[] }> {
  const rows = await tx.named('review.approval_rules_stop')<{ id: string }>`
    update review_approval_rules set state = 'watch', watch_since = ${at}, approve_since = null, version = version + 1, changed_by = ${by}, changed_at = ${at} where org_id = ${tx.orgId} and state = 'approve' returning id`
  const forgotten: PullRequestRef[] = []
  for (const { id } of rows) forgotten.push(...(await forgetOpenJudgements(tx, id)))
  return { rules: rows.length, forgotten }
}

/** Approvals of the rule in the day of `now` in UTC, or what they would have been. */
export async function givenToday(tx: OrgTx, ruleId: string, now: number): Promise<number> {
  const [row] = await tx.named('review.approvals_today')<{ n: number }>`
    select count(*)::int as n from review_approvals where org_id = ${tx.orgId} and rule_id = ${ruleId} and given_at >= ${new Date(Math.floor(now / DAY_MS) * DAY_MS)} and state <> 'refused'`
  return row!.n
}

// ── approvals ───────────────────────────────────────────────────────────────

/** What is still open of a pull request: undecided, or standing at the host. And all that was said of the commit `headSha`. */
export async function openOfPullRequest(tx: OrgTx, repositoryId: string, prNumber: number, headSha: string | null, opts: { lock?: boolean } = {}): Promise<ApprovalRow[]> {
  return [...(await tx.named('review.approvals_open')<ApprovalRow>`
    select ${approvalColumns(tx)} from review_approvals where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = ${prNumber}
      and ((decided is null and superseded_at is null) or state in ('approving', 'approved', 'taking') or head_sha = ${headSha}::text) order by created_at, id ${opts.lock ? tx.fragment`for update` : tx.fragment``}`)]
}

export async function readApproval(tx: OrgTx, id: string, opts: { lock?: boolean } = {}): Promise<ApprovalRow | null> {
  const [row] = await tx.named('review.approval')<ApprovalRow>`select ${approvalColumns(tx)} from review_approvals where org_id = ${tx.orgId} and id = ${id} ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

/** An approval of this commit was taken back or refused, or a person took back one of the pull request: then a person decides. An approval that no rule gave says nothing. */
export async function saidNo(tx: OrgTx, repositoryId: string, prNumber: number, headSha: string): Promise<'taken_back' | 'host_refused' | null> {
  const [row] = await tx.named('review.approval_said_no')<{ state: ApprovalState }>`
    select state from review_approvals where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = ${prNumber}
      and ((state in ('withdrawn', 'refused') and head_sha = ${headSha} and why <> 'not_by_rule') or decided_how = 'taken_back') order by state = 'refused', created_at limit 1`
  return !row ? null : row.state === 'refused' ? 'host_refused' : 'taken_back'
}

export interface NewApproval {
  rule: RuleRow
  prNumber: number
  headSha: string
  reviewId: string | null
  state: ApprovalState
  why: ApprovalWhy | null
  about: string | null
  judged: Judgement
  checks: ApprovalRow['checks']
  givenAt: Date | null
}

/** The judgement of a rule for a commit, made or changed. One that people have decided stays as it is. Returns its id; null: it stayed. */
export async function putJudgement(tx: OrgTx, a: NewApproval, at: Date): Promise<string | null> {
  const [row] = await tx.named('review.approval_put')<{ id: string }>`
    insert into review_approvals as a (id, org_id, repository_id, rule_id, rule, pr_number, head_sha, review_id, state, why, about, files, lines, findings, checks, given_at, looked_at, created_at, changed_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${a.rule.repositoryId}, ${a.rule.id}, ${conditionsOf(a.rule)}::jsonb, ${a.prNumber}, ${a.headSha}, ${a.reviewId}, ${a.state}, ${a.why}, ${a.about}, ${a.judged.files}, ${a.judged.lines},
      ${a.judged.findings}::jsonb, (${{ v: a.checks }}::jsonb) -> 'v', ${a.givenAt}, ${at}, ${at}, ${at})
    on conflict (org_id, rule_id, pr_number, head_sha) where state in ('waits', 'no', 'would') do update set
      rule = excluded.rule, review_id = excluded.review_id, state = excluded.state, why = excluded.why, about = excluded.about, files = excluded.files, lines = excluded.lines, findings = excluded.findings, checks = excluded.checks,
      given_at = case when excluded.given_at is null then null else coalesce(a.given_at, excluded.given_at) end, looked_at = excluded.looked_at, superseded_at = null, changed_at = case when a.state = excluded.state and a.why is not distinct from excluded.why then a.changed_at else excluded.changed_at end
    where a.decided is null returning id`
  return row?.id ?? null
}

export async function setState(tx: OrgTx, id: string, to: { state: ApprovalState; why?: ApprovalWhy | null; about?: string | null; hostRef?: string | null; hostSays?: string | null; givenAt?: Date | null; takenAt?: Date; takenBy?: string }, at: Date): Promise<void> {
  const has = (key: keyof typeof to) => to[key] !== undefined
  await tx.named('review.approval_state')`
    update review_approvals set state = ${to.state}, why = case when ${has('why')} then ${to.why ?? null} else why end, about = case when ${has('about')} then ${to.about ?? null} else about end,
      host_ref = case when ${has('hostRef')} then ${to.hostRef ?? null} else host_ref end, host_says = case when ${has('hostSays')} then ${to.hostSays ?? null} else host_says end,
      given_at = case when ${has('givenAt')} then ${to.givenAt ?? null}::timestamptz else given_at end, taken_at = coalesce(${to.takenAt ?? null}::timestamptz, taken_at), taken_by = coalesce(${to.takenBy ?? null}::uuid, taken_by), looked_at = ${at}, changed_at = ${at}
    where org_id = ${tx.orgId} and id = ${id}`
}

/** A look begins: the sweep comes again later, however this one ends. */
export async function noteLooked(tx: OrgTx, repositoryId: string, prNumber: number, at: Date): Promise<void> {
  await tx.named('review.approval_looked')`
    update review_approvals set looked_at = ${at} where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = ${prNumber} and ((decided is null and superseded_at is null) or state in ('approving', 'approved', 'taking'))`
}

/** The pull requests of our records whose newest commit this is. */
export async function openWithHead(tx: OrgTx, repositoryId: string, headSha: string): Promise<number[]> {
  return (await tx.named('review.approvals_of_head')<{ prNumber: number }>`
    select distinct pr_number as "prNumber" from review_approvals where org_id = ${tx.orgId} and repository_id = ${repositoryId} and head_sha = ${headSha} and decided is null and superseded_at is null limit 20`).map((r) => r.prNumber)
}

/** What people did with a pull request at this commit, for the rules that spoke for it. */
export async function decide(tx: OrgTx, which: { repositoryId: string; prNumber: number; headSha: string }, decided: Decided, how: DecidedHow, at: Date): Promise<void> {
  await tx.named('review.approval_decided')`
    update review_approvals set decided = ${decided}, decided_how = ${how}, decided_at = ${at}, changed_at = ${at}
    where org_id = ${tx.orgId} and repository_id = ${which.repositoryId} and pr_number = ${which.prNumber} and head_sha = ${which.headSha} and decided is null and superseded_at is null and state in ('would', 'approving', 'approved', 'taking')`
}

/** A newer commit, or the end of the pull request (`except` null): what was said of other commits is over. Waiting leaves no record then, and a no only the one that was the last. */
export async function supersede(tx: OrgTx, which: { repositoryId: string; prNumber: number }, except: string | null, at: Date): Promise<void> {
  await tx.named('review.approval_forget')`
    delete from review_approvals where org_id = ${tx.orgId} and repository_id = ${which.repositoryId} and pr_number = ${which.prNumber} and head_sha is distinct from ${except}::text and decided is null
      and (state = 'waits' or (state = 'no' and ${except !== null}))`
  await tx.named('review.approval_superseded')`
    update review_approvals set superseded_at = ${at} where org_id = ${tx.orgId} and repository_id = ${which.repositoryId} and pr_number = ${which.prNumber} and head_sha is distinct from ${except}::text and decided is null and superseded_at is null`
}

/** Approvals that no longer hold because of what somebody changed in Nexgile: the job takes them back at the host. Returns their pull requests. */
export async function markTaking(tx: OrgTx, why: ApprovalWhy, of: { ruleId: string } | 'all', at: Date): Promise<Array<{ repositoryId: string; prNumber: number }>> {
  return [...(await tx.named('review.approvals_taking')<{ repositoryId: string; prNumber: number }>`
    update review_approvals set state = 'taking', why = ${why}, about = null, changed_at = ${at} where org_id = ${tx.orgId} and state in ('approving', 'approved') and decided is null
      ${of === 'all' ? tx.fragment`` : tx.fragment`and rule_id = ${of.ruleId}`} returning repository_id as "repositoryId", pr_number as "prNumber"`)]
}

/** The judgements of a rule that watches no more, or watches anew, for pull requests that nobody has decided: they come again, or not. */
export async function forgetOpenJudgements(tx: OrgTx, ruleId: string): Promise<PullRequestRef[]> {
  return tx.named('review.approvals_forget_open')<PullRequestRef>`
    delete from review_approvals where org_id = ${tx.orgId} and rule_id = ${ruleId} and state in ('waits', 'no', 'would') and decided is null and superseded_at is null
    returning repository_id as "repositoryId", pr_number as "prNumber"`
}

/** Which of these commits an agent made in the name of our own account (PRQ-6). */
export async function commitsOfOurs(tx: OrgTx, repositoryId: string, shas: readonly string[]): Promise<number> {
  if (shas.length === 0) return 0
  const [row] = await tx.named('review.own_commits')<{ n: number }>`
    select count(*)::int as n from agent_commits where org_id = ${tx.orgId} and repository_id = ${repositoryId} and sha = any(${[...shas]}::text[]) and named_as <> 'person'`
  return row!.n
}

/** Whether the account of the connection is one that a person here has linked as their own: an approval of it would be read as that person's. */
export async function isPersonsAccount(tx: OrgTx, provider: string, us: { login: string | null; accountId: string | null }): Promise<boolean> {
  const [row] = await tx.named('review.us_is_person')<{ is: boolean }>`
    select exists (select 1 from person_git_accounts where org_id = ${tx.orgId} and provider = ${provider} and (lower(login) = lower(${us.login}::text) or lower(host_user_id) = lower(${us.accountId}::text))) as is`
  return row!.is
}

// ── the job ─────────────────────────────────────────────────────────────────

export const APPROVAL_JOB = 'review.approval'
export const APPROVAL_MAX_ATTEMPTS = 6
/** What comes within so long is one look: a commit brings many events of its checks. */
export const TOGETHER_MS = 10_000

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('jobs of an approval are enqueued in the transaction of the change only')
    },
  }),
)

/** Whether anything is to be looked at for a pull request: a rule of its repository, or something of ours that still stands. */
async function concerns(tx: OrgTx, repositoryId: string, prNumber: number): Promise<boolean> {
  const [row] = await tx.named('review.approval_concerns')<{ is: boolean }>`
    select exists (select 1 from review_approval_rules where org_id = ${tx.orgId} and repository_id = ${repositoryId} and state <> 'off')
      or exists (select 1 from review_approvals where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = ${prNumber} and decided is null and (superseded_at is null or state in ('approving', 'approved', 'taking'))) as is`
  return row!.is
}

/** A look at the pull request, soon. `always`: also when there is no rule and no record of it. `at`: not before. */
export async function enqueueApproval(tx: OrgTx, repositoryId: string, prNumber: number, now: number, opts: { always?: true; at?: Date } = {}): Promise<boolean> {
  if (!opts.always && !(await concerns(tx, repositoryId, prNumber))) return false
  // the look comes after the window in which others join it, so that none is lost
  const runAt = opts.at ?? new Date((Math.floor(now / TOGETHER_MS) + 1) * TOGETHER_MS)
  await IN_TX.enqueue({ kind: APPROVAL_JOB, payload: { repositoryId, prNumber }, dedupeKey: `review-approval:${repositoryId}:${prNumber}:${runAt.getTime()}`, maxAttempts: APPROVAL_MAX_ATTEMPTS, runAt }, tx)
  return true
}

/** What stands in a repository is looked at now: nothing is approved where nothing is reviewed. */
export async function lookAtStanding(tx: OrgTx, repositoryId: string, now: number): Promise<void> {
  const rows = await tx.named('review.approvals_standing')<{ prNumber: number }>`
    select pr_number as "prNumber" from review_approvals where org_id = ${tx.orgId} and repository_id = ${repositoryId} and state in ('approving', 'approved', 'taking')`
  for (const { prNumber } of rows) await enqueueApproval(tx, repositoryId, prNumber, now, { always: true })
}
