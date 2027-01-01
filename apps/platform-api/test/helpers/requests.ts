/**
 * What people and builds do to a pull request (SPC-12), said once for the fakes of GitLab, Azure DevOps, Bitbucket Cloud and Bitbucket Data
 * Center, so that one test runs on all four (`followed-request.test.ts`, `pr-sync-hosts.integration.ts`).
 */
import { randomUUID } from 'node:crypto'
import type { FakeAzureRepository } from '../fakes/fake-azure-devops.ts'
import type { FakeBitbucketRepository, FakeBuildStatus } from '../fakes/fake-bitbucket-cloud.ts'
import type { FakeServerBuild, FakeServerRepository } from '../fakes/fake-bitbucket-server.ts'
import type { FakeGitLab } from '../fakes/fake-gitlab.ts'

export interface OpenedRequest {
  branch: string
  title: string
  body?: string
  draft?: boolean
  /** PRQ-4: what its first commit writes (null removes a file) instead of one file with a name of its own. */
  files?: Record<string, string | null>
}

export interface RequestDriver {
  /** Opens one from a branch with a commit of its own; its number. */
  open(o: OpenedRequest): number
  edit(number: number, change: { title?: string; body?: string; draft?: boolean }): void
  /** The one build of its newest commit. */
  build(number: number, state: 'running' | 'passed' | 'failed'): void
  /** Somebody looked at it. */
  review(number: number, verdict: 'approved' | 'changes_requested', who?: string): void
  /** PRQ-4: this person is asked to look at it. */
  ask(number: number, who: string): void
  /** One more commit on its branch. */
  push(number: number, files: Record<string, string | null>, message: string): void
  /** Its target branch asks for an approval from now on. */
  needApproval(number: number): void
  merge(number: number): void
  close(number: number): void
}

/** The same driver of a host whose controls answer later. */
export type LaterDriver = { [K in keyof RequestDriver]: (...a: Parameters<RequestDriver[K]>) => ReturnType<RequestDriver[K]> | Promise<ReturnType<RequestDriver[K]>> }

const file = (branch: string) => ({ [`${branch.replace(/\W+/g, '-')}.md`]: `${branch}\n` })

export function gitlabRequests(fake: FakeGitLab, projectId: number): RequestDriver {
  const of = (number: number) => fake.mergeRequest(projectId, number)
  const touched = (number: number) => (of(number).updatedAt = new Date().toISOString())
  return {
    open(o) {
      fake.commitFiles(projectId, o.branch, o.files ?? file(o.branch), `Work on ${o.branch}`, 'main')
      return fake.openMergeRequest(projectId, { source: o.branch, title: o.title, description: o.body, draft: o.draft }).iid
    },
    edit(number, change) {
      const mr = of(number)
      Object.assign(mr, { title: change.title ?? mr.title, description: change.body ?? mr.description, draft: change.draft ?? mr.draft })
      touched(number)
    },
    build: (number, state) => fake.setPipeline(projectId, number, { running: 'running', passed: 'success', failed: 'failed' }[state]),
    review(number, verdict, who = 'a-reviewer') {
      if (verdict === 'approved') fake.approve(projectId, number, who)
      else fake.setMergeStatus(projectId, number, 'requested_changes')
      if (verdict === 'changes_requested' || of(number).reviewers.has(who)) of(number).reviewers.set(who, verdict === 'approved' ? 'approved' : 'requested_changes')
      touched(number)
    },
    ask: (number, who) => void of(number).reviewers.set(who, 'unreviewed'),
    push(number, files, message) {
      of(number).sha = fake.commitFiles(projectId, of(number).sourceBranch, files, message)
    },
    needApproval: (number) => fake.setApprovalsRequired(projectId, number, 1),
    merge(number) {
      of(number).state = 'merged'
      touched(number)
    },
    close(number) {
      of(number).state = 'closed'
      touched(number)
    },
  }
}

export function azureRequests(repository: FakeAzureRepository): RequestDriver {
  const of = (number: number) => repository.pullRequests.find((p) => p.id === number)!
  return {
    open(o) {
      repository.write(o.branch, o.files ?? file(o.branch))
      return repository.pullRequest({ source: o.branch, title: o.title, description: o.body, draft: o.draft }).id
    },
    edit(number, change) {
      const pr = of(number)
      Object.assign(pr, { title: change.title ?? pr.title, description: change.body ?? pr.description, draft: change.draft ?? pr.draft })
    },
    build(number, state) {
      const pr = of(number)
      pr.statuses.push({ id: pr.statuses.length + 1, state: { running: 'pending', passed: 'succeeded', failed: 'failed' }[state], description: null, genre: 'ci', name: 'build', targetUrl: null, iteration: null })
    },
    review(number, verdict, who = 'A Reviewer') {
      const vote = verdict === 'approved' ? 10 : -5
      const asked = of(number).votes.find((v) => v.name === who)
      if (asked) asked.vote = vote
      else of(number).votes.push({ name: who, email: `${randomUUID()}@example.test`, vote })
    },
    ask: (number, who) => void of(number).votes.push({ name: who, email: `${who.toLowerCase().replace(/\W+/g, '.')}@example.test`, vote: 0 }),
    push: (number, files, message) => void repository.write(of(number).source, files, { message }),
    needApproval: (number) => void repository.policies.push({ branch: of(number).target, type: 'fa4e907d-c16b-4a4c-9dfa-4906e5d171dd', status: 'queued', blocking: true, settings: { minimumApproverCount: 1 } }),
    merge(number) {
      repository.policies.length = 0
      if (!repository.complete(number)) throw new Error('the pull request conflicts')
    },
    close: (number) => void Object.assign(of(number), { status: 'abandoned', closedAt: Date.now() }),
  }
}

export function bitbucketCloudRequests(repository: FakeBitbucketRepository, person: (name: string) => FakeBitbucketRepository['pullRequests'][number]['author']): RequestDriver {
  const of = (number: number) => repository.pullRequests.find((p) => p.id === number)!
  return {
    open(o) {
      repository.write(o.branch, o.files ?? file(o.branch))
      return repository.pullRequest({ source: o.branch, title: o.title, description: o.body, draft: o.draft }).id
    },
    edit(number, change) {
      const pr = of(number)
      Object.assign(pr, { title: change.title ?? pr.title, description: change.body ?? pr.description, draft: change.draft ?? pr.draft })
    },
    build(number, state) {
      const kept = repository.statuses(repository.git.head(of(number).source)!) as FakeBuildStatus[]
      kept.splice(0, kept.length, { key: 'ci', state: { running: 'INPROGRESS', passed: 'SUCCESSFUL', failed: 'FAILED' }[state], name: 'Build', url: 'https://ci.example.test/1', description: '', refname: null, updates: 1 })
    },
    review: (number, verdict, who = 'A Reviewer') => void of(number).verdicts.set(of(number).reviewers.find((r) => r.displayName === who) ?? person(who), verdict),
    ask: (number, who) => void of(number).reviewers.push(person(who)),
    push: (number, files, message) => void repository.write(of(number).source, files, { message }),
    needApproval: () => void repository.mergeChecks.push({ kind: 'minimum_approvals', passed: false }),
    merge(number) {
      repository.mergeChecks.length = 0
      if (!repository.merge(number)) throw new Error('the pull request conflicts')
    },
    close: (number) => repository.decline(number),
  }
}

export function bitbucketServerRequests(repository: FakeServerRepository, person: (name: string) => FakeServerRepository['pullRequests'][number]['author']): RequestDriver {
  const of = (number: number) => repository.pullRequests.find((p) => p.id === number)!
  return {
    open(o) {
      repository.write(o.branch, o.files ?? file(o.branch))
      return repository.pullRequest({ source: o.branch, title: o.title, description: o.body, draft: o.draft }).id
    },
    edit(number, change) {
      const pr = of(number)
      Object.assign(pr, { title: change.title ?? pr.title, description: change.body ?? pr.description, draft: change.draft ?? pr.draft, updatedAt: Date.now() })
    },
    build(number, state) {
      const kept = repository.builds(repository.git.head(of(number).source)!) as FakeServerBuild[]
      kept.splice(0, kept.length, { key: 'ci', state: { running: 'INPROGRESS', passed: 'SUCCESSFUL', failed: 'FAILED' }[state], name: 'Build', url: 'https://ci.example.test/1', description: '', ref: null, updates: 1 })
    },
    review(number, verdict, who = 'reviewer') {
      const status = verdict === 'approved' ? 'APPROVED' : 'NEEDS_WORK'
      const asked = of(number).reviewers.find((r) => r.user.name === who)
      if (asked) asked.status = status
      else of(number).reviewers.push({ user: person(who), status })
      of(number).updatedAt = Date.now()
    },
    ask: (number, who) => void of(number).reviewers.push({ user: person(who), status: 'UNAPPROVED' }),
    push: (number, files, message) => void repository.write(of(number).source, files, { message }),
    needApproval: () => void repository.vetoes.push({ summaryMessage: 'Not enough approvals', detailedMessage: 'You need 1 more approval before this pull request can be merged' }),
    merge(number) {
      repository.vetoes.length = 0
      if (!repository.merge(number)) throw new Error('the pull request conflicts')
    },
    close: (number) => repository.decline(number),
  }
}

/** GitHub's, with the routes under `/_dev` of the made-up one, which also send the webhooks. */
export function githubRequests(apiUrl: string, repository: string): LaterDriver {
  const post = async (path: string, body: object = {}): Promise<{ number: number }> => {
    const res = await fetch(`${apiUrl}/_dev/pulls/${repository}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    // 502: nobody listens to its webhooks
    if (!res.ok && res.status !== 502) throw new Error(`${path} answered ${res.status}: ${await res.text()}`)
    return (await res.json()) as { number: number }
  }
  const asked = new Map<number, string[]>()
  return {
    open: async (o) => (await post('', { title: o.title, body: o.body, head: o.branch, draft: o.draft, files: o.files ?? file(o.branch) })).number,
    async edit(number, change) {
      if (change.draft !== undefined) await post(`/${number}/${change.draft ? 'draft' : 'ready'}`)
      if (change.title !== undefined || change.body !== undefined) await post(`/${number}/edit`, change)
    },
    build: async (number, state) => void (await post(`/${number}/checks`, { conclusion: { running: 'pending', passed: 'success', failed: 'failure' }[state] })),
    review: async (number, verdict, who) => void (await post(`/${number}/reviews`, { state: verdict === 'approved' ? 'APPROVED' : 'CHANGES_REQUESTED', login: who })),
    async ask(number, who) {
      asked.set(number, [...(asked.get(number) ?? []), who])
      await post(`/${number}/ask`, { reviewers: asked.get(number) })
    },
    push: async (number, files, message) => void (await post(`/${number}/push`, { files, message })),
    needApproval: () => undefined,
    merge: async (number) => void (await post(`/${number}/merge`)),
    close: async (number) => void (await post(`/${number}/close`)),
  }
}
