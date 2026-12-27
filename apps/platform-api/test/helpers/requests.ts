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
}

export interface RequestDriver {
  /** Opens one from a branch with a commit of its own; its number. */
  open(o: OpenedRequest): number
  edit(number: number, change: { title?: string; body?: string; draft?: boolean }): void
  /** The one build of its newest commit. */
  build(number: number, state: 'running' | 'passed' | 'failed'): void
  /** Somebody looked at it. */
  review(number: number, verdict: 'approved' | 'changes_requested'): void
  /** Its target branch asks for an approval from now on. */
  needApproval(number: number): void
  merge(number: number): void
  close(number: number): void
}

const file = (branch: string) => ({ [`${branch.replace(/\W+/g, '-')}.md`]: `${branch}\n` })

export function gitlabRequests(fake: FakeGitLab, projectId: number): RequestDriver {
  const of = (number: number) => fake.mergeRequest(projectId, number)
  const touched = (number: number) => (of(number).updatedAt = new Date().toISOString())
  return {
    open(o) {
      fake.commitFiles(projectId, o.branch, file(o.branch), `Work on ${o.branch}`, 'main')
      return fake.openMergeRequest(projectId, { source: o.branch, title: o.title, description: o.body, draft: o.draft }).iid
    },
    edit(number, change) {
      const mr = of(number)
      Object.assign(mr, { title: change.title ?? mr.title, description: change.body ?? mr.description, draft: change.draft ?? mr.draft })
      touched(number)
    },
    build: (number, state) => fake.setPipeline(projectId, number, { running: 'running', passed: 'success', failed: 'failed' }[state]),
    review(number, verdict) {
      if (verdict === 'approved') fake.approve(projectId, number, 'a-reviewer')
      else fake.setMergeStatus(projectId, number, 'requested_changes')
      touched(number)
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
      repository.write(o.branch, file(o.branch))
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
    review: (number, verdict) => void of(number).votes.push({ name: 'A Reviewer', email: `${randomUUID()}@example.test`, vote: verdict === 'approved' ? 10 : -5 }),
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
      repository.write(o.branch, file(o.branch))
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
    review: (number, verdict) => void of(number).verdicts.set(person('A Reviewer'), verdict),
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
      repository.write(o.branch, file(o.branch))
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
    review(number, verdict) {
      of(number).reviewers.push({ user: person('reviewer'), status: verdict === 'approved' ? 'APPROVED' : 'NEEDS_WORK' })
      of(number).updatedAt = Date.now()
    },
    needApproval: () => void repository.vetoes.push({ summaryMessage: 'Not enough approvals', detailedMessage: 'You need 1 more approval before this pull request can be merged' }),
    merge(number) {
      repository.vetoes.length = 0
      if (!repository.merge(number)) throw new Error('the pull request conflicts')
    },
    close: (number) => repository.decline(number),
  }
}
