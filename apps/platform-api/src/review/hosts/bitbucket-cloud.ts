/**
 * Bitbucket Cloud for the automatic review (PRQ-3). Its API (https://developer.atlassian.com/cloud/bitbucket/rest/api-group-pullrequests/), read 2026-12-31.
 *
 * - A finding is a comment with `inline`: `to` is a line of the file now, `from` one of the file before, `start_to` and `start_from` where a range begins.
 *   It belongs to the pull request as it is at that moment, not to a commit. So the lines are looked up in its difference now, the newest commit is
 *   asked for around each comment, and one that a push overtook is taken away again: it could stand at another line than the one that was read.
 * - What must be fixed before a merge is a task at the comment too: a branch can ask that all tasks are done. The conversation and its task are closed
 *   and opened together.
 * - The token of a repository or a workspace is no person, and Bitbucket does not say which account it is: our comments are found by their marks.
 * - The commits of a fork stay in the fork, whose code this connection cannot read.
 */
import { pullRequestDataOfBitbucket } from '../../drift/connected-host.ts'
import { messageOf, objectOf } from '../../modules/git/bitbucket/api.ts'
import { CLOUD_SCOPES } from '../../modules/git/bitbucket/cloud.ts'
import type { BitbucketHostClient } from '../../specs/repo-sync/bitbucket-host-client.ts'
import { HostRequestError } from '../../specs/repo-sync/host-error-types.ts'
import { personOf } from '../../specs/repo-sync/request-to-read.ts'
import { ApprovalRefused, commitOrNone, PUSH_PAGES, type BranchPush } from '../host.ts'
import { besideOf, bitbucketBuild, FILES_MAX, headMoved, OVERTAKEN } from './bitbucket.ts'
import { changedFileOf, isRefused, spanOf, type Talk, type TalkComment, type TalkHost, type ToWrite } from './connected.ts'

const COMMENTS_MAX = 5_000
const TASKS_MAX = 2_000
const { readRequests: SCOPE } = CLOUD_SCOPES

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)

interface Task {
  id: number
  comment: number
  isDone: boolean
}

/** The place of a comment; null: the line is not in the difference. */
export function inlineOf(patch: string | null, { path, place }: Pick<ToWrite, 'path' | 'place'>): Obj | null {
  if (place === null) return { path }
  if (!spanOf(patch, place)) return null
  return place.side === 'new'
    ? { path, to: place.line, ...(place.startLine === null ? {} : { start_to: place.startLine }) }
    : { path, from: place.line, ...(place.startLine === null ? {} : { start_from: place.startLine }) }
}

function commentOf(c: Obj): TalkComment & { parent: number | null } {
  const by = obj(c.user)
  const [id, parent] = [text(by.uuid), obj(c.parent).id]
  return {
    id: c.id as number,
    body: text(obj(c.content).raw) ?? '',
    writer: id === null ? null : { login: text(by.nickname) ?? text(by.display_name) ?? '', accountId: id, isProgram: by.type !== 'user' },
    parent: typeof parent === 'number' ? parent : null,
  }
}

/** The conversations of a list of comments: an answer names the comment above it, not the first one. */
export function talksOf(list: readonly Obj[], tasks: readonly Task[]): Talk[] {
  const talks = new Map<number, Talk>()
  const firstOf = new Map<number, number>()
  for (const v of list.filter((c) => typeof c.id === 'number' && c.pending !== true).sort((a, b) => (a.id as number) - (b.id as number))) {
    const { parent, ...comment } = commentOf(v)
    const first = parent === null ? comment.id : (firstOf.get(parent) ?? null)
    if (first === null) continue
    firstOf.set(comment.id, first)
    if (v.deleted === true) continue
    if (first !== comment.id) {
      talks.get(first)?.comments.push(comment)
      continue
    }
    const [closer, task] = [v.resolution === null || v.resolution === undefined ? null : text(obj(obj(v.resolution).user).uuid) ?? '', tasks.filter((t) => t.comment === comment.id)]
    const [isClosed, isDone] = [closer !== null, task.length > 0 && task.every((t) => t.isDone)]
    talks.set(comment.id, {
      key: String(comment.id),
      closed: !isClosed && !isDone ? 'no' : closer && closer !== comment.writer?.accountId ? 'person' : 'unsure',
      ...((isClosed || isDone) && (!isClosed || task.some((t) => !t.isDone)) ? { isHalfOpen: true as const } : {}),
      comments: [comment],
    })
  }
  return [...talks.values()]
}

export function bitbucketCloudTalks(client: BitbucketHostClient): TalkHost {
  const at = (number: number, rest: string): string => `/pullrequests/${number}${rest}`

  const tasksOf = async (number: number): Promise<Task[]> => {
    const list = await client.pages('tasks.list', at(number, '/tasks?pagelen=100'), TASKS_MAX, { scope: SCOPE })
    return (list?.items ?? []).flatMap((t) => (typeof t.id === 'number' && typeof obj(t.comment).id === 'number' ? [{ id: t.id, comment: obj(t.comment).id as number, isDone: t.state === 'RESOLVED' }] : []))
  }
  const change = async (number: number, commentId: number, body: string): Promise<boolean> => (await client.updateComment(number, commentId, body)) === 'updated'
  const say = async (number: number, body: string, more: Obj = {}): Promise<number> => {
    const { id } = objectOf(client.ok('comments.create', await client.send('comments.create', at(number, '/comments'), { method: 'POST', json: { content: { raw: body }, ...more }, scope: SCOPE })))
    if (typeof id !== 'number') throw new HostRequestError('bitbucket', 'comments.create', 201, 'Bitbucket gave the comment no id.', false)
    return id
  }
  const isAt = async (number: number, headSha: string): Promise<boolean> => {
    const pr = await client.pullRequest(number)
    // it gives the beginning of the commit's id
    return pr !== null && pr.head !== null && headSha.startsWith(pr.head)
  }

  const unapprove = async (number: number): Promise<void> => {
    const res = await client.send('pull_requests.unapprove', at(number, '/approve'), { method: 'DELETE', scope: CLOUD_SCOPES.writeRequests })
    // 404: there is none
    if (res.status !== 404) client.ok('pull_requests.unapprove', res)
  }

  return {
    product: 'bitbucket_cloud',
    async open(max) {
      const list = await client.pages('pull_requests.list', `/pullrequests?q=${encodeURIComponent('state="OPEN"')}&sort=-updated_on&pagelen=50`, max, { scope: SCOPE })
      return {
        items: (list?.items ?? []).flatMap((pr) => (typeof pr.id === 'number' ? [{ number: pr.id, head: text(obj(obj(pr.source).commit).hash), isDraft: pr.draft === true, openedAt: text(pr.created_on), changedAt: text(pr.updated_on) }] : [])),
        more: list?.more ?? false,
      }
    },
    async readPullRequest(number) {
      const pr = await client.pullRequest(number)
      return pr && { ...pullRequestDataOfBitbucket(pr, (await client.headOf(pr)) ?? pr.head ?? ''), author: pr.author?.login ?? null }
    },
    checkoutOf: (pr) => (pr.fork ? null : { ref: `refs/heads/${pr.headRef}`, commit: pr.headSha }),
    async changedFiles(number) {
      const { files, isMore } = await client.filesToRead(number, FILES_MAX)
      return { files: files.map(changedFileOf), more: isMore }
    },
    me: async () => null,
    async talks(number) {
      const list = await client.pages('comments.list', at(number, '/comments?pagelen=100&sort=created_on'), COMMENTS_MAX, { scope: SCOPE })
      return talksOf(list?.items ?? [], await tasksOf(number))
    },

    async beside(number, headSha) {
      const patches = new Map((await client.listPullRequestFiles(number, FILES_MAX)).files.map((f) => [f.path, f.patch]))
      if (!(await isAt(number, headSha))) throw headMoved()
      return besideOf(() => isAt(number, headSha), async (what) => {
        const inline = patches.has(what.path) ? inlineOf(patches.get(what.path) ?? null, what) : null
        if (!inline) return null
        let id: number
        try {
          id = await say(number, what.body, { inline })
        } catch (err) {
          if (isRefused(err)) return null
          throw err
        }
        if (what.isTask) await client.send('tasks.create', at(number, '/tasks'), { method: 'POST', json: { content: { raw: 'Fix this before the merge' }, comment: { id } }, scope: SCOPE })
        return {
          id,
          async takeBack() {
            const res = await client.send('comments.delete', at(number, `/comments/${id}`), { method: 'DELETE', scope: SCOPE })
            if (res.status < 300) return
            await change(number, id, OVERTAKEN)
            for (const t of await tasksOf(number)) if (t.comment === id && !t.isDone) await client.send('tasks.update', at(number, `/tasks/${t.id}`), { method: 'PUT', json: { state: 'RESOLVED' }, scope: SCOPE })
          },
        }
      })
    },
    change,
    async setClosed(number, key, how) {
      const address = at(number, `/comments/${encodeURIComponent(key)}/resolve`)
      const res = how === 'open' ? await client.send('comments.reopen', address, { method: 'DELETE' }) : await client.send('comments.resolve', address, { method: 'POST' })
      // it is so already
      if (res.status !== 409 && res.status !== 404) client.ok('comments.resolve', res)
      for (const t of await tasksOf(number)) {
        if (String(t.comment) === key && t.isDone === (how === 'open')) client.ok('tasks.update', await client.send('tasks.update', at(number, `/tasks/${t.id}`), { method: 'PUT', json: { state: how === 'open' ? 'UNRESOLVED' : 'RESOLVED' }, scope: SCOPE }))
      }
    },
    async reply(number, key, body) {
      try {
        return await say(number, body, { parent: { id: Number(key) } })
      } catch (err) {
        if (isRefused(err) || (err instanceof HostRequestError && err.status === 404)) return null
        throw err
      }
    },
    say: (number, body) => say(number, body),
    // the list of who may do what is for the admins of a repository
    mayWrite: async () => null,
    approvals: {
      /** Whoever wrote our summary is whoever will approve: the same token does both. */
      async us(number, summaryId) {
        const by = summaryId === null ? {} : obj((await client.find('comments.get', at(number, `/comments/${summaryId}`), { scope: SCOPE }))?.user)
        const id = text(by.uuid)
        return id === null ? null : { login: text(by.nickname), accountId: id, isProgram: by.type !== 'user' }
      },
      async standing(number, us) {
        const pr = await client.find('pull_requests.get', at(number, ''), { scope: SCOPE })
        const mine = (Array.isArray(pr?.participants) ? pr.participants.map(obj) : []).find((p) => text(obj(p.user).uuid) === us.accountId)
        return mine?.approved === true ? { ref: us.accountId!, commit: null } : null
      },
      /** https://developer.atlassian.com/cloud/bitbucket/rest/api-group-pullrequests/#api-repositories-workspace-repo-slug-pullrequests-pull-request-id-approve-post. It names no commit: the newest one is asked for before it. */
      async give(number, headSha, us) {
        if (!(await isAt(number, headSha))) return 'moved'
        if (await this.standing(number, us)) await unapprove(number)
        const res = await client.send('pull_requests.approve', at(number, '/approve'), { method: 'POST', scope: CLOUD_SCOPES.writeRequests })
        if (res.status >= 300) throw new ApprovalRefused(messageOf(res))
        const by = text(obj(objectOf(res).user).uuid)
        if (by !== us.accountId) {
          await unapprove(number)
          throw new ApprovalRefused('Bitbucket wrote the approval for another account than the one of our comments.')
        }
        return { ref: us.accountId!, commit: headSha }
      },
      take: (number) => unapprove(number),
      /**
       * https://developer.atlassian.com/cloud/bitbucket/rest/api-group-pullrequests/#api-repositories-workspace-repo-slug-pullrequests-pull-request-id-activity-get: each `update` says who
       * made it and the commit then. What was pushed before the opening is of whoever opened it: Bitbucket tells of no earlier push.
       */
      async pushes({ number }) {
        const all = await client.pages('pull_requests.activity', at(number, '/activity?pagelen=50'), PUSH_PAGES * 100, { scope: SCOPE })
        if (!all || all.more) return null
        const updates = all.items.flatMap((a) => (a.update === undefined ? [] : [obj(a.update)])).map((u) => ({ u, at: Date.parse(String(u.date)) })).sort((a, b) => a.at - b.at)
        const found: BranchPush[] = []
        for (const { u } of updates) {
          const [after, before] = [commitOrNone(obj(obj(u.source).commit).hash), found.at(-1)?.after ?? null]
          // another title, or another branch to go into: no push
          if (after === null || after === before) continue
          const who = obj(u.author)
          const by = personOf(who.uuid, who.nickname, who.display_name)
          found.push({ before, after, by: by && { ...by, isProgram: who.type !== undefined && who.type !== 'user' } })
        }
        return found.reverse()
      },
    },
    showCheck: (which, state, url) => bitbucketBuild(client, which, state, url),
  }
}
