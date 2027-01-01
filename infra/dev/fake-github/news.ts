/**
 * What happens in a repository besides its pull requests, for the starts of tasks (AUT-3): workflow runs, releases, deployments, labels of issues, and the
 * comments of all pull requests and issues in one list. https://docs.github.com/en/rest (actions/workflow-runs, releases, deployments, issues/events,
 * issues/comments, pulls/comments, commits/statuses) and https://docs.github.com/en/webhooks/webhook-events-and-payloads, read on 2026-12-31. It was not compared with
 * a real one: the steps for that are in #2294.
 *
 * `POST /_dev/news/:owner/:repo/<what>` (no auth) makes one, and sends the webhook that GitHub sends:
 *
 * | What         | Body                                                                      | Webhook                          |
 * |--------------|---------------------------------------------------------------------------|----------------------------------|
 * | `run`        | `{ name?, conclusion?, branch?, login?, fork?, id? }`; `id`: that run again | `workflow_run` `completed`      |
 * | `release`    | `{ tag, name?, body?, login? }`                                           | `release` `published`            |
 * | `deployment` | `{ environment, state?, branch?, login? }`                                | `deployment_status` `created`    |
 * | `issue`      | `{ title, body?, labels?, login? }`                                       | `issues` `opened`                |
 * | `label`      | `{ number, label, login? }`, an issue                                     | `issues` `labeled`               |
 * | `comment`    | `{ number, body, login? }`, below an issue                                | `issue_comment` `created`        |
 *
 * `silent: true` sends nothing, as an App that is not told of it.
 */
import type { DevPullsContext } from './dev-pulls.ts'
import { issueJson } from './issues.ts'
import { authorJson, repoJson, statusJson, type Bases } from './rest.ts'
import { reviewCommentJson } from './reviews.ts'
import type { Actor, FakeState } from './state.ts'

interface Made {
  id: number
  repo: string
  at: string
  login: string
}
interface Run extends Made {
  name: string
  conclusion: string | null
  branch: string
  sha: string
  attempt: number
  fork: boolean
}
interface Release extends Made {
  tag: string
  name: string
  body: string
}
interface Deployment extends Made {
  environment: string
  branch: string
  sha: string
  statuses: Array<{ id: number; state: string; at: string }>
}
interface Labelled extends Made {
  number: number
  label: string
}
interface Said extends Made {
  number: number
  body: string
}
export class GitHubNews {
  readonly runs: Run[] = []
  readonly releases: Release[] = []
  readonly deployments: Deployment[] = []
  readonly labelled: Labelled[] = []
  readonly said: Said[] = []
}
const newsBy = new WeakMap<FakeState, GitHubNews>()
export const newsOf = (s: FakeState): GitHubNews => newsBy.get(s) ?? newsBy.set(s, new GitHubNews()).get(s)!

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })
const forbidden = () => json({ message: 'Resource not accessible by integration', documentation_url: 'https://docs.github.com/rest' }, 403)
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()
const newestFirst = <T extends { at: string }>(all: readonly T[]): T[] => [...all].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))

function runJson(s: FakeState, r: Run, b: Bases) {
  const repository = repoJson(s, s.repo(r.repo)!, b)
  return {
    id: r.id, name: r.name, head_branch: r.branch, head_sha: r.sha, run_number: r.id % 1_000, run_attempt: r.attempt, event: 'push', display_title: `Work on ${r.branch}`, status: r.conclusion === null ? 'in_progress' : 'completed', conclusion: r.conclusion,
    workflow_id: 159, html_url: `${b.web}/${r.repo}/actions/runs/${r.id}`, created_at: r.at, updated_at: r.at, run_started_at: r.at, actor: authorJson(s, r.login, b), triggering_actor: authorJson(s, r.login, b), repository,
    head_repository: r.fork ? { ...repository, id: 990_001, full_name: `someone/${r.repo.split('/')[1]}`, fork: true } : repository,
  }
}
const releaseJson = (s: FakeState, r: Release, b: Bases) => ({
  id: r.id, tag_name: r.tag, target_commitish: 'main', name: r.name, body: r.body, draft: false, prerelease: false, created_at: r.at, published_at: r.at, html_url: `${b.web}/${r.repo}/releases/tag/${r.tag}`, author: authorJson(s, r.login, b), assets: [],
})
const deploymentJson = (s: FakeState, d: Deployment, b: Bases) => ({
  id: d.id, sha: d.sha, ref: d.branch, task: 'deploy', payload: {}, environment: d.environment, original_environment: d.environment, description: null, creator: authorJson(s, d.login, b), created_at: d.at, updated_at: d.at,
  statuses_url: `${b.api}/repos/${d.repo}/deployments/${d.id}/statuses`, repository_url: `${b.api}/repos/${d.repo}`,
})
const deploymentStatusJson = (s: FakeState, d: Deployment, status: Deployment['statuses'][number], b: Bases) => ({
  id: status.id, state: status.state, creator: authorJson(s, d.login, b), description: '', environment: d.environment, target_url: '', created_at: status.at, updated_at: status.at, environment_url: '', log_url: `${b.web}/${d.repo}/actions/runs/${d.id}`,
})
const saidJson = (s: FakeState, c: Said, b: Bases) => ({
  id: c.id, node_id: `IC_fake${c.id}`, url: `${b.api}/repos/${c.repo}/issues/comments/${c.id}`, html_url: `${b.web}/${c.repo}/issues/${c.number}#issuecomment-${c.id}`, body: c.body, user: authorJson(s, c.login, b), created_at: c.at, updated_at: c.at,
  issue_url: `${b.api}/repos/${c.repo}/issues/${c.number}`, author_association: 'NONE',
})

/** The reads of the lists above; null when the path is not one of them. An installation token needs the permission that GitHub names for each. */
export function newsRoute(s: FakeState, actor: Actor, req: Request, fullName: string, rest: string[], b: Bases, paged: (items: unknown[]) => Response): Response | null {
  if (req.method !== 'GET') return null
  const reads = (...permissions: string[]) => actor.kind === 'user' || permissions.some((p) => actor.token.permissions[p] !== undefined)
  const [news, query, path] = [newsOf(s), new URL(req.url).searchParams, rest.join('/')]
  const mine = <T extends Made>(all: readonly T[]): T[] => newestFirst(all.filter((x) => same(x.repo, fullName)))
  const since = Date.parse(query.get('since') ?? '') || 0
  if (path === 'actions/runs') {
    if (!reads('actions')) return forbidden()
    const runs = mine(news.runs).filter((r) => query.get('status') !== 'completed' || r.conclusion !== null)
    return json({ total_count: runs.length, workflow_runs: runs.slice(0, Number(query.get('per_page') ?? 30)).map((r) => runJson(s, r, b)) })
  }
  if (path === 'releases') return reads('contents') ? paged(mine(news.releases).map((r) => releaseJson(s, r, b))) : forbidden()
  if (path === 'deployments') return reads('deployments') ? paged(mine(news.deployments).map((d) => deploymentJson(s, d, b))) : forbidden()
  const deployment = /^deployments\/(\d+)\/statuses$/.exec(path)
  if (deployment) {
    const found = mine(news.deployments).find((d) => String(d.id) === deployment[1])
    if (!reads('deployments')) return forbidden()
    return found ? paged(newestFirst(found.statuses).map((x) => deploymentStatusJson(s, found, x, b))) : json({ message: 'Not Found' }, 404)
  }
  if (path === 'issues/events') {
    if (!reads('issues', 'pull_requests')) return forbidden()
    return paged(mine(news.labelled).flatMap((l) => {
      const issue = s.issues.find((i) => same(i.repo, fullName) && i.number === l.number)
      return issue ? [{ id: l.id, event: 'labeled', actor: authorJson(s, l.login, b), created_at: l.at, commit_id: null, label: { name: l.label, color: 'ededed' }, issue: issueJson(s, issue, b) }] : []
    }))
  }
  if (path === 'issues/comments') {
    if (!reads('issues', 'pull_requests')) return forbidden()
    const below = s.pullsOf(fullName).flatMap((p) => p.comments.map((c) => ({ at: c.createdAt, is: {
      id: c.id, html_url: `${b.web}/${p.repo}/pull/${p.number}#issuecomment-${c.id}`, issue_url: `${b.api}/repos/${p.repo}/issues/${p.number}`, body: c.body, user: authorJson(s, c.author, b), created_at: c.createdAt, updated_at: c.createdAt,
    } })))
    return paged(newestFirst([...below, ...mine(news.said).map((c) => ({ at: c.at, is: saidJson(s, c, b) }))]).filter((x) => Date.parse(x.at) >= since).map((x) => x.is))
  }
  if (path === 'pulls/comments') {
    if (!reads('pull_requests')) return forbidden()
    const beside = s.pullsOf(fullName).flatMap((p) => p.reviewComments.map((c) => ({ at: c.createdAt, is: reviewCommentJson(s, p, c, b) })))
    return paged(newestFirst(beside).filter((x) => Date.parse(x.at) >= since).map((x) => x.is))
  }
  const statuses = /^commits\/([0-9a-f]{40})\/statuses$/.exec(path)
  if (statuses) return reads('statuses') ? paged([...s.statusesFor(fullName, statuses[1]!)].reverse().map((x) => statusJson(x, b))) : forbidden()
  return null
}

/** `POST /_dev/news/:owner/:repo/:what`; null when the path is another. */
export async function devNewsRoute(ctx: DevPullsContext, installationOf: (s: FakeState, fullName: string) => object | undefined, req: Request, seg: string[], b: Bases): Promise<Response | null> {
  if (seg[0] !== '_dev' || seg[1] !== 'news' || seg.length !== 5) return null
  if (req.method !== 'POST') return json({ message: 'Use POST.' }, 405)
  const { state: s } = ctx
  const repo = s.repo(`${seg[2]}/${seg[3]}`)
  if (!repo) return json({ message: `unknown repository ${seg[2]}/${seg[3]}` }, 404)
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const text = (name: string, other = ''): string => (typeof body[name] === 'string' ? (body[name] as string) : other)
  const news = newsOf(s)
  const fullName = repo.fullName
  const made = { repo: fullName, at: s.iso(), login: text('login', ctx.author) }
  const branch = text('branch', repo.defaultBranch)
  const sha = s.sha(fullName, branch) ?? '0'.repeat(40)
  const sender = authorJson(s, made.login, b)
  const send = async (event: string, action: string, about: object, answer: object) => {
    if (body.silent === true) return json(answer)
    const { res, delivery } = await ctx.deliver(event, { action, ...about, repository: repoJson(s, repo, b), sender, installation: installationOf(s, fullName) })
    return json({ ...answer, delivery: delivery.id, status: res.status })
  }
  switch (seg[4]) {
    case 'run': {
      const again = news.runs.find((r) => r.id === body.id)
      const conclusion = text('conclusion', 'success')
      if (again) Object.assign(again, { conclusion, at: made.at, attempt: again.attempt + 1 })
      const run = again ?? { ...made, id: s.id(), name: text('name', 'Tests'), conclusion, branch, sha, attempt: 1, fork: body.fork === true }
      if (!again) news.runs.push(run)
      return send('workflow_run', 'completed', { workflow_run: runJson(s, run, b), workflow: { id: 159, name: run.name } }, { id: run.id })
    }
    case 'release': {
      const release = { ...made, id: s.id(), tag: text('tag', 'v1.0.0'), name: text('name', text('tag', 'v1.0.0')), body: text('body') }
      news.releases.push(release)
      return send('release', 'published', { release: releaseJson(s, release, b) }, { id: release.id })
    }
    case 'deployment': {
      const status = { id: s.id(), state: text('state', 'success'), at: made.at }
      const deployment = { ...made, id: s.id(), environment: text('environment', 'production'), branch, sha, statuses: [status] }
      news.deployments.push(deployment)
      return send('deployment_status', 'created', { deployment: deploymentJson(s, deployment, b), deployment_status: deploymentStatusJson(s, deployment, status, b) }, { id: deployment.id })
    }
    case 'issue': {
      const labels = Array.isArray(body.labels) ? body.labels.map(String) : []
      const issue = s.createIssue(fullName, { title: text('title', 'Something is wrong'), body: text('body'), author: made.login, ...(labels.length > 0 ? { labels } : {}) })
      return send('issues', 'opened', { issue: issueJson(s, issue, b) }, { number: issue.number })
    }
    case 'label': {
      const issue = s.issues.find((i) => same(i.repo, fullName) && i.number === body.number)
      if (!issue) return json({ message: `no issue ${String(body.number)}` }, 404)
      const label = text('label', 'bug')
      issue.labels = [...(issue.labels ?? []), label]
      const labelled = { ...made, id: s.id(), number: issue.number, label }
      news.labelled.push(labelled)
      return send('issues', 'labeled', { issue: issueJson(s, issue, b), label: { name: label } }, { id: labelled.id })
    }
    case 'comment': {
      const issue = s.issues.find((i) => same(i.repo, fullName) && i.number === body.number)
      if (!issue) return json({ message: `no issue ${String(body.number)}` }, 404)
      const said = { ...made, id: s.id(), number: issue.number, body: text('body') }
      news.said.push(said)
      return send('issue_comment', 'created', { issue: issueJson(s, issue, b), comment: saidJson(s, said, b) }, { id: said.id })
    }
    default:
      return json({ message: `unknown news ${seg[4]}` }, 404)
  }
}
