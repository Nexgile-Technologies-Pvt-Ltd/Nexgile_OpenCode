/** Bitbucket Data Center, a server of the company. https://developer.atlassian.com/server/bitbucket/rest/ */
import type { Json } from '../../../contracts/index.ts'
import { type Api, at, type Given, listIn, PAGE, recordIn, textAt } from './api.ts'
import type { CheckOfServer, CommentOfServer, Host, PullRequest } from './host.ts'

const MOST_PAGES = 10
async function all(api: Api, path: string, query: Record<string, string | number | undefined>, most: number): Promise<Given[]> {
  const found: Given[] = []
  let start = 0
  for (let page = 0; page < MOST_PAGES && found.length < most; page++) {
    const answer = await api.get(path, { ...query, limit: Math.min(PAGE, most), start })
    found.push(...listIn(at(answer, 'values'), api.system.name))
    const next = at(answer, 'nextPageStart')
    if (at(answer, 'isLastPage') !== false || typeof next !== 'number') break
    start = next
  }
  return found.slice(0, most)
}

const base = (repository: string): string => {
  const [project, name] = repository.split('/').map(encodeURIComponent) as [string, string]
  return `/api/1.0/projects/${project}/repos/${name}`
}
const selfOf = (one: Json | undefined): string => textAt(listOr(at(one, 'links', 'self'))[0], 'href')
const listOr = (value: Json | undefined): Json[] => (Array.isArray(value) ? value : [])
const pullOf = (one: Given): PullRequest => ({
  number: textAt(one, 'id'),
  title: textAt(one, 'title'),
  state: textAt(one, 'state') === 'OPEN' ? 'open' : textAt(one, 'state') === 'MERGED' ? 'merged' : 'closed',
  address: selfOf(one),
  branch: textAt(one, 'fromRef', 'displayId'),
  into: textAt(one, 'toRef', 'displayId'),
  commit: textAt(one, 'fromRef', 'latestCommit'),
  is_draft: at(one, 'draft') === true,
  has_conflict: null,
})
const CHECKS: Readonly<Record<string, CheckOfServer['state']>> = { SUCCESSFUL: 'green', INPROGRESS: 'running' }
const timeOf = (value: Json | undefined): string => (typeof value === 'number' ? new Date(value).toISOString() : '')

/** A comment with the answers below it. */
function talkOf(comment: Json | undefined, file: string, line: number | null): CommentOfServer[] {
  const own: CommentOfServer = { id: textAt(comment, 'id'), author: textAt(comment, 'author', 'displayName') || textAt(comment, 'author', 'name'), text: textAt(comment, 'text'), file, line, at: timeOf(at(comment, 'createdDate')), is_done: textAt(comment, 'state') === 'RESOLVED' || at(comment, 'threadResolved') === true }
  return [own, ...listOr(at(comment, 'comments')).flatMap((one) => talkOf(one, file, line))]
}

export const bitbucketServer: Host = {
  longestText: 32_000,
  pathOf: (repository) => `/scm/${repository.split('/').map(encodeURIComponent).join('/')}.git`,
  pullRequests: async (api, repository, { branch, state, most }) =>
    (await all(api, `${base(repository)}/pull-requests`, { state: state === 'open' ? 'OPEN' : 'ALL', order: 'NEWEST', ...(branch !== undefined && { at: `refs/heads/${branch}`, direction: 'OUTGOING' }) }, most)).map(pullOf),
  async pullRequest(api, repository, number) {
    const path = `${base(repository)}/pull-requests/${number}`
    const [one, merge] = await Promise.all([api.get(path), api.getIfThere(`${path}/merge`)])
    const conflicted = at(merge ?? undefined, 'conflicted')
    return { ...pullOf(recordIn(one, api.system.name)), has_conflict: typeof conflicted === 'boolean' ? conflicted : null }
  },
  open: async (api, repository, { branch, into, title, text }) =>
    pullOf(recordIn(await api.post(`${base(repository)}/pull-requests`, { title, description: text, fromRef: { id: `refs/heads/${branch}` }, toRef: { id: `refs/heads/${into}` } }), api.system.name)),
  async checks(api, _repository, { commit }) {
    const statuses = await all(api, `/build-status/1.0/commits/${commit}`, {}, 300)
    return statuses.map((one) => ({ name: textAt(one, 'name') || textAt(one, 'key'), state: CHECKS[textAt(one, 'state')] ?? 'red', address: textAt(one, 'url'), words: textAt(one, 'description') }))
  },
  async comments(api, repository, number, most) {
    const acts = await all(api, `${base(repository)}/pull-requests/${number}/activities`, {}, 500)
    const known = new Set<string>()
    return acts.filter((act) => textAt(act, 'action') === 'COMMENTED')
      .flatMap((act) => {
        const line = at(act, 'commentAnchor', 'line')
        return talkOf(at(act, 'comment'), textAt(act, 'commentAnchor', 'path'), typeof line === 'number' ? line : null)
      })
      // an answer stands in the list by itself, too
      .filter(({ id }) => !known.has(id) && known.add(id))
      .sort((a, b) => a.at.localeCompare(b.at)).slice(-most)
  },
  async answer(api, repository, number, { text, to }) {
    const made = await api.post(`${base(repository)}/pull-requests/${number}/comments`, { text, ...(to !== null && /^\d+$/.test(to) && { parent: { id: Number(to) } }) })
    const [project, name] = repository.split('/') as [string, string]
    return { id: textAt(made, 'id'), address: `${api.site}/projects/${encodeURIComponent(project)}/repos/${encodeURIComponent(name)}/pull-requests/${number}/overview?commentId=${textAt(made, 'id')}` }
  },
  issue: null,
  async has(api, repository, branch, commit) {
    const missing = await api.getIfThere(`${base(repository)}/commits`, { until: commit, since: `refs/heads/${branch}`, limit: 1 })
    return missing !== null && listIn(at(missing, 'values'), api.system.name).length === 0
  },
}
