/** Azure DevOps, in the cloud and as a server of the company. https://learn.microsoft.com/rest/api/azure/devops/ */
import type { Json } from '../../../contracts/index.ts'
import { type Api, at, type Given, listIn, recordIn, textAt } from './api.ts'
import { type CheckOfServer, type CommentOfServer, endOfLog, type Host, MOST_READ, type PullRequest } from './host.ts'

const VERSION = { 'api-version': '7.1' }
const PREVIEW = { 'api-version': '7.1-preview.1' }
/** What a project asks of a pull request can be a check, or a person who has to look at it. Only these two are checks. */
const OF_CHECKS: ReadonlySet<string> = new Set(['0609b952-1397-4640-95ec-e00a01b2c241', 'cbdc66da-9728-4af8-aada-9a5a32e4a226'])

const projectOf = (repository: string): string => `/${encodeURIComponent(repository.split('/')[0]!)}`
const base = (repository: string): string => `${projectOf(repository)}/_apis/git/repositories/${encodeURIComponent(repository.split('/')[1]!)}`
const branchIn = (ref: string): string => ref.replace(/^refs\/heads\//, '')
const listOf = (api: Api, answer: Json | null): Given[] => (answer === null ? [] : listIn(at(answer, 'value'), api.system.name))
const siteOf = (api: Api, repository: string): string => `${api.site}${projectOf(repository)}/_git/${encodeURIComponent(repository.split('/')[1]!)}`

const pullOf = (api: Api, repository: string) => (one: Given): PullRequest => ({
  number: textAt(one, 'pullRequestId'),
  title: textAt(one, 'title'),
  state: textAt(one, 'status') === 'active' ? 'open' : textAt(one, 'status') === 'completed' ? 'merged' : 'closed',
  address: `${siteOf(api, repository)}/pullrequest/${textAt(one, 'pullRequestId')}`,
  branch: branchIn(textAt(one, 'sourceRefName')),
  into: branchIn(textAt(one, 'targetRefName')),
  commit: textAt(one, 'lastMergeSourceCommit', 'commitId'),
  is_draft: at(one, 'isDraft') === true,
  has_conflict: { conflicts: true, succeeded: false }[textAt(one, 'mergeStatus')] ?? null,
})

const OF_POLICY: Readonly<Record<string, CheckOfServer['state']>> = { approved: 'green', notApplicable: 'left_out', rejected: 'red', broken: 'red' }
const OF_STATUS: Readonly<Record<string, CheckOfServer['state']>> = { succeeded: 'green', failed: 'red', error: 'red', notApplicable: 'left_out', partiallySucceeded: 'green' }
const OF_BUILD: Readonly<Record<string, CheckOfServer['state']>> = { succeeded: 'green', partiallySucceeded: 'red', failed: 'red', canceled: 'red' }

/** What the steps of a build have said that failed, and the end of the log of the first one. */
async function whyRed(api: Api, repository: string, build: string): Promise<string> {
  if (!/^\d+$/.test(build)) return ''
  const path = `${projectOf(repository)}/_apis/build/builds/${build}`
  const answer = await api.getIfThere(`${path}/timeline`, VERSION)
  const failed = (Array.isArray(at(answer ?? undefined, 'records')) ? (at(answer ?? undefined, 'records') as Json[]) : []).filter((one) => textAt(one, 'result') === 'failed' && textAt(one, 'type') === 'Task')
  const said = failed.flatMap((one) => (Array.isArray(at(one, 'issues')) ? (at(one, 'issues') as Json[]) : []).filter((issue) => textAt(issue, 'type') === 'error').map((issue) => `${textAt(one, 'name')}: ${textAt(issue, 'message')}`))
  const log = failed[0] && textAt(failed[0], 'log', 'id')
  const end = log ? await api.log(`${path}/logs/${log}?api-version=7.1&$format=text`) : null
  return endOfLog([...said, end ?? ''].filter((one) => one !== '').join('\n'))
}

/** An item of work has its text as a page. */
const plain = (html: string): string => html.replace(/<(?:br|\/p|\/div|\/li|\/h\d)[^>]*>/gi, '\n').replace(/<li[^>]*>/gi, '- ').replace(/<[^>]*>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim()

export const azureDevOps: Host = {
  longestText: 4_000,
  pathOf: (repository) => `${projectOf(repository)}/_git/${encodeURIComponent(repository.split('/')[1]!)}`,
  pullRequests: async (api, repository, { branch, state, most }) =>
    listOf(api, await api.get(`${base(repository)}/pullrequests`, { ...VERSION, 'searchCriteria.status': state === 'open' ? 'active' : 'all', 'searchCriteria.sourceRefName': branch === undefined ? undefined : `refs/heads/${branch}`, $top: most })).map(pullOf(api, repository)),
  pullRequest: async (api, repository, number) => pullOf(api, repository)(recordIn(await api.get(`${base(repository)}/pullrequests/${number}`, VERSION), api.system.name)),
  open: async (api, repository, { branch, into, title, text }) =>
    pullOf(api, repository)(recordIn(await api.post(`${base(repository)}/pullrequests`, { sourceRefName: `refs/heads/${branch}`, targetRefName: `refs/heads/${into}`, title, description: text }, VERSION), api.system.name)),
  async checks(api, repository, { commit, number, branch }) {
    const checks: CheckOfServer[] = []
    let read = 0
    const add = async (name: string, state: CheckOfServer['state'], address: string, words: string, build = '') => {
      if (checks.some((one) => one.name === name)) return
      checks.push({ name, state, address, words: state === 'red' && build !== '' && read++ < MOST_READ ? (await whyRed(api, repository, build)) || words : words })
    }
    const pageOf = (build: string): string => `${api.site}${projectOf(repository)}/_build/results?buildId=${build}`
    if (number !== null) {
      const project = textAt(await api.get(`${base(repository)}/pullrequests/${number}`, VERSION), 'repository', 'project', 'id')
      const asked = await api.getIfThere(`${projectOf(repository)}/_apis/policy/evaluations`, { ...PREVIEW, artifactId: `vstfs:///CodeReview/CodeReviewId/${project}/${number}` })
      for (const one of listOf(api, asked)) {
        if (!OF_CHECKS.has(textAt(one, 'configuration', 'type', 'id'))) continue
        const build = textAt(one, 'context', 'buildId')
        await add(textAt(one, 'configuration', 'settings', 'displayName') || textAt(one, 'context', 'buildDefinitionName') || textAt(one, 'configuration', 'type', 'displayName'), OF_POLICY[textAt(one, 'status')] ?? 'running', build === '' ? '' : pageOf(build), '', build)
      }
    }
    // the builds that begin with each push
    if (branch !== null) {
      for (const one of listOf(api, await api.getIfThere(`${projectOf(repository)}/_apis/build/builds`, { ...VERSION, branchName: `refs/heads/${branch}`, $top: 50 }))) {
        if (textAt(one, 'sourceVersion') !== commit) continue
        await add(textAt(one, 'definition', 'name'), textAt(one, 'status') === 'completed' ? (OF_BUILD[textAt(one, 'result')] ?? 'red') : 'running', textAt(one, '_links', 'web', 'href'), '', textAt(one, 'id'))
      }
    }
    // what other services say about it
    for (const path of [...(number === null ? [] : [`${base(repository)}/pullRequests/${number}/statuses`]), `${base(repository)}/commits/${commit}/statuses`]) {
      const newest = new Map<string, Given>()
      for (const one of listOf(api, await api.getIfThere(path, VERSION))) newest.set(textAt(one, 'context', 'name'), one)
      for (const [name, one] of newest) await add(name, OF_STATUS[textAt(one, 'state')] ?? 'running', textAt(one, 'targetUrl'), textAt(one, 'description'))
    }
    return checks
  },
  async comments(api, repository, number, most) {
    const talks = listOf(api, await api.get(`${base(repository)}/pullRequests/${number}/threads`, VERSION))
    return talks.flatMap((talk) => (Array.isArray(at(talk, 'comments')) ? (at(talk, 'comments') as Json[]) : []).filter((one) => textAt(one, 'commentType') !== 'system' && at(one, 'isDeleted') !== true).map((one): CommentOfServer => {
      const line = at(talk, 'threadContext', 'rightFileStart', 'line') ?? at(talk, 'threadContext', 'leftFileStart', 'line')
      return {
        id: `${textAt(talk, 'id')}:${textAt(one, 'id')}`, author: textAt(one, 'author', 'displayName'), text: textAt(one, 'content'), file: textAt(talk, 'threadContext', 'filePath').replace(/^\//, ''), line: typeof line === 'number' ? line : null,
        at: textAt(one, 'publishedDate'), is_done: ['fixed', 'closed', 'wontFix', 'byDesign'].includes(textAt(talk, 'status')),
      }
    })).sort((a, b) => a.at.localeCompare(b.at)).slice(-most)
  },
  async answer(api, repository, number, { text, to }) {
    const path = `${base(repository)}/pullRequests/${number}/threads`
    const [, talk, comment] = /^(\d+):(\d+)$/.exec(to ?? '') ?? []
    if (talk !== undefined) {
      const made = await api.post(`${path}/${talk}/comments`, { content: text, parentCommentId: Number(comment), commentType: 1 }, VERSION)
      return { id: `${talk}:${textAt(made, 'id')}`, address: `${siteOf(api, repository)}/pullrequest/${number}?discussionId=${talk}` }
    }
    const made = await api.post(path, { comments: [{ parentCommentId: 0, content: text, commentType: 1 }], status: 1 }, VERSION)
    return { id: `${textAt(made, 'id')}:1`, address: `${siteOf(api, repository)}/pullrequest/${number}?discussionId=${textAt(made, 'id')}` }
  },
  async issue(api, repository, number) {
    const one = await api.get(`${projectOf(repository)}/_apis/wit/workitems/${number}`, VERSION)
    const field = (name: string): string => textAt(one, 'fields', name)
    return {
      number: textAt(one, 'id'), title: field('System.Title'), state: field('System.State'), address: textAt(one, '_links', 'html', 'href') || `${api.site}${projectOf(repository)}/_workitems/edit/${number}`,
      text: [field('System.Description'), field('Microsoft.VSTS.TCM.ReproSteps')].map(plain).filter((text) => text !== '').join('\n\n'),
    }
  },
  async has(api, repository, branch, commit) {
    const answer = await api.getIfThere(`${base(repository)}/diffs/commits`, { ...VERSION, baseVersion: branch, baseVersionType: 'branch', targetVersion: commit, targetVersionType: 'commit', $top: 1 })
    return textAt(answer ?? undefined, 'commonCommit') === commit
  },
}
