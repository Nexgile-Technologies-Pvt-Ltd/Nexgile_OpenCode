/**
 * Pull requests of the made-up GitHub (`fake-github-issues.ts`), their reviews, and the remarks to their lines.
 *
 * - **A review by a call** is taken as it comes, also one that approves: whoever tests an agent sees it then in `writes`. There is no call that merges.
 * - **"Update branch"** takes a moment. The order is accepted, and the commit comes later.
 * - **Two branches fit together** unless both have changed the same file since they were the same. The real one looks at the lines.
 *
 * Read on 30 December 2026: https://docs.github.com/en/rest/pulls/pulls, https://docs.github.com/en/rest/pulls/reviews,
 * https://docs.github.com/en/rest/pulls/comments and https://docs.github.com/en/rest/pulls/review-requests. It was not compared with a real one.
 */
import { commonOf, historyOf } from './fake-github-code.ts'
import type { GithubInside, GithubIssue, GithubPerson, GithubRepo, GithubToken } from './fake-github-issues.ts'
import type { Commit, File, GithubVerdict, Pull } from './fake-github-more.ts'
import { pageOf, refusal } from './graphql-source.ts'
import type { SourceAnswer, SourceRequest } from './source-server.ts'

export interface Remark {
  id: number
  by: GithubPerson
  path: string
  /** Null: to the whole file. */
  line: number | null
  from?: number
  side: 'LEFT' | 'RIGHT'
  body: string
  at: number
  /** The first remark of the talk. */
  answers?: number
  isSettled?: boolean
}
interface More {
  stamp(at: number): string
  person(who: GithubPerson): object
  paged<T>(items: readonly T[], url: URL, body?: (page: T[]) => unknown): SourceAnswer
  sorted<T extends { createdAt: number; updatedAt: number }>(items: readonly T[], url: URL, usual: 'asc' | 'desc'): T[]
  notFound(): SourceAnswer
  notFor(token: GithubToken): SourceAnswer
  mayRead(token: GithubToken, what: 'pulls'): boolean
  mayWrite(token: GithubToken, what: 'pulls'): boolean
  writes(repo: GithubRepo, who: GithubPerson): boolean
  put(repo: GithubRepo, branch: string, change: ReadonlyMap<string, File | null>, message: string, by: GithubPerson, at: number, also?: Commit | null): Commit
  newId(): number
  /** What a pull request has because it is an issue too: people, a repository, projects. */
  beside(issue: GithubIssue, token: GithubToken): Record<string, unknown>
}

/** Between the order and the commit. */
const UPDATE_MS = 400
const MOST_FILES = 3_000
const VERDICTS: Readonly<Record<string, GithubVerdict>> = { APPROVE: 'APPROVED', REQUEST_CHANGES: 'CHANGES_REQUESTED', COMMENT: 'COMMENTED' }
type Files = ReadonlyMap<string, File>
const pathsOf = (one: Files, other: Files): string[] => [...new Set([...one.keys(), ...other.keys()])].filter((path) => one.get(path)?.sha !== other.get(path)?.sha).sort()

type Line = readonly [sign: ' ' | '-' | '+', text: string]
/** Above so many pairs of lines, a part counts as written anew. */
const MOST_PAIRS = 4_000_000
/** What went and what came, with what stayed the same between them. */
function linesOf(before: readonly string[], after: readonly string[]): Line[] {
  let [first, last] = [0, 0]
  while (first < before.length && first < after.length && before[first] === after[first]) first++
  while (last < before.length - first && last < after.length - first && before.at(-1 - last) === after.at(-1 - last)) last++
  const [old, now] = [before.slice(first, before.length - last), after.slice(first, after.length - last)]
  const middle: Line[] = []
  if (old.length * now.length > MOST_PAIRS) middle.push(...old.map((one): Line => ['-', one]), ...now.map((one): Line => ['+', one]))
  else {
    // the longest row of lines that both have, counted from the end
    const same = Array.from({ length: old.length + 1 }, () => new Uint32Array(now.length + 1))
    for (let a = old.length - 1; a >= 0; a--) for (let b = now.length - 1; b >= 0; b--) same[a]![b] = old[a] === now[b] ? same[a + 1]![b + 1]! + 1 : Math.max(same[a + 1]![b]!, same[a]![b + 1]!)
    for (let [a, b] = [0, 0]; a < old.length || b < now.length; ) {
      if (a < old.length && b < now.length && old[a] === now[b]) { middle.push([' ', old[a]!]); a++; b++ }
      else if (b >= now.length || (a < old.length && same[a + 1]![b]! >= same[a]![b + 1]!)) middle.push(['-', old[a++]!])
      else middle.push(['+', now[b++]!])
    }
  }
  return [...before.slice(0, first).map((one): Line => [' ', one]), ...middle, ...before.slice(before.length - last).map((one): Line => [' ', one])]
}
const AROUND = 3
/** `@@ -10,6 +10,8 @@`, with three lines around what differs. */
function patchOf(lines: readonly Line[]): string {
  const changed = lines.flatMap(([sign], at) => (sign === ' ' ? [] : [at]))
  const parts: Array<[from: number, to: number]> = []
  for (const at of changed) {
    const last = parts.at(-1)
    if (last && at - AROUND <= last[1] + 1) last[1] = Math.min(lines.length - 1, at + AROUND)
    else parts.push([Math.max(0, at - AROUND), Math.min(lines.length - 1, at + AROUND)])
  }
  const count = (all: readonly Line[], without: string) => all.filter(([sign]) => sign !== without).length
  const span = (all: readonly Line[], from: number, without: string) => { const many = count(all, without); const start = count(lines.slice(0, from), without) + (many === 0 ? 0 : 1); return many === 1 ? String(start) : `${start},${many}` }
  return parts.map(([from, to]) => { const part = lines.slice(from, to + 1); return [`@@ -${span(part, from, '+')} +${span(part, from, '-')} @@`, ...part.map(([sign, text]) => sign + text)].join('\n') }).join('\n')
}

/** What differs between two states of the files. */
export function changesIn(base: Files, head: Files) {
  return pathsOf(base, head).map((path) => {
    const [was, is] = [base.get(path), head.get(path)]
    const textOf = (file: File | undefined) => (file === undefined || file.bytes.length === 0 ? [] : Buffer.from(file.bytes).toString().replace(/\n$/, '').split('\n'))
    const lines = (is ?? was)!.bytes.includes(0) ? [] : linesOf(textOf(was), textOf(is))
    const count = (sign: string) => lines.filter((line) => line[0] === sign).length
    return {
      sha: (is ?? was)!.sha, filename: path, status: was ? (is ? 'modified' : 'removed') : 'added', additions: count('+'), deletions: count('-'), changes: count('+') + count('-'),
      ...(count('+') + count('-') > 0 && { patch: patchOf(lines) }),
    }
  })
}

export function pullsOfGithub(inside: GithubInside, more: More) {
  const { address, api, now, problem, pathOf, roleOf } = inside
  const { stamp, person, paged, notFound, notFor } = more
  const waiting: Array<{ at: number; run(): void }> = []
  /** What was ordered some moments ago is there now. */
  const settle = (): void => { for (let one = waiting[0]; one && one.at <= now(); one = waiting[0]) { waiting.shift(); one.run() } }

  const bodyOf = (issue: GithubIssue, pull: Pull) => {
    const { repo } = issue
    const { sub_issues_summary: _s, issue_field_values: _v, status: _w, type: _t, repository_url: _r, pull_request: _p, comments: _c, state_reason: _x, ...shared } = inside.issueBody(issue)
    const place = (full: string) => ({ full_name: full })
    return {
      ...shared, node_id: `PR_${issue.id}`, url: `${api}/repos/${pathOf(repo)}/pulls/${issue.number}`, draft: pull.isDraft, merged_at: pull.mergedAt === null ? null : stamp(pull.mergedAt), head: { ref: pull.from, label: pull.label, sha: pull.head.sha, repo: place(homeOf(repo, pull)) },
      base: { ref: pull.into, label: `${repo.owner.login}:${pull.into}`, sha: pull.base.sha, repo: place(pathOf(repo)) }, requested_reviewers: pull.reviewers.map(person), requested_teams: pull.teams.map((slug) => ({ slug })),
    }
  }
  /** The repository from which it comes: a copy has another owner. */
  const homeOf = (repo: GithubRepo, { label }: Pull): string => `${label.split(':')[0]!}/${repo.name}`
  /** Null: GitHub is still looking. */
  function fits({ code }: GithubRepo, pull: Pull): boolean | null {
    const [into, common] = [code.branches.get(pull.into), pull.base]
    if (pull.canMerge !== true || !into) return pull.canMerge
    const theirs = new Set(pathsOf(common.files, into.files))
    return !pathsOf(common.files, pull.head.files).some((path) => theirs.has(path) && into.files.get(path)?.sha !== pull.head.files.get(path)?.sha)
  }
  function wholeOf(issue: GithubIssue, pull: Pull): object {
    const changes = changesIn(pull.base.files, pull.head.files)
    const known = historyOf(pull.base)
    const sum = (all: number[]) => all.reduce((a, b) => a + b, 0)
    return {
      ...bodyOf(issue, pull), merged: pull.mergedAt !== null, mergeable: fits(issue.repo, pull), merged_by: pull.mergedBy && person(pull.mergedBy), comments: issue.comments.length, commits: [...historyOf(pull.head)].filter((one) => !known.has(one)).length,
      additions: sum(changes.map((one) => one.additions)), deletions: sum(changes.map((one) => one.deletions)), changed_files: changes.length,
    }
  }
  const linkOf = (issue: GithubIssue) => `${address}/${pathOf(issue.repo)}/pull/${issue.number}`
  const reviewBody = (issue: GithubIssue, { id, by, verdict, body, at }: Pull['reviews'][number]) => ({ id, user: person(by), state: verdict, body, html_url: `${linkOf(issue)}#pullrequestreview-${id}`, ...(verdict !== 'PENDING' && { submitted_at: stamp(at) }) })
  const remarkBody = (issue: GithubIssue, { id, by, path, line, from, side, body, at, answers }: Remark) => ({
    id, user: person(by), path, line, original_line: line, start_line: from ?? null, side, subject_type: line === null ? 'file' : 'line', body, created_at: stamp(at), updated_at: stamp(at), html_url: `${linkOf(issue)}#discussion_r${id}`,
    pull_request_url: `${api}/repos/${pathOf(issue.repo)}/pulls/${issue.number}`, ...(answers !== undefined && { in_reply_to_id: answers }),
  })

  const custom = (resource: string, message: string, field?: string) => problem(422, 'Validation Failed', [{ resource, code: 'custom', ...(field !== undefined && { field }), message }])
  const wrote = (issue: GithubIssue, what: 'pull' | 'review' | 'remark', said: string, by: GithubPerson) => {
    issue.updatedAt = Math.max(now(), issue.updatedAt)
    inside.wrote(`${pathOf(issue.repo)}#${issue.number}`, what, said, by.login)
  }

  /** Somebody opens one, by a call or on the page. */
  function open(repo: GithubRepo, by: GithubPerson, at: number, { title, body, from, into, label, isDraft }: { title: string; body: string; from: string; into: string; label: string; isDraft: boolean }, more: Partial<Pull> = {}): GithubIssue {
    const [head, base] = [repo.code.branches.get(from)!, repo.code.branches.get(into)!]
    const issue = inside.makePull(repo, by, at)
    Object.assign(issue, { title, body, isMade: true })
    repo.code.pulls.set(issue.number, { from, label, into, base: commonOf(base, head) ?? base, head, isDraft, mergedAt: null, mergedBy: null, canMerge: true, reviewers: [], teams: [], reviews: [], remarks: [], ...more })
    inside.tell('pull_request', repo, { action: 'opened', number: issue.number, pull_request: bodyOf(issue, repo.code.pulls.get(issue.number)!) }, by)
    return issue
  }
  function make(repo: GithubRepo, who: GithubPerson, { title, head, base, body, draft }: Record<string, any>): SourceAnswer {
    const missing = Object.entries({ title, head, base }).filter(([, value]) => typeof value !== 'string' || value === '')
    if (missing.length > 0) return problem(422, 'Validation Failed', missing.map(([field]) => ({ resource: 'PullRequest', code: 'missing_field', field })))
    const [owner, from] = head.includes(':') ? (head.split(':') as [string, string]) : [repo.owner.login, head as string]
    const { branches, pulls } = repo.code
    const wrong = owner !== repo.owner.login || !branches.has(from) ? 'head' : branches.has(base) ? null : 'base'
    if (wrong) return problem(422, 'Validation Failed', [{ resource: 'PullRequest', field: wrong, code: 'invalid' }])
    const known = historyOf(branches.get(base))
    if ([...historyOf(branches.get(from))].every((one) => known.has(one))) return custom('PullRequest', `No commits between ${base} and ${from}`)
    if (repo.issues.some((one) => one.state === 'open' && pulls.get(one.number)?.label === `${owner}:${from}` && pulls.get(one.number)?.into === base)) return custom('PullRequest', `A pull request already exists for ${owner}:${from}.`)
    const issue = open(repo, who, now(), { title, body: typeof body === 'string' ? body : '', from, into: base, label: `${owner}:${from}`, isDraft: draft === true })
    wrote(issue, 'pull', `opened from ${from} into ${base}`, who)
    return { status: 201, body: wholeOf(issue, pulls.get(issue.number)!) }
  }
  function change(issue: GithubIssue, pull: Pull, who: GithubPerson, { title, body, base, state }: Record<string, any>): SourceAnswer {
    const { repo } = issue
    if (typeof base === 'string' && !repo.code.branches.has(base)) return custom('PullRequest', `Proposed base branch '${base}' was not found`, 'base')
    if (state === 'open' && issue.state === 'closed') {
      if (pull.mergedAt !== null) return custom('PullRequest', 'state cannot be changed. The pull request cannot be reopened.', 'state')
      if (!repo.code.branches.has(pull.from)) return custom('PullRequest', `state cannot be changed. The ${pull.from} branch has been deleted.`, 'state')
      pull.head = repo.code.branches.get(pull.from)!
    }
    inside.change(issue, { ...(typeof title === 'string' && { title }), ...((typeof body === 'string' || body === null) && { body: body ?? '' }), ...((state === 'closed' || state === 'open') && state !== issue.state && { closed: state === 'closed' ? 'completed' : null }) }, who)
    if (issue.state === 'closed') issue.reason = null
    if (typeof base === 'string') Object.assign(pull, { into: base, base: commonOf(repo.code.branches.get(base)!, pull.head) ?? pull.base })
    wrote(issue, 'pull', Object.entries({ title, body, base, state }).filter(([, value]) => value !== undefined).map(([name, value]) => (name === 'state' || name === 'base' ? `${name}=${value}` : name)).join(', '), who)
    return { status: 200, body: wholeOf(issue, pull) }
  }

  /** What is wrong with the place of a remark. Null: nothing. */
  function wrongPlace(pull: Pull, { path, line, side = 'RIGHT', start_line: from, subject_type: kind }: Record<string, any>): SourceAnswer | null {
    const file = changesIn(pull.base.files, pull.head.files).find(({ filename }) => filename === path)
    if (!file) return custom('PullRequestReviewComment', 'pull_request_review_thread.path is invalid', 'pull_request_review_thread.path')
    if (kind === 'file') return null
    if (typeof line !== 'number') return problem(422, 'Validation Failed', [{ resource: 'PullRequestReviewComment', code: 'missing_field', field: 'pull_request_review_thread.line' }])
    const spans = [...(file.patch ?? '').matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map(([, a, b = '1', c, d = '1']) => (side === 'LEFT' ? [Number(a), Number(b)] : [Number(c), Number(d)]) as [number, number])
    if (!spans.some(([first, many]) => (from ?? line) >= first && line < first + many)) return custom('PullRequestReviewComment', 'pull_request_review_thread.line must be part of the diff', 'pull_request_review_thread.line')
    if (typeof from === 'number' && from >= line) return custom('PullRequestReviewComment', 'pull_request_review_thread.start_line must precede the end line.', 'pull_request_review_thread.start_line')
    return null
  }
  const remarkFrom = (by: GithubPerson, { path, line, start_line: from, side, body }: Record<string, any>): Remark => ({ id: more.newId(), by, path, line: line ?? null, ...(from !== undefined && { from }), side: side ?? 'RIGHT', body, at: now() })
  function remark(issue: GithubIssue, pull: Pull, who: GithubPerson, body: Record<string, any>, answers?: number): SourceAnswer {
    if (typeof body.body !== 'string' || body.body.trim() === '') return custom('PullRequestReviewComment', "Body can't be blank", 'body')
    const above = answers === undefined ? undefined : pull.remarks.find(({ id }) => id === answers)
    if (answers !== undefined && !above) return notFound()
    // "Replies to replies are not supported"
    if (above?.answers !== undefined) return custom('PullRequestReviewComment', 'in_reply_to is invalid', 'in_reply_to')
    if (!above && (typeof body.commit_id !== 'string' || !historyOf(pull.head).size || ![...historyOf(pull.head)].some(({ sha }) => sha === body.commit_id))) return problem(422, 'Validation Failed', [{ resource: 'PullRequestReviewComment', code: 'custom', field: 'commit_id', message: 'commit_id is not part of the pull request' }])
    const wrong = above ? null : wrongPlace(pull, body)
    if (wrong) return wrong
    const one = above ? { ...remarkFrom(who, { ...above, body: body.body }), answers: above.id } : remarkFrom(who, body)
    reviewed(issue, pull, { by: who, verdict: 'COMMENTED', body: '', at: now() }, [one])
    wrote(issue, 'remark', `${one.path}:${one.line ?? 'file'}${above ? ` (answers ${above.id})` : ''}: ${one.body}`, who)
    inside.tell('pull_request_review_comment', issue.repo, { action: 'created', comment: remarkBody(issue, one), pull_request: bodyOf(issue, pull) }, who)
    return { status: 201, body: remarkBody(issue, one) }
  }
  /** Every remark belongs to a review: one that stands alone, and an answer, get one without a text, as it is there. */
  function reviewed(issue: GithubIssue, pull: Pull, { by, verdict, body, at }: Omit<Pull['reviews'][number], 'id' | 'remarks'>, remarks: readonly Remark[] = []): Pull['reviews'][number] {
    const one = { id: more.newId(), by, verdict, body, at, remarks: remarks.map(({ id }) => id) }
    pull.reviews.push(one)
    pull.remarks.push(...remarks)
    issue.updatedAt = Math.max(at, issue.updatedAt)
    if (verdict !== 'PENDING') inside.tell('pull_request_review', issue.repo, { action: 'submitted', review: { ...reviewBody(issue, one), state: verdict.toLowerCase() }, pull_request: bodyOf(issue, pull) }, by)
    return one
  }
  function review(issue: GithubIssue, pull: Pull, who: GithubPerson, { event, body, comments = [] }: Record<string, any>): SourceAnswer {
    const verdict = event === undefined ? 'PENDING' : VERDICTS[String(event)]
    if (!verdict) return problem(422, 'Unprocessable Entity', ['Variable $event of type PullRequestReviewEvent was provided invalid value'])
    if ((verdict === 'COMMENTED' || verdict === 'CHANGES_REQUESTED') && (typeof body !== 'string' || body === '')) return problem(422, 'Unprocessable Entity', ['Review body is required'])
    if (issue.by === who && verdict !== 'COMMENTED' && verdict !== 'PENDING') return problem(422, 'Unprocessable Entity', [`Review Can not ${verdict === 'APPROVED' ? 'approve' : 'request changes on'} your own pull request`])
    for (const one of comments as Array<Record<string, any>>) if (wrongPlace(pull, one)) return problem(422, 'Unprocessable Entity', ['Pull request review thread line must be part of the diff'])
    const one = reviewed(issue, pull, { by: who, verdict, body: String(body ?? ''), at: now() }, (comments as Array<Record<string, any>>).map((each) => remarkFrom(who, each)))
    pull.reviewers = pull.reviewers.filter((each) => each !== who)
    wrote(issue, 'review', `${verdict}: ${one.body}${comments.length > 0 ? ` (${comments.length} remarks)` : ''}`, who)
    return { status: 200, body: reviewBody(issue, one) }
  }
  function asks(issue: GithubIssue, pull: Pull, who: GithubPerson, method: string, { reviewers = [], team_reviewers: teams = [] }: Record<string, any>): SourceAnswer {
    const { repo } = issue
    const people = (reviewers as string[]).map((login) => inside.people.get(login.toLowerCase()))
    if (method === 'DELETE') Object.assign(pull, { reviewers: pull.reviewers.filter((one) => !people.includes(one)), teams: pull.teams.filter((one) => !teams.includes(one)) })
    else {
      if (people.includes(issue.by)) return problem(422, 'Review cannot be requested from pull request author.')
      if (people.some((one) => !one || roleOf(repo, one) === null)) return problem(422, `Reviews may only be requested from collaborators. One or more of the users or teams you specified is not a collaborator of the ${pathOf(repo)} repository.`)
      if ((teams as string[]).some((slug) => !inside.teams.has(`${repo.owner.login}/${slug}`.toLowerCase()))) return problem(422, 'Could not resolve to a node with the global id of a team.')
      Object.assign(pull, { reviewers: [...new Set([...pull.reviewers, ...(people as GithubPerson[])])], teams: [...new Set([...pull.teams, ...(teams as string[])])] })
    }
    wrote(issue, 'pull', `${method === 'DELETE' ? 'no longer asks' : 'asks'} ${[...reviewers, ...teams].join(', ')} for a review`, who)
    return { status: method === 'DELETE' ? 200 : 201, body: bodyOf(issue, pull) }
  }
  function update(issue: GithubIssue, pull: Pull, who: GithubPerson, { expected_head_sha: expected }: Record<string, any>): SourceAnswer {
    const { repo } = issue
    const into = repo.code.branches.get(pull.into)!
    if (expected !== undefined && expected !== pull.head.sha) return problem(422, "expected head sha didn't match current head ref.")
    if (historyOf(pull.head).has(into)) return problem(422, 'There are no new commits on the base branch.')
    if (fits(repo, pull) === false) return problem(422, 'merge conflict between base and head')
    waiting.push({ at: now() + UPDATE_MS, run: () => {
      const change = new Map(pathsOf(pull.base.files, into.files).map((path): [string, File | null] => [path, into.files.get(path) ?? null]))
      more.put(repo, pull.from, change, `Merge branch '${pull.into}' into ${pull.from}`, who, now(), into)
      wrote(issue, 'pull', `takes in ${pull.into}`, who)
    } })
    return { status: 202, body: { message: 'Updating pull request branch.', url: linkOf(issue) } }
  }

  function answer(repo: GithubRepo, { method, url, body: sent }: SourceRequest, rest: string, token: GithubToken): SourceAnswer {
    if (!more.mayRead(token, 'pulls')) return notFor(token)
    const who = token.person
    const all = repo.issues.filter((i) => i.pull && repo.code.pulls.has(i.number))
    if (method !== 'GET') {
      if (!more.mayWrite(token, 'pulls')) return notFor(token)
      if (repo.code.isArchived) return problem(403, 'Repository was archived so is read-only.')
    }
    const body = () => JSON.parse(new TextDecoder().decode(sent) || '{}') as Record<string, any>
    if (rest === '') {
      if (method === 'POST') return more.writes(repo, who) ? make(repo, who, body()) : notFound()
      const [state, head, base] = [url.searchParams.get('state') ?? 'open', url.searchParams.get('head'), url.searchParams.get('base')]
      const wanted = all.filter((i) => { const pull = repo.code.pulls.get(i.number)!; return (state === 'all' || i.state === state) && (head === null || pull.label === head) && (base === null || pull.into === base) })
      return paged(more.sorted(wanted, url, 'desc'), url, (page) => page.map((i) => bodyOf(i, repo.code.pulls.get(i.number)!)))
    }
    const single = /^\/comments\/(\d+)$/.exec(rest)?.[1]
    if (single !== undefined) {
      const issue = all.find((i) => repo.code.pulls.get(i.number)!.remarks.some(({ id }) => id === Number(single)))
      if (!issue) return notFound()
      const pull = repo.code.pulls.get(issue.number)!
      const one = pull.remarks.find(({ id }) => id === Number(single))!
      if (method === 'GET') return { status: 200, body: remarkBody(issue, one) }
      if (method !== 'DELETE' || (one.by !== who && !more.writes(repo, who))) return method === 'DELETE' ? problem(403, 'Must have admin rights to Repository.') : notFound()
      pull.remarks = pull.remarks.filter((each) => each !== one)
      wrote(issue, 'remark', `deleted ${one.id}`, who)
      return { status: 204 }
    }
    const [, number, part = '', id] = /^\/(\d+)(?:\/(files|reviews|comments|requested_reviewers|update-branch)(?:\/(\d+)\/replies)?)?$/.exec(rest) ?? []
    const issue = all.find((i) => i.number === Number(number))
    if (!issue) return notFound()
    const pull = repo.code.pulls.get(issue.number)!
    switch (`${method} ${part}`) {
      case 'GET ': return { status: 200, body: wholeOf(issue, pull) }
      case 'GET files': return paged(changesIn(pull.base.files, pull.head.files).slice(0, MOST_FILES), url)
      case 'GET reviews': return paged(pull.reviews.filter(({ verdict, by }) => verdict !== 'PENDING' || by === who), url, (page) => page.map((one) => reviewBody(issue, one)))
      case 'GET comments': return paged(more.sorted(pull.remarks.map((one) => ({ one, createdAt: one.at, updatedAt: one.at })), url, 'asc'), url, (page) => page.map(({ one }) => remarkBody(issue, one)))
      case 'GET requested_reviewers': return { status: 200, body: { users: pull.reviewers.map(person), teams: pull.teams.map((slug) => ({ slug })) } }
      case 'PATCH ': return issue.by === who || more.writes(repo, who) ? change(issue, pull, who, body()) : problem(403, 'Must have admin rights to Repository.')
      case 'POST comments': return remark(issue, pull, who, body(), id === undefined ? undefined : Number(id))
      case 'POST reviews': return review(issue, pull, who, body())
      case 'POST requested_reviewers':
      case 'DELETE requested_reviewers': return more.writes(repo, who) ? asks(issue, pull, who, method, body()) : notFound()
      case 'PUT update-branch': return more.writes(repo, who) ? update(issue, pull, who, body()) : notFound()
      default: return notFound()
    }
  }

  // ── questions and changes in GraphQL ─────────────────────────────────────────

  const numbered = (repo: GithubRepo, number: number) => { const [issue, pull] = [repo.issues.find((one) => one.number === number), repo.code.pulls.get(number)]; return issue && pull ? { issue, pull } : null }
  function node({ issue, pull }: { issue: GithubIssue; pull: Pull }, token: GithubToken) {
    const { repo } = issue
    const home = homeOf(repo, pull)
    const talks = pull.remarks.filter(({ answers }) => answers === undefined)
    const commented = (one: Remark) => ({ id: `PRRC_${one.id}`, fullDatabaseId: String(one.id), body: one.body, url: `${linkOf(issue)}#discussion_r${one.id}` })
    return {
      ...more.beside(issue, token), __typename: 'PullRequest', id: `PR_${issue.id}`, number: issue.number, title: issue.title, isDraft: pull.isDraft, state: pull.mergedAt !== null ? 'MERGED' : issue.state.toUpperCase(), url: linkOf(issue), headRefName: pull.from, headRefOid: pull.head.sha, baseRefName: pull.into,
      headRepository: { id: `R_${home}`, name: repo.name, nameWithOwner: home }, isCrossRepository: home !== pathOf(repo), mergeable: () => { const can = fits(repo, pull); return can === null ? 'UNKNOWN' : can ? 'MERGEABLE' : 'CONFLICTING' },
      author: inside.actor(issue.by), updatedAt: stamp(issue.updatedAt),
      reviews: (page: object) => pageOf(pull.reviews.filter(({ verdict, by }) => verdict !== 'PENDING' || by === token.person).map((one) => ({
        id: `PRR_${one.id}`, fullDatabaseId: String(one.id), url: `${linkOf(issue)}#pullrequestreview-${one.id}`, state: one.verdict, body: one.body, submittedAt: one.verdict === 'PENDING' ? null : stamp(one.at), author: inside.actor(one.by),
        comments: { totalCount: one.remarks.filter((id) => pull.remarks.some((each) => each.id === id)).length },
      })), page),
      reviewThreads: (page: object) => pageOf(talks.map((one) => ({ id: `PRRT_${one.id}`, isResolved: one.isSettled === true, path: one.path, line: one.line, comments: (inner: object) => pageOf([one, ...pull.remarks.filter(({ answers }) => answers === one.id)].map(commented), inner) })), page),
    }
  }
  const pullsOf = (repo: GithubRepo, token: GithubToken, { states, baseRefName, headRefName, orderBy, ...page }: { states?: string[]; baseRefName?: string; headRefName?: string; orderBy?: { field: string; direction: string } }, isWanted = (_: Pull) => true) => {
    if (!more.mayRead(token, 'pulls')) throw refusal('FORBIDDEN', `Resource not accessible by ${token.isInstalled ? 'integration' : 'personal access token'}`)
    const all = [...repo.code.pulls.keys()].map((number) => numbered(repo, number)!).filter(({ pull }) => isWanted(pull) && (baseRefName === undefined || pull.into === baseRefName) && (headRefName === undefined || pull.from === headRefName))
    if (orderBy) all.sort((a, b) => (orderBy.field === 'UPDATED_AT' ? a.issue.updatedAt - b.issue.updatedAt || a.issue.number - b.issue.number : a.issue.number - b.issue.number) * (orderBy.direction === 'DESC' ? -1 : 1))
    return pageOf(all.map((one) => node(one, token)).filter(({ state }) => states === undefined || states.includes(state)), page)
  }
  function nodes(repo: GithubRepo, token: GithubToken): Record<string, unknown> {
    return {
      pullRequests: (a: object) => pullsOf(repo, token, a),
      pullRequest: ({ number }: { number: number }) => {
        if (!more.mayRead(token, 'pulls')) throw refusal('FORBIDDEN', `Resource not accessible by ${token.isInstalled ? 'integration' : 'personal access token'}`)
        const one = numbered(repo, number)
        if (!one) throw refusal('NOT_FOUND', `Could not resolve to a PullRequest with the number of ${number}.`)
        return node(one, token)
      },
    }
  }
  function changes(token: GithubToken) {
    const draft = (isDraft: boolean) => ({ input }: { input: { pullRequestId: string } }) => {
      const one = [...inside.repos.values()].filter((repo) => inside.ofToken(repo, token)).flatMap((repo) => [...repo.code.pulls.keys()].map((number) => numbered(repo, number)!)).find(({ issue }) => `PR_${issue.id}` === input.pullRequestId)
      if (!one) throw refusal('NOT_FOUND', `Could not resolve to a node with the global id of '${input.pullRequestId}'.`)
      if (!more.mayWrite(token, 'pulls') || !(one.issue.by === token.person || more.writes(one.issue.repo, token.person))) throw refusal('FORBIDDEN', `Resource not accessible by ${token.isInstalled ? 'integration' : 'personal access token'}`)
      one.pull.isDraft = isDraft
      wrote(one.issue, 'pull', isDraft ? 'is a draft' : 'is ready for a review', token.person)
      inside.tell('pull_request', one.issue.repo, { action: isDraft ? 'converted_to_draft' : 'ready_for_review', number: one.issue.number, pull_request: bodyOf(one.issue, one.pull) }, token.person)
      return { pullRequest: node(one, token) }
    }
    return { convertPullRequestToDraft: draft(true), markPullRequestReadyForReview: draft(false) }
  }
  return { answer, reviewed, nodes, pullsOf, changes, bodyOf, open, settle, node: (issue: GithubIssue, token: GithubToken) => node(numbered(issue.repo, issue.number)!, token) }
}
