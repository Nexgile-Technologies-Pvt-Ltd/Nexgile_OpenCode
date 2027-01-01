/**
 * Whether a pull request fits a rule (PRQ-9, docs/cloud/approval-rules.md): pure, from what the code host, the review and the rule say. Only files, numbers and
 * names count: no text of the pull request, of a file or of an agent is read here.
 *
 * What is not known counts as no: a list that is cut, a file without a difference, an author whom the host does not name, a CODEOWNERS file that cannot be read.
 */
import { APPROVAL_FILES_MAX, APPROVAL_WATCH_DAYS, type ApprovalConditions, type ApprovalRuleState, type ApprovalWhy } from '@nexgile/platform-client'
import type { FileToRead, HostCheck, HostPerson, HostReviewer } from '../../specs/repo-sync/request-to-read.ts'
import { sameAccount, REVIEW_CHECK_NAME, type BranchPush, type OwnAccount } from '../host.ts'
import { isAccountOf, matcherOf } from '../patterns.ts'
import type { NotReadWhy } from '../reading.ts'
import type { FindingCounts, ReviewStatus } from '../store.ts'

export const DAY_MS = 86_400_000
export const WATCH_MS = APPROVAL_WATCH_DAYS * DAY_MS

export interface RuleToJudge extends ApprovalConditions {
  state: ApprovalRuleState
}

/** What is at a path before and after: the modes of Git (`100644`, `100755`, `120000` a link, `160000` a submodule); null: nothing is there. */
export interface Modes {
  before: string | null
  after: string | null
}

export type Pusher = NonNullable<BranchPush['by']>

export interface ReviewSeen {
  status: ReviewStatus
  headSha: string
  counts: FindingCounts | null
  notRead: ReadonlyArray<{ path: string; why: NotReadWhy }>
  /** The findings of the pull request, whichever review found them. */
  findings: ReadonlyArray<{ path: string; severity: 'must' | 'should' | 'note'; status: 'open' | 'solved' | 'closed' }>
}

export interface PullRequestSeen {
  headSha: string
  isDraft: boolean
  fork: boolean
  author: HostPerson | null
  isByProgram: boolean
  /** Who brought its commits to the branch, each once. Null: the host does not say of all of them, or nobody asked it. */
  pushers: readonly Pusher[] | null
  /** Whether the author may write to the repository now; null: the host does not tell. */
  authorMayWrite: boolean | null
  /** Who approves for us; null: the host does not say, and then nobody does. */
  us: OwnAccount | null
  /** That account is one that a person of the organisation has linked as their own. */
  usIsPerson: boolean
  /** Whether the pull requests of the repository are reviewed at all. */
  isReviewed: boolean
  /** A commit of it was written by an agent in the name of our own account. Null: not all commits are known. */
  hasOwnCommits: boolean | null
  files: readonly FileToRead[]
  /** The host lists more files than these. */
  moreFiles: boolean
  /** Null: the host does not list them. */
  modes: ReadonlyMap<string, Modes> | null
  /** The owner of each file by CODEOWNERS of the branch that the pull request goes into. Null: that file cannot be read. */
  ownerOf: ((path: string) => string | null) | null
  checks: readonly HostCheck[]
  /** The host may have more checks than these. */
  moreChecks: boolean
  reviewers: readonly HostReviewer[]
  review: ReviewSeen | null
}

export interface RecordedFindings {
  must: number
  should: number
  note: number
  solved: number
  closed: number
}

export interface Judgement {
  /** `fits`: all that can be seen of the pull request is as the rule says. */
  is: 'fits' | 'waits' | 'no'
  why: ApprovalWhy | null
  about: string | null
  files: number
  /** Null: the host does not count them all. */
  lines: number | null
  findings: RecordedFindings
}

/** How our own check is called, on whichever host. */
const OUR_CHECKS: ReadonlySet<string> = new Set([REVIEW_CHECK_NAME, 'nexgile/review', 'nexgile-review'].map((n) => n.toLowerCase()))
export const isOurCheck = (name: string): boolean => OUR_CHECKS.has(name.trim().toLowerCase())

/**
 * Files that say who may do what, what runs by itself, or what an agent is told: no rule approves a change of them, whatever its paths say. So are all files and folders
 * whose name begins with a dot, where the code hosts, the build services and the tools keep theirs.
 */
const GUARDED: ReadonlySet<string> = new Set([
  'codeowners', 'review.md', 'agents.md', 'agents.override.md', 'agent.md', 'claude.md', 'claude.local.md', 'gemini.md', 'skill.md',
  'jenkinsfile', 'bitbucket-pipelines.yml', 'bitbucket-pipelines.yaml', 'azure-pipelines.yml', 'azure-pipelines.yaml', 'appveyor.yml', 'appveyor.yaml', 'cloudbuild.yaml', 'cloudbuild.yml', 'cloudbuild.json', 'buildspec.yml', 'buildspec.yaml',
  // a step that other pipelines take from a folder, and what a program for new versions may do by itself
  'action.yml', 'action.yaml', 'renovate.json', 'renovate.json5',
])
export function isGuarded(path: string): boolean {
  const names = path.split('/').filter((n) => n !== '')
  const last = (names.at(-1) ?? '').normalize('NFKC').toLowerCase()
  return names.some((n) => n.normalize('NFKC').startsWith('.')) || GUARDED.has(last) || /^(?:azure-pipelines|jenkinsfile)[-._].*$|\.gitlab-ci\.ya?ml$/.test(last)
}

/** These files hold nothing that nobody read. `none_new`: an earlier review of this pull request read every line. */
const READ_ENOUGH: ReadonlySet<NotReadWhy> = new Set(['renamed', 'removed', 'moved', 'none_new'])

const withoutBot = (login: string): string => login.trim().replace(/^@/, '').replace(/\[bot\]$/i, '').toLowerCase()

/** Both names of a file that was moved. */
export const pathsOf = (f: Pick<FileToRead, 'path' | 'previousPath'>): string[] => (f.previousPath !== null && f.previousPath !== f.path ? [f.previousPath, f.path] : [f.path])

function recorded(review: ReviewSeen | null): RecordedFindings {
  const of = { must: 0, should: 0, note: 0, solved: 0, closed: 0 }
  for (const f of review?.findings ?? []) of[f.status === 'open' ? f.severity : f.status]++
  return of
}

const linesOf = (files: readonly FileToRead[]): number | null => files.reduce<number | null>((sum, f) => (sum === null || f.additions === null || f.deletions === null ? null : sum + f.additions + f.deletions), 0)

type Why = { why: ApprovalWhy; about?: string | null; waits?: true }

/** Bitbucket Cloud names a commit by its first twelve signs in some lists. */
const isSameCommit = (a: string, b: string): boolean => Math.min(a.length, b.length) >= 12 && (a.startsWith(b) || b.startsWith(a))

/**
 * Who brought the commits of a pull request to its branch: from the newest commit back, push by push, until one began outside of the pull request. What an older push brought and a
 * later one threw away does not count. Null: a push is missing, or nobody is named for it.
 */
export function pushersOf(pushes: readonly BranchPush[], headSha: string, commits: readonly string[]): Pusher[] | null {
  const found = new Map<string, Pusher>()
  let at = headSha
  for (const p of pushes) {
    if (!isSameCommit(p.after, at)) continue
    if (p.by === null || (p.by.id === null && p.by.login === null)) return null
    found.set(p.by.id ?? p.by.login!, p.by)
    const { before } = p
    if (before === null || !commits.some((c) => isSameCommit(c, before))) return [...found.values()]
    at = before
  }
  return null
}

/** Whether the rule names this account: a program only by its whole name, since a name with a star is for people. */
const isNamedBy = (rule: Pick<RuleToJudge, 'authors'>, who: { login: string | null; isProgram: boolean }): boolean =>
  who.login !== null && (who.isProgram ? rule.authors.some((a) => withoutBot(a) === withoutBot(who.login!)) : isAccountOf(rule.authors, who.login))

/** A rule for certain accounts is for what they wrote. Whoever may write to the repository can also push to a branch of theirs. */
function byPushers(rule: RuleToJudge, pr: PullRequestSeen): Why | null {
  if (rule.authors.length === 0) return null
  if (pr.pushers === null) return { why: 'pushers_unknown', waits: true }
  const same = (a: { login: string | null; accountId: string | null }, p: Pusher) => sameAccount(a, { login: p.login, accountId: p.id })
  if (pr.pushers.some((p) => same(pr.us!, p))) return { why: 'own' }
  const other = pr.pushers.find((p) => !same({ login: pr.author!.login, accountId: pr.author!.id }, p) && !isNamedBy(rule, p))
  return other ? { why: 'pusher', about: other.login ?? other.name } : null
}

/** Who opened it, and who pushed to it since. */
function byAuthor(rule: RuleToJudge, pr: PullRequestSeen): Why | null {
  if (pr.fork) return { why: 'fork' }
  if (pr.us === null) return { why: 'us_unknown' }
  if (pr.usIsPerson) return { why: 'us_person', about: pr.us.login }
  const { author } = pr
  if (author === null || (author.login === null && author.id === null)) return { why: 'author_unknown' }
  if (sameAccount(pr.us, { login: author.login, accountId: author.id }) || pr.hasOwnCommits === true) return { why: 'own' }
  if (pr.hasOwnCommits === null) return { why: 'commits_unknown' }
  const about = author.login ?? author.name
  if (pr.isByProgram) {
    // an empty list is for people
    if (!isNamedBy(rule, { login: author.login, isProgram: true })) return { why: 'author_program', about }
  } else if (rule.authors.length > 0 && !isNamedBy(rule, { login: author.login, isProgram: false })) return { why: 'author', about }
  if (pr.authorMayWrite === false && !pr.isByProgram) return { why: 'author_left', about }
  return byPushers(rule, pr)
}

function byFiles(rule: RuleToJudge, pr: PullRequestSeen, lines: number | null): Why | null {
  if (pr.moreFiles) return { why: 'files_unknown' }
  if (pr.files.length === 0) return { why: 'no_files' }
  if (pr.files.length > APPROVAL_FILES_MAX) return { why: 'many_files', about: String(pr.files.length) }
  const isNamed = matcherOf(rule.paths)
  for (const f of pr.files) for (const path of pathsOf(f)) if (!isNamed(path)) return { why: 'path', about: path }
  for (const f of pr.files) for (const path of pathsOf(f)) if (isGuarded(path)) return { why: 'guarded', about: path }
  if (pr.ownerOf === null) return { why: 'owners_unreadable' }
  for (const f of pr.files) for (const path of pathsOf(f)) if (pr.ownerOf(path) !== null) return { why: 'owner', about: path }
  const { modes: at } = pr
  if (at === null) return { why: 'files_unknown' }
  for (const f of pr.files) {
    const modes = pathsOf(f).map((path) => at.get(path) ?? { before: null, after: null })
    const all = modes.flatMap((m) => [m.before, m.after])
    if (all.includes('120000')) return { why: 'link', about: f.path }
    if (all.includes('160000')) return { why: 'submodule', about: f.path }
    const [before, after] = [modes[0]!.before ?? modes.at(-1)!.before, modes.at(-1)!.after]
    // nothing at the newest commit, though the host does not call it removed: what was read is not what is there
    if ((after === null) !== (f.status === 'removed')) return { why: 'no_difference', about: f.path }
    if (after !== null && (before === null ? after !== '100644' : before !== after)) return { why: 'mode', about: f.path }
    if (f.without === 'binary') return { why: 'binary', about: f.path }
    if (f.without !== null || f.additions === null || f.deletions === null) return { why: 'no_difference', about: f.path }
  }
  if (lines === null || lines > rule.maxLines) return { why: 'lines', about: lines === null ? null : String(lines) }
  return null
}

function byReview(pr: PullRequestSeen): Why | null {
  const { review } = pr
  if (!pr.isReviewed) return { why: 'not_reviewed' }
  if (review === null || review.headSha !== pr.headSha || review.status === 'queued' || review.status === 'running') return { why: 'review_waits', waits: true }
  if (review.status !== 'completed' || review.counts === null) return { why: 'not_reviewed' }
  const missed = review.notRead.find((f) => !READ_ENOUGH.has(f.why))
  // a review from before it was counted says nothing of files that were read in part
  if (missed || review.counts.moreFiles || review.counts.partly !== 0) return { why: 'not_read', about: missed?.path ?? null }
  const bad = review.findings.filter((f) => f.severity !== 'note' && f.status !== 'solved')
  const open = bad.find((f) => f.status === 'open')
  if (open) return { why: 'finding', about: open.path }
  // somebody closed it as no problem: then a person has looked, and a person approves
  if (bad[0]) return { why: 'finding_closed', about: bad[0].path }
  return null
}

function byChecks(rule: RuleToJudge, pr: PullRequestSeen): Why | null {
  if (pr.moreChecks) return { why: 'checks_unknown' }
  const checks = pr.checks.filter((c) => !isOurCheck(c.name))
  const bad = checks.find((c) => c.state === 'failed' || c.isStopped)
  if (bad) return { why: 'check_failed', about: bad.name }
  const pending = checks.find((c) => c.state === 'pending')
  if (pending) return { why: 'check_waits', about: pending.name, waits: true }
  for (const name of rule.checks) {
    // that one is the review itself, which is asked for anyway
    if (isOurCheck(name)) continue
    const same = checks.filter((c) => c.name === name)
    if (same.length === 0) return { why: 'check_missing', about: name, waits: true }
    if (!same.every((c) => c.state === 'passed')) return { why: 'check_failed', about: name }
  }
  // it may still come: nobody can say that there will be none
  return checks.some((c) => c.state === 'passed') ? null : { why: 'no_checks', waits: true }
}

const cut = (text: string | null | undefined): string | null => (text === null || text === undefined || text === '' ? null : [...text].slice(0, 300).join(''))

/** Holds a pull request against the conditions of a rule. */
export function judge(rule: RuleToJudge, pr: PullRequestSeen): Judgement {
  const lines = linesOf(pr.files)
  const asked = pr.reviewers.find((r) => r.state === 'changes_requested' && !(pr.us && sameAccount(pr.us, { login: r.login, accountId: r.id })))
  // first what will not change with time, so that nobody waits for a check of a pull request that never fits
  const found = [
    pr.isDraft ? { why: 'draft' as const } : null,
    byAuthor(rule, pr),
    byFiles(rule, pr, lines),
    asked ? { why: 'changes_requested' as const, about: asked.login ?? asked.name } : null,
    byReview(pr),
    byChecks(rule, pr),
  ].filter((w): w is Why => w !== null)
  const first = found.find((w) => !w.waits) ?? found[0]
  return { is: !first ? 'fits' : first.waits ? 'waits' : 'no', why: first?.why ?? null, about: cut(first?.about), files: pr.files.length, lines, findings: recorded(pr.review) }
}

/** When a rule that watches since then may approve. */
export const approvesFrom = (watchSince: Date): Date => new Date(watchSince.getTime() + WATCH_MS)
/** The day of watching that it is, from 1. */
export const watchDay = (watchSince: Date, now: number): number => Math.max(0, Math.floor((now - watchSince.getTime()) / DAY_MS)) + 1
/** The next day in UTC, when the count of approvals begins again. */
export const nextDay = (now: number): Date => new Date((Math.floor(now / DAY_MS) + 1) * DAY_MS)

/** Whether a change of a rule makes it another rule, which watches from the beginning. */
export function isOtherRule(a: ApprovalConditions, b: ApprovalConditions): boolean {
  const same = (x: readonly string[], y: readonly string[]) => x.length === y.length && [...x].sort().every((v, i) => v === [...y].sort()[i])
  return !same(a.paths, b.paths) || !same(a.authors, b.authors) || !same(a.checks, b.checks) || a.maxLines !== b.maxLines || a.maxPerDay !== b.maxPerDay
}
