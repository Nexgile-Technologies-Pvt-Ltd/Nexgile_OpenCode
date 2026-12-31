/**
 * AUT-3: what happens in a repository of the made-up Git hosts besides its pull requests, for the starts of tasks (`cowork/repository-news`): pipelines that
 * end, releases, deployments, issues and the labels that people put on them. Kept once, and shown by each host in its own words, with the questions
 * that the host takes and no others:
 *
 * - GitLab: `/events?action=commented`, `/pipelines(/:id)`, `/releases`, `/deployments`, `/issues`, `/issues/:iid/resource_label_events` (https://docs.gitlab.com/api/)
 * - Azure DevOps: `build/builds`, `pipelines/environments(/{id}/environmentdeploymentrecords)` (https://learn.microsoft.com/en-us/rest/api/azure/devops/); its issues are the work
 *   items of `fake-azure-boards.ts`
 * - Bitbucket Cloud: `/deployments`, `/environments` (https://developer.atlassian.com/cloud/bitbucket/rest/). Its checks are the statuses of its commits.
 *
 * GitHub's stand in its own files (`fake-github-*.ts`). Read on 2026-12-31. Nothing of it was compared with a real one: the steps for that are in #2294.
 */
import { stateOfRun, type MadeUpJob } from './pipelines.ts'

export interface MadeUpPerson {
  id: string | number
  login: string
  name: string
}
export type MadeUpEnd = 'passed' | 'failed' | 'stopped' | 'running'

/** How a run of these jobs ended (`pipelines.ts`), in the four words of this file. */
export const endOfRun = (jobs: readonly MadeUpJob[]): MadeUpEnd => END_OF[stateOfRun(jobs)]
const END_OF = { failed: 'failed', passed: 'passed', skipped: 'passed', cancelled: 'stopped', running: 'running', waiting: 'running', manual: 'running' } as const

export interface MadeUpRun {
  id: number
  name: string
  result: MadeUpEnd
  branch: string
  sha: string
  by: MadeUpPerson
  /** When it ended, or its last step while it runs. */
  at: number
  fork?: boolean
  /** GitLab: why it ran. */
  source?: string
}
export interface MadeUpRelease {
  tag: string
  name: string
  text: string
  by: MadeUpPerson
  at: number
}
export interface MadeUpDeployment {
  id: number
  environment: string
  result: MadeUpEnd
  /** The pipeline that made it. */
  run: MadeUpRun
  at: number
}
export interface MadeUpIssue {
  iid: number
  title: string
  text: string
  by: MadeUpPerson
  labels: string[]
  confidential: boolean
  at: number
  changedAt: number
}
/** A comment below an issue. */
export interface MadeUpSaid {
  id: number
  issue: number
  text: string
  by: MadeUpPerson
  at: number
}
interface Labelled {
  id: number
  issue: number
  label: string
  action: 'add' | 'remove'
  by: MadeUpPerson
  at: number
}

export class RepositoryNews {
  readonly runs: MadeUpRun[] = []
  readonly releases: MadeUpRelease[] = []
  readonly deployments: MadeUpDeployment[] = []
  readonly issues: MadeUpIssue[] = []
  readonly labelled: Labelled[] = []
  readonly said: MadeUpSaid[] = []
  private ids: number
  constructor(
    private readonly now: () => number,
    /** No two repositories of a host have the same numbers. */
    first: number,
  ) {
    this.ids = first
  }
  run(o: Pick<MadeUpRun, 'branch' | 'sha' | 'by'> & Partial<MadeUpRun>): MadeUpRun {
    const run = { id: ++this.ids, name: 'Tests', result: 'passed' as const, at: this.now(), ...o }
    this.runs.push(run)
    return run
  }
  release(o: Pick<MadeUpRelease, 'tag' | 'by'> & Partial<MadeUpRelease>): MadeUpRelease {
    const release = { name: o.tag, text: '', at: this.now(), ...o }
    this.releases.push(release)
    return release
  }
  deploy(o: Pick<MadeUpDeployment, 'environment' | 'run'> & Partial<MadeUpDeployment>): MadeUpDeployment {
    const deployment = { id: ++this.ids, result: 'passed' as const, at: this.now(), ...o }
    this.deployments.push(deployment)
    return deployment
  }
  issue(o: Pick<MadeUpIssue, 'title' | 'by'> & Partial<MadeUpIssue>): MadeUpIssue {
    const issue = { iid: this.issues.length + 1, text: '', labels: [], confidential: false, at: this.now(), changedAt: this.now(), ...o }
    this.issues.push(issue)
    return issue
  }
  say(issue: number, text: string, by: MadeUpPerson, at = this.now()): number {
    const id = ++this.ids
    this.said.push({ id, issue, text, by, at })
    return id
  }
  label(iid: number, label: string, by: MadeUpPerson, action: 'add' | 'remove' = 'add'): void {
    const issue = this.issues.find((i) => i.iid === iid)
    if (!issue) throw new Error(`no issue ${iid}`)
    issue.labels = action === 'add' ? [...issue.labels, label] : issue.labels.filter((l) => l !== label)
    issue.changedAt = this.now()
    this.labelled.push({ id: ++this.ids, issue: iid, label, action, by, at: this.now() })
  }
}

const iso = (at: number): string => new Date(at).toISOString()
const newestFirst = <T extends { at: number }>(all: readonly T[]): T[] => [...all].sort((a, b) => b.at - a.at)

// ── GitLab ───────────────────────────────────────────────────────────

const GITLAB_STATUS: Readonly<Record<MadeUpEnd, string>> = { passed: 'success', failed: 'failed', stopped: 'canceled', running: 'running' }
const gitlabUser = (p: MadeUpPerson) => ({ id: Number(p.id), username: p.login, name: p.name, state: 'active', avatar_url: null, web_url: `https://gitlab.test/${p.login}` })

/** One that was said below a merge request or an issue, as `events` tells of it. */
export interface GitLabSaid {
  note: Record<string, unknown> & { created_at: string }
  title: string
}

/**
 * `path`: what follows the project. An array is a list that the server cuts into pages; null: there is no such thing; undefined: another part knows it.
 * The list of pipelines has no `finished_at` and no person: only one pipeline alone has.
 */
export function gitlabNewsAnswer(news: RepositoryNews, projectId: number, web: string, path: string, query: URLSearchParams, said: readonly GitLabSaid[]): object | object[] | null | undefined {
  const since = Date.parse(query.get('updated_after') ?? '') || 0
  const [, area, id, sub] = path.split('/')
  const pipeline = (r: MadeUpRun, isWhole: boolean) => ({
    id: r.id, iid: r.id % 1000, project_id: projectId, status: GITLAB_STATUS[r.result], source: r.source ?? 'push', ref: r.branch, sha: r.sha, name: r.name, web_url: `${web}/-/pipelines/${r.id}`, created_at: iso(r.at - 60_000), updated_at: iso(r.at),
    ...(isWhole ? { before_sha: '0'.repeat(40), tag: false, yaml_errors: null, user: gitlabUser(r.by), started_at: iso(r.at - 50_000), finished_at: r.result === 'running' ? null : iso(r.at), committed_at: null, duration: 50, coverage: null } : {}),
  })
  if (area === 'pipelines' && !sub) {
    if (id) {
      const run = news.runs.find((r) => String(r.id) === id)
      return run ? pipeline(run, true) : undefined
    }
    const scope = query.get('scope')
    return newestFirst(news.runs).filter((r) => r.at >= since && (scope !== 'finished' || r.result !== 'running')).map((r) => pipeline(r, false))
  }
  if (area === 'releases' && !id) {
    return newestFirst(news.releases).map((r) => ({
      tag_name: r.tag, description: r.text, name: r.name, created_at: iso(r.at), released_at: iso(r.at), upcoming_release: false, author: gitlabUser(r.by), _links: { self: `${web}/-/releases/${encodeURIComponent(r.tag)}` },
    }))
  }
  if (area === 'deployments' && !id) {
    return newestFirst(news.deployments).filter((d) => d.at >= since).map((d) => ({
      id: d.id, iid: d.id % 1000, ref: d.run.branch, sha: d.run.sha, status: GITLAB_STATUS[d.result], created_at: iso(d.at - 30_000), updated_at: iso(d.at), user: gitlabUser(d.run.by), environment: { id: 9, name: d.environment, external_url: null },
      deployable: { id: d.id * 10, name: 'deploy', ref: d.run.branch, stage: 'deploy', status: GITLAB_STATUS[d.result], pipeline: pipeline(d.run, false) },
    }))
  }
  if (area === 'issues' && !id) {
    return [...news.issues].sort((a, b) => b.changedAt - a.changedAt).filter((i) => i.changedAt >= since).map((i) => ({
      id: 5_000 + i.iid, iid: i.iid, project_id: projectId, title: i.title, description: i.text, state: 'opened', created_at: iso(i.at), updated_at: iso(i.changedAt), labels: i.labels, author: gitlabUser(i.by), confidential: i.confidential, issue_type: 'issue',
      web_url: `${web}/-/issues/${i.iid}`,
    }))
  }
  if (area === 'issues' && sub === 'resource_label_events') {
    if (!news.issues.some((i) => String(i.iid) === id)) return null
    return news.labelled.filter((l) => String(l.issue) === id).map((l) => ({
      id: l.id, user: gitlabUser(l.by), created_at: iso(l.at), resource_type: 'Issue', resource_id: 5_000 + l.issue, label: { id: 73, name: l.label, color: '#34495E', description: '' }, action: l.action,
    }))
  }
  if (area === 'events' && !id) {
    if (query.get('action') !== 'commented') return []
    // "after": its own day is left out
    const after = query.get('after')
    const from = after ? Date.parse(`${after}T00:00:00Z`) + 86_400_000 : 0
    const below = news.said.map((s): GitLabSaid => ({
      title: news.issues.find((i) => i.iid === s.issue)?.title ?? '',
      note: { id: s.id, body: s.text, author: gitlabUser(s.by), created_at: iso(s.at), system: false, internal: false, noteable_type: 'Issue', noteable_id: 5_000 + s.issue, noteable_iid: s.issue },
    }))
    return [...said, ...below].filter((s) => Date.parse(s.note.created_at) >= from).sort((a, b) => Date.parse(b.note.created_at) - Date.parse(a.note.created_at)).map(({ note, title }) => ({
      id: Number(note.id) + 70_000, project_id: projectId, action_name: 'commented on', target_id: note.id, target_iid: note.id, target_type: 'Note', author_id: (note.author as { id: number }).id, target_title: title, created_at: note.created_at, note,
      author: note.author, author_username: (note.author as { username: string }).username, imported: false, imported_from: 'none',
    }))
  }
  return undefined
}

// ── Azure DevOps ─────────────────────────────────────────────────────

const AZURE_RESULT: Readonly<Record<MadeUpEnd, string | null>> = { passed: 'succeeded', failed: 'failed', stopped: 'canceled', running: null }
const azureIdentity = (p: MadeUpPerson) => ({ displayName: p.name, id: String(p.id), uniqueName: p.login, descriptor: `aad.${Buffer.from(String(p.id)).toString('base64url')}` })

export function azureBuildJson(run: MadeUpRun, repositoryId: string, web: string): Record<string, unknown> {
  return {
    id: run.id, buildNumber: `20261231.${run.id}`, status: run.result === 'running' ? 'inProgress' : 'completed', ...(run.result === 'running' ? {} : { result: AZURE_RESULT[run.result], finishTime: iso(run.at) }), queueTime: iso(run.at - 60_000),
    startTime: iso(run.at - 50_000), definition: { id: 12, name: run.name, type: 'build' }, sourceBranch: `refs/heads/${run.branch}`, sourceVersion: run.sha, reason: 'individualCI', requestedFor: azureIdentity(run.by),
    requestedBy: { displayName: 'Microsoft.VisualStudio.Services.TFS', id: '00000002-0000-8888-8000-000000000000' }, triggerInfo: run.fork ? { 'pr.isFork': 'True' } : {}, repository: { id: repositoryId, type: 'TfsGit' },
    _links: { web: { href: `${web}/_build/results?buildId=${run.id}` } },
  }
}

/** The builds of a project, and its environments with what was deployed to them. `repositories`: those of the project. */
export function azureNewsAnswer(repositories: ReadonlyArray<{ id: string; news: RepositoryNews }>, web: string, parts: readonly string[], query: URLSearchParams): object[] | undefined {
  const [area, resource, id, sub] = parts
  const builds = repositories.flatMap((r) => r.news.runs.map((run) => ({ run, repositoryId: r.id })))
  if (area === 'build' && resource === 'builds' && !id && (query.has('minTime') || query.has('buildIds'))) {
    const [ids, repositoryId, since] = [query.get('buildIds')?.split(','), query.get('repositoryId'), Date.parse(query.get('minTime') ?? '') || 0]
    if (repositoryId && !query.get('repositoryType')) return undefined
    return builds
      .filter(({ run, repositoryId: at }) => (ids ? ids.includes(String(run.id)) : (!repositoryId || at === repositoryId) && run.at >= since && (query.get('statusFilter') !== 'completed' || run.result !== 'running')))
      .sort((a, b) => b.run.at - a.run.at).map(({ run, repositoryId: at }) => azureBuildJson(run, at, web))
  }
  if (area !== 'pipelines' || resource !== 'environments') return undefined
  const all = repositories.flatMap((r) => r.news.deployments)
  const names = [...new Set(all.map((d) => d.environment))]
  if (!id) return names.map((name, i) => ({ id: i + 1, name, description: '', createdOn: iso(0) }))
  if (sub !== 'environmentdeploymentrecords') return undefined
  return newestFirst(all.filter((d) => d.environment === names[Number(id) - 1])).map((d) => ({
    id: d.id, environmentId: Number(id), definition: { id: 12, name: d.run.name }, owner: { id: d.run.id, name: `20261231.${d.run.id}` }, planId: crypto.randomUUID(), planType: 'Build', requestIdentifier: '', stageName: 'Deploy', stageAttempt: 1, jobName: 'Deploy',
    jobAttempt: 1, queueTime: iso(d.at - 60_000), startTime: iso(d.at - 30_000), ...(d.result === 'running' ? {} : { finishTime: iso(d.at), result: AZURE_RESULT[d.result] }),
  }))
}

// ── Bitbucket Cloud ──────────────────────────────────────────────────

const BITBUCKET_STATUS: Readonly<Record<MadeUpEnd, string>> = { passed: 'SUCCESSFUL', failed: 'FAILED', stopped: 'STOPPED', running: 'IN_PROGRESS' }
const uuidOf = (n: number, kind: string): string => `{${kind}${String(n).padStart(6, '0')}-0000-4000-8000-000000000000}`

/** The deployments name their environment by its number alone. */
export function bitbucketNewsAnswer(news: RepositoryNews, web: string, area: string, who: (p: MadeUpPerson) => object): object[] | undefined {
  const names = [...new Set(news.deployments.map((d) => d.environment))]
  if (area === 'environments') return names.map((name, i) => ({ type: 'deployment_environment', uuid: uuidOf(i + 1, 'e0'), name, environment_type: { type: 'deployment_environment_type', name: 'Production', rank: 2 } }))
  if (area !== 'deployments') return undefined
  return newestFirst(news.deployments).map((d) => ({
    type: 'deployment', uuid: uuidOf(d.id, 'd0'), environment: { type: 'deployment_environment', uuid: uuidOf(names.indexOf(d.environment) + 1, 'e0') },
    release: { type: 'deployment_release', name: `#${d.run.id}`, url: `${web}/pipelines/results/${d.run.id}`, commit: { type: 'commit', hash: d.run.sha }, created_on: iso(d.run.at) },
    state: d.result === 'running'
      ? { type: 'deployment_state_in_progress', name: 'IN_PROGRESS', url: `${web}/pipelines/results/${d.run.id}`, deployer: who(d.run.by), started_on: iso(d.at) }
      : { type: 'deployment_state_completed', name: 'COMPLETED', url: `${web}/pipelines/results/${d.run.id}`, deployer: who(d.run.by), status: { type: 'deployment_state_completed_status', name: BITBUCKET_STATUS[d.result] }, started_on: iso(d.at - 30_000), completion_date: iso(d.at) },
  }))
}
