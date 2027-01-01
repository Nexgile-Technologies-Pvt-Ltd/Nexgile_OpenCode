/**
 * What the rules of a repository are held against (PRQ-9): a pull request at one commit, read from its code host, and its review from our own tables.
 *
 * The host may get a push while this reads. So the newest commit and the branch are asked for first and last, and a pull request that moved meanwhile is read again.
 */
import type { ApprovalConditions } from '@nexgile/platform-client'
import { hostFailureOf } from '../../specs/repo-sync/host-errors.ts'
import type { GitHostClient, GitTreeEntry, RepoRef } from '../../specs/repo-sync/git-host.ts'
import type { FileToRead } from '../../specs/repo-sync/request-to-read.ts'
import type { PullRequestProvider } from '../../pull-requests/hosts/index.ts'
import type { ReviewEnv } from '../env.ts'
import { HostTrouble, type BranchPush, type OwnAccount, type PullRequestData, type ReviewHost } from '../host.ts'
import { matcherOf } from '../patterns.ts'
import { filesOf, refOf, troubleOf } from '../rules-source.ts'
import type { ReviewRepositoryRow } from '../store.ts'
import { OWNER_PLACES, ownersAt, type OwnerOf } from './owners.ts'
import { pathsOf, pushersOf, type Modes, type PullRequestSeen } from './rules.ts'

/** GitHub and Bitbucket give the first hundred of a commit's checks here. */
const CHECKS_CUT = 100
const COMMITS_MAX = 250
/** One more than a rule may approve, so that a longer list is known as one. */
const FILES_READ = 51
/** No folder of a repository has this name: only the single files are looked for. */
const NO_FOLDER = '.nexgile-no-folder'

export type FactsEnv = Pick<ReviewEnv, 'files' | 'requests' | 'github'>

export interface Facts {
  pr: Omit<PullRequestSeen, 'review' | 'hasOwnCommits' | 'usIsPerson' | 'isReviewed'>
  /** Its commits, for those that an agent made. Null: not all are known. */
  commits: Array<{ sha: string; isOurs: boolean }> | null
}

/** The pull request moved while it was read: it is read again. */
const moved = (): HostTrouble => new HostTrouble('away', 'approval.facts', null, 'moved')

const read = async <T>(op: string, run: () => Promise<T>): Promise<T> => {
  try {
    return await run()
  } catch (err) {
    throw hostFailureOf(err) ? troubleOf(err, op) : err
  }
}

async function entriesAt(client: GitHostClient, ref: RepoRef, treeSha: string, paths: readonly string[]): Promise<{ entries: GitTreeEntry[]; truncated: boolean }> {
  return client.entriesAt ? client.entriesAt(ref, treeSha, paths) : client.readTreeListing(ref, treeSha, [NO_FOLDER], paths)
}

/** The modes of the files on both sides, and who owns them on the branch that they go into. */
async function sidesOf(client: GitHostClient, ref: RepoRef, provider: string, data: PullRequestData, files: readonly FileToRead[]): Promise<{ modes: Map<string, Modes> | null; ownerOf: OwnerOf | null }> {
  const paths = [...new Set(files.flatMap(pathsOf))]
  const [base, head] = [await client.getBranchHead(ref, data.baseRef), await client.getCommit(ref, data.headSha)]
  if (!base || !head) throw moved()
  const before = await entriesAt(client, ref, base.treeSha, [...paths, ...OWNER_PLACES.filter((p) => !paths.includes(p))])
  const after = await entriesAt(client, ref, head.treeSha, paths)
  const ownerOf = await ownersAt(client, ref, base.commitSha, before.entries, provider === 'gitlab' ? 'gitlab' : 'github')
  if (before.truncated || after.truncated) return { modes: null, ownerOf: before.truncated ? null : ownerOf }
  const at = (entries: readonly GitTreeEntry[]) => new Map(entries.map((e) => [e.path, e.type === 'commit' ? '160000' : e.type === 'tree' ? '040000' : e.mode]))
  const [was, is] = [at(before.entries), at(after.entries)]
  return { modes: new Map(paths.map((p) => [p, { before: was.get(p) ?? null, after: is.get(p) ?? null }])), ownerOf }
}

/** Who pushed the commits. What the connection may not see is not known, and then no rule for certain accounts approves; the others go on. */
async function pushersAt(host: ReviewHost, data: PullRequestData, commits: readonly string[]): Promise<Facts['pr']['pushers']> {
  const among = (pushes: readonly BranchPush[]) => pushersOf(pushes, data.headSha, commits)
  try {
    return among((await host.approvals.pushes(data, (soFar) => among(soFar) !== null)) ?? [])
  } catch (err) {
    if (err instanceof HostTrouble && err.kind === 'lost') return null
    throw err
  }
}

/**
 * Reads what the rules need. `us`: who approves for us there. A pull request whose files fit no rule is not read further: what is left out then changes nothing.
 * Rejects with {@link HostTrouble}.
 */
export async function readFacts(env: FactsEnv, orgId: string, repository: ReviewRepositoryRow, host: ReviewHost, data: PullRequestData, us: OwnAccount | null, rules: readonly Pick<ApprovalConditions, 'paths' | 'authors'>[]): Promise<Facts> {
  const { number, headSha } = data
  const place = { id: repository.id, installationId: repository.installationId!, provider: repository.provider as PullRequestProvider, fullName: repository.fullName }
  const requests = env.requests(orgId, place)
  const client = filesOf(env, orgId, repository, 'read')
  if (!client) throw new HostTrouble('lost', 'approval.host')
  const request = await read('approval.request', () => requests.requestToRead(number))
  if (!request) throw moved()
  const { files, isMore } = await read('approval.files', () => requests.filesToRead(number, FILES_READ))
  const fitting = isMore || files.length === 0 || data.fork ? [] : rules.filter((r) => {
    const isNamed = matcherOf(r.paths)
    return files.every((f) => pathsOf(f).every(isNamed))
  })
  const mayFit = fitting.length > 0
  const none = { modes: new Map<string, Modes>(), ownerOf: () => null }
  const { modes, ownerOf } = mayFit ? await read('approval.trees', () => sidesOf(client, refOf(orgId, repository), repository.provider, data, files)) : none
  let commits: Facts['commits'] = []
  let authorMayWrite: boolean | null = null
  let pushers: Facts['pr']['pushers'] = null
  if (mayFit) {
    const bot = await env.github.botLogin()
    const listed = await read('approval.commits', () => requests.commitsToRead(number, COMMITS_MAX))
    commits = listed.isMore || listed.commits.length === 0 ? null : listed.commits.map((c) => ({ sha: c.sha, isOurs: bot !== null && c.author?.toLowerCase() === bot.toLowerCase() }))
    const { author } = request
    if (author && !request.isByProgram) authorMayWrite = await host.mayWrite({ login: author.login ?? '', accountId: author.id ?? '' })
    if (commits !== null && fitting.some((r) => r.authors.length > 0)) pushers = await pushersAt(host, data, commits.map((c) => c.sha))
  }
  const checks = mayFit && host.approvals.checks ? await host.approvals.checks(number, headSha) : request.checks
  const last = await host.readPullRequest(number)
  if (last?.headSha !== headSha || last.baseRef !== data.baseRef || last.state !== 'open') throw moved()
  return {
    pr: {
      headSha, us, files, modes, ownerOf, authorMayWrite, checks: checks ?? [], isDraft: data.draft || last.draft, fork: data.fork, author: request.author, isByProgram: request.isByProgram, pushers, moreFiles: isMore,
      moreChecks: checks === null || checks.length >= CHECKS_CUT, reviewers: request.reviewers,
    },
    commits,
  }
}
