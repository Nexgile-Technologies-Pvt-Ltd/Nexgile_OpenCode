/**
 * Bitbucket Data Center's news of a repository (AUT-3), with the token of the connection. https://developer.atlassian.com/server/bitbucket/rest/, version
 * 10.2, read on 2026-12-31. Its times are milliseconds.
 *
 * - `pull-requests` (open, and merged: the ones that were closed last first) with the word of each reviewer
 * - `pull-requests/{id}/activities`: there is no list of all comments, so the pull requests that changed last are asked, and those that a message named
 * - `/rest/build-status/latest/commits/{sha}`: what finished builds say is a mark of a commit. The newest commits of the branches that moved last are
 *   asked, and those that a message named.
 * - no releases, no deployments, no issues, and its pull requests know no labels
 */
import type { BitbucketHostClient } from '../../../specs/repo-sync/bitbucket-host-client.ts'
import { SERVER_PERMISSIONS } from '../../../modules/git/bitbucket/server.ts'
import { idOf, list, momentOf, NEWS_MAX, numberOf, obj, person, textOf, webOf, type CheckNow, type CommentNow, type NewsHost, type NewsPerson, type Obj, type PullNow, type ReviewNow } from '../shape.ts'
import { BITBUCKET_ENDED, itemsOfRepository } from './bitbucket-cloud.ts'

/** Pull requests whose activities one look reads. */
const TALKS_READ = 40
/** Branches whose newest commit is asked for its builds. */
const BRANCHES_READ = 20
/** Comments below comments that are followed. */
const DEEPEST = 20

export const serverPerson = (v: unknown): NewsPerson | null => {
  const user = obj(v)
  return person(user.id, user.name ?? user.slug, user.displayName, user.type === 'SERVICE')
}

const wordsOf = (v: unknown): ReviewNow[] =>
  list(v).flatMap((r) => {
    const by = serverPerson(r.user)
    const said = r.status === 'APPROVED' ? ('approved' as const) : r.status === 'NEEDS_WORK' ? ('changes_requested' as const) : null
    return by && said ? [{ by, said, text: '', id: null, at: null }] : []
  })

export function serverPull(raw: Obj): PullNow | null {
  const [from, to] = [obj(raw.fromRef), obj(raw.toRef)]
  const [number, base, head] = [numberOf(raw.id), textOf(to.displayId), textOf(from.displayId)]
  if (!number || !base || !head) return null
  const isMerged = raw.state === 'MERGED'
  return {
    number, title: textOf(raw.title) ?? `#${number}`, text: textOf(raw.description) ?? '', author: serverPerson(obj(raw.author).user), base, head, sha: textOf(from.latestCommit), labels: [], isDraft: raw.draft === true,
    state: isMerged ? 'merged' : raw.state === 'OPEN' ? 'open' : 'closed', isFromFork: idOf(obj(from.repository).id) !== idOf(obj(to.repository).id), link: webOf(list(obj(raw.links).self)[0]?.href),
    openedAt: momentOf(raw.createdDate), mergedAt: isMerged ? momentOf(raw.closedDate) : null, changedAt: momentOf(raw.updatedDate), reviews: wordsOf(raw.reviewers),
  }
}

export function bitbucketServerNews(client: Pick<BitbucketHostClient, 'find' | 'pages'>): NewsHost {
  const READS = { scope: SERVER_PERMISSIONS.read }
  const read = (op: string, path: string, max = NEWS_MAX) => itemsOfRepository(client, op, path, max, READS)
  const requests = (state: 'OPEN' | 'MERGED') => read('pull_requests', `/pull-requests?state=${state}&order=${state === 'OPEN' ? 'NEWEST' : 'CLOSED_DATE'}&limit=${NEWS_MAX}`)

  /** A comment with those below it. */
  function* below(pull: Pick<PullNow, 'number' | 'title' | 'link'>, raw: Obj, depth = 0): Generator<CommentNow> {
    const [id, at] = [idOf(raw.id), momentOf(raw.createdDate)]
    if (id && at) yield { id, on: 'pull_request', number: pull.number, title: pull.title, text: textOf(raw.text) ?? '', by: serverPerson(raw.author), at, link: pull.link && `${pull.link}/overview?commentId=${id}` }
    if (depth < DEEPEST) for (const reply of list(raw.comments)) yield* below(pull, reply, depth + 1)
  }

  return {
    async pulls(since) {
      const [open, merged] = await Promise.all([requests('OPEN'), requests('MERGED')])
      return [...open, ...merged.filter((r) => (momentOf(r.closedDate)?.getTime() ?? 0) >= since.getTime())].flatMap((raw) => serverPull(raw) ?? [])
    },
    async comments(since, { numbers, newest = TALKS_READ }) {
      // `updatedDate` moves with the pull request and not with what is said below it, so the newest ones are asked as well
      const named = new Set(numbers)
      const all = await requests('OPEN')
      const moved = (r: Obj) => Math.max(momentOf(r.updatedDate)?.getTime() ?? 0, 0)
      const sorted = [...all].sort((a, b) => Number(named.has(Number(b.id))) - Number(named.has(Number(a.id))) || moved(b) - moved(a)).slice(0, newest)
      const out: CommentNow[] = []
      for (const raw of sorted) {
        const pull = serverPull(raw)
        if (!pull) continue
        // the newest activity stands first
        for (const a of await read('activities', `/pull-requests/${pull.number}/activities?limit=${NEWS_MAX}`)) {
          if (a.action === 'COMMENTED' && a.commentAction !== 'DELETED') out.push(...[...below(pull, obj(a.comment))].filter((c) => c.at >= since))
        }
      }
      return [...new Map(out.map((c) => [c.id, c])).values()]
    },
    async checks(since, { commits, newest = BRANCHES_READ }) {
      const branches = await read('branches', `/branches?orderBy=MODIFICATION&limit=${newest}`, newest)
      const heads = new Map(branches.map((b) => [textOf(b.latestCommit) ?? '', textOf(b.displayId)]))
      const out: CheckNow[] = []
      for (const sha of new Set([...commits, ...heads.keys()].filter((s) => /^[0-9a-f]{7,64}$/i.test(s)))) {
        for (const s of await read('builds', `//build-status/latest/commits/${sha}?limit=${NEWS_MAX}`)) {
          const [key, result, at] = [textOf(s.key), BITBUCKET_ENDED[textOf(s.state) ?? ''], momentOf(s.updatedDate) ?? momentOf(s.dateAdded)]
          if (!key || !result || !at || at < since) continue
          const ref = textOf(s.ref)?.replace(/^refs\/heads\//, '') ?? heads.get(sha) ?? null
          out.push({ id: `${sha.slice(0, 12)}:${key}:${at.getTime()}`, name: textOf(s.name) ?? key, result, branch: ref, sha, number: null, by: null, at, link: webOf(s.url), isOfFork: false })
        }
      }
      return out
    },
    releases: async () => [],
    deployments: async () => [],
    issues: async () => ({ opened: [], labelled: [] }),
  }
}
