/** GitLab, in the cloud and as a server of the company. https://docs.gitlab.com/api/ */
import type { CheckOfServer, CommentOfServer, PullRequest } from '../../../contracts/index.ts'
import { type Api, at, type Given, listIn, recordIn, textAt } from './api.ts'
import { endOfLog, type Host, MOST_READ, newestOf, NOT_READ } from './host.ts'

const projectOf = (repository: string): string => `/projects/${encodeURIComponent(repository)}`
const STATES: Readonly<Record<string, PullRequest['state']>> = { opened: 'open', locked: 'open', merged: 'merged' }
const pullOf = (one: Given): PullRequest => ({
  number: textAt(one, 'iid'),
  title: textAt(one, 'title'),
  state: STATES[textAt(one, 'state')] ?? 'closed',
  address: textAt(one, 'web_url'),
  branch: textAt(one, 'source_branch'),
  into: textAt(one, 'target_branch'),
  commit: textAt(one, 'sha'),
  is_draft: at(one, 'draft') === true,
  has_conflict: typeof at(one, 'has_conflicts') === 'boolean' ? at(one, 'has_conflicts') === true : null,
})

const GREEN = new Set(['success'])
const RED = new Set(['failed', 'canceled', 'canceling'])
const LEFT_OUT = new Set(['skipped'])
const stateOf = (one: Given): CheckOfServer['state'] => {
  const status = textAt(one, 'status')
  if (GREEN.has(status)) return 'green'
  // one that a person starts by hand does not hold up the others
  if (LEFT_OUT.has(status) || status === 'manual' || status === 'scheduled') return 'left_out'
  return RED.has(status) ? (at(one, 'allow_failure') === true ? 'left_out' : 'red') : 'running'
}

/** The jobs of the newest pipeline for this commit. The one of a merge request can run on a commit of its own, which holds both sides. */
async function jobsOf(api: Api, project: string, { commit, number }: { commit: string; number: string | null }): Promise<Given[]> {
  const ofRequest = number === null ? [] : listIn((await api.getIfThere(`${project}/merge_requests/${number}/pipelines`, { per_page: 20 })) ?? [], api.system.name)
  const newest = ofRequest.find((one) => textAt(one, 'sha') === commit || textAt(one, 'ref').startsWith('refs/merge-requests/')) ?? listIn((await api.getIfThere(`${project}/pipelines`, { sha: commit, per_page: 1 })) ?? [], api.system.name)[0]
  if (newest === undefined) return []
  const jobs = await api.every(`${project}/pipelines/${textAt(newest, 'id')}/jobs`, {})
  // it was made a moment ago, and has no job yet
  return jobs.length > 0 ? jobs : [{ id: 0, name: 'pipeline', status: textAt(newest, 'status'), web_url: textAt(newest, 'web_url') }]
}

export const gitlab: Host = {
  longestText: 1_000_000,
  pathOf: (repository) => `/${repository.split('/').map(encodeURIComponent).join('/')}.git`,
  pullRequests: async (api, repository, { branch, state, most }) => (await api.pages(`${projectOf(repository)}/merge_requests`, { state: state === 'open' ? 'opened' : 'all', source_branch: branch, order_by: 'created_at', sort: 'desc' }, most)).map(pullOf),
  pullRequest: async (api, repository, number) => pullOf(recordIn(await api.get(`${projectOf(repository)}/merge_requests/${number}`), api.system.name)),
  open: async (api, repository, { branch, into, title, text }) => pullOf(recordIn(await api.post(`${projectOf(repository)}/merge_requests`, { source_branch: branch, target_branch: into, title, description: text }), api.system.name)),
  async checks(api, repository, { commit, number }) {
    const project = projectOf(repository)
    const jobs = await jobsOf(api, project, { commit, number })
    const checks: CheckOfServer[] = []
    let read = 0
    for (const job of jobs) {
      const state = stateOf(job)
      const hasLog = state === 'red' && textAt(job, 'id') !== '0'
      const isRead = hasLog && read++ < MOST_READ
      const log = isRead ? await api.log(`${project}/jobs/${textAt(job, 'id')}/trace`) : null
      checks.push({ name: textAt(job, 'name'), state, address: textAt(job, 'web_url'), words: log !== null ? endOfLog(log) : textAt(job, 'failure_reason') || (hasLog && !isRead ? NOT_READ : '') })
    }
    // what other services say about the commit. The jobs of a pipeline stand there too
    const known = new Set(jobs.map((job) => textAt(job, 'id')))
    const told = await api.every(`${project}/repository/commits/${commit}/statuses`, {}, { mayBeAway: true })
    return [...checks, ...told.filter((one) => !known.has(textAt(one, 'id')) && !checks.some(({ name }) => name === textAt(one, 'name'))).map((one) => ({ name: textAt(one, 'name'), state: stateOf(one), address: textAt(one, 'target_url'), words: textAt(one, 'description') }))]
  },
  async comments(api, repository, number, most) {
    // an old talk can have the newest answer, so all of them are read
    const talks = await api.newest(`${projectOf(repository)}/merge_requests/${number}/discussions`, {})
    return newestOf(talks.entries.flatMap((talk) => listIn(at(talk, 'notes'), api.system.name).filter((note) => at(note, 'system') !== true).map((note): CommentOfServer => {
      const line = at(note, 'position', 'new_line') ?? at(note, 'position', 'old_line')
      return {
        id: `${textAt(talk, 'id')}:${textAt(note, 'id')}`, author: textAt(note, 'author', 'username'), text: textAt(note, 'body'), file: textAt(note, 'position', 'new_path'), line: typeof line === 'number' ? line : null,
        at: textAt(note, 'created_at'), is_done: at(note, 'resolved') === true,
      }
    })), most, talks.isAll)
  },
  async answer(api, repository, number, { text, to }) {
    const request = `${projectOf(repository)}/merge_requests/${number}`
    const [, talk] = /^([0-9a-f]{20,64}):\d+$/.exec(to ?? '') ?? []
    const made = await api.post(talk === undefined ? `${request}/notes` : `${request}/discussions/${talk}/notes`, { body: text })
    return { id: `${talk ?? ''}:${textAt(made, 'id')}`, address: `${api.site}/${repository}/-/merge_requests/${number}#note_${textAt(made, 'id')}` }
  },
  async issue(api, repository, number) {
    const one = await api.get(`${projectOf(repository)}/issues/${number}`)
    return { number: textAt(one, 'iid'), title: textAt(one, 'title'), text: textAt(one, 'description'), state: textAt(one, 'state') === 'opened' ? 'open' : textAt(one, 'state'), address: textAt(one, 'web_url') }
  },
  async has(api, repository, branch, commit) {
    const refs = await api.getIfThere(`${projectOf(repository)}/repository/commits/${commit}/refs`, { type: 'branch', per_page: 100 })
    return Array.isArray(refs) && refs.some((one) => textAt(one, 'name') === branch)
  },
}
