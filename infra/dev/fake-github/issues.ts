/**
 * What was written about a change (DBR-3.2, "Why?" beside a rule): the pull requests of a commit, and issues.
 *
 * - `GET /repos/:owner/:repo/commits/:sha/pulls` (pull requests read): those whose branch has the commit and their base
 *   did not, or that were merged as it. An unknown commit is a 422.
 * - `GET /repos/:owner/:repo/issues/:number` (issues or pull requests read): an issue; a pull request is one too. The
 *   comments of an issue are none here.
 * - `GET /repos/:owner/:repo/issues` (issues read): the open issues, newest first (`since`, `per_page`), for **New issues
 *   start threads**.
 * - `POST /_dev/issues/:owner/:repo` `{ title, body?, login?, labels? }` (no auth) → `{ number, html_url }`: a new issue, with the
 *   next number, which it shares with pull requests. No webhook is sent.
 */
import { isAncestor } from './repos.ts'
import { authorJson, listedPullJson, pullJson, type Bases } from './rest.ts'
import type { Actor, FakeState, Issue, Pull } from './state.ts'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })
const notFound = () => json({ message: 'Not Found', documentation_url: 'https://docs.github.com/rest' }, 404)
const forbidden = () => json({ message: 'Resource not accessible by integration', documentation_url: 'https://docs.github.com/rest' }, 403)

/** An installation token reads what it was asked for; a person's token everything of a repository they can open. */
const reads = (actor: Actor, ...permissions: string[]) => actor.kind === 'user' || permissions.some((p) => actor.token.permissions[p] !== undefined)

function broughtIn(s: FakeState, p: Pull, sha: string): boolean {
  if (p.merged && p.mergeCommitSha === sha) return true
  const [head, base] = [s.headSha(p), s.baseSha(p)]
  if (!head || !base) return false
  const dir = s.gitDir(p.repo)
  return isAncestor(dir, sha, head) && !isAncestor(dir, sha, base)
}

export function issueJson(s: FakeState, i: Issue, b: Bases) {
  return {
    id: i.id, node_id: `I_fake${i.id}`, number: i.number, url: `${b.api}/repos/${i.repo}/issues/${i.number}`, html_url: `${b.web}/${i.repo}/issues/${i.number}`,
    title: i.title, body: i.body, state: 'open', user: authorJson(s, i.author, b), labels: (i.labels ?? []).map((name) => ({ name })), comments: 0, created_at: i.createdAt, updated_at: i.createdAt, closed_at: null,
  }
}

/** The reads above; null when the path is not one of them. */
export function changeTextsRoute(s: FakeState, actor: Actor, req: Request, fullName: string, rest: string[], b: Bases): Response | null {
  if (req.method !== 'GET') return null
  if (rest[0] === 'commits' && rest[2] === 'pulls' && rest.length === 3) {
    if (!reads(actor, 'pull_requests')) return forbidden()
    const sha = s.sha(fullName, rest[1]!)
    if (!sha) return json({ message: `No commit found for SHA: ${rest[1]}`, documentation_url: 'https://docs.github.com/rest' }, 422)
    return json(s.pullsOf(fullName).filter((p) => broughtIn(s, p, sha)).map((p) => listedPullJson(s, p, b)))
  }
  if (rest[0] === 'issues' && rest.length === 1) {
    if (!reads(actor, 'issues')) return forbidden()
    const query = new URL(req.url).searchParams
    const since = Date.parse(query.get('since') ?? '') || 0
    const own = s.issues.filter((i) => i.repo.toLowerCase() === fullName.toLowerCase() && Date.parse(i.createdAt) >= since)
    return json(own.sort((x, y) => y.number - x.number).slice(0, Number(query.get('per_page') ?? 30)).map((i) => issueJson(s, i, b)))
  }
  if (rest[0] !== 'issues' || !/^[1-9]\d*$/.test(rest[1] ?? '')) return null
  const issue = s.issues.find((i) => i.repo.toLowerCase() === fullName.toLowerCase() && i.number === Number(rest[1]))
  if (rest.length === 2) {
    if (!reads(actor, 'issues', 'pull_requests')) return forbidden()
    if (issue) return json(issueJson(s, issue, b))
    const p = s.pull(fullName, Number(rest[1]))
    if (!p) return notFound()
    // a pull request as an issue: nothing of its branches, its merge and who was asked
    const { url: _url, head: _head, base: _base, merged: _merged, merged_at: _mergedAt, mergeable: _mergeable, mergeable_state: _state, merge_commit_sha: _commit, requested_reviewers: _people, requested_teams: _teams, review_comments: _comments, auto_merge: _auto, ...asIssue } = pullJson(s, p, b)
    return json({ ...asIssue, url: `${b.api}/repos/${p.repo}/issues/${p.number}`, pull_request: { url: `${b.api}/repos/${p.repo}/pulls/${p.number}`, html_url: `${b.web}/${p.repo}/pull/${p.number}`, merged_at: p.mergedAt } })
  }
  return issue && rest.length === 3 && rest[2] === 'comments' ? json([]) : null
}

/** `POST /_dev/issues/:owner/:repo`; null when the path is another. */
export async function devIssuesRoute(s: FakeState, author: string, req: Request, seg: string[], b: Bases): Promise<Response | null> {
  if (seg[0] !== '_dev' || seg[1] !== 'issues' || seg.length !== 4) return null
  if (req.method !== 'POST') return json({ message: 'Use POST.' }, 405)
  const repo = s.repo(`${seg[2]}/${seg[3]}`)
  if (!repo) return json({ message: `unknown repository ${seg[2]}/${seg[3]}` }, 404)
  const body = (await req.json().catch(() => ({}))) as { title?: unknown; body?: unknown; login?: unknown; labels?: unknown }
  if (typeof body.title !== 'string' || !body.title.trim()) return json({ message: 'title is needed' }, 400)
  const issue = s.createIssue(repo.fullName, { title: body.title, body: typeof body.body === 'string' ? body.body : '', author: typeof body.login === 'string' && body.login ? body.login : author, ...(Array.isArray(body.labels) ? { labels: body.labels.filter((l): l is string => typeof l === 'string') } : {}) })
  return json({ number: issue.number, html_url: issueJson(s, issue, b).html_url })
}
