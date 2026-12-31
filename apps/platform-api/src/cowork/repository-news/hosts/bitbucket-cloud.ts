/**
 * Bitbucket Cloud's news of a repository (AUT-3), with the token of the connection. https://developer.atlassian.com/cloud/bitbucket/rest/, read on 2026-12-31:
 *
 * - `pullrequests` (open, and those that were merged since then); it knows no labels
 * - `pullrequests/activity`: comments, approvals and requested changes of all pull requests in one list, the newest first
 * - what finished checks say is a status of a commit (`commit/{sha}/statuses`), which its own Pipelines write as other programs do: the newest commits of
 *   the branches that moved last are asked, and those that a message named
 * - `deployments` with `environments` (needs `pipeline`)
 * - no releases, and no issues any more: they were taken away on 20 August 2026
 */
import { CLOUD_SCOPES } from '../../../modules/git/bitbucket/cloud.ts'
import { BitbucketHostRequestError, type BitbucketHostClient } from '../../../specs/repo-sync/bitbucket-host-client.ts'
import {
  idOf, list, momentOf, NEWS_MAX, numberOf, obj, person, textOf, webOf, type CheckNow, type CommentNow, type DeploymentNow, type EndWord, type NewsHost, type NewsPerson, type Obj, type PullNow, type ReviewNow,
} from '../shape.ts'

const enc = encodeURIComponent
/** Branches whose newest commit is asked for its checks. */
const BRANCHES_READ = 20
const PAGE = 50
export const BITBUCKET_ENDED: Readonly<Record<string, EndWord>> = { SUCCESSFUL: 'passed', FAILED: 'failed', STOPPED: 'stopped', CANCELLED: 'stopped' }

export const bitbucketPerson = (v: unknown): NewsPerson | null => {
  const user = obj(v)
  return person(user.uuid ?? user.account_id, user.nickname, user.display_name, user.type === 'app_user' || user.type === 'team')
}

export function bitbucketPull(raw: Obj): PullNow | null {
  const [source, target] = [obj(raw.source), obj(raw.destination)]
  const [number, base, head] = [numberOf(raw.id), textOf(obj(target.branch).name), textOf(obj(source.branch).name)]
  if (!number || !base || !head) return null
  const isMerged = raw.state === 'MERGED'
  return {
    number, title: textOf(raw.title) ?? `#${number}`, text: textOf(obj(raw.summary).raw) ?? textOf(raw.description) ?? '', author: bitbucketPerson(raw.author), base, head, sha: textOf(obj(source.commit).hash), labels: [],
    isDraft: raw.draft === true, state: isMerged ? 'merged' : raw.state === 'OPEN' ? 'open' : 'closed', isFromFork: idOf(obj(source.repository).uuid) !== idOf(obj(target.repository).uuid),
    link: webOf(obj(obj(raw.links).html).href), openedAt: momentOf(raw.created_on), mergedAt: isMerged ? (momentOf(raw.closed_on) ?? momentOf(raw.updated_on)) : null, changedAt: momentOf(raw.updated_on), reviews: null,
  }
}

/** The items of a list of a repository. The host answers 404 for one that it does not keep for this repository, and for all of them when the repository is gone: that has to be told. */
export async function itemsOfRepository(client: Pick<BitbucketHostClient, 'find' | 'pages'>, op: string, path: string, max: number, init: { scope: string }): Promise<Obj[]> {
  const page = await client.pages(`news.${op}`, path, max, init)
  if (!page && !(await client.find('news.repository', ''))) throw new BitbucketHostRequestError('news.repository', 404, 'The repository is not there, or the connection does not see it.', false)
  return page?.items ?? []
}

export function bitbucketCloudNews(client: Pick<BitbucketHostClient, 'find' | 'pages'>): NewsHost {
  const READS = { scope: CLOUD_SCOPES.read }
  const REQUESTS = { scope: CLOUD_SCOPES.readRequests }
  const PIPELINES = { scope: 'pipeline' }
  const read = (op: string, path: string, init: { scope: string }, max = NEWS_MAX) => itemsOfRepository(client, op, path, max, init)
  /** Everything that people said, back to `since`. The list is sorted by time. */
  const activity = async (since: Date): Promise<Obj[]> => {
    const said = await read('activity', `/pullrequests/activity?pagelen=${PAGE}`, REQUESTS)
    const when = (a: Obj) => momentOf(obj(a.approval).date) ?? momentOf(obj(a.changes_requested).date) ?? momentOf(obj(a.comment).created_on) ?? momentOf(obj(a.update).date)
    return said.filter((a) => (when(a)?.getTime() ?? 0) >= since.getTime())
  }

  return {
    async pulls(since, want) {
      const at = enc(`state="MERGED" AND updated_on>=${since.toISOString()}`)
      const [open, merged, said] = await Promise.all([
        read('pull_requests', `/pullrequests?q=${enc('state="OPEN"')}&sort=-updated_on&pagelen=${PAGE}`, REQUESTS),
        read('pull_requests', `/pullrequests?q=${at}&sort=-updated_on&pagelen=${PAGE}`, REQUESTS),
        want.reviews ? activity(since) : [],
      ])
      const reviews = new Map<number, ReviewNow[]>()
      for (const a of said) {
        const [word, mark] = a.approval ? (['approved', obj(a.approval)] as const) : (['changes_requested', obj(a.changes_requested)] as const)
        const [number, by, on] = [numberOf(obj(a.pull_request).id) ?? numberOf(obj(mark.pullrequest).id), bitbucketPerson(mark.user), momentOf(mark.date)]
        if (!number || !by || !on) continue
        // the list names each with its time, which makes it a thing of its own
        reviews.set(number, [...(reviews.get(number) ?? []), { by, said: word, text: '', id: `${number}:${by.id ?? by.login}:${word}:${on.getTime()}`, at: on }])
      }
      return [...open, ...merged].flatMap((raw) => {
        const pull = bitbucketPull(raw)
        return pull ? [{ ...pull, reviews: want.reviews ? (reviews.get(pull.number) ?? []) : null }] : []
      })
    },
    comments: async (since) =>
      (await activity(since)).flatMap((a): CommentNow[] => {
        const c = obj(a.comment)
        const request = Object.keys(obj(a.pull_request)).length > 0 ? obj(a.pull_request) : obj(c.pullrequest)
        const [id, at, number] = [idOf(c.id), momentOf(c.created_on), numberOf(request.id)]
        return id && at && number && c.deleted !== true
          ? [{ id, on: 'pull_request', number, title: textOf(request.title), text: textOf(obj(c.content).raw) ?? '', by: bitbucketPerson(c.user), at, link: webOf(obj(obj(c.links).html).href) }]
          : []
      }),
    titleOf: async (_on, number) => textOf((await client.find('news.title', `/pullrequests/${number}?fields=title`, REQUESTS))?.title),
    async checks(since, { commits, newest = BRANCHES_READ }) {
      const branches = await read('branches', `/refs/branches?sort=-target.date&pagelen=${newest}&fields=next,values.name,values.target.hash`, READS, newest)
      const heads = new Map(branches.map((b) => [textOf(obj(b.target).hash) ?? '', textOf(b.name)]))
      const out: CheckNow[] = []
      for (const sha of new Set([...commits, ...heads.keys()].filter(Boolean))) {
        for (const s of await read('statuses', `/commit/${enc(sha)}/statuses?pagelen=${PAGE}`, READS)) {
          const [key, result, at] = [textOf(s.key), BITBUCKET_ENDED[textOf(s.state) ?? ''], momentOf(s.updated_on)]
          if (!key || !result || !at || at < since) continue
          const branch = textOf(s.refname) ?? [...heads].find(([head]) => head.startsWith(sha) || sha.startsWith(head))?.[1] ?? null
          out.push({ id: `${sha.slice(0, 12)}:${key}:${at.getTime()}`, name: textOf(s.name) ?? key, result, branch, sha: textOf(obj(s.commit).hash) ?? sha, number: null, by: null, at, link: webOf(s.url), isOfFork: false })
        }
      }
      return out
    },
    releases: async () => [],
    async deployments(since) {
      const newest = await read('deployments', `/deployments?sort=-state.started_on&pagelen=${PAGE}`, PIPELINES, PAGE)
      const done = newest.filter((d) => (momentOf(obj(d.state).completion_date)?.getTime() ?? 0) >= since.getTime())
      if (done.length === 0) return []
      const names = new Map((await read('environments', `/environments?pagelen=${NEWS_MAX}`, PIPELINES)).map((e) => [idOf(e.uuid), textOf(e.name)]))
      return done.flatMap((d): DeploymentNow[] => {
        const [state, release, uuid] = [obj(d.state), obj(d.release), idOf(d.uuid)]
        const [result, at, environment] = [BITBUCKET_ENDED[textOf(obj(state.status).name) ?? ''], momentOf(state.completion_date), textOf(obj(d.environment).name) ?? names.get(idOf(obj(d.environment).uuid))]
        return uuid && result && at && environment
          ? [{ id: `${uuid}:${at.getTime()}`, environment, result, branch: null, sha: textOf(obj(release.commit).hash), by: bitbucketPerson(state.deployer), at, link: webOf(state.url) ?? webOf(release.url) }]
          : []
      })
    },
    issues: async () => ({ opened: [], labelled: [] }),
  }
}
