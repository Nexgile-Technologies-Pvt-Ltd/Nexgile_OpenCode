/**
 * RPO-4 (#973): the pull requests of a Bitbucket Data Center server for a thread, over its REST API below `<address>/rest`
 * (Atlassian's description of 8.19, 9.4 and 10.0, https://developer.atlassian.com/server/bitbucket/rest/, read 2026-12-23):
 *
 * - Commits have their whole ids, also in a list of pull requests, which has the reviewers too.
 * - What changes a pull request names the version that was read, and is refused (409) when it is another one by then. So a
 *   merge that was asked for with an older head is refused by the server too, because new commits make a new version.
 * - The ways to merge are a setting of the repository; the comments come from the activities, the newest first.
 * - A server says what is in the way of a merge as a text of each merge check, in its own language: a missing approval is
 *   told from the others by its word in English.
 * - Atlassian: "You can't use a token to merge a pull request as the merge creates a commit"
 *   (https://confluence.atlassian.com/bitbucketserver/http-access-tokens-939515499.html). It is tried all the same, for the
 *   servers that take a person's token, and the refusal says what to do.
 */
import { bitbucketStatusAt, type CheckAt } from '@nexgile/shared/threads/check-at'
import { bitbucketBuildsOf, bitbucketServerMergeChecksOf } from '@nexgile/shared/threads/host-checks'
import { Kept } from '../host-pull-requests.ts'
import { cutText, type HostAnswer, type HostMethod } from '../host-rest.ts'
import {
  BITBUCKET_DESCRIPTION_CUT, BITBUCKET_DESCRIPTION_MAX, BITBUCKET_TITLE_MAX, BitbucketApiError, obj, text, valuesOf,
  type BitbucketBuild, type BitbucketClient, type BitbucketComment, type BitbucketMergeChecks, type BitbucketPerson, type BitbucketPr, type BitbucketRepoRef, type BitbucketRest,
} from './client.ts'

const enc = encodeURIComponent
const HEADS = 'refs/heads/'
const STATES = { OPEN: 'open', MERGED: 'merged', DECLINED: 'closed' } as const
/** Pages of 100 activities that are read of one pull request: the newest ones. */
const ACTIVITY_PAGES = 5
/** Tries to change what somebody else changes at the same time. */
const CHANGE_TRIES = 3
/** How long the ways to merge of a repository are taken as they were read. */
const SETTINGS_FRESH_MS = 10 * 60_000

/** What the card says when the server does not let the token merge. */
export const BITBUCKET_MERGE_ELSEWHERE = 'Bitbucket does not let an access token merge a pull request: merge it on its page in Bitbucket.'

type Json = Record<string, unknown>
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : [])

function personOf(v: unknown): BitbucketPerson {
  const o = obj(v)
  return { id: typeof o.id === 'number' ? String(o.id) : '', login: text(o.name) ?? text(o.displayName) ?? 'somebody', program: o.type !== 'NORMAL' }
}
/** The page of a pull request. */
const pageOf = (r: BitbucketRepoRef, number: number) => {
  const [project, repository] = r.fullName.split('/')
  return `${r.webBase}/projects/${enc(project!)}/repos/${enc(repository!)}/pull-requests/${number}`
}

/**
 * The person with this user name, as a server shows them: a server can be set to take commits only from the one who pushes
 * them. Null for somebody whose address it does not show.
 */
export async function serverPerson(api: BitbucketRest, r: BitbucketRepoRef, username: string): Promise<{ name: string; email: string } | null> {
  const user = valuesOf((await api.request('current_user', r, 'GET', `/api/latest/users?filter=${enc(username)}&limit=100`)).json).find(u => u.name === username)
  const email = text(user?.emailAddress)
  return email ? { name: text(user!.displayName) ?? username, email } : null
}

export class BitbucketServerClient implements BitbucketClient {
  private readonly settings: Kept<Pick<BitbucketPr, 'strategies' | 'defaultStrategy'>>

  constructor(private readonly api: BitbucketRest) {
    this.settings = new Kept(SETTINGS_FRESH_MS, () => api.rest.now())
  }

  async pullRequestForBranch(r: BitbucketRepoRef, branch: string): Promise<BitbucketPr | undefined> {
    const a = await this.request('pr_for_branch', r, 'GET', `/pull-requests?direction=OUTGOING&at=${enc(HEADS + branch)}&state=ALL&order=NEWEST&limit=50`)
    // the pull request of a fork is listed there, not here; one that this repository made in the one it was forked from is not its own
    const own = valuesOf(a.json).filter(p => obj(p.fromRef).id === HEADS + branch && obj(obj(p.fromRef).repository).id === obj(obj(p.toRef).repository).id)
    const found = own.find(p => p.state === 'OPEN') ?? own.sort((x, y) => Number(y.id) - Number(x.id))[0]
    return found && this.prOf('pr_for_branch', r, a, found)
  }

  async createPullRequest(r: BitbucketRepoRef, o: { source: string; target?: string; title: string; description: string }): Promise<BitbucketPr> {
    // the server takes no pull request without it
    const target = o.target ? HEADS + o.target : text(obj((await this.request('default_branch', r, 'GET', '/default-branch')).json).id)
    if (!target) throw new BitbucketApiError('pr_create', null, 'The repository has no default branch.')
    const a = await this.request('pr_create', r, 'POST', '/pull-requests', {
      title: o.title.slice(0, BITBUCKET_TITLE_MAX).replace(/[\uD800-\uDBFF]$/, ''),
      description: cutText(o.description, BITBUCKET_DESCRIPTION_MAX, BITBUCKET_DESCRIPTION_CUT),
      fromRef: { id: HEADS + o.source },
      toRef: { id: target },
    })
    return this.prOf('pr_create', r, a)
  }

  async pullRequest(r: BitbucketRepoRef, number: number): Promise<BitbucketPr> {
    return this.prOf('pr_get', r, await this.request('pr_get', r, 'GET', this.pr(number)))
  }

  updateDescription(r: BitbucketRepoRef, number: number, description: string): Promise<void> {
    return this.change(r, number, () => ({ description: cutText(description, BITBUCKET_DESCRIPTION_MAX, BITBUCKET_DESCRIPTION_CUT) }))
  }

  setTargetBranch(r: BitbucketRepoRef, number: number, branch: string): Promise<void> {
    return this.change(r, number, pr => ({ description: text(pr.description) ?? '', toRef: { id: HEADS + branch } }))
  }

  async reopen(r: BitbucketRepoRef, number: number): Promise<void> {
    const pr = obj((await this.request('pr_get', r, 'GET', this.pr(number))).json)
    await this.request('pr_update', r, 'POST', `${this.pr(number)}/reopen?version=${pr.version}`, { version: pr.version })
  }

  private async change(r: BitbucketRepoRef, number: number, fields: (pr: Json) => Json): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      const pr = obj((await this.request('pr_get', r, 'GET', this.pr(number))).json)
      // what is not sent is taken away
      const reviewers = list(pr.reviewers).flatMap(p => (text(obj(p.user).name) ? [{ user: { name: obj(p.user).name } }] : []))
      try {
        await this.request('pr_update', r, 'PUT', this.pr(number), { id: number, version: pr.version, title: pr.title, reviewers, ...fields(pr), ...(typeof pr.draft === 'boolean' ? { draft: pr.draft } : {}) })
        return
      } catch (error) {
        if (!(error instanceof BitbucketApiError) || error.code !== 'moved' || attempt >= CHANGE_TRIES) throw error
      }
    }
  }

  async builds(r: BitbucketRepoRef, sha: string): Promise<BitbucketBuild[]> {
    // of the commit, in whatever repository of the server; the newer addresses answer one build of a key that one knows
    const a = await this.api.request('pr_statuses', r, 'GET', `/build-status/latest/commits/${enc(sha)}?limit=100`)
    return bitbucketBuildsOf(a.json)
  }

  async statusAt(r: BitbucketRepoRef, sha: string, name: string): Promise<CheckAt> {
    return bitbucketStatusAt((await this.api.request('commit_statuses', r, 'GET', `/build-status/latest/commits/${enc(sha)}?limit=100`)).json, name)
  }

  async mergeChecks(r: BitbucketRepoRef, number: number): Promise<BitbucketMergeChecks | null> {
    try {
      return bitbucketServerMergeChecksOf((await this.request('pr_checks', r, 'GET', `${this.pr(number)}/merge`)).json)
    } catch (error) {
      if (error instanceof BitbucketApiError && error.code !== 'sign_in' && error.code !== 'no_token') return null
      throw error
    }
  }

  async comments(r: BitbucketRepoRef, number: number): Promise<BitbucketComment[]> {
    const threads = new Map<number, { comment: Json; anchor: Json }>()
    for (let page = 0, start = 0; page < ACTIVITY_PAGES; page++) {
      const json = obj((await this.request('pr_comments', r, 'GET', `${this.pr(number)}/activities?limit=100&start=${start}`)).json)
      for (const a of valuesOf(json)) {
        const comment = obj(a.comment)
        // the first of a thread, with its answers in it; what was said about it later is an activity of its own
        if (a.action === 'COMMENTED' && typeof comment.id === 'number' && !threads.has(comment.id)) threads.set(comment.id, { comment, anchor: obj(a.commentAnchor ?? comment.anchor) })
      }
      if (json.isLastPage !== false || typeof json.nextPageStart !== 'number' || json.nextPageStart <= start) break
      start = json.nextPageStart
    }
    const out: Array<BitbucketComment & { at: number }> = []
    const seen = new Set<number>()
    for (const [threadId, { comment, anchor }] of threads) {
      const resolved = comment.threadResolved === true || comment.state === 'RESOLVED'
      const add = (c: Json, depth: number): void => {
        const body = text(c.text)
        if (typeof c.id === 'number' && !seen.has(c.id) && c.state !== 'PENDING' && body) {
          seen.add(c.id)
          out.push({ id: c.id, author: personOf(c.author), body, threadId, resolved, path: text(anchor.path), line: typeof anchor.line === 'number' ? anchor.line : null, url: `${pageOf(r, number)}/overview?commentId=${c.id}`, at: Number(c.createdDate) || 0 })
        }
        if (depth < 100) for (const answer of list(c.comments)) add(answer, depth + 1)
      }
      add(comment, 0)
    }
    return out.sort((a, b) => a.at - b.at || a.id - b.id).map(({ at: _, ...c }) => c)
  }

  async addComment(r: BitbucketRepoRef, number: number, body: string, to?: number): Promise<string | undefined> {
    const { json } = await this.request('pr_comment_create', r, 'POST', `${this.pr(number)}/comments`, { text: body, ...(to === undefined ? {} : { parent: { id: to } }) })
    const { id } = obj(json)
    return typeof id === 'number' ? `${pageOf(r, number)}/overview?commentId=${id}` : undefined
  }

  async merge(r: BitbucketRepoRef, pr: BitbucketPr, strategy: string): Promise<void> {
    try {
      await this.request('pr_merge', r, 'POST', `${this.pr(pr.number)}/merge?version=${pr.version}`, { version: pr.version, strategyId: strategy })
    } catch (error) {
      if (error instanceof BitbucketApiError && (error.status === 401 || error.status === 403) && error.code !== 'sign_in') throw new BitbucketApiError(error.op, error.status, BITBUCKET_MERGE_ELSEWHERE, 'scope')
      throw error
    }
  }

  async isPrivate(r: BitbucketRepoRef): Promise<boolean> {
    const repository = obj((await this.request('repository', r, 'GET', '')).json)
    // everything in a public project is
    return repository.public !== true && obj(repository.project).public !== true
  }

  /** Every answer names the account of the token; that of a project or a repository has one too. */
  async viewer(r: BitbucketRepoRef): Promise<BitbucketPerson | null> {
    const { headers } = await this.request('current_user', r, 'GET', '')
    const name = headers.get('x-ausername')
    if (!name) return null
    let login = name
    try {
      login = decodeURIComponent(name)
    } catch {
      // as it is
    }
    return { id: headers.get('x-auserid') ?? '', login, program: false }
  }

  private async prOf(op: string, r: BitbucketRepoRef, a: HostAnswer, o: Json = obj(a.json)): Promise<BitbucketPr> {
    const [source, target] = [obj(o.fromRef), obj(o.toRef)]
    const branch = (ref: Json) => (typeof ref.id === 'string' && ref.id.startsWith(HEADS) ? ref.id.slice(HEADS.length) : null)
    const [sourceBranch, targetBranch] = [branch(source), branch(target)]
    const state = STATES[o.state as keyof typeof STATES]
    if (typeof o.id !== 'number' || !state || !sourceBranch || !targetBranch) throw new BitbucketApiError(op, a.status, 'Bitbucket answered an unreadable pull request.')
    const reviewers = list(o.reviewers)
    const { commentCount, resolvedTaskCount, openTaskCount } = obj(o.properties)
    return {
      number: o.id,
      title: text(o.title) ?? '',
      description: text(o.description) ?? '',
      state,
      draft: o.draft === true,
      url: pageOf(r, o.id),
      sourceBranch,
      targetBranch,
      headSha: text(source.latestCommit),
      baseSha: text(target.latestCommit),
      ...(state === 'open' ? await this.waysToMerge(r) : { strategies: [], defaultStrategy: null }),
      verdicts: reviewers.flatMap(p => (p.status === 'APPROVED' || p.status === 'NEEDS_WORK' ? [{ person: personOf(p.user), approved: p.status === 'APPROVED' }] : [])),
      reviewers: reviewers.map(p => personOf(p.user).id),
      commentsAt: [o.updatedDate, commentCount, openTaskCount, resolvedTaskCount].map(String).join(' '),
      ...(typeof o.version === 'number' ? { version: o.version } : {}),
    }
  }

  private waysToMerge(r: BitbucketRepoRef): Promise<Pick<BitbucketPr, 'strategies' | 'defaultStrategy'>> {
    return this.settings.get(`${r.apiBase} ${r.fullName}`.toLowerCase(), async () => {
      try {
        const { strategies, defaultStrategy } = obj(obj((await this.request('pr_settings', r, 'GET', '/settings/pull-requests')).json).mergeConfig)
        return { strategies: list(strategies).flatMap(s => (s.enabled !== false && text(s.id) ? [text(s.id)!] : [])), defaultStrategy: text(obj(defaultStrategy).id) }
      } catch (error) {
        if (error instanceof BitbucketApiError && (error.code === 'scope' || error.status === 401 || error.status === 403 || error.status === 404) && error.code !== 'sign_in') return { strategies: [], defaultStrategy: null }
        throw error
      }
    })
  }

  private pr(number: number): string {
    if (!Number.isInteger(number) || number <= 0) throw new BitbucketApiError('pr', null, `#${number} is not a pull request.`)
    return `/pull-requests/${number}`
  }

  private request(op: string, r: BitbucketRepoRef, method: HostMethod, path: string, body?: unknown): Promise<HostAnswer> {
    const [project, repository] = r.fullName.split('/')
    return this.api.request(op, r, method, `/api/latest/projects/${enc(project!)}/repos/${enc(repository!)}${path}`, body)
  }
}
