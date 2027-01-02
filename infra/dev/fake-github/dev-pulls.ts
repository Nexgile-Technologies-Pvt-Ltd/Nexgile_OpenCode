/**
 * Development routes that change the fake's pull requests and send the matching signed webhook (SPC-12 step 9), and
 * the issue comment routes SPC-12's PR comment calls. Tests and the manual check need no real GitHub:
 *
 * | Route (no auth)                                            | Changes                         | Webhook sent                         |
 * |------------------------------------------------------------|---------------------------------|--------------------------------------|
 * | `POST /_dev/pulls/:owner/:repo` `{ title, body?, head, base?, draft?, labels?, files?, fork? }` → `{ number }` | a new open PR (the head branch is made from the base with one empty commit when it does not exist, and gets `files` as one more commit; `fork` is the account whose fork the branch is in, PRQ-1) | `pull_request` `opened` |
 * | `POST /_dev/pulls/:owner/:repo/before` `{ number, title, body?, head, author?, createdAt, mergedAt, headSha, baseSha, mergeSha }` | a PR that was merged before, whose commits are in the repository already (AUT-6, `infra/dev/fake-incidents`) | nothing |
 * | `POST /_dev/pulls/:owner/:repo/:number/edit` `{ title?, body? }` | the title or body           | `pull_request` `edited`              |
 * | `POST /_dev/pulls/:owner/:repo/:number/ready`              | draft off                       | `pull_request` `ready_for_review`    |
 * | `POST /_dev/pulls/:owner/:repo/:number/draft`              | draft on (PRQ-1)                | `pull_request` `converted_to_draft`  |
 * | `POST /_dev/pulls/:owner/:repo/:number/labels` `{ labels }` | its labels, by name (IMP-5)     | `pull_request` `labeled` (`unlabeled` when one went) |
 * | `POST /_dev/pulls/:owner/:repo/:number/checks` `{ conclusion: 'pending' \| 'success' \| 'failure', title?, summary? }` | the check run `ci` on the head, with what it says | `check_suite` `completed` (`requested` for pending) |
 * | `POST /_dev/pulls/:owner/:repo/:number/reviews` `{ state: 'APPROVED' \| 'CHANGES_REQUESTED' \| 'COMMENTED', body?, login? }` | a review (of the first fixture user by default) | `pull_request_review` `submitted` |
 * | `POST /_dev/pulls/:owner/:repo/:number/ask` `{ reviewers: string[] }` | who is asked for a review, by login or `team/<slug>` (PRQ-4) | `pull_request` `review_requested` |
 * | `POST /_dev/pulls/:owner/:repo/:number/needs` `{ approvals }` | how many approvals the base branch asks for (PRQ-5) | nothing |
 * | `POST /_dev/pulls/:owner/:repo/:number/close`              | closed, not merged              | `pull_request` `closed`, `merged: false` |
 * | `POST /_dev/pulls/:owner/:repo/:number/reopen`             | open again (not a merged one)   | `pull_request` `reopened`            |
 * | `POST /_dev/pulls/:owner/:repo/:number/revert` `{ draft? }` → `{ number }` of the new one | what the Revert button of a merged pull request makes: `Revert "<title>"`, the text `Reverts <owner>/<repo>#<number>`, the branch `revert-<number>-<head>` | `pull_request` `opened` |
 * | `POST /_dev/pulls/:owner/:repo/:number/merge` `{ method?: 'merge' \| 'squash' \| 'rebase' }` | merged; the base branch moves to a merge commit, to one commit with all changes, or to a copy of each commit (SPC-13) | `pull_request` `closed`, `merged: true` |
 * | `POST /_dev/pulls/:owner/:repo/:number/queue` `{ merge: true }` or `{ out: <GitHub's reason, such as failed_checks> }` | its turn in the merge queue has come, or it is out again (#2305; the rule `merge_queue` of a ruleset makes the queue) | `pull_request` `closed`, or `dequeued` |
 * | `POST /_dev/pulls/:owner/:repo/:number/synchronize` | what GitHub says after somebody pushed to the head branch with git: `refs/pull/<n>/head` follows; webhook `pull_request` `synchronize` (LST-1) |
 * | `POST /_dev/pulls/:owner/:repo/:number/push` `{ files?: { [path]: text \| null }, message?, force?, login? }` | one commit on the head branch (null deletes a path), pushed by `login` (PRQ-9); `refs/pull/<n>/head` follows (SAG-06); with `force` the commit stands on the base branch, in place of all that was there (PRQ-1) | `pull_request` `synchronize` |
 * | `POST /_dev/pulls/:owner/:repo/:number/rerequest` `{ name? }` | nothing: Re-run of the check run `name` (default "Nexgile drift check") on the head (SAG-06) | `check_run` `rerequested` |
 * | `POST /_dev/pulls/:owner/:repo/:number/comment` `{ body, login?, onIssue? }` | a comment by `login` (the first fixture user by default; a login ending in `[bot]` is a bot); `onIssue` sends it as on an issue, not a pull request (SYNC-6) | `issue_comment` `created` |
 *
 * `POST /_dev/repos/:owner/:repo/visibility` `{ private }` (server.ts) makes a repository public or private, so its
 * webhooks' `repository.private` follows (SAG-06). `POST /_dev/repos/:owner/:repo/collaborators` `{ login, role }`
 * (server.ts, SYNC-6) gives a person a role on a repository (`admin`, `maintain`, `write`, `triage`, `read`, or `none`
 * to take it away), which `GET /repos/:owner/:repo/collaborators/:login/permission` answers.
 *
 * `answer`, `beside`, `resolve` and `delete-comment` (comments beside the lines, PRQ-1) are in reviews.ts.
 *
 * Each answers `{ number, delivery, status }` (the delivery id and platform-api's answer). The issue comment routes
 * (an installation token with pull requests or issues write, as GitHub accepts for a pull request's comments) are
 * `GET` (with `since`) and `POST /repos/:owner/:repo/issues/:number/comments`, `GET` and `PATCH /repos/:owner/:repo/issues/comments/:id`, and
 * `POST …/issues/comments/:id/reactions` (DOR-9).
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { mergedCommit, mergeIntoBase } from './git-data.ts'
import { git, gitEnv, movedBy } from './repos.ts'
import { devReviewsRoute, reactionRoute, rollup } from './reviews.ts'
import { authorJson, checkRunJson, listedPullJson, pullJson, repoJson, type Bases } from './rest.ts'
import { FakeGitHubError, type Actor, type CheckRun, type FakeState, type Pull, type Reaction } from './state.ts'

export interface DevPullsContext {
  state: FakeState
  /** The login PRs and reviews of these routes are made by (the first fixture user). */
  author: string
  deliver(event: string, payload: unknown): Promise<{ res: Response; delivery: { id: string } }>
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })

/** The check run these routes set on a PR's head. */
export const DEV_CHECK_NAME = 'ci'

export function installationOf(s: FakeState, fullName: string): { id: number; node_id: string } | undefined {
  const inst = s.fixtures.installations.find((i) => s.installationRepos(i).some((r) => r.fullName.toLowerCase() === fullName.toLowerCase()))
  return inst ? { id: inst.id, node_id: `MDIzOkludGVncmF0aW9uSW5zdGFsbGF0aW9u${inst.id}` } : undefined
}

/** A branch named `head` made from `base` with one empty commit, so the PR has a commit of its own. */
function ensureHeadBranch(s: FakeState, fullName: string, head: string, base: string, by: string): void {
  if (s.sha(fullName, head)) return
  const baseSha = s.sha(fullName, base)
  if (!baseSha) throw new FakeGitHubError(422, 'Validation Failed', [{ resource: 'PullRequest', field: 'base', code: 'invalid' }])
  if (!/^[A-Za-z0-9._/-]{1,200}$/.test(head) || head.includes('..') || head.startsWith('/') || head.endsWith('/')) {
    throw new FakeGitHubError(422, 'Validation Failed', [{ resource: 'PullRequest', field: 'head', code: 'invalid' }])
  }
  const dir = s.gitDir(fullName)
  const tree = git(['rev-parse', `${baseSha}^{tree}`], { cwd: dir })
  if (tree.code !== 0) throw new Error(`git rev-parse failed: ${tree.stderr.trim()}`)
  const env = { GIT_AUTHOR_NAME: 'Fake GitHub', GIT_AUTHOR_EMAIL: 'fake@github.test', GIT_COMMITTER_NAME: 'Fake GitHub', GIT_COMMITTER_EMAIL: 'fake@github.test', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', PATH: process.env.PATH ?? '' }
  const commit = git(['commit-tree', tree.stdout.trim(), '-p', baseSha, '-m', `Work on ${head}`], { cwd: dir, env })
  if (commit.code !== 0) throw new Error(`git commit-tree failed: ${commit.stderr.trim()}`)
  const ref = git(['update-ref', `refs/heads/${head}`, commit.stdout.trim()], { cwd: dir, env: gitEnv(movedBy(by)) })
  if (ref.code !== 0) throw new Error(`git update-ref failed: ${ref.stderr.trim()}`)
}

/** `pull_request.<action>` as GitHub sends it. */
export function pullRequestPayload(s: FakeState, p: Pull, action: string, b: Bases, sender: string): Record<string, unknown> {
  const repo = s.repo(p.repo)!
  const installation = installationOf(s, p.repo)
  return { action, number: p.number, pull_request: pullJson(s, p, b), repository: repoJson(s, repo, b), sender: authorJson(s, sender, b), ...(installation ? { installation } : {}) }
}

/** `check_suite.<action>` for the head of `p`, naming the PR as GitHub does for a PR of the same repository. */
export function checkSuitePayload(s: FakeState, p: Pull, action: 'completed' | 'requested', conclusion: string | null, b: Bases, sender: string): Record<string, unknown> {
  const repo = s.repo(p.repo)!
  const installation = installationOf(s, p.repo)
  const headSha = s.headSha(p)
  const ref = (name: string, sha: string | null) => ({ ref: name, sha, repo: { id: repo.id, url: `${b.api}/repos/${repo.fullName}`, name: repo.fullName.split('/')[1] } })
  return {
    action,
    check_suite: {
      id: s.id(), head_branch: p.head, head_sha: headSha, status: action === 'completed' ? 'completed' : 'queued', conclusion,
      app: { id: s.app.id, slug: s.app.slug, name: s.app.name },
      pull_requests: [{ id: p.id, number: p.number, url: `${b.api}/repos/${p.repo}/pulls/${p.number}`, head: ref(p.head, headSha), base: ref(p.base, s.baseSha(p)) }],
    },
    repository: repoJson(s, repo, b),
    sender: authorJson(s, sender, b),
    ...(installation ? { installation } : {}),
  }
}

/** The check run SAG-06 writes (its Re-run route's default). */
export const DRIFT_CHECK_NAME = 'Nexgile drift check'

/** `check_run.<action>` for a check run on the head of `p`, naming the PR as GitHub does for a PR of the same repository. */
export function checkRunPayload(s: FakeState, p: Pull, run: CheckRun, action: 'rerequested' | 'created' | 'completed', b: Bases, sender: string): Record<string, unknown> {
  const repo = s.repo(p.repo)!
  const installation = installationOf(s, p.repo)
  const ref = (name: string, sha: string | null) => ({ ref: name, sha, repo: { id: repo.id, url: `${b.api}/repos/${repo.fullName}`, name: repo.fullName.split('/')[1] } })
  return {
    action,
    check_run: { ...checkRunJson(s, run, b), pull_requests: [{ id: p.id, number: p.number, url: `${b.api}/repos/${p.repo}/pulls/${p.number}`, head: ref(p.head, s.headSha(p)), base: ref(p.base, s.baseSha(p)) }] },
    repository: repoJson(s, repo, b),
    sender: authorJson(s, sender, b),
    ...(installation ? { installation } : {}),
  }
}

/** A path a push may write: relative, no `..` part, no `.git`. */
function validPath(path: string): boolean {
  return /^[^/\0][^\0]{0,499}$/.test(path) && !path.split('/').some((part) => part === '' || part === '.' || part === '..' || part === '.git')
}

/** One commit on `branch` writing `files` (null deletes a path), through a temporary index; `onto`: on that branch's commit, as a force push. */
function commitOnBranch(s: FakeState, fullName: string, branch: string, files: Record<string, string | null>, message: string, by: string, onto?: string, links: Record<string, string> = {}): string {
  const dir = s.gitDir(fullName)
  const before = s.sha(fullName, branch)
  const parent = onto ? s.sha(fullName, onto) : before
  if (!parent || !before) throw new FakeGitHubError(422, 'Validation Failed', [{ resource: 'PullRequest', field: 'head', code: 'invalid' }])
  const index = join(mkdtempSync(join(tmpdir(), 'fake-github-push-')), 'index')
  try {
    // update-index wants a work tree even with --cacheinfo: an empty one, never written to
    const env = gitEnv({ GIT_DIR: dir, GIT_WORK_TREE: dirname(index), GIT_INDEX_FILE: index, GIT_AUTHOR_NAME: 'Fake GitHub', GIT_AUTHOR_EMAIL: 'fake@github.test', GIT_COMMITTER_NAME: 'Fake GitHub', GIT_COMMITTER_EMAIL: 'fake@github.test' })
    const run = (args: string[], input?: string, more: Record<string, string> = {}) => {
      const r = git(args, { cwd: dir, env: { ...env, ...more }, ...(input !== undefined ? { input } : {}) })
      if (r.code !== 0) throw new Error(`git ${args[0]} failed: ${r.stderr.trim()}`)
      return r.stdout.trim()
    }
    run(['read-tree', parent])
    for (const [path, text] of Object.entries(files)) {
      if (text === null) run(['update-index', '--force-remove', '--', path])
      else run(['update-index', '--add', '--cacheinfo', `100644,${run(['hash-object', '-w', '--stdin'], text)},${path}`])
    }
    for (const [path, target] of Object.entries(links)) run(['update-index', '--add', '--cacheinfo', `120000,${run(['hash-object', '-w', '--stdin'], target)},${path}`])
    const tree = run(['write-tree'])
    const sha = run(['commit-tree', tree, '-p', parent, '-F', '-'], message)
    run(['update-ref', `refs/heads/${branch}`, sha, before], undefined, movedBy(by))
    return sha
  } finally {
    rmSync(dirname(index), { recursive: true, force: true })
  }
}

/** `pull_request_review.submitted`. */
export function reviewPayload(s: FakeState, p: Pull, review: { id: number; state: string; author: string; body: string; submittedAt: string }, b: Bases): Record<string, unknown> {
  const repo = s.repo(p.repo)!
  const installation = installationOf(s, p.repo)
  return {
    action: 'submitted',
    review: { id: review.id, body: review.body || null, state: review.state.toLowerCase(), user: authorJson(s, review.author, b), submitted_at: review.submittedAt, html_url: `${b.web}/${p.repo}/pull/${p.number}#pullrequestreview-${review.id}` },
    pull_request: listedPullJson(s, p, b),
    repository: repoJson(s, repo, b),
    sender: authorJson(s, review.author, b),
    ...(installation ? { installation } : {}),
  }
}

const FILES_WANTED = 'files must map paths to text (or null to delete the path)'
const validFiles = (files: unknown): boolean => !!files && typeof files === 'object' && !Array.isArray(files) && Object.entries(files).every(([k, v]) => validPath(k) && (v === null || typeof v === 'string'))

const labelsOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((l): l is string => typeof l === 'string' && l !== '') : [])

async function send(ctx: DevPullsContext, event: string, payload: unknown, number: number): Promise<Response> {
  const { res, delivery } = await ctx.deliver(event, payload)
  const text = await res.text().catch(() => '')
  return json({ number, delivery: delivery.id, status: res.status, response: text.slice(0, 300) }, res.ok ? 200 : 502)
}

/** The `_dev/pulls` routes; null when the path is not one of them. */
export async function devPullsRoute(ctx: DevPullsContext, req: Request, seg: string[], b: Bases): Promise<Response | null> {
  if (seg[0] !== '_dev' || seg[1] !== 'pulls' || seg.length < 4) return null
  if (req.method !== 'POST') return json({ message: 'Use POST.' }, 405)
  const s = ctx.state
  const fullName = `${seg[2]}/${seg[3]}`
  const repo = s.repo(fullName)
  if (!repo) return json({ message: `unknown repository ${fullName}` }, 404)
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  if (seg.length === 4) {
    const title = typeof body.title === 'string' ? body.title : ''
    const head = typeof body.head === 'string' ? body.head : ''
    if (!title.trim() || !head) return json({ message: 'title and head are needed' }, 400)
    const base = typeof body.base === 'string' && body.base ? body.base : repo.defaultBranch
    if (body.files !== undefined && !validFiles(body.files)) return json({ message: FILES_WANTED }, 400)
    // PRQ-2: opened by somebody else than the App's person, who also made the branch
    const author = typeof body.author === 'string' && body.author ? body.author : ctx.author
    const pushedBy = typeof body.pushedBy === 'string' && body.pushedBy ? body.pushedBy : author
    ensureHeadBranch(s, repo.fullName, head, base, pushedBy)
    // PRQ-2: symbolic links, by what they point to
    if (body.links !== undefined && !validFiles(body.links)) return json({ message: 'links must map paths to what they point to' }, 400)
    if (body.files || body.links) commitOnBranch(s, repo.fullName, head, (body.files ?? {}) as Record<string, string | null>, title, pushedBy, undefined, body.links as Record<string, string> | undefined)
    const p = s.createPull(repo.fullName, { title, body: typeof body.body === 'string' ? body.body : '', head, base, draft: body.draft === true, author })
    p.labels = labelsOf(body.labels)
    if (typeof body.fork === 'string' && body.fork) p.fork = body.fork
    return send(ctx, 'pull_request', pullRequestPayload(s, p, 'opened', b, ctx.author), p.number)
  }
  if (seg.length === 5 && seg[4] === 'before') {
    const text = (name: string): string => (typeof body[name] === 'string' ? (body[name] as string) : '')
    const wanted = ['title', 'head', 'headSha', 'baseSha', 'mergeSha'].filter((name) => !text(name))
    if (wanted.length > 0 || !Number.isSafeInteger(body.number) || Number.isNaN(Date.parse(text('mergedAt')))) return json({ message: `these are needed: number, mergedAt, ${wanted.join(', ')}` }, 400)
    const added = s.addMergedPull(repo.fullName, {
      number: body.number as number, title: text('title'), body: text('body'), head: text('head'), base: repo.defaultBranch, author: text('author') || ctx.author, createdAt: text('createdAt') || text('mergedAt'), mergedAt: text('mergedAt'),
      headSha: text('headSha'), baseSha: text('baseSha'), mergeSha: text('mergeSha'),
    })
    return json({ number: added.number }, 201)
  }
  const p = /^[1-9]\d*$/.test(seg[4] ?? '') ? s.pull(repo.fullName, Number(seg[4])) : undefined
  if (!p) return json({ message: `${repo.fullName} has no pull request ${seg[4]}` }, 404)
  const what = seg[5]
  if (seg.length !== 6) return json({ message: 'unknown _dev/pulls route' }, 404)
  if (what === 'edit') {
    s.updatePull(p, { ...(typeof body.title === 'string' ? { title: body.title } : {}), ...(typeof body.body === 'string' ? { body: body.body } : {}) })
    return send(ctx, 'pull_request', pullRequestPayload(s, p, 'edited', b, ctx.author), p.number)
  }
  if (what === 'ready') {
    p.draft = false
    p.updatedAt = s.iso()
    return send(ctx, 'pull_request', pullRequestPayload(s, p, 'ready_for_review', b, ctx.author), p.number)
  }
  if (what === 'draft') {
    p.draft = true
    p.updatedAt = s.iso()
    return send(ctx, 'pull_request', pullRequestPayload(s, p, 'converted_to_draft', b, ctx.author), p.number)
  }
  const beside = await devReviewsRoute(ctx, p, what!, body, b, installationOf(s, p.repo))
  if (beside) return beside instanceof Response ? beside : send(ctx, beside.event, beside.payload, p.number)
  if (what === 'labels') {
    const before = p.labels
    p.labels = labelsOf(body.labels)
    p.updatedAt = s.iso()
    return send(ctx, 'pull_request', pullRequestPayload(s, p, before.some((l) => !p.labels.includes(l)) ? 'unlabeled' : 'labeled', b, ctx.author), p.number)
  }
  if (what === 'checks') {
    const conclusion = body.conclusion
    if (conclusion !== 'pending' && conclusion !== 'success' && conclusion !== 'failure') return json({ message: "conclusion must be 'pending', 'success' or 'failure'" }, 400)
    const head = s.headSha(p)
    if (!head) return json({ message: `${repo.fullName}#${p.number} has no head commit` }, 409)
    const run = s.checkRuns.find((c) => c.repo === repo.fullName && c.headSha === head && c.name === DEV_CHECK_NAME)
    if (conclusion === 'pending') {
      if (run) {
        // running again: GitHub reruns a check with no conclusion until it completes
        run.status = 'in_progress'
        run.conclusion = null
        run.completedAt = null
      } else s.createCheckRun(repo.fullName, { name: DEV_CHECK_NAME, head_sha: head, status: 'in_progress' })
    } else {
      const output = typeof body.title === 'string' && typeof body.summary === 'string' ? { output: { title: body.title, summary: body.summary } } : {}
      if (run) s.updateCheckRun(run, { conclusion, ...output })
      else s.createCheckRun(repo.fullName, { name: DEV_CHECK_NAME, head_sha: head, conclusion, ...output })
    }
    p.updatedAt = s.iso()
    const action = conclusion === 'pending' ? 'requested' : 'completed'
    return send(ctx, 'check_suite', checkSuitePayload(s, p, action, conclusion === 'pending' ? null : conclusion, b, ctx.author), p.number)
  }
  if (what === 'reviews') {
    const state = body.state
    if (state !== 'APPROVED' && state !== 'CHANGES_REQUESTED' && state !== 'COMMENTED') return json({ message: "state must be 'APPROVED', 'CHANGES_REQUESTED' or 'COMMENTED'" }, 400)
    const author = typeof body.login === 'string' && body.login ? body.login : ctx.author
    p.asked = p.asked?.filter((who) => who.toLowerCase() !== author.toLowerCase())
    const review = { id: s.id(), author, state, body: typeof body.body === 'string' ? body.body : '', submittedAt: s.iso() } as const
    p.reviews.push({ ...review })
    p.updatedAt = s.iso()
    return send(ctx, 'pull_request_review', reviewPayload(s, p, review, b), p.number)
  }
  if (what === 'ask') {
    if (!Array.isArray(body.reviewers) || !body.reviewers.every((r) => typeof r === 'string' && /^(?:team\/)?[\w.-]+(?:\[bot\])?$/.test(r))) return json({ message: 'reviewers must be logins, or team/<slug>' }, 400)
    p.asked = body.reviewers as string[]
    p.updatedAt = s.iso()
    return send(ctx, 'pull_request', pullRequestPayload(s, p, 'review_requested', b, ctx.author), p.number)
  }
  if (what === 'close') {
    if (p.state !== 'open') return json({ message: `${repo.fullName}#${p.number} is not open` }, 422)
    s.updatePull(p, { state: 'closed' })
    return send(ctx, 'pull_request', pullRequestPayload(s, p, 'closed', b, ctx.author), p.number)
  }
  if (what === 'reopen') {
    if (p.state !== 'closed' || p.merged) return json({ message: `${repo.fullName}#${p.number} cannot be opened again` }, 422)
    s.updatePull(p, { state: 'open' })
    return send(ctx, 'pull_request', pullRequestPayload(s, p, 'reopened', b, ctx.author), p.number)
  }
  if (what === 'revert') {
    if (!p.merged) return json({ message: `${repo.fullName}#${p.number} is not merged` }, 422)
    const head = `revert-${p.number}-${p.head}`
    ensureHeadBranch(s, repo.fullName, head, p.base, ctx.author)
    const back = s.createPull(repo.fullName, { title: `Revert "${p.title}"`, body: `Reverts ${repo.fullName}#${p.number}`, head, base: p.base, draft: body.draft === true, author: ctx.author })
    return send(ctx, 'pull_request', pullRequestPayload(s, back, 'opened', b, ctx.author), back.number)
  }
  if (what === 'push') {
    if (p.state !== 'open') return json({ message: `${repo.fullName}#${p.number} is not open` }, 422)
    const files = body.files === undefined ? {} : body.files
    if (!validFiles(files)) return json({ message: FILES_WANTED }, 400)
    const message = typeof body.message === 'string' && body.message.trim() ? body.message : `Push to ${p.head}`
    const by = typeof body.login === 'string' && body.login ? body.login : ctx.author
    commitOnBranch(s, repo.fullName, p.head, files as Record<string, string | null>, message, by, body.force === true ? p.base : undefined)
    s.syncPullRef(p)
    p.updatedAt = s.iso()
    return send(ctx, 'pull_request', pullRequestPayload(s, p, 'synchronize', b, ctx.author), p.number)
  }
  if (what === 'synchronize') {
    if (p.state !== 'open') return json({ message: `${repo.fullName}#${p.number} is not open` }, 422)
    s.syncPullRef(p)
    p.updatedAt = s.iso()
    return send(ctx, 'pull_request', pullRequestPayload(s, p, 'synchronize', b, ctx.author), p.number)
  }
  if (what === 'rerequest') {
    const name = typeof body.name === 'string' && body.name ? body.name : DRIFT_CHECK_NAME
    const head = s.headSha(p)
    const run = [...s.checkRuns].reverse().find((c) => c.repo === repo.fullName && c.headSha === head && c.name === name)
    if (!run) return json({ message: `${repo.fullName}#${p.number} has no check run ${name} on its head` }, 404)
    return send(ctx, 'check_run', checkRunPayload(s, p, run, 'rerequested', b, ctx.author), p.number)
  }
  if (what === 'comment') {
    const text = typeof body.body === 'string' ? body.body : ''
    if (!text) return json({ message: 'body is needed' }, 400)
    const login = typeof body.login === 'string' && body.login ? body.login : ctx.author
    const c = { id: s.id(), author: login, body: text, createdAt: s.iso() }
    p.comments.push(c)
    const repoRow = s.repo(p.repo)!
    const installation = installationOf(s, p.repo)
    const user = login.endsWith('[bot]') ? { login, id: 0, type: 'Bot' } : authorJson(s, login, b)
    const issue = {
      number: p.number,
      title: p.title,
      state: p.state === 'open' ? 'open' : 'closed',
      html_url: `${b.web}/${p.repo}/${body.onIssue === true ? 'issues' : 'pull'}/${p.number}`,
      ...(body.onIssue === true ? {} : { pull_request: { url: `${b.api}/repos/${p.repo}/pulls/${p.number}`, html_url: `${b.web}/${p.repo}/pull/${p.number}` } }),
    }
    const payload = { action: 'created', issue, comment: { ...issueCommentJson(s, p, c, b), user }, repository: repoJson(s, repoRow, b), sender: user, ...(installation ? { installation } : {}) }
    return send(ctx, 'issue_comment', payload, p.number)
  }
  if (what === 'needs') {
    p.needs = typeof body.approvals === 'number' ? body.approvals : 0
    return json({ needs: p.needs })
  }
  if (what === 'queue' && body.merge !== true) {
    s.dequeue(p, typeof body.out === 'string' ? body.out : 'failed_checks')
    return send(ctx, 'pull_request', { ...pullRequestPayload(s, p, 'dequeued', b, ctx.author), reason: String(body.out ?? 'failed_checks').toUpperCase() }, p.number)
  }
  if (what === 'queue' && !p.queuedAt) return json({ message: 'Pull request is not in the queue' }, 422)
  if (what === 'merge' || what === 'queue') {
    const method = body.method === 'squash' || body.method === 'rebase' ? body.method : 'merge'
    // two branches that merge can still have a commit in between that conflicts
    if (method === 'rebase' && !mergedCommit(s, repo.fullName, { ...p, headSha: s.headSha(p)! }, method)) return json({ message: "This branch can't be rebased" }, 405)
    s.mergePull(p, {})
    // SPC-13 step 11: the base branch holds the merged files
    const merge = mergeIntoBase(s, repo.fullName, { ...p, headSha: p.frozenHeadSha! }, method)
    if (merge) p.mergeCommitSha = merge
    return send(ctx, 'pull_request', pullRequestPayload(s, p, 'closed', b, ctx.author), p.number)
  }
  return json({ message: 'unknown _dev/pulls route' }, 404)
}

/** An issue comment as GitHub's REST API answers it. */
function issueCommentJson(s: FakeState, p: Pull, c: { id: number; author: string; body: string; createdAt: string; updatedAt?: string; reactions?: Reaction[] }, b: Bases) {
  const url = `${b.api}/repos/${p.repo}/issues/comments/${c.id}`
  return {
    id: c.id, node_id: `IC_fake${c.id}`, url, reactions: rollup(url, c.reactions), html_url: `${b.web}/${p.repo}/pull/${p.number}#issuecomment-${c.id}`,
    issue_url: `${b.api}/repos/${p.repo}/issues/${p.number}`, body: c.body, user: authorJson(s, c.author, b), created_at: c.createdAt, updated_at: c.updatedAt ?? c.createdAt,
    author_association: 'NONE',
  }
}

/**
 * GitHub's issue comment routes for the fake's pull requests (a pull request is an issue): list and create
 * `…/issues/:number/comments`, read and edit `…/issues/comments/:id`, and react to it. Null when the path is not one of them.
 */
export async function issueCommentsRoute(s: FakeState, actor: Actor, req: Request, fullName: string, rest: string[], b: Bases, url: URL): Promise<Response | null> {
  if (rest[0] !== 'issues') return null
  // GitHub takes Issues or Pull requests write for a pull request's comments (SAG-06's `drift_check` token has issues write)
  const canWrite = () => s.canWrite(actor, fullName, 'pull_requests') || s.canWrite(actor, fullName, 'issues')
  const forbidden = () => json({ message: 'Resource not accessible by integration', documentation_url: 'https://docs.github.com/rest' }, 403)
  if (rest.length === 3 && rest[2] === 'comments' && /^[1-9]\d*$/.test(rest[1]!)) {
    const p = s.pull(fullName, Number(rest[1]))
    if (!p) return json({ message: 'Not Found', documentation_url: 'https://docs.github.com/rest' }, 404)
    if (req.method === 'GET') {
      const perPage = Math.min(100, Math.max(1, Number(url.searchParams.get('per_page') ?? 30)))
      const page = Math.max(1, Number(url.searchParams.get('page') ?? 1))
      const since = Date.parse(url.searchParams.get('since') ?? '')
      const listed = p.comments.filter((c) => Number.isNaN(since) || Date.parse((c as { updatedAt?: string }).updatedAt ?? c.createdAt) >= since)
      return json(listed.slice((page - 1) * perPage, page * perPage).map((c) => issueCommentJson(s, p, c, b)))
    }
    if (req.method === 'POST') {
      if (!canWrite()) return forbidden()
      const body = (await req.json().catch(() => ({}))) as { body?: unknown }
      if (typeof body.body !== 'string' || !body.body) return json({ message: 'Validation Failed', errors: [{ resource: 'IssueComment', field: 'body', code: 'missing_field' }] }, 422)
      const c = { id: s.id(), author: s.actorLogin(actor), body: body.body, createdAt: s.iso() }
      p.comments.push(c)
      return json(issueCommentJson(s, p, c, b), 201)
    }
    return null
  }
  const id = rest[1] === 'comments' && /^[1-9]\d*$/.test(rest[2] ?? '') ? Number(rest[2]) : null
  if (id !== null && ((rest.length === 3 && (req.method === 'GET' || req.method === 'PATCH')) || (rest.length === 4 && rest[3] === 'reactions' && req.method === 'POST'))) {
    const p = s.pullsOf(fullName).find((x) => x.comments.some((c) => c.id === id))
    const c = p?.comments.find((x) => x.id === id)
    if (!p || !c) return json({ message: 'Not Found', documentation_url: 'https://docs.github.com/rest' }, 404)
    if (req.method === 'GET') return json(issueCommentJson(s, p, c, b))
    if (!canWrite()) return forbidden()
    if (req.method === 'POST') return reactionRoute(s, actor, req, c, b, 'create-reaction-for-an-issue-comment')
    const body = (await req.json().catch(() => ({}))) as { body?: unknown }
    if (typeof body.body !== 'string' || !body.body) return json({ message: 'Validation Failed', errors: [{ resource: 'IssueComment', field: 'body', code: 'missing_field' }] }, 422)
    c.body = body.body
    ;(c as { updatedAt?: string }).updatedAt = s.iso()
    return json(issueCommentJson(s, p, c, b))
  }
  return null
}
