/** GitHub, in the cloud and as a server of the company. https://docs.github.com/en/rest */
import type { CheckOfServer, CommentOfServer, Json, PullRequest } from '../../../contracts/index.ts'
import { type Api, at, type Given, parted, recordIn, textAt } from './api.ts'
import { endOfLog, type Host, MOST_READ, newestOf, NOT_READ } from './host.ts'

const NO_RED = new Set(['success', 'neutral', 'skipped'])
const stateOf = (run: Given): CheckOfServer['state'] => {
  const [status, conclusion] = [textAt(run, 'status'), textAt(run, 'conclusion')]
  if (status !== 'completed') return status === 'waiting' ? 'waiting' : 'running'
  if (conclusion === 'action_required') return 'waiting'
  // stale: GitHub has given it up after 14 days
  return conclusion === 'success' ? 'green' : NO_RED.has(conclusion) || conclusion === 'stale' ? 'left_out' : 'red'
}

const pullOf = (one: Given): PullRequest => ({
  number: textAt(one, 'number'),
  title: textAt(one, 'title'),
  state: at(one, 'merged_at') != null || at(one, 'merged') === true ? 'merged' : textAt(one, 'state') === 'open' ? 'open' : 'closed',
  address: textAt(one, 'html_url'),
  branch: textAt(one, 'head', 'ref'),
  into: textAt(one, 'base', 'ref'),
  commit: textAt(one, 'head', 'sha'),
  is_draft: at(one, 'draft') === true,
  has_conflict: typeof at(one, 'mergeable') === 'boolean' ? at(one, 'mergeable') === false : null,
})

async function whyRed(api: Api, repository: string, run: Given): Promise<string> {
  const id = textAt(run, 'id')
  // a run of GitHub Actions has the same number as its job
  if (textAt(run, 'app', 'slug') === 'github-actions') {
    const log = await api.log(`/repos/${parted(repository)}/actions/jobs/${id}/logs`)
    if (log !== null) return endOfLog(log)
  }
  const notes = Number(at(run, 'output', 'annotations_count') ?? 0) > 0 ? await api.getIfThere(`/repos/${parted(repository)}/check-runs/${id}/annotations`, { per_page: 20 }) : null
  const said = [textAt(run, 'output', 'title'), textAt(run, 'output', 'summary'), ...(Array.isArray(notes) ? notes.map((note) => `${textAt(note, 'path')}:${textAt(note, 'start_line')}: ${textAt(note, 'message')}`) : [])]
  return endOfLog(said.filter((one) => one !== '').join('\n'))
}

const COMMENT = /^(line|page):(\d{1,20})$/

export const github: Host = {
  headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
  longestText: 65_000,
  pathOf: (repository) => `/${parted(repository)}.git`,
  async pullRequests(api, repository, { branch, state, most }) {
    const head = branch === undefined ? undefined : `${repository.split('/')[0]}:${branch}`
    return (await api.pages(`/repos/${parted(repository)}/pulls`, { state, head, sort: 'created', direction: 'desc' }, most)).map(pullOf)
  },
  pullRequest: async (api, repository, number) => pullOf(recordIn(await api.get(`/repos/${parted(repository)}/pulls/${number}`), api.system.name)),
  open: async (api, repository, { branch, into, title, text }) => pullOf(recordIn(await api.post(`/repos/${parted(repository)}/pulls`, { title, head: branch, base: into, body: text }), api.system.name)),
  async checks(api, repository, { commit }) {
    const base = `/repos/${parted(repository)}/commits/${commit}`
    const runs = await api.every(`${base}/check-runs`, { filter: 'latest' }, { of: (answer) => at(answer, 'check_runs') })
    // the older way to say how a commit is, which other services still use. An account without this right sees none
    const told = await api.every(`${base}/status`, {}, { of: (answer) => at(answer, 'statuses'), mayBeAway: true })
    let read = 0
    const checks: CheckOfServer[] = []
    for (const run of runs) {
      const state = stateOf(run)
      checks.push({ name: textAt(run, 'name'), state, address: textAt(run, 'html_url'), words: state !== 'red' ? '' : read++ < MOST_READ ? await whyRed(api, repository, run) : NOT_READ })
    }
    const states: Readonly<Record<string, CheckOfServer['state']>> = { success: 'green', pending: 'running' }
    return [...checks, ...told.map((one) => ({ name: textAt(one, 'context'), state: states[textAt(one, 'state')] ?? 'red', address: textAt(one, 'target_url'), words: textAt(one, 'description') }))]
  },
  async comments(api, repository, number, most) {
    const base = `/repos/${parted(repository)}`
    const [lines, page, reviews] = await Promise.all([
      // only these can be asked for the newest first. The others come the oldest first, so they are read from the end
      api.pages(`${base}/pulls/${number}/comments`, { sort: 'created', direction: 'desc' }, most + 1),
      api.newest(`${base}/issues/${number}/comments`, {}, most + 1),
      // most of them have no text of their own
      api.newest(`${base}/pulls/${number}/reviews`, {}),
    ])
    const of = (one: Given, id: string, when: string): CommentOfServer => ({ id, author: textAt(one, 'user', 'login'), text: textAt(one, 'body'), file: textAt(one, 'path'), line: numberAt(at(one, 'line') ?? at(one, 'original_line')), at: textAt(one, when), is_done: false })
    return newestOf([
      ...lines.toReversed().map((one) => of(one, `line:${textAt(one, 'id')}`, 'created_at')),
      ...page.entries.map((one) => of(one, `page:${textAt(one, 'id')}`, 'created_at')),
      ...reviews.entries.filter((one) => textAt(one, 'body') !== '').map((one) => of(one, `review:${textAt(one, 'id')}`, 'submitted_at')),
    ], most, page.isAll && reviews.isAll)
  },
  async answer(api, repository, number, { text, to }) {
    const [, kind, id] = COMMENT.exec(to ?? '') ?? []
    // only what stands beside a line has answers of its own
    const path = kind === 'line' ? `/repos/${parted(repository)}/pulls/${number}/comments/${id}/replies` : `/repos/${parted(repository)}/issues/${number}/comments`
    const made = await api.post(path, { body: text })
    return { id: `${kind === 'line' ? 'line' : 'page'}:${textAt(made, 'id')}`, address: textAt(made, 'html_url') }
  },
  async issue(api, repository, number) {
    const one = await api.get(`/repos/${parted(repository)}/issues/${number}`)
    return { number: textAt(one, 'number'), title: textAt(one, 'title'), text: textAt(one, 'body'), state: textAt(one, 'state'), address: textAt(one, 'html_url') }
  },
  async has(api, repository, branch, commit) {
    const answer = await api.getIfThere(`/repos/${parted(repository)}/compare/${commit}...${encodeURIComponent(branch)}`, { per_page: 1 })
    return ['ahead', 'identical'].includes(textAt(answer ?? undefined, 'status'))
  },
}

export const numberAt = (value: Json | undefined): number | null => (typeof value === 'number' ? value : null)
