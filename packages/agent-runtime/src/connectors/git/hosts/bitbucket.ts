/** Bitbucket in the cloud. https://developer.atlassian.com/cloud/bitbucket/rest/ */
import type { CheckOfServer, CommentOfServer, Json, PullRequest } from '../../../contracts/index.ts'
import { type Api, at, type Given, listIn, PAGE, parted, recordIn, textAt } from './api.ts'
import { type Host, newestOf } from './host.ts'

/** Each page names the address of the next one. `size`: no page holds more. */
async function all(api: Api, path: string, query: Record<string, string | number | undefined>, { most = Infinity, size = PAGE, keeps = () => true }: { most?: number; size?: number; keeps?: (one: Given) => boolean }): Promise<Given[]> {
  const found: Given[] = []
  let next: string | null = null
  while (found.length < most) {
    // the address of the next page belongs to the server, and stays there: the token goes along
    const answer: Json = next === null ? await api.get(path, { ...query, pagelen: Math.min(size, most) }) : await api.get(next)
    found.push(...listIn(at(answer, 'values'), api.system.name).filter(keeps))
    const address = textAt(answer, 'next')
    if (address === '' || !address.startsWith(`${api.system.settings.url}/`)) break
    next = address
  }
  return found.slice(0, most)
}

const base = (repository: string): string => `/repositories/${parted(repository)}`
const STATES: Readonly<Record<string, PullRequest['state']>> = { OPEN: 'open', MERGED: 'merged' }
const pullOf = (one: Given): PullRequest => ({
  number: textAt(one, 'id'),
  title: textAt(one, 'title'),
  state: STATES[textAt(one, 'state')] ?? 'closed',
  address: textAt(one, 'links', 'html', 'href'),
  branch: textAt(one, 'source', 'branch', 'name'),
  into: textAt(one, 'destination', 'branch', 'name'),
  commit: textAt(one, 'source', 'commit', 'hash'),
  is_draft: at(one, 'draft') === true,
  has_conflict: null,
})
const CHECKS: Readonly<Record<string, CheckOfServer['state']>> = { SUCCESSFUL: 'green', INPROGRESS: 'running' }

export const bitbucket: Host = {
  longestText: 32_000,
  pathOf: (repository) => `/${parted(repository)}.git`,
  async pullRequests(api, repository, { branch, state, most }) {
    const wanted = [...(branch === undefined ? [] : [`source.branch.name = ${JSON.stringify(branch)}`]), state === 'open' ? 'state = "OPEN"' : '(state = "OPEN" OR state = "MERGED" OR state = "DECLINED" OR state = "SUPERSEDED")']
    // a page holds at most 50 of them
    return (await all(api, `${base(repository)}/pullrequests`, { q: wanted.join(' AND '), sort: '-created_on' }, { most, size: 50 })).map(pullOf)
  },
  pullRequest: async (api, repository, number) => pullOf(recordIn(await api.get(`${base(repository)}/pullrequests/${number}`), api.system.name)),
  open: async (api, repository, { branch, into, title, text }) =>
    pullOf(recordIn(await api.post(`${base(repository)}/pullrequests`, { title, description: text, source: { branch: { name: branch } }, destination: { branch: { name: into } } }), api.system.name)),
  async checks(api, repository, { commit }) {
    const statuses = await all(api, `${base(repository)}/commit/${commit}/statuses`, {}, {})
    return statuses.map((one) => ({ name: textAt(one, 'name') || textAt(one, 'key'), state: CHECKS[textAt(one, 'state')] ?? 'red', address: textAt(one, 'url'), words: textAt(one, 'description') }))
  },
  async comments(api, repository, number, most) {
    const comments = await all(api, `${base(repository)}/pullrequests/${number}/comments`, { sort: '-created_on' }, { most: most + 1, keeps: (one) => at(one, 'deleted') !== true })
    return newestOf(comments.reverse().map((one): CommentOfServer => {
      const line = at(one, 'inline', 'to') ?? at(one, 'inline', 'from')
      return { id: textAt(one, 'id'), author: textAt(one, 'user', 'nickname') || textAt(one, 'user', 'display_name'), text: textAt(one, 'content', 'raw'), file: textAt(one, 'inline', 'path'), line: typeof line === 'number' ? line : null, at: textAt(one, 'created_on'), is_done: at(one, 'resolution') != null }
    }), most, true)
  },
  async answer(api, repository, number, { text, to }) {
    const made = await api.post(`${base(repository)}/pullrequests/${number}/comments`, { content: { raw: text }, ...(to !== null && /^\d+$/.test(to) && { parent: { id: Number(to) } }) })
    return { id: textAt(made, 'id'), address: textAt(made, 'links', 'html', 'href') }
  },
  issue: null,
  async has(api, repository, branch, commit) {
    // what is in the commit and not in the branch
    const missing = await api.getIfThere(`${base(repository)}/commits`, { include: commit, exclude: branch, pagelen: 1 })
    return missing !== null && listIn(at(missing, 'values'), api.system.name).length === 0
  },
}
