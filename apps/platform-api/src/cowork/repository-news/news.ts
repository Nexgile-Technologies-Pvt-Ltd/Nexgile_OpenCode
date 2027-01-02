/**
 * AUT-3: what of the things that a host shows (`shape.ts`) is news, the same for every host. Pure.
 *
 * - **An event has one key**, made of what the host itself keeps: a number, a commit, an id. A look that follows a message of the host, a look by the
 *   clock and one that is taken again after the server was killed give the same key, and a key starts a task once (`addMessages`).
 * - What has a time (opened, merged, a comment, finished checks) is news from that time on. What has none (new commits, became a draft, a mark of a
 *   reviewer) is seen by comparing with the last look: it happened after that one, and its `at` is the time of that one. A trigger hears what
 *   happened since it was made, so a trigger that is younger than the last look does not hear of a change that may be older than it.
 * - **Our own work starts nothing**: the pull requests and the checks of the branches of our threads, and comments that carry a mark of ours.
 */
import type { FieldValues, RepositoryEventType } from '@nexgile/platform-client'
import { THREAD_BRANCH_PREFIX } from '@nexgile/shared/threads/worktrees'
import type { EventFields } from '../task-triggers/event.ts'
import { calledAt, type CheckNow, type CommentNow, type DeploymentNow, type IssueNow, type LabelledNow, type NewsPerson, type PullNow, type ReleaseNow, type ReviewNow } from './shape.ts'

export interface RepositoryEvent {
  type: RepositoryEventType
  /** One of its repository's, the same however it was noticed. */
  key: string
  /** When it happened, or the last moment when it had not. */
  at: Date
  title: string
  /** What the filters read. */
  values: FieldValues
  /** What a run gets, besides the repository. */
  fields: EventFields
  /** Whose right to write counts. */
  by: NewsPerson | null
  /**
   * Only who may write to the repository can do it: nobody has to be asked. `unless_told`: it is about a branch of the repository itself, which somebody made
   * who may write; but at some hosts whoever may only read can ask for two branches to be merged, with words of their own. What the host says of them counts.
   */
  isByWriter: boolean | 'unless_told'
  /** The same one again and again within an hour is a loop; null where each is another thing. */
  subject: string | null
}

/**
 * Each open pull request at the last look: its commit, whether it was a draft, and what each reviewer said, where that is known. `f`: a look that started
 * tasks was killed before it could keep what it saw, and this is the commit of which it told that it became a draft, and that somebody said something:
 * the next look gives these events the same key, also when there are new commits since.
 */
export type PullsSeen = Record<string, { s: string | null; d: boolean; r?: Record<string, string>; f?: { d?: string; r?: Record<string, string> } }>
/** Open pull requests whose state is kept; a repository with more hears of the newest. */
export const PULLS_SEEN_MAX = 500

const OUR_MARK = /(?:<!--|\[\/\/\]: # \()\s*nexgile-/
/** Whether it counts as the work of somebody who may write; `told`: what the host says of whoever did it, null when it says nothing. */
export const isOfWriter = ({ isByWriter }: Pick<RepositoryEvent, 'isByWriter'>, told: boolean | null): boolean => told ?? isByWriter === 'unless_told'

/** Whether a branch is one of a thread (`ownBranchesIn` of `modules/runners/watches.ts`, which also knows those with other names). */
export type IsOurs = (branch: string | null | undefined) => boolean
const byName: IsOurs = (branch) => !!branch?.startsWith(THREAD_BRANCH_PREFIX)
const who = (p: NewsPerson): string => p.id ?? p.login ?? p.name ?? ''
const yesNo = (is: boolean): string => (is ? 'yes' : 'no')
const byAuthor = (what: string, p: NewsPerson | null): string => `${what}:${p ? who(p) : '?'}`.slice(0, 200)

type Pulled = Pick<RepositoryEvent, 'title'> & { values: FieldValues; fields: EventFields }
function pulled(pull: PullNow): Pulled {
  const { number, title, text, base, head, sha, labels, isDraft, link } = pull
  const author = calledAt(pull.author)
  return {
    title,
    values: { author: author ?? undefined, title, text, base, head, labels, draft: yesNo(isDraft) } as FieldValues,
    fields: { title, number, author, text, head, base, commit: sha, labels: labels.join(', '), draft: isDraft, link },
  }
}

/** The key of what a reviewer says, for a host that keeps no id of it: the same word about the same commit is the same review. */
const reviewKey = (pull: PullNow, r: ReviewNow, commit: string): string => (r.id ? `review:${r.id}` : `review:${pull.number}:${wordOf(r)}:${commit}`)
const wordOf = (r: ReviewNow): string => `${who(r.by)}:${r.said}`

export interface PullsRead {
  pulls: readonly PullNow[]
  /** The last look, and what it saw; null: this is the first one. */
  before: { at: Date; seen: PullsSeen } | null
  isOurBranch?: IsOurs
}

/**
 * What is new of the pull requests, and what the next look compares with. `first` is that for a look which starts tasks and is killed then: what is new is
 * new once more, and a pull request that is there for the first time is known with its commit, so that the next one is not taken for a part of its
 * opening. Null: nothing has to be kept for that.
 */
export function newsOfPulls({ pulls, before, isOurBranch = byName }: PullsRead): { events: RepositoryEvent[]; seen: PullsSeen; first: PullsSeen | null } {
  const events: RepositoryEvent[] = []
  const seen: PullsSeen = {}
  const first: PullsSeen = {}
  const listed = new Set(pulls.map((p) => String(p.number)))
  for (const pull of pulls) {
    const last = before?.seen[String(pull.number)]
    const said = pull.reviews
    // what nobody asked for now stays as it was known
    const marks = said ? Object.fromEntries(said.filter((r) => r.id === null).map((r) => [who(r.by), r.said])) : last?.r
    if (pull.state === 'open' && Object.keys(seen).length < PULLS_SEEN_MAX) {
      seen[String(pull.number)] = { s: pull.sha ?? last?.s ?? null, d: pull.isDraft, ...(marks ? { r: marks } : {}) }
    }
    const told: NonNullable<PullsSeen[string]['f']> = {}
    const common = { ...pulled(pull), by: pull.author }
    const isOurs = isOurBranch(pull.head) && !pull.isFromFork
    const isByWriter: RepositoryEvent['isByWriter'] = !pull.isFromFork && (pull.author?.isProgram || 'unless_told')
    if (!isOurs) {
      if (pull.openedAt) events.push({ ...common, type: 'pr_opened', key: `pr_opened:${pull.number}`, at: pull.openedAt, isByWriter, subject: byAuthor('pr_opened', pull.author) })
      // whoever merged it may write, whoever opened it
      if (pull.state === 'merged' && pull.mergedAt) events.push({ ...common, type: 'pr_merged', key: `pr_merged:${pull.number}`, at: pull.mergedAt, isByWriter: true, subject: null })
      if (before && last && pull.state === 'open') {
        const changed = { ...common, at: new Date(Math.max(before.at.getTime(), (pull.openedAt?.getTime() ?? 0) + 1)), isByWriter, subject: `pr:${pull.number}` }
        if (pull.sha && last.s && !isSameCommit(pull.sha, last.s)) events.push({ ...changed, type: 'pr_updated', key: `pr_updated:${pull.number}:${pull.sha}` })
        if (pull.isDraft && !last.d) {
          told.d = last.f?.d ?? pull.sha ?? ''
          events.push({ ...changed, type: 'pr_draft', key: `pr_draft:${pull.number}:${told.d}` })
        }
      }
    }
    for (const review of said ?? []) {
      // a mark beside a name is news when it was not there, or another one, at the last look; a pull request that is newer than that look had none.
      // Where nobody knows what stood there, it is no news.
      const isNew = review.id !== null || (before !== null && (last?.r ? last.r[who(review.by)] !== review.said : !last && (pull.openedAt?.getTime() ?? 0) >= before.at.getTime()))
      const at = review.at ?? before?.at ?? null
      if (!isNew || !at || OUR_MARK.test(review.text)) continue
      const commit = last?.f?.r?.[wordOf(review)] ?? pull.sha ?? ''
      if (review.id === null) (told.r ??= {})[wordOf(review)] = commit
      events.push({
        type: 'review_given', key: reviewKey(pull, review, commit), at, title: pull.title, by: review.by, isByWriter: false, subject: `pr:${pull.number}`,
        values: { ...common.values, author: calledAt(review.by) ?? '', text: review.text, result: review.said },
        fields: { ...common.fields, author: calledAt(review.by), text: review.text || null, result: review.said },
      })
    }
    const now = seen[String(pull.number)]
    // what somebody said of one that is new is new as well
    const then = last ?? (now && before ? { ...now, ...(now.r ? { r: {} } : {}) } : now)
    if (then && (!last || told.d !== undefined || told.r)) first[String(pull.number)] = { s: then.s, d: then.d, ...(then.r ? { r: then.r } : {}), ...(told.d !== undefined || told.r ? { f: told } : {}) }
  }
  // a list holds only the newest: one that it leaves out did not change, and stays as it was known
  const left = Object.keys(before?.seen ?? {}).filter((number) => !listed.has(number)).sort((a, b) => Number(b) - Number(a))
  for (const number of left.slice(0, PULLS_SEEN_MAX - Object.keys(seen).length)) seen[number] = before!.seen[number]!
  return { events, seen, first: Object.keys(first).length === 0 ? null : { ...before?.seen, ...first } }
}
/** Bitbucket Cloud names a commit by its beginning, and sometimes whole. */
const isSameCommit = (a: string, b: string): boolean => a.startsWith(b) || b.startsWith(a)

export function newsOfComments(comments: readonly (CommentNow & { title: string | null })[]): RepositoryEvent[] {
  return comments.flatMap((c): RepositoryEvent[] => {
    const author = calledAt(c.by)
    if (OUR_MARK.test(c.text)) return []
    const title = c.title ?? `#${c.number}`
    return [{
      type: 'comment_written', key: `comment:${c.on === 'issue' ? 'issue:' : ''}${c.id}`, at: c.at, title, by: c.by, isByWriter: false, subject: `${c.on === 'issue' ? 'issue' : 'pr'}:${c.number}`,
      values: { author: author ?? '', title, text: c.text, on: c.on }, fields: { title, number: c.number, author, text: c.text, on: c.on, link: c.link },
    }]
  })
}

const ENDED = { passed: 'passed', failed: 'failed', stopped: 'was stopped' } as const
/** `mainBranch`: checks of it that people start one after the other are no loop. */
export function newsOfChecks(checks: readonly CheckNow[], mainBranch: string | null, isOurBranch: IsOurs = byName): RepositoryEvent[] {
  return checks.flatMap((c): RepositoryEvent[] => {
    if (isOurBranch(c.branch)) return []
    const author = calledAt(c.by)
    const where = c.branch ?? c.sha?.slice(0, 12) ?? null
    const title = `${c.name}: ${ENDED[c.result]}${where ? ` (${where})` : ''}`
    return [{
      type: 'ci_finished', key: `ci:${c.id}`, at: c.at, title, by: c.by, isByWriter: !c.isOfFork && (c.isOfAnybody !== true || c.by?.isProgram === true), subject: c.branch === mainBranch && !c.by?.isProgram ? null : `ci:${where ?? c.id}`.slice(0, 200),
      values: { result: c.result, name: c.name, author: author ?? '', ...(c.branch ? { branch: c.branch } : {}) },
      fields: { title, name: c.name, result: c.result, branch: c.branch, commit: c.sha, author, number: c.number, link: c.link },
    }]
  })
}

export const newsOfReleases = (releases: readonly ReleaseNow[]): RepositoryEvent[] =>
  releases.map((r) => {
    const title = r.name ?? r.tag
    const author = calledAt(r.by)
    return {
      type: 'release_published', key: `release:${r.tag}`, at: r.at, title, by: r.by, isByWriter: true, subject: 'release',
      values: { tag: r.tag, title, text: r.text, author: author ?? '' }, fields: { title, tag: r.tag, text: r.text || null, author, link: r.link },
    }
  })

export const newsOfDeployments = (deployments: readonly DeploymentNow[]): RepositoryEvent[] =>
  deployments.map((d) => {
    const title = `${d.environment}: ${ENDED[d.result]}`
    const author = calledAt(d.by)
    return {
      type: 'deployment_finished', key: `deployment:${d.id}`, at: d.at, title, by: d.by, isByWriter: true, subject: `deployment:${d.environment}`.slice(0, 200),
      values: { environment: d.environment, result: d.result, author: author ?? '', ...(d.branch ? { branch: d.branch } : {}) },
      fields: { title, environment: d.environment, result: d.result, branch: d.branch, commit: d.sha, author, link: d.link },
    }
  })

const issueFields = (i: IssueNow, author: string | null): EventFields => ({ title: i.title, number: i.number, author, text: i.text, labels: i.labels.join(', '), link: i.link })
export function newsOfIssues({ opened, labelled }: { opened: readonly IssueNow[]; labelled: readonly LabelledNow[] }): RepositoryEvent[] {
  return [
    ...opened.flatMap((i): RepositoryEvent[] => {
      const author = calledAt(i.author)
      if (!i.openedAt || OUR_MARK.test(i.text)) return []
      return [{
        type: 'issue_opened', key: `issue_opened:${i.number}`, at: i.openedAt, title: i.title, by: i.author, isByWriter: false, subject: byAuthor('issue_opened', i.author),
        values: { author: author ?? '', title: i.title, text: i.text, labels: i.labels }, fields: issueFields(i, author),
      }]
    }),
    ...labelled.map((l): RepositoryEvent => {
      const author = calledAt(l.by) ?? calledAt(l.issue.author)
      // who may put a label on may not always write (at GitHub: the role Triage), so that is asked
      return {
        type: 'issue_labeled', key: `issue_labeled:${l.id}`, at: l.at, title: l.issue.title, by: l.by, isByWriter: false, subject: `issue:${l.issue.number}`,
        values: { author: author ?? '', title: l.issue.title, text: l.issue.text, labels: [l.label] }, fields: { ...issueFields(l.issue, author), label: l.label },
      }
    }),
  ]
}
