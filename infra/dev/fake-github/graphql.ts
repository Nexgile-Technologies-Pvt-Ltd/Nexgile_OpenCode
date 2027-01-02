/**
 * GraphQL of the fake GitHub (OPS-01 step 5), served by graphql-js from `schema.graphql` over the
 * same memory as the REST routes. graphql-js answers `gh`'s feature-detection introspection from
 * the schema; a field the schema does not have fails validation with its name.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildSchema, graphql, type GraphQLError, type GraphQLSchema } from 'graphql'
import type { FixtureRepository } from './fixtures.ts'
import { mayMerge, mergeIntoBase, notAllowed, unverifiedFor } from './git-data.ts'
import { nodeId, pullCounts, type Bases } from './rest.ts'
import { isOutdated, lineNow, reactTo, threadsOf } from './reviews.ts'
import { git } from './repos.ts'
import { FakeGitHubError, type Actor, type CheckRun, type CommitStatus, type FakeState, type Pull, type PullReview, type ReviewComment } from './state.ts'

export const SCHEMA_FILE = join(import.meta.dir, 'schema.graphql')

let schema: GraphQLSchema | undefined
export function fakeGitHubSchema(): GraphQLSchema {
  schema ??= buildSchema(readFileSync(SCHEMA_FILE, 'utf8'))
  return schema
}

type Args = Record<string, unknown>

/** A Relay connection over `items` with first/last/after/before (cursors are positions). `made`: how an item becomes a node, for the ones of this page alone. */
function connection<T>(items: T[], args: Args, extra: Record<string, unknown> = {}, made: (item: T) => unknown = (item) => item) {
  let start = 0
  let end = items.length
  const pos = (cursor: unknown) => Number(Buffer.from(String(cursor), 'base64').toString('utf8').replace('cursor:', ''))
  if (args.after != null) start = Math.max(start, pos(args.after) + 1)
  if (args.before != null) end = Math.min(end, pos(args.before))
  if (typeof args.first === 'number') end = Math.min(end, start + args.first)
  if (typeof args.last === 'number') start = Math.max(start, end - args.last)
  const slice = items.slice(start, end).map(made)
  const cursor = (i: number) => Buffer.from(`cursor:${i}`).toString('base64')
  return {
    nodes: slice,
    edges: slice.map((node, i) => ({ node, cursor: cursor(start + i) })),
    totalCount: items.length,
    pageInfo: { hasNextPage: end < items.length, hasPreviousPage: start > 0, startCursor: slice.length ? cursor(start) : null, endCursor: slice.length ? cursor(end - 1) : null },
    ...extra,
  }
}

const empty = (args: Args) => connection([], args)

export async function handleGraphql(
  state: FakeState,
  actor: Actor,
  body: { query?: string; variables?: Record<string, unknown>; operationName?: string } | null,
  b: Bases,
): Promise<{ body: unknown; errors: string[]; operationName?: string }> {
  if (!body?.query) return { body: { errors: [{ message: 'A query attribute must be specified and must be a string.' }] }, errors: ['no query'] }
  const operationName = body.operationName ?? /^\s*(?:query|mutation)\s+(\w+)/.exec(body.query)?.[1]
  const viewerLogin = state.actorLogin(actor)

  // ─── object builders ─────────────────────────────────────────────────

  const actorNode = (login: string): Record<string, unknown> => {
    const bot = login.toLowerCase() === state.botLogin.toLowerCase()
    const user = state.user(login)
    const account = state.account(login)
    const typename = bot ? 'Bot' : user ? 'User' : account?.type === 'Organization' ? 'Organization' : 'User'
    const id = bot ? state.app.botUserId : user?.id ?? account?.id ?? 0
    return {
      __typename: typename, id: `${typename}_fake${id}`, databaseId: id, login: bot ? state.app.slug : login,
      name: user?.name ?? (bot ? state.botLogin : login), email: user?.email ?? '',
      avatarUrl: `${b.web}/avatars/${login}`, url: bot ? `${b.web}/apps/${state.app.slug}` : `${b.web}/${login}`,
      resourcePath: bot ? `/apps/${state.app.slug}` : `/${login}`, isViewer: login.toLowerCase() === viewerLogin.toLowerCase(),
    }
  }
  // A Bot's GraphQL `login` is the App's slug (gh prints it as `app/<slug>`), the viewer's too, so
  // the PR watcher's "is this comment the viewer's own" check matches.
  const viewerNode = () => actorNode(viewerLogin)

  const commitNode = (fullName: string, sha: string): Record<string, unknown> | null => {
    const c = state.commits(fullName, sha, 1)[0]
    if (!c) return null
    const [headline, ...bodyLines] = c.message.split('\n')
    const runs = state.checkRunsFor(fullName, c.sha)
    const statuses = state.statusesFor(fullName, c.sha)
    return {
      __typename: 'Commit', id: `C_fake${c.sha}`, oid: c.sha, abbreviatedOid: c.sha.slice(0, 7), message: c.message, messageHeadline: headline ?? '',
      messageBody: bodyLines.join('\n').trim(), committedDate: c.committer.date, authoredDate: c.author.date,
      author: { name: c.author.name, email: c.author.email, date: c.author.date, user: null },
      committer: { name: c.committer.name, email: c.committer.email, date: c.committer.date, user: null },
      url: `${b.web}/${fullName}/commit/${c.sha}`,
      statusCheckRollup: runs.length || statuses.length ? rollupNode(c.sha, runs, statuses) : null,
    }
  }

  const rollupNode = (sha: string, runs: CheckRun[], statuses: CommitStatus[]) => {
    const contexts: Record<string, unknown>[] = [
      ...runs.map(r => ({
        __typename: 'CheckRun', id: `CR_fake${r.id}`, databaseId: r.id, name: r.name, status: r.status.toUpperCase(),
        conclusion: r.conclusion ? r.conclusion.toUpperCase() : null, detailsUrl: r.detailsUrl, url: `${b.web}/${r.repo}/runs/${r.id}`,
        startedAt: r.startedAt, completedAt: r.completedAt, title: r.output?.title ?? null, summary: r.output?.summary ?? null,
        checkSuite: { id: `CS_fake${r.id}`, app: { id: `A_fake${state.app.id}`, name: state.app.name, slug: r.appSlug }, workflowRun: null },
        isRequired: false,
      })),
      ...statuses.map(s => ({
        __typename: 'StatusContext', id: `SC_fake${s.id}`, context: s.context, state: s.state.toUpperCase(), description: s.description,
        targetUrl: s.targetUrl, avatarUrl: null, createdAt: s.createdAt, isRequired: false,
      })),
    ]
    // As on GitHub: every run stays in the list, and a check that was run again counts as it last ran
    const last = [...new Map(runs.map(r => [`${r.appSlug}/${r.name}`, r])).values()]
    const failed = last.some(r => ['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure'].includes(r.conclusion ?? '')) || statuses.some(s => s.state === 'failure' || s.state === 'error')
    const pending = last.some(r => r.status !== 'completed') || statuses.some(s => s.state === 'pending')
    const countBy = <T>(items: T[], key: (x: T) => string) => [...items.reduce((m, x) => m.set(key(x), (m.get(key(x)) ?? 0) + 1), new Map<string, number>())].map(([s, count]) => ({ state: s, count }))
    return {
      id: `SCR_fake${sha}`, state: failed ? 'FAILURE' : pending ? 'PENDING' : 'SUCCESS',
      contexts: (args: Args) => connection(contexts, args, {
        checkRunCount: runs.length, statusContextCount: statuses.length,
        checkRunCountsByState: countBy(runs, r => (r.conclusion ?? r.status).toUpperCase()),
        statusContextCountsByState: countBy(statuses, s => s.state.toUpperCase()),
      }),
    }
  }

  // PRQ-11: the templates of the default branch, else those of the owner's public repository `.github`
  // (https://docs.github.com/en/communities/setting-up-your-project-for-healthy-contributions/creating-a-default-community-health-file)
  const templatesOf = (r: FixtureRepository): Record<string, unknown>[] => {
    const cwd = state.gitDir(r.fullName)
    const listed = git(['ls-tree', '-r', '--name-only', r.defaultBranch], { cwd })
    const paths = listed.code === 0 ? listed.stdout.split('\n').filter(path => /^(?:\.github\/|docs\/)?pull_request_template(?:\/[^/]+)?\.(?:md|txt)$/i.test(path)) : []
    const shared = paths.length ? undefined : state.repo(`${r.fullName.split('/')[0]}/.github`)
    if (shared && shared !== r && !shared.private) return templatesOf(shared)
    return paths.map(path => ({ filename: path.split('/').at(-1), body: git(['show', `${r.defaultBranch}:${path}`], { cwd }).stdout, repository: () => repoNode(r) }))
  }

  const refNode = (r: FixtureRepository, branch: string) => {
    const sha = state.sha(r.fullName, branch)
    return sha ? { id: `REF_fake${r.id}_${branch}`, name: branch, prefix: 'refs/heads/', target: commitNode(r.fullName, sha), refUpdateRule: state.rulesets.refUpdateRule(r.fullName, branch) } : null
  }

  const repoNode = (r: FixtureRepository): Record<string, unknown> => {
    const [owner, name] = r.fullName.split('/')
    const canPush = state.canWrite(actor, r.fullName)
    return {
      __typename: 'Repository', id: `R_fake${r.id}`, databaseId: r.id, name, nameWithOwner: r.fullName, owner: actorNode(owner!),
      description: r.description ?? null, url: `${b.web}/${r.fullName}`, sshUrl: `git@${new URL(b.web).host}:${r.fullName}.git`, homepageUrl: null,
      isPrivate: r.private, isFork: false, isArchived: false, isInOrganization: state.account(owner!)?.type === 'Organization', isTemplate: false,
      isEmpty: () => state.branches(r.fullName).length === 0, visibility: r.private ? 'PRIVATE' : 'PUBLIC',
      hasIssuesEnabled: true, hasWikiEnabled: false, hasProjectsEnabled: false, hasDiscussionsEnabled: false,
      viewerPermission: canPush ? 'WRITE' : 'READ', viewerCanAdminister: false, viewerDefaultMergeMethod: (r.mergeMethods?.[0] ?? 'merge').toUpperCase(),
      mergeCommitAllowed: mayMerge(r, 'merge'), squashMergeAllowed: mayMerge(r, 'squash'), rebaseMergeAllowed: mayMerge(r, 'rebase'), autoMergeAllowed: true, deleteBranchOnMerge: r.deletesBranches === true,
      defaultBranchRef: () => refNode(r, r.defaultBranch), parent: null,
      createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', pushedAt: '2026-01-01T00:00:00Z',
      ref: ({ qualifiedName }: Args) => refNode(r, String(qualifiedName).replace(/^refs\/heads\//, '')),
      pullRequestTemplates: () => templatesOf(r),
      pullRequest: ({ number }: Args) => { const p = state.pull(r.fullName, Number(number)); return p ? prNode(p) : null },
      pullRequests: (args: Args) => {
        const states = (args.states as string[] | undefined) ?? []
        const order = args.orderBy as { field?: string; direction?: string } | undefined
        let list = state.pullsOf(r.fullName)
          .filter(p => !states.length || states.includes(prState(p)))
          .filter(p => args.headRefName == null || p.head === args.headRefName)
          .filter(p => args.baseRefName == null || p.base === args.baseRefName)
        const key = order?.field === 'UPDATED_AT' ? (p: Pull) => p.updatedAt : (p: Pull) => p.createdAt
        list = [...list].sort((x, y) => (key(x) === key(y) ? x.number - y.number : key(x) < key(y) ? -1 : 1))
        if (!order || order.direction !== 'ASC') list.reverse()
        // each one starts several git processes
        return connection(list, args, {}, prNode)
      },
    }
  }

  const prState = (p: Pull) => (p.merged ? 'MERGED' : p.state === 'open' ? 'OPEN' : 'CLOSED')

  const reviewDecision = (p: Pull) => {
    const latest = new Map<string, string>()
    for (const r of p.reviews) if (r.state !== 'COMMENTED') latest.set(r.author, r.state)
    const states = [...latest.values()]
    if (states.includes('CHANGES_REQUESTED')) return 'CHANGES_REQUESTED'
    if (states.filter((state) => state === 'APPROVED').length < (p.needs ?? 0)) return 'REVIEW_REQUIRED'
    if (states.includes('APPROVED')) return 'APPROVED'
    return null
  }

  const association = (login: string) => (login.toLowerCase() === state.botLogin.toLowerCase() ? 'NONE' : state.user(login) ? 'MEMBER' : 'NONE')
  /** https://docs.github.com/en/graphql/reference/objects#pullrequestreview: whether whoever wrote it may push. An App is none of the people who may. */
  const canPush = (p: Pull, login: string): boolean => { const user = state.user(login); return user !== undefined && state.canWrite({ kind: 'user', user }, p.repo) }
  const reviewNode = (p: Pull, r: PullReview) => ({
    __typename: 'PullRequestReview', id: `PRR_fake${r.id}`, databaseId: r.id, author: actorNode(r.author), authorAssociation: association(r.author), authorCanPushToRepository: canPush(p, r.author),
    body: r.body, state: r.state, submittedAt: r.submittedAt, createdAt: r.submittedAt, includesCreatedEdit: false,
    url: `${b.web}/${p.repo}/pull/${p.number}#pullrequestreview-${r.id}`, reactionGroups: [],
  })
  /** The review that a comment was written in. One that was made by hand here (`_dev/pulls`) has none of its own, and at GitHub each has one. */
  const reviewOf = (p: Pull, c: ReviewComment) => reviewNode(p, p.reviews.find(({ id }) => id === c.reviewId) ?? { id: c.reviewId ?? c.id, author: c.author, state: 'COMMENTED', body: '', submittedAt: c.createdAt })
  const threadNode = (p: Pull, { root, comments }: ReturnType<typeof threadsOf>[number]) => {
    const outdated = isOutdated(state, p, root, b)
    const line = lineNow(state, p, root, b)
    return {
      id: `PRRT_fake${root.id}`, isResolved: root.resolved, resolvedBy: root.resolved && root.resolvedBy ? actorNode(root.resolvedBy) : null, isOutdated: outdated,
      path: root.path, line, originalLine: root.subject === 'file' ? null : root.line, startLine: line === null ? null : (root.startLine ?? null), diffSide: root.side ?? 'RIGHT', subjectType: root.subject === 'file' ? 'FILE' : 'LINE',
      comments: (args: Args) => connection(comments.map(c => ({ id: `PRRC_fake${c.id}`, databaseId: c.id, author: actorNode(c.author), authorAssociation: association(c.author), body: c.body, path: c.path, line, createdAt: c.createdAt, url: `${b.web}/${p.repo}/pull/${p.number}#discussion_r${c.id}`, pullRequestReview: () => reviewOf(p, c) })), args),
    }
  }

  const prNode = (p: Pull): Record<string, unknown> => {
    const repo = state.repo(p.repo)!
    const headSha = state.headSha(p) ?? ''
    const baseSha = state.baseSha(p) ?? ''
    const mergeable = state.mergeable(p)
    const headCommit = headSha ? commitNode(p.repo, headSha) : null
    const rollup = headCommit?.statusCheckRollup as { state?: string } | null | undefined
    const reviews = p.reviews.map(r => ({ ...reviewNode(p, r), commit: headCommit }))
    const latestByAuthor = (onlyOpinionated: boolean) => [...reviews.reduce((m, r) => (onlyOpinionated && r.state === 'COMMENTED' ? m : m.set((r.author as { login: string }).login, r)), new Map<string, (typeof reviews)[number]>()).values()]
    const threads = threadsOf(p).map(t => threadNode(p, t))
    return {
      __typename: 'PullRequest', id: p.nodeId, databaseId: p.id, fullDatabaseId: p.id, number: p.number, title: p.title, body: p.body,
      bodyHTML: p.body, bodyText: p.body, url: `${b.web}/${p.repo}/pull/${p.number}`, permalink: `${b.web}/${p.repo}/pull/${p.number}`,
      resourcePath: `/${p.repo}/pull/${p.number}`, state: prState(p), isDraft: p.draft, closed: p.state === 'closed', locked: false,
      merged: p.merged, mergedAt: p.mergedAt, mergedBy: p.merged ? actorNode(p.author) : null, closedAt: p.closedAt, createdAt: p.createdAt, updatedAt: p.updatedAt,
      author: actorNode(p.author), authorAssociation: association(p.author),
      headRefName: p.head, headRefOid: headSha, headRef: null, headRepository: repoNode(repo), headRepositoryOwner: actorNode(p.fork ?? p.repo.split('/')[0]!),
      baseRefName: p.base, baseRefOid: baseSha, baseRef: () => refNode(repo, p.base),
      isMergeQueueEnabled: state.rulesets.has(p.repo, p.base, 'merge_queue'), isInMergeQueue: p.queuedAt !== undefined, mergeQueueEntry: p.queuedAt ? { position: state.placeInQueue(p) } : null,
      timelineItems: (args: Args) => connection((p.queueNews ?? []).map(({ at, reason }) => ({ __typename: reason === undefined ? 'AddedToMergeQueueEvent' : 'RemovedFromMergeQueueEvent', createdAt: at, reason })), args),
      baseRepository: repoNode(repo), repository: repoNode(repo),
      isCrossRepository: p.fork !== undefined, maintainerCanModify: false, mergeable,
      mergeStateStatus: p.state !== 'open' ? 'UNKNOWN' : p.draft ? 'DRAFT' : mergeable === 'CONFLICTING' ? 'DIRTY' : rollup?.state === 'FAILURE' ? 'UNSTABLE' : rollup?.state === 'PENDING' ? 'BLOCKED' : 'CLEAN',
      reviewDecision: reviewDecision(p), autoMergeRequest: p.autoMerge ? { mergeMethod: p.autoMerge, enabledAt: p.updatedAt, enabledBy: actorNode(viewerLogin) } : null,
      viewerCanEnableAutoMerge: p.state === 'open' && !p.autoMerge, viewerCanDisableAutoMerge: !!p.autoMerge, viewerCanMergeAsAdmin: false,
      viewerCanUpdate: state.canWrite(actor, p.repo), additions: () => pullCounts(state, p, b).additions, deletions: () => pullCounts(state, p, b).deletions, changedFiles: () => pullCounts(state, p, b).changed_files, totalCommentsCount: p.comments.length,
      mergeCommit: p.mergeCommitSha ? commitNode(p.repo, p.mergeCommitSha) : null, potentialMergeCommit: null,
      commits: (args: Args) => {
        if (!state.canReadCommits(actor, p.repo)) throw new FakeGitHubError(403, 'Resource not accessible by integration')
        return connection(headCommit ? [{ id: `PRC_fake${p.id}_${headSha}`, commit: headCommit, url: `${b.web}/${p.repo}/pull/${p.number}/commits/${headSha}` }] : [], args, { totalCount: () => pullCounts(state, p, b).commits })
      },
      comments: (args: Args) => connection(p.comments.map(c => ({
        id: `IC_fake${c.id}`, databaseId: c.id, author: actorNode(c.author), authorAssociation: association(c.author), body: c.body, createdAt: c.createdAt,
        includesCreatedEdit: false, isMinimized: false, minimizedReason: null, url: `${b.web}/${p.repo}/pull/${p.number}#issuecomment-${c.id}`,
        viewerDidAuthor: c.author.toLowerCase() === viewerLogin.toLowerCase(), reactionGroups: [],
      })), args),
      reviews: (args: Args) => connection(reviews.filter(r => !(args.states as string[] | undefined)?.length || (args.states as string[]).includes(r.state as string)), args),
      latestReviews: (args: Args) => connection(latestByAuthor(false), args),
      latestOpinionatedReviews: (args: Args) => connection(latestByAuthor(true), args),
      reviewRequests: (args: Args) => connection((p.asked ?? []).map((who) => ({
        id: `RR_fake${p.id}_${who}`, asCodeOwner: false,
        requestedReviewer: who.startsWith('team/') ? { __typename: 'Team', id: `T_fake${who}`, slug: who.slice(5), name: who.slice(5), organization: actorNode(p.repo.split('/')[0]!) } : actorNode(who),
      })), args),
      reviewThreads: (args: Args) => connection(threads, args), assignees: empty, labels: empty, milestone: null,
      projectCards: empty, projectItems: empty, closingIssuesReferences: empty, files: empty, reactionGroups: [],
    }
  }

  const mustPull = (id: unknown): Pull => {
    const p = state.pullByNodeId(String(id))
    if (!p || !state.canRead(actor, p.repo)) throw new FakeGitHubError(404, `Could not resolve to a node with the global id of '${String(id)}'`)
    return p
  }
  const mustWrite = (p: Pull) => {
    if (!state.canWrite(actor, p.repo, 'pull_requests')) throw new FakeGitHubError(403, 'Resource not accessible by integration')
    if (state.repo(p.repo)?.archived) throw new FakeGitHubError(403, 'Repository was archived so is read-only.')
  }
  /** PRQ-1. An App's token needs Contents: write for this besides Pull requests: write, as at GitHub. */
  const setResolved = (input: Args, resolved: boolean) => {
    const p = state.pulls.find(x => threadsOf(x).some(t => `PRRT_fake${t.root.id}` === input.threadId))
    if (!p || !state.canRead(actor, p.repo)) throw new FakeGitHubError(404, `Could not resolve to a node with the global id of '${String(input.threadId)}'`)
    mustWrite(p)
    if (!state.canWrite(actor, p.repo, 'contents')) throw new FakeGitHubError(403, 'Resource not accessible by integration')
    const thread = threadsOf(p).find(t => `PRRT_fake${t.root.id}` === input.threadId)!
    thread.root.resolved = resolved
    if (resolved) thread.root.resolvedBy = viewerLogin
    else delete thread.root.resolvedBy
    return { clientMutationId: input.clientMutationId ?? null, thread: threadNode(p, thread) }
  }
  /** DOR-9: a sign under a review, for which the REST API has no route (https://docs.github.com/en/graphql/reference/mutations#addreaction). */
  const react = (input: Args) => {
    const p = state.pulls.find(x => x.reviews.some(r => nodeId('PRR', r.id) === input.subjectId))
    if (!p || !state.canRead(actor, p.repo)) throw new FakeGitHubError(404, `Could not resolve to a node with the global id of '${String(input.subjectId)}'`)
    mustWrite(p)
    const made = reactTo(state, p.reviews.find(r => nodeId('PRR', r.id) === input.subjectId)!, viewerLogin, String(input.content).toLowerCase())
    return { clientMutationId: input.clientMutationId ?? null, reaction: { id: nodeId('REA', made.id), content: input.content } }
  }
  const payload = (input: Args, p: Pull) => ({ clientMutationId: input.clientMutationId ?? null, pullRequest: prNode(p) })

  const repoByNodeId = (id: unknown) => state.fixtures.repositories.find(r => `R_fake${r.id}` === id)
  const root = {
    repository: ({ owner, name, followRenames }: Args) => {
      // as on GitHub, a name of before leads to the repository, unless the question says that it must not
      const r = state.repo(`${owner}/${name}`) ?? (followRenames === false ? undefined : state.repoBefore(`${owner}/${name}`))
      if (!r || !state.canRead(actor, r.fullName)) throw new FakeGitHubError(404, `Could not resolve to a Repository with the name '${owner}/${name}'.`)
      return repoNode(r)
    },
    viewer: viewerNode,
    user: ({ login }: Args) => (state.user(String(login)) ? actorNode(String(login)) : null),
    rateLimit: () => ({ cost: 1, limit: 5000, nodeCount: 1, remaining: 4999, used: 1, resetAt: new Date(state.now() + 3_600_000).toISOString() }),
    node: ({ id }: Args) => {
      const repo = repoByNodeId(id)
      if (repo) return state.canRead(actor, repo.fullName) ? repoNode(repo) : null
      const p = state.pullByNodeId(String(id))
      return p && state.canRead(actor, p.repo) ? prNode(p) : null
    },
    createPullRequest: ({ input }: { input: Args }) => {
      const repo = repoByNodeId(input.repositoryId)
      if (!repo || !state.canRead(actor, repo.fullName)) throw new FakeGitHubError(404, `Could not resolve to a node with the global id of '${String(input.repositoryId)}'`)
      if (!state.canWrite(actor, repo.fullName, 'pull_requests')) throw new FakeGitHubError(403, 'Resource not accessible by integration')
      if (repo.archived) throw new FakeGitHubError(403, 'Repository was archived so is read-only.')
      try {
        const p = state.createPull(repo.fullName, { title: String(input.title ?? ''), body: input.body as string | undefined, head: String(input.headRefName ?? ''), base: input.baseRefName as string | undefined, draft: !!input.draft, author: viewerLogin })
        return payload(input, p)
      } catch (error) {
        if (error instanceof FakeGitHubError && error.errors?.length) {
          const first = error.errors[0] as { message?: string; field?: string }
          throw new FakeGitHubError(error.status, first.message ?? `${first.field ?? 'input'} is invalid`)
        }
        throw error
      }
    },
    updatePullRequest: ({ input }: { input: Args }) => {
      const p = mustPull(input.pullRequestId)
      mustWrite(p)
      state.updatePull(p, { title: input.title as string | undefined, body: input.body as string | undefined, base: input.baseRefName as string | undefined, state: input.state ? (String(input.state).toLowerCase() as 'open' | 'closed') : undefined })
      return payload(input, p)
    },
    mergePullRequest: ({ input }: { input: Args }) => {
      const p = mustPull(input.pullRequestId)
      mustWrite(p)
      if (unverifiedFor(state, p.repo, p.base, state.headSha(p)).length > 0) throw new FakeGitHubError(405, 'Repository rule violations found\n\nCommits must have verified signatures.\n\n')
      const method = ({ SQUASH: 'squash', REBASE: 'rebase' } as const)[String(input.mergeMethod)] ?? 'merge'
      if (!mayMerge(state.repo(p.repo), method)) throw new FakeGitHubError(405, notAllowed(method))
      const against = state.rulesets.refusesMerge(p.repo, p.base, method)
      if (against) throw new FakeGitHubError(405, against)
      state.mergePull(p, { expectedHeadOid: input.expectedHeadOid as string | undefined, method: input.mergeMethod as string | undefined })
      // As on GitHub, the base holds the merged files afterwards
      p.mergeCommitSha = mergeIntoBase(state, p.repo, { ...p, headSha: p.frozenHeadSha! }, method) ?? p.mergeCommitSha
      return payload(input, p)
    },
    closePullRequest: ({ input }: { input: Args }) => { const p = mustPull(input.pullRequestId); mustWrite(p); state.updatePull(p, { state: 'closed' }); return payload(input, p) },
    reopenPullRequest: ({ input }: { input: Args }) => { const p = mustPull(input.pullRequestId); mustWrite(p); state.updatePull(p, { state: 'open' }); return payload(input, p) },
    // `gh pr ready` and `gh pr ready --undo`: an agent that finds neither closes its draft and opens a second pull request
    markPullRequestReadyForReview: ({ input }: { input: Args }) => { const p = mustPull(input.pullRequestId); mustWrite(p); p.draft = false; p.updatedAt = state.iso(); return payload(input, p) },
    convertPullRequestToDraft: ({ input }: { input: Args }) => { const p = mustPull(input.pullRequestId); mustWrite(p); p.draft = true; p.updatedAt = state.iso(); return payload(input, p) },
    enablePullRequestAutoMerge: ({ input }: { input: Args }) => {
      const p = mustPull(input.pullRequestId)
      mustWrite(p)
      if (p.state !== 'open') throw new FakeGitHubError(422, 'Pull request is not in the correct state to enable auto-merge')
      p.autoMerge = (input.mergeMethod as Pull['autoMerge']) ?? 'MERGE'
      p.updatedAt = state.iso()
      return payload(input, p)
    },
    // #2305: a person, or Merge when ready in their name, puts it into the queue of its branch
    enqueuePullRequest: ({ input }: { input: Args }) => {
      const p = mustPull(input.pullRequestId)
      mustWrite(p)
      state.enqueue(p, input.expectedHeadOid as string | undefined)
      return { clientMutationId: input.clientMutationId ?? null, mergeQueueEntry: { position: state.placeInQueue(p) } }
    },
    resolveReviewThread: ({ input }: { input: Args }) => setResolved(input, true),
    unresolveReviewThread: ({ input }: { input: Args }) => setResolved(input, false),
    addReaction: ({ input }: { input: Args }) => react(input),
    disablePullRequestAutoMerge: ({ input }: { input: Args }) => { const p = mustPull(input.pullRequestId); mustWrite(p); p.autoMerge = null; p.updatedAt = state.iso(); return payload(input, p) },
  }

  const result = await graphql({ schema: fakeGitHubSchema(), source: body.query, variableValues: body.variables, operationName: body.operationName, rootValue: root })
  const errors = (result.errors ?? []).map((e: GraphQLError) => e.message)
  const out: Record<string, unknown> = { data: result.data ?? null }
  if (result.errors?.length) {
    out.errors = result.errors.map((e: GraphQLError) => {
      const original = e.originalError
      const type = original instanceof FakeGitHubError ? (original.status === 404 ? 'NOT_FOUND' : original.status === 403 ? 'FORBIDDEN' : 'UNPROCESSABLE') : undefined
      return { message: e.message, ...(type ? { type } : {}), ...(e.path ? { path: e.path } : {}), ...(e.locations ? { locations: e.locations } : {}) }
    })
    if (!result.data) delete out.data
  }
  return { body: out, errors, operationName }
}
