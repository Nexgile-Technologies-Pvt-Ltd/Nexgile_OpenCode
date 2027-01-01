/**
 * What Azure DevOps' service hooks send for a repository of the made-up Azure DevOps (RPO-3.3, #972): `git.push`,
 * `git.pullrequest.created`, `git.pullrequest.updated` and (PRQ-3) a comment on a pull request, with "Resource details to send: All", in the shape of
 * https://learn.microsoft.com/en-us/azure/devops/service-hooks/events (read on 2026-12-22), with the words, people and
 * addresses that the platform has no use for.
 */
import type { FakeAzureRepository } from './fake-azure-devops.ts'
import type { FakeComment, FakePullRequest } from './fake-azure-git.ts'

const NOTHING = '0'.repeat(40)
const PERSON = { displayName: 'Paula Pusher', id: '00067ffe-d5c7-429e-80c1-1ab5d1ed5b1d', uniqueName: 'paula.pusher@example.test' }

export interface AzureDelivery {
  headers: Record<string, string>
  body: string
}

type Repository = Pick<FakeAzureRepository, 'id' | 'name' | 'project' | 'defaultBranch' | 'branches'>

/** `password`: what the subscription has as its basic authentication password; null leaves the header out. */
export function azureDelivery(password: string | null, body: object | string, user = 'nexgile'): AzureDelivery {
  return {
    headers: { 'content-type': 'application/json; charset=utf-8', 'user-agent': 'VSServices/19.246.35310.1', ...(password === null ? {} : { authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}` }) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }
}

function eventOf(eventType: string, resource: object, id: string = crypto.randomUUID()) {
  return {
    subscriptionId: '00000000-0000-0000-0000-000000000000',
    notificationId: 1,
    id,
    eventType,
    publisherId: 'tfs',
    message: { text: 'Paula Pusher did something.', html: 'Paula Pusher did something.', markdown: 'Paula Pusher did something.' },
    detailedMessage: { text: 'Paula Pusher did something in detail.', html: '', markdown: '' },
    resource,
    resourceVersion: '1.0',
    resourceContainers: { collection: { id: 'c12d0eb8-e382-443b-9f9c-c52cba5014c2' }, account: { id: 'f844ec47-a9db-4511-8281-8b63f4eaf94e' }, project: { id: 'be9b3917-87e6-42a4-a549-2bc06a7a878f' } },
    createdDate: '2026-12-22T10:00:00.0000000Z',
  }
}

const repositoryOf = (r: Repository) => ({
  id: r.id,
  name: r.name,
  url: `https://dev.azure.com/contoso/_apis/git/repositories/${r.id}`,
  project: { id: '6ce954b1-ce1f-45d1-b94d-e6bf2464ba2c', name: r.project, state: 'wellFormed', visibility: 'private' },
  ...(r.defaultBranch === null ? {} : { defaultBranch: `refs/heads/${r.defaultBranch}` }),
  remoteUrl: `https://contoso@dev.azure.com/contoso/${encodeURIComponent(r.project)}/_git/${encodeURIComponent(r.name)}`,
})

/** A push that moved `refs` (`refs/heads/main`); null for a side that is not there. */
export function azurePushEvent(repository: Repository, refs: ReadonlyArray<{ name: string; before: string | null; after: string | null }>, id?: string) {
  return eventOf('git.push', {
    commits: refs.filter((r) => r.after).map((r) => ({ commitId: r.after, author: { name: PERSON.displayName, email: PERSON.uniqueName, date: '2026-12-22T09:59:00Z' }, committer: { name: PERSON.displayName, email: PERSON.uniqueName, date: '2026-12-22T09:59:00Z' }, comment: 'A secret plan in a commit message' })),
    refUpdates: refs.map((r) => ({ name: r.name, oldObjectId: r.before ?? NOTHING, newObjectId: r.after ?? NOTHING })),
    repository: repositoryOf(repository),
    pushedBy: PERSON,
    pushId: 14,
    date: '2026-12-22T10:00:00Z',
    url: 'https://dev.azure.com/contoso/_apis/git/repositories/pushes/14',
  }, id)
}

/** An open pull request's head is where its branch is now: Azure DevOps looks at a push before it tells of it. */
export function azurePullRequestEvent(what: 'created' | 'updated', repository: Repository, pr: Pick<FakePullRequest, 'id' | 'source' | 'target' | 'status' | 'iterations' | 'mergeCommit'>, id?: string) {
  return eventOf(`git.pullrequest.${what}`, {
    repository: repositoryOf(repository),
    pullRequestId: pr.id,
    status: pr.status,
    createdBy: PERSON,
    creationDate: '2026-12-22T09:00:00Z',
    title: 'A secret title of a pull request',
    description: 'A secret description',
    sourceRefName: `refs/heads/${pr.source}`,
    targetRefName: `refs/heads/${pr.target}`,
    mergeStatus: 'succeeded',
    lastMergeSourceCommit: { commitId: (pr.status === 'active' ? repository.branches[pr.source] : null) ?? pr.iterations.at(-1)?.head ?? NOTHING },
    ...(pr.mergeCommit ? { lastMergeCommit: { commitId: pr.mergeCommit }, closedDate: '2026-12-22T10:00:00Z' } : {}),
    reviewers: [{ ...PERSON, vote: 10 }],
    url: `https://dev.azure.com/contoso/_apis/git/repositories/pullRequests/${pr.id}`,
  }, id)
}

/** PRQ-3: a comment that somebody wrote in a thread of a pull request. The thread is named in an address alone. */
export function azureCommentEvent(repository: Repository, pr: Parameters<typeof azurePullRequestEvent>[2], thread: number, comment: Pick<FakeComment, 'id' | 'content' | 'parent'>, id?: string) {
  const { resource: pullRequest } = azurePullRequestEvent('updated', repository, pr) as { resource: object }
  const here = `https://dev.azure.com/contoso/_apis/git/repositories/${repository.id}/pullRequests/${pr.id}/threads/${thread}`
  return eventOf('ms.vss-code.git-pullrequest-comment-event', {
    comment: {
      id: comment.id, parentCommentId: comment.parent ?? 0, author: PERSON, content: comment.content, commentType: 'text',
      publishedDate: '2026-12-22T10:00:00Z', lastUpdatedDate: '2026-12-22T10:00:00Z', lastContentUpdatedDate: '2026-12-22T10:00:00Z',
      _links: { self: { href: `${here}/comments/${comment.id}` }, repository: { href: `https://dev.azure.com/contoso/_apis/git/repositories/${repository.id}` }, threads: { href: here } },
    },
    pullRequest,
  }, id)
}
