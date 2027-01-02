/**
 * `review.approval` (PRQ-9): holds a pull request against the rules of its repository, and gives or takes back our approval at the code host.
 *
 * It comes after each review, after each event of the pull request or of its checks (watch.ts), after a change in Nexgile, and every few minutes for what is still open
 * (`review.approval_sweep`), since a host may tell nothing. Payload: ids alone. Whatever it does it may do twice:
 *
 * 1. What does not hold any more is taken back first: the switch, the lock, the rule, a newer commit, a person's press.
 * 2. The end of the pull request says what people decided: merged at the commit that a rule spoke for, they agreed; closed, or changes asked for, they did not.
 * 3. Else the pull request is read, and each rule says no, waits, would approve (it only watches), or approves. An approval is first written here as `approving`, under a lock on the
 *    settings, the rule and the pull request, and only then given: whoever closes the lock meanwhile finds it, and it is taken back.
 * 4. After it was given, the newest commit is asked for once more. An approval that was taken back for a commit is never given again for that commit.
 *
 * While the switch is on, an approval by our own account that no rule gave is taken back as well (`not_by_rule`): an agent that got hold of the token has not approved anything.
 */
import type { OrgTx } from '@nexgile/db'
import type { ApprovalWhy } from '@nexgile/platform-client'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import { RetryJobAt } from '../../jobs/registry.ts'
import { hostFailureOf } from '../../specs/repo-sync/host-errors.ts'
import { textArray } from '../../modules/directory/store.ts'
import type { PullRequestProvider } from '../../pull-requests/hosts/index.ts'
import type { ReviewEnv } from '../env.ts'
import { ApprovalRefused, HostTrouble, sameAccount, type OwnAccount, type PullRequestData, type ReviewHost, type StandingApproval } from '../host.ts'
import { hostOf } from '../hosts.ts'
import { troubleOf } from '../rules-source.ts'
import { findingsOf, lockPullRequest, newestReview, reviewOf, reviewRepository, summaryIdOf, type ReviewRepositoryRow } from '../store.ts'
import { readFacts } from './facts.ts'
import { judge, nextDay, type Judgement, type PullRequestSeen } from './rules.ts'
import {
  APPROVAL_JOB, APPROVAL_MAX_ATTEMPTS, commitsOfOurs, decide, enqueueApproval, givenToday, isPersonsAccount, lockOf, noteLooked, openOfPullRequest, putJudgement, readApproval, readRule, rulesOf, setState, supersede, saidNo,
  type ApprovalRow, type RuleRow,
} from './store.ts'
import { givenText, takenText } from './texts.ts'

export const APPROVAL_SWEEP_JOB = 'review.approval_sweep'
export const APPROVAL_SWEEP_SECONDS = 300
/** Looks of one sweep: each is some calls to a code host. */
const SWEEP_MAX = 200
const OPEN_DAYS = 60
/** An approval that is being given for so long is not being given by anybody any more. */
const GIVING_MS = 2 * 60_000
const AGAIN_MS = 60_000
const CHECKS_KEPT = 100

const SYSTEM = { type: 'system' as const, id: 'review' }

export type ApprovalOutcome = 'nothing' | 'no_host' | 'gone' | 'over' | 'judged' | 'approved' | 'refused'

type Standing = ApprovalRow & { state: 'approving' | 'approved' | 'taking' }
const stands = (a: ApprovalRow): a is Standing => a.state === 'approving' || a.state === 'approved' || a.state === 'taking'

/** The rule had its say at the host for this commit: it was given, refused or taken back. */
const isSaid = (a: ApprovalRow): boolean => a.state !== 'waits' && a.state !== 'no' && a.state !== 'would'

interface At {
  env: ReviewEnv
  orgId: string
  repository: ReviewRepositoryRow
  prNumber: number
  host: ReviewHost
}

const inOrg = <T>(p: Pick<At, 'env' | 'orgId'>, name: string, run: (tx: OrgTx, at: Date) => Promise<T>): Promise<T> => p.env.db.withOrg(p.orgId, (tx) => run(tx, new Date(p.env.now())), { name: `review.approval_${name}` })

/** The page with the record, for people who come from the code host. */
async function recordUrl(p: At, number: number): Promise<string> {
  const [row] = await inOrg(p, 'slug', (tx) => tx.named('review.approval_slug')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`)
  return `${p.env.publicUrl}/o/${encodeURIComponent(row?.slug ?? '')}/settings/automatic-review?approval=${encodeURIComponent(p.repository.id)}:${number}`
}

async function audit(p: At, tx: OrgTx, action: 'review.approval_given' | 'review.approval_withdrawn' | 'review.approval_refused', a: Pick<ApprovalRow, 'id' | 'ruleId' | 'headSha'>, why: ApprovalWhy | null): Promise<void> {
  await p.env.audit.record(
    { action, orgId: tx.orgId, actor: SYSTEM, target: { type: 'review_approval', id: a.id }, outcome: 'success', details: { repository_id: p.repository.id, pr_number: p.prNumber, commit: a.headSha, ...(a.ruleId ? { rule_id: a.ruleId } : {}), ...(why ? { why } : {}) } },
    tx,
  )
}

/** The comment that says by which rule: the record in Nexgile holds without it. */
async function note(p: At, body: string): Promise<void> {
  try {
    await p.host.approvals.note?.(p.prNumber, body)
  } catch (err) {
    if (!(err instanceof HostTrouble)) throw err
    p.env.logger.info('The comment about an approval was not written', { event: 'review.approval_note_missed', org_id: p.orgId, repository_id: p.repository.id, pr_number: p.prNumber, op: err.op, status: err.status })
  }
}

// ── taking back ─────────────────────────────────────────────────────────────

/** Takes an approval back at the host and writes it down. A host that does not answer is asked again; one that refuses leaves the record at `taking`, with what it said. */
async function takeBack(p: At, a: ApprovalRow, us: OwnAccount | null, why: ApprovalWhy, about: string | null = null): Promise<void> {
  if (a.state !== 'taking') {
    const isNow = await inOrg(p, 'taking', async (tx, at) => {
      const now = await readApproval(tx, a.id, { lock: true })
      if (!now || (now.state !== 'approving' && now.state !== 'approved')) return now?.state === 'taking'
      await setState(tx, a.id, { state: 'taking', why, about }, at)
      return true
    })
    if (!isNow) return
  }
  const reason = a.state === 'taking' ? a.why : why
  const account = us ?? { login: null, accountId: a.hostRef, isProgram: false }
  try {
    // one that was being given has no name yet: it is looked for
    const standing = a.hostRef !== null ? { ref: a.hostRef, commit: a.headSha } : us && (await p.host.approvals.standing(p.prNumber, us))
    const body = takenText(reason, await recordUrl(p, p.prNumber), p.host.words)
    if (standing) {
      await p.host.approvals.take(p.prNumber, standing, account, body)
      await note(p, body)
    }
  } catch (err) {
    if (err instanceof HostTrouble) {
      await inOrg(p, 'take_failed', (tx, at) => setState(tx, a.id, { state: 'taking', hostSays: err.right ?? err.status }, at))
      p.env.logger.warn('An approval was not taken back at the code host', { event: 'review.approval_stands', org_id: p.orgId, approval_id: a.id, repository_id: p.repository.id, pr_number: p.prNumber, op: err.op, status: err.status, trouble: err.kind })
    }
    throw err
  }
  await inOrg(p, 'taken', async (tx, at) => {
    const now = await readApproval(tx, a.id, { lock: true })
    if (now?.state !== 'taking') return
    await setState(tx, a.id, { state: 'withdrawn', takenAt: at, hostSays: null }, at)
    await audit(p, tx, 'review.approval_withdrawn', now, now.why)
  })
  p.env.metrics?.approvals?.inc({ end: 'withdrawn', why: reason ?? 'none' })
}

/** Our own account approved, and no rule did. */
async function takeUnknown(p: At, us: OwnAccount, standing: StandingApproval, headSha: string): Promise<void> {
  // another look may have given it since this one began: that one wrote it down before it asked the host
  if ((await inOrg(p, 'known_now', (tx) => openOfPullRequest(tx, p.repository.id, p.prNumber, null))).some(stands)) return
  await p.host.approvals.take(p.prNumber, standing, us, takenText('not_by_rule', await recordUrl(p, p.prNumber), p.host.words))
  const commit = standing.commit ?? headSha
  await inOrg(p, 'unknown', async (tx, at) => {
    const id = Bun.randomUUIDv7()
    await tx.named('review.approval_unknown')`
      insert into review_approvals (id, org_id, repository_id, rule, pr_number, head_sha, state, why, host_ref, taken_at, looked_at, created_at, changed_at)
      values (${id}, ${tx.orgId}, ${p.repository.id}, ${{}}::jsonb, ${p.prNumber}, ${commit}, 'withdrawn', 'not_by_rule', ${standing.ref}, ${at}, ${at}, ${at}, ${at})`
    await audit(p, tx, 'review.approval_withdrawn', { id, ruleId: null, headSha: commit }, 'not_by_rule')
  })
  p.env.metrics?.approvals?.inc({ end: 'withdrawn', why: 'not_by_rule' })
  p.env.logger.warn('An approval that no rule gave was taken back', { event: 'review.approval_not_by_rule', org_id: p.orgId, repository_id: p.repository.id, pr_number: p.prNumber })
}

// ── giving ──────────────────────────────────────────────────────────────────

/** Somebody changed the rule while the pull request was judged by the old one: another look judges it by the new one. */
async function changedMeanwhile(p: At, tx: OrgTx): Promise<null> {
  await enqueueApproval(tx, p.repository.id, p.prNumber, p.env.now())
  return null
}

/**
 * The right to approve once: everything that may forbid it is read again under locks, and the approval is written down before the host is asked. Returns it, or why the rule
 * only waits or watches now.
 */
async function reserve(p: At, rule: RuleRow, judged: Judgement, pr: PullRequestSeen, us: OwnAccount, reviewId: string | null): Promise<ApprovalRow | null> {
  const { id: repositoryId } = p.repository
  return inOrg(p, 'reserve', async (tx, at) => {
    await lockPullRequest(tx, repositoryId, p.prNumber)
    const lock = await lockOf(tx, 'share')
    const now = await readRule(tx, rule.id, { lock: true })
    if (!now || now.state === 'off') return null
    if (now.version !== rule.version) return changedMeanwhile(p, tx)
    const open = await openOfPullRequest(tx, repositoryId, p.prNumber, pr.headSha, { lock: true })
    const base = { rule: now, prNumber: p.prNumber, headSha: pr.headSha, reviewId, judged, checks: checksOf(pr), about: null }
    const only = async (state: 'waits' | 'no' | 'would', why: ApprovalWhy | null): Promise<null> => {
      await putJudgement(tx, { ...base, state, why, givenAt: state === 'would' ? at : null }, at)
      return null
    }
    const mine = open.find((a) => a.ruleId === rule.id && a.headSha === pr.headSha)
    // another look was faster
    if (mine && (isSaid(mine) || mine.decided !== null)) return null
    // one that is there for this day already does not take another place in it
    const isCounted = mine?.givenAt && nextDay(mine.givenAt.getTime()).getTime() > at.getTime()
    if (!isCounted && (await givenToday(tx, rule.id, at.getTime())) >= now.maxPerDay) {
      await enqueueApproval(tx, repositoryId, p.prNumber, at.getTime(), { at: nextDay(at.getTime()) })
      return only('waits', 'day_full')
    }
    if (now.state !== 'approve') return only('would', null)
    if (!lock.isOpen || !p.env.approves(p.orgId)) return only('would', 'locked')
    // a person said no to an approval of this pull request, or this commit had one that did not hold
    const no = await saidNo(tx, repositoryId, p.prNumber, pr.headSha)
    if (no) return only('no', no)
    if (open.some(stands)) return only('would', 'other_rule')
    const id = await putJudgement(tx, { ...base, state: 'would', why: null, givenAt: at }, at)
    if (id === null) return null
    await tx.named('review.approval_give')`
      update review_approvals set state = 'approving', host_ref = ${us.accountId}, given_at = ${at}, looked_at = ${at}, changed_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
    return readApproval(tx, id)
  })
}

const checksOf = (pr: Pick<PullRequestSeen, 'checks'>): ApprovalRow['checks'] => pr.checks.slice(0, CHECKS_KEPT).map(({ name, state }) => ({ name: [...name].slice(0, 300).join(''), state }))

/** Gives an approval that is written down as `approving`. */
async function give(p: At, a: ApprovalRow, us: OwnAccount): Promise<ApprovalOutcome> {
  const body = givenText({ rule: a.rule, files: a.files ?? 0, lines: a.lines, url: await recordUrl(p, p.prNumber) }, p.host.words)
  let given: StandingApproval | 'moved'
  try {
    // one attempt before this one may have come through, and the answer got lost
    const before = await p.host.approvals.standing(p.prNumber, us)
    given = before?.commit === a.headSha ? before : await p.host.approvals.give(p.prNumber, a.headSha, us, body)
  } catch (err) {
    const said = err instanceof ApprovalRefused ? { why: 'host_refused' as const, says: err.says } : err instanceof HostTrouble && err.kind === 'lost' ? { why: err.right !== null ? ('right_missing' as const) : ('host_lost' as const), says: err.right ?? err.status } : null
    if (!said) throw err
    await inOrg(p, 'refused', async (tx, at) => {
      await setState(tx, a.id, { state: 'refused', why: said.why, hostSays: [...said.says].slice(0, 500).join('') || null, givenAt: null }, at)
      await audit(p, tx, 'review.approval_refused', a, said.why)
    })
    p.env.metrics?.approvals?.inc({ end: 'refused', why: said.why })
    p.env.logger.info('The code host did not take an approval', { event: 'review.approval_refused', org_id: p.orgId, approval_id: a.id, repository_id: p.repository.id, pr_number: p.prNumber, why: said.why })
    return 'refused'
  }
  if (given === 'moved') {
    await inOrg(p, 'moved', async (tx, at) => {
      await setState(tx, a.id, { state: 'no', why: 'new_commit', givenAt: null }, at)
      await enqueueApproval(tx, p.repository.id, p.prNumber, p.env.now())
    })
    return 'judged'
  }
  const { ref } = given
  const state = await inOrg(p, 'given', async (tx, at) => {
    const now = await readApproval(tx, a.id, { lock: true })
    if (now?.state !== 'approving') {
      // the lock, the rule or a person said no in between: it is known by its name now, and goes
      if (now) await tx.named('review.approval_named')`update review_approvals set host_ref = ${ref} where org_id = ${tx.orgId} and id = ${a.id}`
      return now?.state ?? null
    }
    await setState(tx, a.id, { state: 'approved', hostRef: ref, hostSays: null, givenAt: at }, at)
    await audit(p, tx, 'review.approval_given', a, null)
    return 'approved' as const
  })
  if (state !== 'approved') {
    const now = await inOrg(p, 'read', (tx) => readApproval(tx, a.id))
    if (now && stands(now)) await takeBack(p, now, us, now.why ?? 'rule_changed')
    // it was taken back while the host still wrote it
    else await p.host.approvals.take(p.prNumber, given, us, takenText(now?.why ?? null, await recordUrl(p, p.prNumber), p.host.words))
    return 'judged'
  }
  p.env.metrics?.approvals?.inc({ end: 'approved', why: 'none' })
  await note(p, body)
  // what came to the branch while the host wrote it was looked at by nobody
  const last = await p.host.readPullRequest(p.prNumber)
  if (last && last.headSha !== a.headSha) {
    await takeBack(p, { ...a, state: 'approved', hostRef: ref }, us, 'new_commit')
    await inOrg(p, 'again', (tx) => enqueueApproval(tx, p.repository.id, p.prNumber, p.env.now()))
    return 'judged'
  }
  return 'approved'
}

// ── one look ────────────────────────────────────────────────────────────────

/** The pull request is merged or closed: what people decided. */
async function over(p: At, data: PullRequestData): Promise<void> {
  const place = { id: p.repository.id, installationId: p.repository.installationId!, provider: p.repository.provider as PullRequestProvider, fullName: p.repository.fullName }
  let state: string | undefined
  try {
    state = (await p.env.requests(p.orgId, place).requestToRead(p.prNumber))?.state
  } catch (err) {
    throw hostFailureOf(err) ? troubleOf(err, 'approval.request') : err
  }
  await inOrg(p, 'over', async (tx, at) => {
    await lockPullRequest(tx, p.repository.id, p.prNumber)
    if (state === 'merged' || state === 'closed') await decide(tx, { repositoryId: p.repository.id, prNumber: p.prNumber, headSha: data.headSha }, state === 'merged' ? 'agreed' : 'differed', state === 'merged' ? 'merged' : 'closed', at)
    await supersede(tx, { repositoryId: p.repository.id, prNumber: p.prNumber }, null, at)
  })
}

export async function handleApproval(env: ReviewEnv, orgId: string, input: { repositoryId: string; prNumber: number }): Promise<ApprovalOutcome> {
  const { repositoryId, prNumber } = input
  const known = await env.db.withOrg(
    orgId,
    async (tx) => {
      await noteLooked(tx, repositoryId, prNumber, new Date(env.now()))
      return { repository: await reviewRepository(tx, repositoryId), open: await openOfPullRequest(tx, repositoryId, prNumber, null), rules: await rulesOf(tx, repositoryId), lock: await lockOf(tx), summaryId: await summaryIdOf(tx, repositoryId, prNumber) }
    },
    { name: 'review.approval_known' },
  )
  const { repository, rules, lock } = known
  const isOn = env.approves(orgId)
  const standing = known.open.filter(stands)
  if (!repository || repository.isRemoved || (!isOn && standing.length === 0)) return 'nothing'
  const host = hostOf(env, orgId, repository)
  if (!host) return 'no_host'
  const p: At = { env, orgId, repository, prNumber, host }

  const data = await host.readPullRequest(prNumber)
  if (!data) {
    await inOrg(p, 'gone', (tx, at) => supersede(tx, { repositoryId, prNumber }, null, at))
    return 'gone'
  }
  // an approval of an own account is known by its name; that account itself is asked for only when it is needed
  let own: Promise<OwnAccount | null> | null = null
  const us = () => (own ??= host.approvals.us(prNumber, known.summaryId))

  if (data.state !== 'open') {
    for (const a of standing) if (a.state === 'taking') await takeBack(p, a, await us(), a.why ?? 'closed')
    await over(p, data)
    return 'over'
  }

  let left: Standing | null = null
  for (const a of standing) {
    const rule = rules.find((r) => r.id === a.ruleId)
    const why: ApprovalWhy | null = a.state === 'taking' ? (a.why ?? 'rule_changed') : !isOn ? 'switched_off' : !lock.isOpen ? 'locked' : a.headSha !== data.headSha ? 'new_commit' : a.decided !== null ? 'closed' : !rule || rule.state !== 'approve' ? 'rule_off' : data.draft ? 'draft' : null
    if (why !== null) await takeBack(p, a, await us(), why)
    else left = a
  }
  if (!isOn) return 'judged'
  // what waited, or did not fit, at an older commit says nothing any more
  await inOrg(p, 'newer', async (tx, at) => {
    await lockPullRequest(tx, repositoryId, prNumber)
    await supersede(tx, { repositoryId, prNumber }, data.headSha, at)
  })

  if (left?.state === 'approving') {
    if (env.now() - left.changedAt.getTime() < GIVING_MS) throw new RetryJobAt(new Date(left.changedAt.getTime() + GIVING_MS), 'an approval is being given')
    const account = await us()
    return account ? give(p, left, account) : 'nothing'
  }
  const account = await us()
  if (!left && account?.isProgram) {
    const unknown = await host.approvals.standing(prNumber, account)
    if (unknown) await takeUnknown(p, account, unknown, data.headSha)
  }
  if (rules.length === 0) return 'nothing'
  return judgeAll(p, data, account, rules, left)
}

async function judgeAll(p: At, data: PullRequestData, us: OwnAccount | null, rules: readonly RuleRow[], standing: Standing | null): Promise<ApprovalOutcome> {
  const { env, orgId, repository, prNumber, host } = p
  const { headSha } = data
  const facts = await readFacts(env, orgId, repository, host, data, us, rules)
  const { commits } = facts
  const ours = await env.db.withOrg(
    orgId,
    async (tx) => {
      const review = (await reviewOf(tx, repository.id, prNumber, headSha)) ?? (await newestReview(tx, repository.id, prNumber))
      return {
        review, findings: await findingsOf(tx, repository.id, prNumber), hasOwn: commits === null ? null : commits.some((c) => c.isOurs) || (await commitsOfOurs(tx, repository.id, commits.map((c) => c.sha))) > 0,
        isPerson: us !== null && (await isPersonsAccount(tx, repository.provider, us)), open: await openOfPullRequest(tx, repository.id, prNumber, headSha),
      }
    },
    { name: 'review.approval_facts' },
  )
  const { review } = ours
  const pr: PullRequestSeen = { ...facts.pr, hasOwnCommits: ours.hasOwn, usIsPerson: ours.isPerson, isReviewed: repository.isOn, review: review && { status: review.status, headSha: review.headSha, counts: review.counts, notRead: review.notRead ?? [], findings: ours.findings } }
  const reviewId = review?.headSha === headSha ? review.id : null
  if (pr.reviewers.some((r) => r.state === 'changes_requested' && !(us && sameAccount(us, { login: r.login, accountId: r.id })))) {
    await inOrg(p, 'differed', (tx, at) => decide(tx, { repositoryId: repository.id, prNumber, headSha }, 'differed', 'changes_requested', at))
  }
  let outcome: ApprovalOutcome = 'judged'
  for (const rule of rules) {
    const judged = judge(rule, pr)
    const before = ours.open.filter((a) => a.ruleId === rule.id && a.headSha === headSha)
    if (standing && standing.ruleId === rule.id) {
      // a check that runs again, or a review that somebody asked for, takes nothing away until it says no
      if (judged.is === 'no') await takeBack(p, standing, us, judged.why ?? 'rule_changed', judged.about)
      continue
    }
    // it had its say for this commit: refused, taken back, or decided by people
    if (before.some((a) => isSaid(a) || a.decided !== null)) continue
    if (judged.is !== 'fits') {
      await inOrg(p, 'judged', async (tx, at) => {
        await lockPullRequest(tx, repository.id, prNumber)
        const now = await readRule(tx, rule.id)
        if (!now || now.state === 'off') return
        if (now.version !== rule.version) return changedMeanwhile(p, tx)
        await putJudgement(tx, { rule, prNumber, headSha, reviewId, state: judged.is === 'waits' ? 'waits' : 'no', why: judged.why, about: judged.about, judged, checks: checksOf(pr), givenAt: null }, at)
      })
      continue
    }
    // without an account of ours nothing fits (rules.ts)
    const reserved = us && (await reserve(p, rule, judged, pr, us, reviewId))
    if (us && reserved) outcome = await give(p, reserved, us)
  }
  return outcome
}

// ── registration ────────────────────────────────────────────────────────────

/**
 * Queues a look at what is still open: each time while it is fresh, and the older it is, the seldomer. GitHub tells of everything by itself and
 * counts the calls of an hour, so it is asked only now and then, for what got lost. Where the switch was turned off, everything that stands is
 * looked at now.
 */
export async function approvalSweep(env: Pick<ReviewEnv, 'db' | 'now' | 'approves'>): Promise<number> {
  const now = env.now()
  const orgs = await env.db.system(
    'review.approval_sweep',
    (tx) => tx.named('review.approval_orgs')<{ orgId: string }>`select distinct org_id as "orgId" from review_approvals where state in ('approving', 'approved') and decided is null and superseded_at is null`,
    { name: 'review.approval_orgs' },
  )
  const off = orgs.map((o) => o.orgId).filter((id) => !env.approves(id))
  const rows = await env.db.system(
    'review.approval_sweep',
    (tx) => tx.named('review.approval_list')<{ orgId: string; repositoryId: string; prNumber: number }>`
      select a.org_id as "orgId", a.repository_id as "repositoryId", a.pr_number as "prNumber" from review_approvals a join repositories r on r.org_id = a.org_id and r.id = a.repository_id
      where a.decided is null and a.superseded_at is null and a.created_at > ${new Date(now - OPEN_DAYS * 86_400_000)}
        and (a.org_id = any(${textArray(off)}::uuid[]) and a.state in ('approving', 'approved') or a.state in ('approving', 'taking') and a.looked_at < ${new Date(now - GIVING_MS)}
          or a.state in ('waits', 'would', 'approved', 'refused', 'withdrawn') and a.looked_at < ${new Date(now)}::timestamptz - least(interval '6 hours', greatest(case when r.provider = 'github' then interval '30 minutes' end, (${new Date(now)}::timestamptz - a.created_at) / 12))
          or a.state = 'no' and a.why in ('check_failed', 'changes_requested', 'finding', 'draft', 'not_reviewed') and a.looked_at < ${new Date(now)}::timestamptz - least(interval '6 hours', greatest(case when r.provider = 'github' then interval '30 minutes' else interval '15 minutes' end, (${new Date(now)}::timestamptz - a.created_at) / 6)))
      group by 1, 2, 3 order by min(a.looked_at) limit ${SWEEP_MAX}`,
    { name: 'review.approval_sweep' },
  )
  for (const { orgId, repositoryId, prNumber } of rows) await env.db.withOrg(orgId, (tx) => enqueueApproval(tx, repositoryId, prNumber, now, { always: true }), { name: 'review.approval_enqueue' })
  return rows.length
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function run(env: ReviewEnv, ctx: Pick<JobContext, 'attempt' | 'maxAttempts' | 'log'>, orgId: string, input: { repositoryId: string; prNumber: number }): Promise<void> {
  try {
    await handleApproval(env, orgId, input)
  } catch (err) {
    if (!(err instanceof HostTrouble)) throw err
    ctx.log.warn('A pull request was not held against its rules', { event: 'review.approval_trouble', org_id: orgId, repository_id: input.repositoryId, pr_number: input.prNumber, op: err.op, status: err.status, trouble: err.kind, attempt: ctx.attempt })
    // nobody to ask any more; what still stands is tried again by the sweep
    if (err.kind === 'lost' || ctx.attempt >= ctx.maxAttempts) return
    throw new RetryJobAt(new Date(err.until ?? env.now() + (err.status === 'moved' ? 5_000 : AGAIN_MS)), 'the code host did not answer')
  }
}

export function registerApprovalJobs(registry: JobRegistry, envOf: () => ReviewEnv | null): void {
  registry.register(APPROVAL_JOB, {
    maxAttempts: APPROVAL_MAX_ATTEMPTS,
    samplePayload: { repositoryId: '01a2273d-97a2-7000-9e62-0000000000d1', prNumber: 12 },
    async handler(payload, ctx) {
      const env = envOf()
      const { repositoryId, prNumber } = payload
      if (!env || !ctx.orgId || typeof repositoryId !== 'string' || !UUID.test(repositoryId) || typeof prNumber !== 'number' || !Number.isSafeInteger(prNumber) || prNumber < 1) return
      await run(env, ctx, ctx.orgId, { repositoryId, prNumber })
    },
  })
  registry.register(APPROVAL_SWEEP_JOB, {
    maxAttempts: 1,
    samplePayload: {},
    schedule: { everySeconds: APPROVAL_SWEEP_SECONDS },
    async handler() {
      const env = envOf()
      if (env) await approvalSweep(env)
    },
  })
}
