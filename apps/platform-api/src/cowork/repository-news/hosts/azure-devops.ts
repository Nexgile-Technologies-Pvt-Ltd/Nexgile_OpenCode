/**
 * Azure DevOps' news of a repository (AUT-3), with what the connection signs in with. https://learn.microsoft.com/en-us/rest/api/azure/devops/, version 7.1,
 * read on 2026-12-31. A repository belongs to a project, and builds, environments and work items to the project alone:
 *
 * - `pullrequests` (active, and completed since then) with the votes of the reviewers; its labels, and more than 400 characters of a description, are asked for one by one
 * - `pullRequests/{id}/threads`: there is no list of all comments, so the newest pull requests are asked, and those that a message named
 * - `build/builds?repositoryId=…` (needs Build, Read)
 * - `pipelines/environments` and `…/environmentdeploymentrecords`: what was deployed belongs to a build, and that to a repository
 * - issues are the work items of the project (needs Work Items, Read): new ones by `wit/wiql`, labels by the history of their tags
 */
import { itemsOf, objectOf } from '../../../modules/git/azure-devops/api.ts'
import type { AzureDevOpsHostClient } from '../../../specs/repo-sync/azure-host-client.ts'
import { goneError } from '../../../specs/repo-sync/host-errors.ts'
import { DESCRIPTION, STEPS, TAGS, TITLE } from '../../../trackers/azure/fields.ts'
import {
  branchIn, idOf, list, momentOf, NEWS_MAX, numberOf, obj, person, textOf, webOf, type CheckNow, type CommentNow, type DeploymentNow, type EndWord, type IssueNow, type LabelledNow, type NewsHost,
  type NewsPerson, type Obj, type PullNow, type ReviewNow,
} from '../shape.ts'

const API = 'api-version=7.1'
const enc = encodeURIComponent
/** Pull requests whose threads one look reads, the newest first. */
const THREADS_READ = 40
/** A list has only so many characters of a description. */
const LISTED_TEXT = 400
const ENVIRONMENTS_READ = 20
const ITEMS_READ = 50
const RESULTS: Readonly<Record<string, EndWord>> = { succeeded: 'passed', succeededwithissues: 'passed', partiallysucceeded: 'failed', failed: 'failed', canceled: 'stopped', abandoned: 'stopped' }
const ended = (v: unknown): EndWord | undefined => RESULTS[(textOf(v) ?? '').toLowerCase()]

/** Services sign in as `Build\…` and `Agent…`. */
export const azurePerson = (v: unknown): NewsPerson | null => {
  const who = obj(v)
  const login = textOf(who.uniqueName)
  return person(textOf(who.id)?.toLowerCase(), login, who.displayName, /^(?:build|agentpool|s2s)\\/i.test(login ?? '') || /^(?:svc|s2s)\./i.test(textOf(who.descriptor) ?? ''))
}

/** Votes: 10 and 5 approve, -5 waits for the author, -10 rejects. A group votes only through its members. */
const votesOf = (v: unknown): ReviewNow[] =>
  list(v).flatMap((r) => {
    const [vote, by] = [typeof r.vote === 'number' ? r.vote : 0, azurePerson(r)]
    return vote === 0 || !by || r.isContainer === true ? [] : [{ by, said: vote > 0 ? ('approved' as const) : ('changes_requested' as const), text: '', id: null, at: null }]
  })

export function azurePull(raw: Obj, repositoryUrl: string): PullNow | null {
  const [number, base, head] = [numberOf(raw.pullRequestId), branchIn(raw.targetRefName), branchIn(raw.sourceRefName)]
  if (!number || !base || !head) return null
  const isMerged = raw.status === 'completed'
  return {
    number, title: textOf(raw.title) ?? `!${number}`, text: textOf(raw.description) ?? '', author: azurePerson(raw.createdBy), base, head, sha: textOf(obj(raw.lastMergeSourceCommit).commitId),
    labels: list(raw.labels).flatMap((l) => textOf(l.name) ?? []), isDraft: raw.isDraft === true, state: isMerged ? 'merged' : raw.status === 'abandoned' ? 'closed' : 'open',
    isFromFork: Object.keys(obj(raw.forkSource)).length > 0, link: webOf(`${repositoryUrl}/pullrequest/${number}`), openedAt: momentOf(raw.creationDate), mergedAt: isMerged ? momentOf(raw.closedDate) : null, changedAt: null,
    reviews: votesOf(raw.reviewers),
  }
}

const tagsOf = (v: unknown): string[] => (textOf(v) ?? '').split(';').map((t) => t.trim()).filter(Boolean)
/** A description is HTML there. */
const plain = (v: unknown): string => (textOf(v) ?? '').replace(/<br\s*\/?>|<\/(?:p|div|li)>/gi, '\n').replace(/<[^>]*>/g, '').replaceAll('&nbsp;', ' ').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&').trim()

export function azureNews(client: Pick<AzureDevOpsHostClient, 'send' | 'find' | 'ok'>, repository: { id: string; webUrl: string }): NewsHost {
  const items = async (op: string, path: string, json?: unknown): Promise<Obj[]> =>
    itemsOf(client.ok(`news.${op}`, await client.send(`news.${op}`, path, json === undefined ? {} : { method: 'POST', json }))) as Obj[]
  let place: Promise<{ id: string; name: string }> | null = null
  /** The project that the repository lies in. */
  const project = () =>
    (place ??= client.find('news.repository', '').then((found) => {
      if (!found) throw goneError('azure_devops', 'The repository is not there, or the connection does not see it.')
      const of = obj(found.project)
      return { id: textOf(of.id) ?? '', name: textOf(of.name) ?? '' }
    }))
  const inProject = async (path: string) => `/${enc((await project()).id)}/_apis/${path}`
  const active = () => items('pull_requests', `/pullrequests?searchCriteria.status=active&$top=${NEWS_MAX}`)

  async function commentsOf(pull: PullNow): Promise<CommentNow[]> {
    const threads = await items('threads', `/pullRequests/${pull.number}/threads`)
    return threads.flatMap((t) =>
      t.isDeleted === true ? [] : list(t.comments).flatMap((c): CommentNow[] => {
        const [thread, id, at] = [idOf(t.id), idOf(c.id), momentOf(c.publishedDate)]
        if (!thread || !id || !at || c.isDeleted === true || c.commentType === 'system') return []
        return [{ id: `${pull.number}:${thread}:${id}`, on: 'pull_request', number: pull.number, title: pull.title, text: textOf(c.content) ?? '', by: azurePerson(c.author), at, link: pull.link && `${pull.link}?discussionId=${thread}` }]
      }),
    )
  }

  /** The work items of the project that a question finds, the newest first. */
  async function workItems(where: string): Promise<IssueNow[]> {
    const { name } = await project()
    const query = `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = '${name.replaceAll("'", "''")}' AND ${where} ORDER BY [System.ChangedDate] DESC`
    const found = objectOf(client.ok('news.wiql', await client.send('news.wiql', await inProject(`wit/wiql?timePrecision=true&$top=${ITEMS_READ}&${API}`), { method: 'POST', json: { query } })))
    const ids = list(found.workItems).flatMap((w) => numberOf(w.id) ?? [])
    if (ids.length === 0) return []
    // a bug has its text in the steps to reproduce it
    const fields = [TITLE, DESCRIPTION, STEPS, TAGS, 'System.CreatedBy', 'System.CreatedDate']
    return (await items('work_items', await inProject(`wit/workitemsbatch?${API}`), { ids, fields, errorPolicy: 'Omit' })).flatMap((w): IssueNow[] => {
      const [number, f] = [numberOf(w.id), obj(w.fields)]
      if (!number) return []
      const base = repository.webUrl.replace(/\/_git\/.*$/, '')
      return [{
        number, title: textOf(f[TITLE]) ?? `#${number}`, text: plain(f[DESCRIPTION]) || plain(f[STEPS]), labels: tagsOf(f[TAGS]), author: azurePerson(f['System.CreatedBy']), openedAt: momentOf(f['System.CreatedDate']),
        link: webOf(`${base}/_workitems/edit/${number}`),
      }]
    })
  }
  const labelsOf = async (issue: IssueNow, since: Date): Promise<LabelledNow[]> =>
    (await items('work_item_updates', await inProject(`wit/workItems/${issue.number}/updates?${API}`))).flatMap((u) => {
      const [rev, tags] = [idOf(u.id), obj(obj(u.fields)['System.Tags'])]
      // the newest revision has a date in the year 9999, its field says when
      const at = momentOf(obj(obj(u.fields)['System.ChangedDate']).newValue) ?? momentOf(u.revisedDate)
      if (!rev || !at || at < since) return []
      const before = new Set(tagsOf(tags.oldValue).map((t) => t.toLowerCase()))
      return tagsOf(tags.newValue).filter((t) => !before.has(t.toLowerCase())).map((label) => ({ id: `${issue.number}:${rev}:${label.toLowerCase()}`, label, by: azurePerson(u.revisedBy), at, issue }))
    })

  return {
    async pulls(since) {
      const merged = items('pull_requests', `/pullrequests?searchCriteria.status=completed&searchCriteria.queryTimeRangeType=closed&searchCriteria.minTime=${enc(since.toISOString())}&$top=${NEWS_MAX}`)
      return (await Promise.all([active(), merged])).flat().flatMap((raw) => azurePull(raw, repository.webUrl) ?? [])
    },
    async whole(pull) {
      const [labels, one] = await Promise.all([items('labels', `/pullRequests/${pull.number}/labels`), pull.text.length < LISTED_TEXT ? null : client.find('news.pull_request', `/pullrequests/${pull.number}`)])
      return { ...pull, labels: labels.filter((l) => l.active !== false).flatMap((l) => textOf(l.name) ?? []), text: textOf(one?.description) ?? pull.text }
    },
    async comments(_since, { numbers, newest = THREADS_READ }) {
      const open = (await active()).flatMap((raw) => azurePull(raw, repository.webUrl) ?? []).sort((a, b) => b.number - a.number)
      const named = new Set(numbers)
      const asked = [...open.filter((p) => named.has(p.number)), ...open.filter((p) => !named.has(p.number))].slice(0, newest)
      const out: CommentNow[] = []
      for (const pull of asked) out.push(...(await commentsOf(pull)))
      return out
    },
    async checks(since) {
      const query = `build/builds?repositoryId=${enc(repository.id)}&repositoryType=TfsGit&statusFilter=completed&minTime=${enc(since.toISOString())}&queryOrder=finishTimeDescending&$top=${NEWS_MAX}&${API}`
      return (await items('builds', await inProject(query))).flatMap((b): CheckNow[] => {
        const [id, result, at] = [idOf(b.id), ended(b.result), momentOf(b.finishTime)]
        if (!id || !result || !at) return []
        return [{
          id, name: textOf(obj(b.definition).name) ?? 'Build', result, branch: branchIn(b.sourceBranch), sha: textOf(b.sourceVersion), number: numberOf(b.id), by: azurePerson(b.requestedFor), at, link: webOf(obj(obj(b._links).web).href),
          isOfFork: obj(b.triggerInfo)['pr.isFork'] === 'True',
        }]
      })
    },
    releases: async () => [],
    async deployments(since) {
      const environments = (await items('environments', await inProject(`pipelines/environments?$top=${ENVIRONMENTS_READ}&${API}`))).slice(0, ENVIRONMENTS_READ)
      const records = (
        await Promise.all(
          environments.map(async (e) =>
            (await items('deployment_records', await inProject(`pipelines/environments/${idOf(e.id)}/environmentdeploymentrecords?top=25&${API}-preview.1`))).map((record) => ({ record, environment: textOf(e.name) ?? '' })),
          ),
        )
      ).flat().filter(({ record }) => (momentOf(record.finishTime)?.getTime() ?? 0) >= since.getTime())
      const builds = [...new Set(records.flatMap(({ record }) => idOf(obj(record.owner).id) ?? []))]
      if (builds.length === 0) return []
      const made = new Map((await items('builds', await inProject(`build/builds?buildIds=${builds.join(',')}&${API}`))).map((b) => [idOf(b.id), b]))
      return records.flatMap(({ record, environment }): DeploymentNow[] => {
        const [id, result, at, build] = [idOf(record.id), ended(record.result), momentOf(record.finishTime), made.get(idOf(obj(record.owner).id))]
        if (!id || !result || !at || !environment || textOf(obj(build?.repository).id)?.toLowerCase() !== repository.id.toLowerCase()) return []
        return [{ id, environment, result, branch: branchIn(build?.sourceBranch), sha: textOf(build?.sourceVersion), by: azurePerson(build?.requestedFor), at, link: webOf(obj(obj(build?._links).web).href) }]
      })
    },
    async issues(since, labelled) {
      const from = `'${since.toISOString()}'`
      const [opened, changed] = await Promise.all([workItems(`[System.CreatedDate] >= ${from}`), labelled ? workItems(`[System.ChangedDate] >= ${from} AND [System.Tags] <> ''`) : []])
      const events: LabelledNow[] = []
      for (const issue of changed) events.push(...(await labelsOf(issue, since)))
      return { opened, labelled: events }
    },
  }
}
