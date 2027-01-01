/**
 * What the made-up Azure DevOps (`fake-azure-devops.ts`) answers about the inside of a repository (RPO-3.2, #971), from a real
 * bare repository: `trees`, `items`, `blobs`, `commits`, `diffs/commits`, `pushes`, `refs`, and `pullrequests` with their
 * iterations, statuses and comment threads.
 *
 * As at Azure DevOps: an entry of a tree has its size; `items` has none; a comparison lists folders beside files, a renamed file
 * twice (`edit, rename` where it is, `delete, sourceRename` where it was) and never a diff, in pages of 100 without `$top`; a
 * push takes the place of its branch and answers 409 with `TF401028` when it moved, and 400 for a file that is `add`ed and there
 * or `edit`ed and not; a branch that was not made is an answer with status 200 and `success: false`; a description over 4,000
 * characters and a second pull request for the same branches are refused.
 *
 * Votes, branch policies (`policy`) with their evaluations, and completing a pull request (`status: completed`, at the commit
 * that `lastMergeSourceCommit` names) are there for the threads of a workspace (RPO-3.3, #972).
 *
 * For the automatic review (PRQ-3, #2317): threads at a line of either side with the iteration they are about, their status, answers
 * and likes, and several blobs in one archive.
 */
import { createHash } from 'node:crypto'
import { zipSync } from 'fflate'
import { movedTo, type FakeSpot } from './comment-places.ts'
import { FakeGitRepository, type TreeChange, type TreeEntry } from './git-repository.ts'
import type { CommitInfo } from '../../../../infra/dev/fake-github/repos.ts'
import { countOf, type SourceAnswer, type SourceRequest } from './source-server.ts'

export interface AzurePullRequestSeed {
  source: string
  target?: string
  title?: string
  description?: string
  draft?: boolean
  labels?: string[]
  /** Its branch is in another repository. */
  fork?: boolean
  author?: { name: string; email: string }
}

export interface FakeComment {
  id: number
  author: string
  content: string
  type: 'text' | 'system'
  /** Who that is, where a test needs more than the id: `svc.` and `aadsp.` begin the descriptor of a program. */
  by?: { displayName?: string; uniqueName?: string; descriptor?: string }
  at?: string
  deleted?: boolean
  /** The comment above it. */
  parent?: number
}
export interface FakeThread {
  id: number
  status: string
  comments: FakeComment[]
  deleted: boolean
  /** The file and the line it is about. */
  file?: Pick<FakeSpot, 'path' | 'line'> & Partial<FakeSpot>
  /** PRQ-3: the iteration and the change that it was written about: with them Azure DevOps follows the lines through later pushes. */
  context?: { iteration: number; change: number | null }
  /** The comments that somebody liked, by their ids. */
  likes?: number[]
}
export type FakeMergeStrategy = 'noFastForward' | 'squash' | 'rebase' | 'rebaseMerge'
/** A branch policy; `status` is how it stands for every pull request into its branch. */
export interface FakePolicy {
  branch: string
  type: string
  status: 'queued' | 'running' | 'approved' | 'rejected' | 'notApplicable' | 'broken'
  blocking?: boolean
  settings?: Record<string, unknown>
  buildId?: number
}
export interface FakeStatus {
  id: number
  state: string
  description: string | null
  genre: string | null
  name: string
  targetUrl: string | null
  iteration: number | null
  /** When it was written; now, when a test does not say. */
  at?: number
}
export interface FakePullRequest {
  id: number
  source: string
  target: string
  title: string
  description: string
  status: 'active' | 'abandoned' | 'completed'
  draft: boolean
  labels: string[]
  fork: boolean
  author: { id: string; name: string; email: string }
  createdAt: number
  closedAt: number | null
  mergeCommit: string | null
  /** The head that each push to the source branch brought. */
  iterations: Array<{ head: string; base: string; at?: number }>
  statuses: FakeStatus[]
  threads: FakeThread[]
  /** `id`: who voted with a token; a person whom a test names has the id of the address. */
  votes: Array<{ name: string; email: string; id?: string; vote: 10 | 5 | 0 | -5 | -10 }>
  /** Somebody pressed "Set auto-complete". */
  autoComplete?: boolean
  /** Azure DevOps still works at the merge for that many reads after it was completed. */
  slowMerge?: number
}

/** AUT-7: the statuses that programs posted at commits (`commits/{id}/statuses`), of each repository. */
const commitStatuses = new WeakMap<FakeGitRepository, Array<Omit<FakeStatus, 'iteration'> & { commit: string }>>()
export function postCommitStatus(git: FakeGitRepository, commit: string, status: Pick<FakeStatus, 'state' | 'name'> & Partial<Pick<FakeStatus, 'description' | 'genre' | 'at'>>): void {
  const all = commitStatuses.get(git) ?? []
  all.push({ id: all.length + 1, description: null, genre: null, targetUrl: null, ...status, commit })
  commitStatuses.set(git, all)
}

/** What an identity may do in the repository, by the names of `GitRepositoryPermissions`. */
export type GitPermission = 'GenericRead' | 'GenericContribute' | 'CreateBranch' | 'PullRequestContribute'

export interface GitCaller {
  id: string
  name: string
  /** Of a person, whom Azure DevOps names by it. */
  email?: string
  may(permission: GitPermission): boolean
}

export interface GitContext {
  git: FakeGitRepository
  pulls: FakePullRequest[]
  /** Branches that take changes from pull requests only (a branch policy). */
  guarded: ReadonlySet<string>
  policies: FakePolicy[]
  /** The address of the repository's REST API. */
  url: string
  nextId(): number
  now(): number
}

const NOWHERE = '0'.repeat(40)
const HEADS = 'refs/heads/'

const failed = (status: number, message: string, typeKey: string): SourceAnswer => ({ status, body: { $id: '1', innerException: null, message, typeName: `Microsoft.TeamFoundation.Git.Server.${typeKey}, Microsoft.TeamFoundation.Git.Server`, typeKey, errorCode: 0, eventId: 3000 } })
const listOf = (value: object[]): SourceAnswer => ({ status: 200, body: { count: value.length, value } })
const needs = (permission: GitPermission, who: GitCaller) => failed(403, `TF401027: You need the Git '${permission}' permission to perform this action. Details: identity '${who.name}', scope 'repository'.`, 'GitNeedsPermissionException')
const noObject = (id: string) => failed(404, `TF401175: The version descriptor <Commit: ${id} > could not be resolved to a version in the repository.`, 'GitUnresolvableToCommitException')

export function makePullRequest(c: GitContext, seed: AzurePullRequestSeed): FakePullRequest {
  const author = seed.author ?? { name: 'A Person', email: 'person@example.test' }
  const pr: FakePullRequest = {
    id: c.nextId(),
    source: seed.source,
    target: seed.target ?? 'main',
    title: seed.title ?? `Merge ${seed.source}`,
    description: seed.description ?? '',
    status: 'active',
    draft: seed.draft ?? false,
    labels: seed.labels ?? [],
    fork: seed.fork ?? false,
    author: { id: idOf(author.email), ...author },
    createdAt: c.now(),
    closedAt: null,
    mergeCommit: null,
    iterations: [],
    statuses: [],
    threads: [],
    votes: [],
  }
  c.pulls.push(pr)
  look(c, pr)
  return pr
}

/** The id of a person, made of their address. */
export const idOf = (email: string) => {
  const h = createHash('sha256').update(email.toLowerCase()).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}

/** A push to the source branch is one more iteration. */
export function look(c: GitContext, pr: FakePullRequest): void {
  if (pr.status !== 'active') return
  const head = c.git.head(pr.source)
  if (!head || pr.iterations.at(-1)?.head === head) return
  pr.iterations.push({ head, base: c.git.mergeBase(`${HEADS}${pr.target}`, head) ?? head, at: c.now() })
}

/** The type of the policy "Limit merge types". */
const MERGE_TYPES = 'fa4e907d-c16b-4a4c-9dfa-4916e5d171ab'
const unmet = (c: GitContext, pr: FakePullRequest) => c.policies.filter((p) => p.branch === pr.target && p.blocking !== false && p.type !== MERGE_TYPES && p.status !== 'approved' && p.status !== 'notApplicable')
/** Completes a pull request, as its button does; false when it conflicts. */
export function completePullRequest(c: GitContext, pr: FakePullRequest, o: { squash?: boolean; message?: string; deleteSource?: boolean } = {}): boolean {
  look(c, pr)
  const head = c.git.head(pr.source)
  const made = head && c.git.merge(pr.target, head, { message: o.message ?? `Merged PR ${pr.id}: ${pr.title}`, squash: o.squash })
  if (!made) return false
  Object.assign(pr, { status: 'completed', closedAt: c.now(), mergeCommit: made })
  if (o.deleteSource) c.git.setRef(`${HEADS}${pr.source}`, null, head)
  return true
}

const at = (unixIso: Date | string) => new Date(unixIso).toISOString()

export function answerGit(c: GitContext, who: GitCaller, request: SourceRequest, parts: string[]): SourceAnswer {
  const { git } = c
  const query = request.url.searchParams
  const area = (parts[0] ?? '').toLowerCase()
  const id = parts[1]
  const get = request.method === 'GET'
  const input = (): Record<string, any> => JSON.parse(Buffer.from(request.body).toString() || '{}')

  const commitJson = (info: CommitInfo) => {
    const when = at(info.committer.date)
    return { commitId: info.sha, treeId: info.tree, author: { name: info.author.name, email: info.author.email, date: at(info.author.date) }, committer: { name: 'A Person', email: 'person@example.test', date: when }, comment: info.message, parents: info.parents, url: `${c.url}/commits/${info.sha}`, remoteUrl: `${c.url}/commit/${info.sha}` }
  }
  const versionOf = (prefix: string): string | null => {
    const version = query.get(`${prefix}version`) ?? query.get(`${prefix}Version`) ?? ''
    const kind = query.get(`${prefix}versionType`) ?? 'branch'
    return git.commitOf(kind === 'commit' ? version : kind === 'tag' ? `refs/tags/${version}` : `${HEADS}${version}`)
  }

  if (area === 'trees' && id && get) {
    if (git.typeOf(id) !== 'tree') return failed(404, `TF401398: The tree ${id} could not be found.`, 'GitObjectDoesNotExistException')
    const entry = (e: TreeEntry) => ({ objectId: e.sha, relativePath: e.path, mode: e.mode.replace(/^0+/, ''), gitObjectType: e.type, url: `${c.url}/${e.type}s/${e.sha}`, size: e.size ?? 0 })
    const entries = git.tree(id, query.get('recursive') === 'true')!
    return { status: 200, body: { objectId: id, size: 0, treeEntries: entries.map(entry), url: `${c.url}/trees/${id}`, _links: {} } }
  }

  if (area === 'blobs' && id && get) {
    if (git.typeOf(id) !== 'blob') return failed(404, `TF401398: The blob ${id} could not be found.`, 'GitObjectDoesNotExistException')
    if (query.get('$format') === 'octetstream') return { status: 200, headers: { 'content-type': 'application/octet-stream' }, body: git.blob(id) }
    return { status: 200, body: { objectId: id, size: git.sizeOf(id), url: `${c.url}/blobs/${id}` } }
  }

  if (area === 'blobs' && !id && request.method === 'POST') {
    const ids = input() as unknown
    if (!Array.isArray(ids) || ids.some((i) => git.typeOf(String(i)) !== 'blob')) return failed(404, 'TF401398: A blob could not be found.', 'GitObjectDoesNotExistException')
    return { status: 200, headers: { 'content-type': 'application/zip' }, body: zipSync(Object.fromEntries(ids.map((i) => [String(i), new Uint8Array(git.blob(String(i)))]))) }
  }

  if (area === 'items' && get) {
    const commit = versionOf('versionDescriptor.')
    if (!commit) return noObject(query.get('versionDescriptor.version') ?? '')
    const path = (query.get('path') ?? query.get('scopePath') ?? '/').replace(/^\/|\/$/g, '')
    const found = git.entry(commit, path)
    if (!found) return failed(404, `TF401174: The item '/${path}' could not be found in the repository at the version specified by '<Commit: ${commit} >' (resolved to commit '${commit}').`, 'GitItemNotFoundException')
    if (query.get('$format') !== 'json') return found.type === 'blob' ? { status: 200, headers: { 'content-type': 'application/octet-stream' }, body: git.blob(found.sha) } : failed(400, 'The item is a folder.', 'InvalidArgumentValueException')
    return { status: 200, body: { objectId: found.sha, gitObjectType: found.type, commitId: git.lastCommitOf(commit, path || '.')?.sha ?? commit, path: `/${path}`, ...(found.type === 'tree' ? { isFolder: true } : {}), ...(found.mode === '120000' ? { isSymLink: true } : {}), url: `${c.url}/items/${path}` } }
  }

  if (area === 'commits' && get) {
    if (id) {
      const sha = /^[0-9a-f]{40}$/.test(id) ? git.commitOf(id) : null
      if (sha && parts[2] === 'statuses') {
        const all = (commitStatuses.get(git) ?? []).filter((s) => s.commit === sha)
        const shown = query.get('latestOnly') === 'true' ? all.filter((s) => !all.some((o) => o.name === s.name && o.genre === s.genre && o.id > s.id)) : all
        return listOf(shown.map((s) => ({ id: s.id, state: s.state, description: s.description, context: { name: s.name, genre: s.genre }, targetUrl: s.targetUrl, creationDate: at(new Date(s.at ?? c.now())) })))
      }
      return sha ? { status: 200, body: commitJson(git.commit(sha)!) } : noObject(id)
    }
    const from = versionOf('searchCriteria.itemVersion.')
    if (!from) return noObject(query.get('searchCriteria.itemVersion.version') ?? '')
    if (!query.has('searchCriteria.itemPath')) return listOf(git.history(from, Number(query.get('searchCriteria.$top') ?? 100), Number(query.get('searchCriteria.$skip') ?? 0)).map(commitJson))
    const path = (query.get('searchCriteria.itemPath') ?? '/').replace(/^\//, '')
    const newest = git.lastCommitOf(from, path || '.')
    return listOf(newest ? [commitJson(newest)] : [])
  }

  if (area === 'diffs' && id === 'commits' && get) {
    const [base, target] = (['base', 'target'] as const).map((side) => (query.get(`${side}VersionType`) === 'commit' ? git.commitOf(query.get(`${side}Version`) ?? '') : git.commitOf(`${HEADS}${query.get(`${side}Version`)}`)))
    if (!base || !target) return noObject(query.get(base ? 'targetVersion' : 'baseVersion') ?? '')
    const common = git.mergeBase(base, target)
    const from = query.get('diffCommonCommit') === 'false' ? base : (common ?? base)
    const all = entriesOf(git, from, target, c.url)
    const top = countOf(query.get('$top'), 100, 2_000)
    const skip = Number(query.get('$skip') ?? 0)
    const changes = all.slice(skip, skip + top)
    return { status: 200, body: { allChangesIncluded: skip + changes.length >= all.length, changeCounts: {}, changes, commonCommit: common, baseCommit: base, targetCommit: target, aheadCount: git.count(base, target), behindCount: git.count(target, base) } }
  }

  if (area === 'refs' && request.method === 'POST') {
    const list = JSON.parse(Buffer.from(request.body).toString()) as Array<{ name: string; oldObjectId: string; newObjectId: string }>
    return listOf(
      list.map((r) => {
        const made = r.oldObjectId === NOWHERE
        const status = !who.may(made ? 'CreateBranch' : 'GenericContribute')
          ? made ? 'createBranchPermissionRequired' : 'writePermissionRequired'
          : c.guarded.has(r.name.slice(HEADS.length)) ? 'rejectedByPolicy'
          : git.setRef(r.name, r.newObjectId === NOWHERE ? null : r.newObjectId, made ? null : r.oldObjectId, who.email ?? who.name) ? 'succeeded' : 'staleOldObjectId'
        return { ...r, repositoryId: null, updateStatus: status, success: status === 'succeeded' }
      }),
    )
  }

  if (area === 'pushes' && request.method === 'POST') return push(c, who, input())
  // PRQ-9: https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pushes/list, read 2026-12-31
  if (area === 'pushes' && request.method === 'GET' && !id) {
    const wanted = query.get('searchCriteria.refName') ?? ''
    const all = git.moves(wanted.slice(HEADS.length))
    const [skip, top] = [Number(query.get('$skip') ?? 0), Number(query.get('$top') ?? 100)]
    const identity = (by: string) => ({ displayName: by.split('@')[0], uniqueName: by, id: idOf(by), descriptor: by.includes('@') ? `aad.${idOf(by)}` : `aadsp.${idOf(by)}` })
    return listOf(all.slice(skip, skip + top).map((m, i) => ({
      pushId: all.length - skip - i, date: at(m.at), pushedBy: m.by === null ? null : identity(m.by), url: `${c.url}/pushes/${all.length - skip - i}`,
      ...(query.get('searchCriteria.includeRefUpdates') === 'true' ? { refUpdates: [{ repositoryId: null, name: wanted, oldObjectId: m.before ?? NOWHERE, newObjectId: m.after }] } : {}),
    })))
  }

  if (area === 'pullrequestquery' && request.method === 'POST') {
    const queries = (input().queries ?? []) as Array<{ type: string; items: string[] }>
    // `commit` finds what a pull request merged, so one that is open or abandoned is not found by its commits
    const has = (p: FakePullRequest, type: string, sha: string) => (type === 'lastMergeCommit' ? p.mergeCommit === sha : p.status === 'completed' && p.iterations.some((i) => i.head === sha || (git.isAncestor(sha, i.head) && !git.isAncestor(sha, i.base))))
    const results = queries.map((q) => Object.fromEntries(q.items.flatMap((sha) => {
      const found = git.commitOf(sha) ? c.pulls.filter((p) => has(p, q.type, sha)) : []
      return found.length > 0 ? [[sha, found.map((p) => { const { description, ...rest } = pullRequestJson(c, p); return { ...rest, ...(description ? { description: String(description).slice(0, 400) } : {}) } })]] : []
    })))
    return { status: 200, body: { queries, results } }
  }

  if (area === 'pullrequests') return pullRequests(c, who, request, parts.slice(1), input)

  return failed(404, `TF401174: ${request.method} ${parts.join('/')} is not in the fake.`, 'NotFoundException')
}

/** What differs, as `diffs/commits` lists it: the folders that changed too. */
function entriesOf(git: FakeGitRepository, from: string, to: string, url: string): object[] {
  const files = git.changes(from, to)
  const folders = new Set<string>()
  for (const f of files) for (const path of f.previous ? [f.path, f.previous] : [f.path]) for (let i = path.lastIndexOf('/'); i > 0; i = path.lastIndexOf('/', i - 1)) folders.add(path.slice(0, i))
  const out: Array<{ path: string; entry: object }> = []
  const treesOf = (commit: string) => new Map(git.tree(commit, true)!.flatMap((e) => (e.type === 'tree' ? [[e.path, e.sha] as const] : [])))
  const [before, after] = [treesOf(from), treesOf(to)]
  for (const path of folders) {
    const [was, is] = [before.get(path), after.get(path)]
    out.push({ path, entry: { item: { objectId: is ?? was, originalObjectId: was, gitObjectType: 'tree', commitId: to, path: `/${path}`, isFolder: true, url: `${url}/items/${path}` }, changeType: is ? (was ? 'edit' : 'add') : 'delete' } })
  }
  for (const f of files) for (const c of changeEntries(f)) out.push({ path: c.path, entry: { item: { objectId: c.after ?? c.before, originalObjectId: c.before ?? undefined, gitObjectType: f.mode === '160000' ? 'commit' : 'blob', commitId: to, path: `/${c.path}`, url: `${url}/items/${c.path}` }, changeType: c.kind, ...(c.from ? { sourceServerItem: `/${c.from}` } : {}) } })
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).map((e) => e.entry)
}

function changeEntries(f: TreeChange): Array<{ path: string; kind: string; before: string | null; after: string | null; from?: string }> {
  if (f.status === 'R')
    return [
      { path: f.path, kind: f.before === f.after ? 'rename' : 'edit, rename', before: f.before, after: f.after, from: f.previous! },
      { path: f.previous!, kind: 'delete, sourceRename', before: f.before, after: null },
    ]
  return [{ path: f.path, kind: f.status === 'A' ? 'add' : f.status === 'D' ? 'delete' : 'edit', before: f.before, after: f.after }]
}

function push(c: GitContext, who: GitCaller, body: Record<string, any>): SourceAnswer {
  const { git } = c
  const [update] = body.refUpdates as Array<{ name: string; oldObjectId: string }>
  const [commit] = body.commits as Array<{ comment: string; changes: Array<{ changeType: string; item: { path: string }; sourceServerItem?: string; newContent?: { content: string; contentType: string } }> }>
  if (!update || !commit) return failed(400, 'TF401028: A push needs one ref update and one commit.', 'InvalidArgumentValueException')
  if (!who.may('GenericContribute')) return needs('GenericContribute', who)
  const branch = update.name.slice(HEADS.length)
  const current = git.head(branch)
  if (current === null && !who.may('CreateBranch')) return needs('CreateBranch', who)
  if (c.guarded.has(branch)) return failed(403, 'TF402455: Pushes to this branch are not permitted; you must use a pull request to update this branch.', 'GitRefUpdateRejectedByPolicyException')
  // a new branch: the commit it starts at
  const parent = update.oldObjectId === NOWHERE ? null : git.commitOf(update.oldObjectId)
  if ((current ?? parent) !== parent) return failed(409, `TF401028: The reference '${update.name}' has already been updated by another client, so you cannot update it. Please try again.`, 'GitReferenceStaleException')
  const files: Record<string, string | Uint8Array | null> = {}
  for (const change of commit.changes) {
    const path = change.item.path.replace(/^\//, '')
    const there = parent ? git.entry(parent, path)?.type === 'blob' : false
    if (change.changeType === 'add' && there) return failed(400, `The path '${change.item.path}' specified in the add operation already exists. Please specify a new path.`, 'InvalidArgumentValueException')
    if (change.changeType !== 'add' && !there) return failed(400, `The path '${change.item.path}' specified in the ${change.changeType} operation does not exist.`, 'InvalidArgumentValueException')
    files[path] = change.changeType === 'delete' ? null : change.newContent!.contentType === 'base64encoded' ? Buffer.from(change.newContent!.content, 'base64') : change.newContent!.content
  }
  const sha = git.write(branch, files, { message: commit.comment, parent, at: new Date(c.now()), author: { name: who.name, email: 'nexgile@example.test' }, by: who.email ?? who.name })
  if (!sha) return failed(409, `TF401028: The reference '${update.name}' has already been updated by another client, so you cannot update it. Please try again.`, 'GitReferenceStaleException')
  return { status: 201, body: { commits: [{ commitId: sha, treeId: git.entry(sha, '')!.sha, comment: commit.comment, parents: parent ? [parent] : [], url: `${c.url}/commits/${sha}` }], refUpdates: [{ name: update.name, oldObjectId: current ?? NOWHERE, newObjectId: sha, repositoryId: null }], pushId: c.nextId(), date: at(new Date(c.now())), url: `${c.url}/pushes/1` } }
}

function pullRequestJson(c: GitContext, pr: FakePullRequest): Record<string, unknown> {
  look(c, pr)
  const head = pr.iterations.at(-1)?.head
  const target = c.git.head(pr.target)
  return {
    pullRequestId: pr.id, codeReviewId: pr.id, status: pr.status, title: pr.title, ...(pr.description ? { description: pr.description } : {}), isDraft: pr.draft,
    createdBy: { displayName: pr.author.name, uniqueName: pr.author.email, id: pr.author.id }, creationDate: at(new Date(pr.createdAt)),
    ...(pr.closedAt === null ? {} : { closedDate: at(new Date(pr.closedAt)) }),
    sourceRefName: `${HEADS}${pr.source}`, targetRefName: `${HEADS}${pr.target}`,
    mergeStatus: pr.status === 'active' && head && target && c.git.conflicts(target, head) ? 'conflicts' : 'succeeded',
    ...(head ? { lastMergeSourceCommit: { commitId: head, url: `${c.url}/commits/${head}` } } : {}),
    ...(target ? { lastMergeTargetCommit: { commitId: target } } : {}),
    ...(pr.mergeCommit ? { lastMergeCommit: { commitId: pr.mergeCommit } } : {}),
    ...(pr.fork ? { forkSource: { name: `${HEADS}${pr.source}`, repository: { id: idOf('fork') } } } : {}),
    ...(pr.autoComplete ? { autoCompleteSetBy: { id: pr.author.id, displayName: pr.author.name } } : {}),
    reviewers: pr.votes.map((v) => ({ id: v.id ?? idOf(v.email), displayName: v.name, uniqueName: v.email, vote: v.vote })), supportsIterations: true, url: `${c.url}/pullRequests/${pr.id}`,
  }
}

/**
 * `status: completed`, as a client that may not go around policies asks for it: the commit must be the branch's newest; a
 * branch policy that isn't met and a conflict leave the pull request open, which the answer says.
 */
function complete(c: GitContext, pr: FakePullRequest, body: Record<string, any>): SourceAnswer {
  if (pr.status !== 'active') return failed(409, `TF401181: The pull request cannot be edited due to its state.`, 'GitPullRequestNotEditableException')
  const head = c.git.head(pr.source)
  if (!body.lastMergeSourceCommit?.commitId) return failed(400, 'Invalid argument value. Parameter name: lastMergeSourceCommit', 'InvalidArgumentValueException')
  if (body.lastMergeSourceCommit.commitId !== head) return failed(409, `TF401192: The pull request could not be updated: its source branch has a newer commit than ${body.lastMergeSourceCommit.commitId}.`, 'GitPullRequestStaleException')
  const strategy = (body.completionOptions?.mergeStrategy ?? 'noFastForward') as FakeMergeStrategy
  const allowed = c.policies.find((p) => p.branch === pr.target && p.type === MERGE_TYPES)?.settings
  const key = `allow${strategy[0]!.toUpperCase()}${strategy.slice(1)}`
  const waits = unmet(c, pr).length > 0 || (allowed && allowed[key] !== true)
  if (waits) return { status: 200, body: { ...pullRequestJson(c, pr), mergeStatus: 'rejectedByPolicy' } }
  if (!completePullRequest(c, pr, { squash: strategy !== 'noFastForward', deleteSource: body.completionOptions?.deleteSourceBranch === true })) return { status: 200, body: pullRequestJson(c, pr) }
  return { status: 200, body: { ...pullRequestJson(c, pr), ...(pr.slowMerge ? { status: 'active', mergeStatus: 'queued' } : {}) } }
}

/** `_apis/policy/evaluations` for a pull request. */
export function policyEvaluations(c: GitContext, pr: FakePullRequest): SourceAnswer {
  return listOf(
    c.policies.filter((p) => p.branch === pr.target).map((p, n) => ({
      evaluationId: idOf(`evaluation:${pr.id}:${n}`),
      status: p.status,
      configuration: { id: n + 1, isEnabled: true, isBlocking: p.blocking !== false, isDeleted: false, type: { id: p.type }, settings: p.settings ?? {} },
      ...(p.buildId === undefined ? {} : { context: { buildId: p.buildId } }),
    })),
  )
}

/** `_apis/git/policy/configurations` for a branch: its policies, and the one that takes changes from pull requests only. */
export function policyConfigurations(c: GitContext, repositoryId: string, refName: string): SourceAnswer {
  const branch = refName.startsWith(HEADS) ? refName.slice(HEADS.length) : null
  const all = [...c.policies, ...[...c.guarded].map((guarded): FakePolicy => ({ branch: guarded, type: 'fa4e907d-c16b-4a4c-9dfa-4906e5d171dd', status: 'queued', settings: { minimumApproverCount: 1 } }))]
  return listOf(
    all.flatMap((p, n) => (p.branch !== branch ? [] : [{
      id: n + 1, revision: 1, isEnabled: true, isBlocking: p.blocking !== false, isDeleted: false, type: { id: p.type }, url: `${c.url}/policy/configurations/${n + 1}`,
      settings: { ...p.settings, scope: [{ refName: `${HEADS}${p.branch}`, matchKind: 'Exact', repositoryId }] },
    }])),
  )
}

/** PRQ-5: a person is named with every comment. */
const named = (who: GitCaller): Pick<FakeComment, 'by' | 'at'> => ({ at: new Date().toISOString(), ...(who.email ? { by: { displayName: who.name, uniqueName: who.email } } : {}) })

/** PRQ-5: where a thread stands in a later iteration: at the same text, the nearest one, or nowhere. */
function followed(c: GitContext, pr: FakePullRequest, t: FakeThread, wanted: number): FakeThread & { origin?: FakeThread['file'] } {
  const [file, iteration] = [t.file, pr.iterations[wanted - 1]]
  if (!iteration || !file || file.line === null || file.text === null || file.text === undefined || file.side === 'old' || iteration.head === file.commit) return t
  return { ...t, file: { ...file, ...movedTo(c.git, { side: 'new', commit: '', ...file, startLine: file.startLine ?? null, text: file.text }, iteration.head) }, origin: file }
}

const THREAD_STATUSES: unknown[] = ['unknown', 'active', 'fixed', 'wontFix', 'closed', 'byDesign', 'pending']

const placeJson = ({ line, startLine, side, text }: NonNullable<FakeThread['file']>): object =>
  line === null ? {} : side === 'old'
    ? { leftFileStart: { line: startLine ?? line, offset: 1 }, leftFileEnd: { line, offset: (text?.length ?? 1) + 1 } }
    : { rightFileStart: { line: startLine ?? line, offset: 1 }, rightFileEnd: { line, offset: (text?.length ?? 1) + 1 } }

/**
 * PRQ-3: the place of a thread (https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-threads/create, read 2026-12-31).
 * Azure DevOps takes any line of any file, also one that is not there: the text of the line that it then stands at tells a test.
 */
function placeOf(c: GitContext, pr: FakePullRequest, at: Record<string, any>, about: Record<string, any> | undefined): Pick<FakeThread, 'file' | 'context'> | string {
  const path = String(at.filePath ?? '')
  if (!path.startsWith('/')) return 'The path of the file does not begin with a slash.'
  const number = about?.iterationContext?.secondComparingIteration ?? pr.iterations.length
  const iteration = pr.iterations[number - 1]
  if (!iteration) return 'There is no such iteration.'
  const change = c.git.changes(iteration.base, iteration.head).findIndex((f) => `/${f.path}` === path)
  if (about?.changeTrackingId !== undefined && about.changeTrackingId !== change + 1) return 'The change is another one.'
  const [side, start, end] = at.leftFileEnd ? (['old', at.leftFileStart, at.leftFileEnd] as const) : (['new', at.rightFileStart, at.rightFileEnd] as const)
  const context = { iteration: number, change: about?.changeTrackingId ?? null }
  const file = { path: path.slice(1), side, commit: iteration.head }
  if (!end) return { context, file: { ...file, line: null, startLine: null, text: null } }
  if (![start?.line, start?.offset, end.line, end.offset].every((n) => Number.isInteger(n) && n >= 1) || start.line > end.line) return 'The lines and offsets begin at 1.'
  const was = c.git.changes(iteration.base, iteration.head)[change]
  const blob = side === 'new' ? c.git.entry(iteration.head, file.path)?.sha : c.git.entry(iteration.base, was?.previous ?? file.path)?.sha
  const text = blob ? (c.git.blob(blob).toString('utf8').split('\n')[end.line - 1] ?? null) : null
  return { context, file: { ...file, line: end.line, startLine: start.line === end.line ? null : start.line, text } }
}

function pullRequests(c: GitContext, who: GitCaller, request: SourceRequest, parts: string[], input: () => Record<string, any>): SourceAnswer {
  const query = request.url.searchParams
  const [number, what, item, , comment] = parts
  const get = request.method === 'GET'
  const json = (pr: FakePullRequest) => pullRequestJson(c, pr)
  if (!number) {
    if (get) {
      const wanted = { status: query.get('searchCriteria.status') ?? 'active', source: query.get('searchCriteria.sourceRefName'), target: query.get('searchCriteria.targetRefName') }
      const closedSince = query.get('searchCriteria.queryTimeRangeType') === 'closed' ? Date.parse(query.get('searchCriteria.minTime') ?? '') : NaN
      const found = c.pulls.filter((p) => (wanted.status === 'all' || p.status === wanted.status) && (!wanted.source || wanted.source === `${HEADS}${p.source}`) && (!wanted.target || wanted.target === `${HEADS}${p.target}`) && !((p.closedAt ?? Infinity) < closedSince))
      const skip = Number(query.get('$skip') ?? 0)
      // a list has the first 400 characters of a description only
      return listOf([...found].reverse().slice(skip, skip + Number(query.get('$top') ?? 101)).map(json).map((pr) => ({ ...pr, ...(typeof pr.description === 'string' ? { description: pr.description.slice(0, 400) } : {}) })))
    }
    if (!who.may('PullRequestContribute')) return needs('PullRequestContribute', who)
    const b = input()
    const [source, target] = [String(b.sourceRefName).slice(HEADS.length), String(b.targetRefName).slice(HEADS.length)]
    if (!c.git.head(source) || !c.git.head(target)) return failed(400, `TF401398: The pull request cannot be activated because the source and/or the target branch no longer exists, or the requested object does not exist.`, 'GitPullRequestCannotBeActivated')
    if (String(b.title ?? '').length > 400 || String(b.description ?? '').length > 4_000) return failed(400, 'Invalid argument value. Parameter name: A maximum length of 4000 characters is allowed.', 'InvalidArgumentValueException')
    const open = c.pulls.find((p) => p.status === 'active' && p.source === source && p.target === target)
    if (open) return failed(409, 'TF401179: An active pull request for the source and target branch already exists.', 'GitPullRequestExistsException')
    return { status: 201, body: json(makePullRequest(c, { source, target, title: b.title, description: b.description ?? '', draft: b.isDraft === true, author: { name: who.name, email: who.email ?? who.id } })) }
  }
  const pr = c.pulls.find((p) => String(p.id) === number)
  if (!pr) return failed(404, `TF401180: The requested pull request was not found.`, 'GitPullRequestNotFoundException')
  look(c, pr)
  if (!what) {
    if (get && pr.slowMerge) {
      pr.slowMerge--
      return { status: 200, body: { ...json(pr), ...(pr.slowMerge ? { status: 'active', mergeStatus: 'queued' } : {}) } }
    }
    if (get) return { status: 200, body: json(pr) }
    if (!who.may('PullRequestContribute')) return needs('PullRequestContribute', who)
    const b = input()
    if (typeof b.description === 'string' && b.description.length > 4_000) return failed(400, 'Invalid argument value. Parameter name: A maximum length of 4000 characters is allowed.', 'InvalidArgumentValueException')
    for (const key of ['title', 'description'] as const) if (typeof b[key] === 'string') pr[key] = b[key]
    // PRQ-10: an active one goes into another branch, which is one more iteration (`IterationReason.retarget`); an abandoned one is active again
    if (b.status === 'active' && pr.status === 'abandoned') Object.assign(pr, { status: 'active', closedAt: null })
    if (typeof b.targetRefName === 'string' && b.targetRefName !== `${HEADS}${pr.target}`) {
      const target = b.targetRefName.slice(HEADS.length)
      if (pr.status !== 'active' || !c.git.head(target)) return failed(400, `TF401398: The pull request cannot go into ${b.targetRefName}.`, 'GitPullRequestCannotBeRetargetedException')
      pr.target = target
      const head = c.git.head(pr.source)
      if (head) pr.iterations.push({ head, base: c.git.mergeBase(b.targetRefName, head) ?? head, at: c.now() })
    }
    if (b.status === 'abandoned') Object.assign(pr, { status: 'abandoned', closedAt: c.now() })
    if (b.status === 'completed') return complete(c, pr, b)
    return { status: 200, body: json(pr) }
  }
  const sub = what.toLowerCase()
  if (sub === 'iterations' && get) {
    if (!item) return listOf(pr.iterations.map((i, n) => ({ id: n + 1, createdDate: at(new Date(i.at ?? pr.createdAt)), sourceRefCommit: { commitId: i.head }, commonRefCommit: { commitId: i.base } })))
    const iteration = pr.iterations[Number(item) - 1]
    if (!iteration) return failed(404, 'TF401398: no such iteration.', 'GitPullRequestIterationNotFound')
    const all = c.git.changes(iteration.base, iteration.head)
    const top = countOf(query.get('$top'), 100, 2_000)
    const skip = Number(query.get('$skip') ?? 0)
    const part = all.slice(skip, skip + top)
    const more = skip + part.length < all.length
    return {
      status: 200,
      body: {
        changeEntries: part.map((f, n) => ({ changeTrackingId: skip + n + 1, changeId: skip + n + 1, item: { ...(f.after ? { objectId: f.after } : {}), ...(f.before ? { originalObjectId: f.before } : {}), path: `/${f.path}` }, changeType: changeEntries(f)[0]!.kind, ...(f.previous ? { originalPath: `/${f.previous}` } : {}) })),
        ...(more ? { nextSkip: skip + part.length, nextTop: top } : { nextSkip: 0, nextTop: 0 }),
      },
    }
  }
  if (sub === 'commits' && get && !item) {
    // the newest first; the last one of a page as the token of the next
    const last = pr.iterations.at(-1)
    const all = last ? c.git.history(last.head, c.git.count(last.base, last.head)) : []
    const from = Number(query.get('continuationToken') ?? 0)
    const top = countOf(query.get('$top'), 100, 1_000)
    const part = all.slice(from, from + top)
    return { ...listOf(part.map((i) => ({ commitId: i.sha, author: { name: i.author.name, email: i.author.email, date: at(i.author.date) }, comment: i.message, url: `${c.url}/commits/${i.sha}` }))), ...(from + top < all.length ? { headers: { 'x-ms-continuationtoken': String(from + top) } } : {}) }
  }
  // PRQ-5, PRQ-9 (https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-reviewers/create-pull-request-reviewer, read 2026-12-31): a vote, and only
  // one's own. The words of the refusals are not documented
  if (sub === 'reviewers') {
    const shown = (v: FakePullRequest['votes'][number]) => ({ id: v.id ?? idOf(v.email), displayName: v.name, uniqueName: v.email, vote: v.vote, reviewerUrl: `${c.url}/pullRequests/${pr.id}/reviewers/${v.id ?? idOf(v.email)}` })
    if (get && !item) return listOf(pr.votes.map(shown))
    if (!item || request.method !== 'PUT') return failed(405, 'Not in the fake.', 'NotSupportedException')
    if (!who.may('PullRequestContribute')) return needs('PullRequestContribute', who)
    const { vote = 0 } = input()
    if (![10, 5, 0, -5, -10].includes(vote)) return failed(400, 'The vote is not one of 10, 5, 0, -5 and -10.', 'InvalidArgumentValueException')
    if (item.toLowerCase() !== who.id.toLowerCase()) return failed(403, 'TF401186: You cannot record a vote for someone else.', 'GitPullRequestCannotVoteForOthersException')
    if (pr.status !== 'active') return failed(409, 'TF401181: The pull request cannot be edited due to its state.', 'GitPullRequestNotEditableException')
    const own = pr.votes.find((v) => (v.id ?? idOf(v.email)).toLowerCase() === who.id.toLowerCase())
    if (own) own.vote = vote
    else pr.votes.push({ id: who.id, name: who.name, email: who.email ?? who.id, vote })
    return { status: 200, body: shown(own ?? pr.votes.at(-1)!) }
  }
  if (sub === 'labels' && get) return listOf(pr.labels.map((name) => ({ id: idOf(name), name, active: true })))
  if (sub === 'statuses') {
    const shown = (s: FakeStatus) => ({ id: s.id, state: s.state, description: s.description, context: { name: s.name, genre: s.genre }, targetUrl: s.targetUrl, iterationId: s.iteration, creationDate: at(new Date(s.at ?? c.now())) })
    if (get) return listOf(pr.statuses.map(shown))
    if (!who.may('PullRequestContribute')) return needs('PullRequestContribute', who)
    const b = input()
    if (!['notSet', 'pending', 'succeeded', 'failed', 'error', 'notApplicable'].includes(b.state) || !b.context?.name) return failed(400, 'The status has no state or context.', 'InvalidArgumentValueException')
    const status: FakeStatus = { id: pr.statuses.length + 1, state: b.state, description: b.description ?? null, genre: b.context.genre ?? null, name: b.context.name, targetUrl: b.targetUrl ?? null, iteration: b.iterationId ?? null, at: c.now() }
    pr.statuses.push(status)
    return { status: 200, body: shown(status) }
  }
  if (sub === 'threads') {
    const wanted = Number(query.get('$iteration') ?? 0)
    const shown = (s: FakeThread) => shownOf(followed(c, pr, s, wanted))
    const shownOf = (t: FakeThread & { origin?: FakeThread['file'] }) => ({ id: t.id, status: t.status, isDeleted: t.deleted, threadContext: t.file ? { filePath: `/${t.file.path}`, ...placeJson(t.file) } : null, ...(t.context ? { pullRequestThreadContext: { iterationContext: { firstComparingIteration: t.context.iteration, secondComparingIteration: t.context.iteration }, changeTrackingId: t.context.change ?? 0, ...(t.origin ? { trackingCriteria: { firstComparingIteration: t.context.iteration, secondComparingIteration: wanted, origFilePath: `/${t.origin.path}`, ...Object.fromEntries(Object.entries(placeJson(t.origin)).map(([k, v]) => [`orig${k[0]!.toUpperCase()}${k.slice(1)}`, v])) } } : {}) } } : {}), comments: t.comments.map((m) => ({ id: m.id, parentCommentId: m.parent ?? 0, content: m.content, commentType: m.type, ...(m.at ? { publishedDate: m.at } : {}), ...(m.deleted ? { isDeleted: true } : {}), author: { id: m.author, ...m.by } })) })
    if (get && !item) return listOf(pr.threads.map(shown))
    if (!get && !who.may('PullRequestContribute')) return needs('PullRequestContribute', who)
    if (!item) {
      const b = input()
      const content = String(b.comments?.[0]?.content ?? '')
      if (!content || content.length > 150_000) return failed(400, 'The comment has no text, or more than 150000 characters.', 'InvalidArgumentValueException')
      if (b.status !== undefined && !THREAD_STATUSES.includes(b.status)) return failed(400, 'The status is not one of a thread.', 'InvalidArgumentValueException')
      const place = b.threadContext ? placeOf(c, pr, b.threadContext, b.pullRequestThreadContext) : {}
      if (typeof place === 'string') return failed(400, place, 'InvalidArgumentValueException')
      const thread: FakeThread = { id: c.nextId(), status: String(b.status ?? 'active'), deleted: false, comments: [{ id: 1, author: who.id, ...named(who), content, type: 'text' }], ...place }
      pr.threads.push(thread)
      return { status: 200, body: shown(thread) }
    }
    const found = pr.threads.find((t) => String(t.id) === item && !t.deleted)
    if (found && request.method === 'PATCH' && parts.length === 3) {
      const { status } = input()
      if (!THREAD_STATUSES.includes(status)) return failed(400, 'The status is not one of a thread.', 'InvalidArgumentValueException')
      found.status = status
      return { status: 200, body: shown(found) }
    }
    if (found && request.method === 'POST' && parts[3] === 'comments' && parts.length === 4) {
      const { content = '', parentCommentId = 0 } = input()
      if (!content || content.length > 150_000) return failed(400, 'The comment has no text, or more than 150000 characters.', 'InvalidArgumentValueException')
      const said: FakeComment = { id: Math.max(...found.comments.map((m) => m.id)) + 1, author: who.id, ...named(who), content: String(content), type: 'text', parent: Number(parentCommentId) }
      found.comments.push(said)
      return { status: 200, body: { id: said.id, parentCommentId: said.parent, content: said.content, commentType: 'text' } }
    }
    const own = found?.comments.find((m) => String(m.id) === comment)
    if (found && own && request.method === 'POST' && parts[5] === 'likes') {
      ;(found.likes ??= []).push(own.id)
      return { status: 200, body: {} }
    }
    if (!found || !own) return failed(404, 'TF401181: The comment thread or comment was not found.', 'GitPullRequestThreadNotFoundException')
    if (request.method !== 'PATCH') return failed(405, 'Not in the fake.', 'NotSupportedException')
    if (own.author !== who.id) return failed(403, 'TF401184: You cannot edit the comment of someone else.', 'GitPullRequestCommentCannotBeUpdatedException')
    own.content = String(input().content ?? '')
    return { status: 200, body: { id: own.id, content: own.content } }
  }
  return failed(404, `TF401174: ${parts.join('/')} is not in the fake.`, 'NotFoundException')
}
