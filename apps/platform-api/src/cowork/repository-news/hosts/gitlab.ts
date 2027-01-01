/**
 * GitLab's news of a repository (AUT-3), with the token of the connection. https://docs.gitlab.com/api/, read on 2026-12-31 (GitLab 19.7):
 *
 * - `merge_requests?state=opened` and those that were merged since then, `…/:iid/approvals` and `…/:iid/reviewers` (who approved, who asked for changes)
 * - `events?action=commented`: all comments of the project in one list; its `after` takes a day
 * - `pipelines?scope=finished&updated_after=…`; when one finished, and who started it, says only the pipeline itself. A child pipeline counts with its parent.
 * - `releases`, `deployments?updated_after=…`, `issues?updated_after=…` and `issues/:iid/resource_label_events`
 */
import { gitlabReviewersOf } from '../../../specs/repo-sync/request-to-read.ts'
import type { GitLabHostClient } from '../../../specs/repo-sync/gitlab-host-client.ts'
import {
  idOf, list, momentOf, NEWS_MAX, numberOf, obj, person, textOf, webOf, type CheckNow, type CommentNow, type DeploymentNow, type EndWord, type IssueNow, type LabelledNow, type NewsHost, type NewsPerson,
  type Obj, type PullNow, type ReviewNow,
} from '../shape.ts'

/** Accounts that GitLab makes for the tokens of projects and groups, and for service accounts. */
const BOT = /^(?:(?:project|group)_\d+_bot|service_account)(?:_|$)/
/** Issues whose labels one look asks for. */
const LABELS_READ = 30
const ENDED: Readonly<Record<string, EndWord>> = { success: 'passed', failed: 'failed', canceled: 'stopped' }

export const gitlabPerson = (v: unknown): NewsPerson | null => {
  const user = obj(v)
  return person(user.id, user.username, user.name, user.bot === true || BOT.test(textOf(user.username) ?? ''))
}
const labelsOf = (v: unknown): string[] => (Array.isArray(v) ? v : []).flatMap((l) => textOf(typeof l === 'string' ? l : (obj(l).name ?? obj(l).title)) ?? [])

export function gitlabPull(raw: Obj): PullNow | null {
  const [number, base, head] = [numberOf(raw.iid), textOf(raw.target_branch), textOf(raw.source_branch)]
  if (!number || !base || !head) return null
  return {
    number, title: textOf(raw.title) ?? `!${number}`, text: textOf(raw.description) ?? '', author: gitlabPerson(raw.author), base, head, sha: textOf(raw.sha), labels: labelsOf(raw.labels), isDraft: raw.draft === true,
    state: raw.state === 'merged' ? 'merged' : raw.state === 'closed' ? 'closed' : 'open', isFromFork: idOf(raw.source_project_id) !== idOf(raw.target_project_id), link: webOf(raw.web_url),
    openedAt: momentOf(raw.created_at), mergedAt: momentOf(raw.merged_at), changedAt: momentOf(raw.updated_at), reviews: null,
  }
}
function issueOf(raw: Obj): IssueNow | null {
  const number = numberOf(raw.iid)
  return number ? { number, title: textOf(raw.title) ?? `#${number}`, text: textOf(raw.description) ?? '', labels: labelsOf(raw.labels), author: gitlabPerson(raw.author), openedAt: momentOf(raw.created_at), link: webOf(raw.web_url) } : null
}

export function gitlabNews(client: Pick<GitLabHostClient, 'send' | 'call' | 'listed'>, project: { webUrl: string }): NewsHost {
  const changed = (since: Date) => ({ updated_after: since.toISOString(), order_by: 'updated_at', sort: 'desc' })
  const read = async (op: string, path: string, query: Record<string, string> = {}) => (await client.listed(`news.${op}`, path, NEWS_MAX, query)).items
  const labels = async (issue: IssueNow, since: Date): Promise<LabelledNow[]> =>
    (await read('issue_labels', `/issues/${issue.number}/resource_label_events`)).flatMap((e) => {
      const [id, label, at] = [idOf(e.id), textOf(obj(e.label).name), momentOf(e.created_at)]
      return e.action === 'add' && id && label && at && at >= since ? [{ id, label, by: gitlabPerson(e.user), at, issue }] : []
    })
  /** Who approved and who asked for changes: marks beside a name, not things of their own. */
  async function reviewsOf(number: number): Promise<ReviewNow[]> {
    const [approvals, reviewers] = await Promise.all(['approvals', 'reviewers'].map((what) => client.send({ op: `news.${what}`, path: `/merge_requests/${number}/${what}` })))
    const approved = approvals!.status === 200 ? obj(approvals!.json()).approved_by : null
    return gitlabReviewersOf([], reviewers!.status === 200 ? reviewers!.json() : null, approved).flatMap((r) =>
      r.state === 'asked' ? [] : [{ by: { id: r.id, login: r.login, name: r.name, isProgram: BOT.test(r.login ?? '') }, said: r.state, text: '', id: null, at: null }],
    )
  }

  return {
    async pulls(since, want) {
      // the list has all that are open, for the comparison with the last look, and those that were merged since then
      const [open, merged] = await Promise.all([
        read('merge_requests', '/merge_requests', { scope: 'all', state: 'opened', order_by: 'updated_at', sort: 'desc' }),
        read('merge_requests', '/merge_requests', { scope: 'all', state: 'merged', ...changed(since) }),
      ])
      let left = want.newest ?? NEWS_MAX
      const out: PullNow[] = []
      for (const pull of [...open, ...merged].flatMap((raw) => gitlabPull(raw) ?? [])) {
        const isAsked = (pull.changedAt !== null && pull.changedAt >= since) || (pull.state === 'open' && want.known?.has(pull.number) === false)
        out.push(want.reviews && isAsked && left-- > 0 ? { ...pull, reviews: await reviewsOf(pull.number) } : pull)
      }
      return out
    },
    async comments(since) {
      // the day before, because `after` leaves its own day out
      const after = new Date(since.getTime() - 86_400_000).toISOString().slice(0, 10)
      return (await read('comments', '/events', { action: 'commented', after })).flatMap((e): CommentNow[] => {
        const note = obj(e.note)
        const [id, number, at] = [idOf(note.id), numberOf(note.noteable_iid), momentOf(note.created_at)]
        const on = note.noteable_type === 'MergeRequest' ? 'pull_request' : note.noteable_type === 'Issue' ? 'issue' : null
        // what GitLab writes itself, and what only the team may read
        if (!id || !number || !at || !on || note.system === true || note.internal === true || note.confidential === true) return []
        const link = webOf(`${project.webUrl}/-/${on === 'issue' ? 'issues' : 'merge_requests'}/${number}#note_${id}`)
        return [{ id, on, number, title: textOf(e.target_title), text: textOf(note.body) ?? '', by: gitlabPerson(note.author ?? e.author), at, link }]
      })
    },
    async titleOf(on, number) {
      const found = await client.call<Obj>({ op: 'news.title', path: `/${on === 'issue' ? 'issues' : 'merge_requests'}/${number}` }, 'null')
      return textOf(found?.title)
    },
    async checks(since, { newest = NEWS_MAX }) {
      const finished = (await read('pipelines', '/pipelines', { scope: 'finished', ...changed(since) })).filter((p) => ENDED[textOf(p.status) ?? ''] && p.source !== 'parent_pipeline')
      const out: CheckNow[] = []
      for (const listed of finished.slice(0, newest)) {
        const id = idOf(listed.id)
        const p = id ? await client.call<Obj>({ op: 'news.pipeline', path: `/pipelines/${id}` }, 'null') : null
        const result = ENDED[textOf(p?.status) ?? '']
        const at = momentOf(p?.finished_at) ?? momentOf(p?.updated_at)
        // one that runs again meanwhile is told when it ends
        if (!id || !p || !result || !at) continue
        const ref = textOf(p.ref)
        const ofRequest = ref ? /^refs\/merge-requests\/\d+\//.test(ref) : false
        out.push({
          id: `${id}:${Math.floor(at.getTime() / 1000)}`, name: textOf(p.name) ?? 'Pipeline', result, branch: p.tag === true || ofRequest ? null : ref, sha: textOf(p.sha), number: numberOf(p.id), by: gitlabPerson(p.user), at,
          link: webOf(p.web_url), isOfFork: p.source === 'external_pull_request_event',
        })
      }
      return out
    },
    releases: async () =>
      (await read('releases', '/releases', { order_by: 'released_at', sort: 'desc' })).flatMap((r) => {
        const [tag, at] = [textOf(r.tag_name), momentOf(r.released_at)]
        return tag && at && r.upcoming_release !== true ? [{ tag, name: textOf(r.name), text: textOf(r.description) ?? '', by: gitlabPerson(r.author), at, link: webOf(obj(r._links).self) }] : []
      }),
    deployments: async (since) =>
      (await read('deployments', '/deployments', changed(since))).flatMap((d): DeploymentNow[] => {
        const [id, result, at, environment] = [idOf(d.id), ENDED[textOf(d.status) ?? ''], momentOf(d.updated_at), textOf(obj(d.environment).name)]
        if (!id || !result || !at || !environment) return []
        return [{
          id: `${id}:${result}`, environment, result, branch: textOf(d.ref), sha: textOf(d.sha), by: gitlabPerson(d.user), at,
          link: webOf(obj(obj(d.deployable).pipeline).web_url) ?? webOf(obj(d.environment).external_url),
        }]
      }),
    async issues(since, labelled) {
      const found = (await read('issues', '/issues', { scope: 'all', ...changed(since) })).filter((i) => i.confidential !== true).flatMap((i) => issueOf(i) ?? [])
      const events: LabelledNow[] = []
      if (labelled) for (const issue of found.filter((i) => i.labels.length > 0).slice(0, LABELS_READ)) events.push(...(await labels(issue, since)))
      return { opened: found, labelled: events }
    },
  }
}
