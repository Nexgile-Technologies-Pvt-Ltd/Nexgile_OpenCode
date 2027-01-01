/**
 * Bitbucket Data Center for the automatic review (PRQ-3), also through the relay (relay/git-requests.ts). Its API
 * (https://developer.atlassian.com/server/bitbucket/rest/v1002/api-group-pull-requests/), read 2026-12-31.
 *
 * - A finding is a comment with an `anchor`: the line, whether it came, went or stayed (`lineType`), and the side on which it counts (`fileType`).
 *   Of a range it takes only the last line. Bitbucket follows the line through later pushes. As on Bitbucket Cloud, a comment belongs to the pull
 *   request as it is at that moment, so one that a push overtook is taken away again.
 * - What must be fixed before a merge is a task: here a comment with `severity: BLOCKER`, whose `state` says whether it is done. Closing its conversation
 *   (`threadResolved`) does not finish the task, so both are set.
 * - Each change of a comment names the `version` that it changes; 409: somebody was faster, and it is read again.
 */
import { pullRequestDataOfBitbucket } from '../../drift/connected-host.ts'
import { messageOf, objectOf } from '../../modules/git/bitbucket/api.ts'
import { SERVER_PERMISSIONS } from '../../modules/git/bitbucket/server.ts'
import type { ComparedFileChanges } from '../../modules/git/github/client.ts'
import type { BitbucketHostClient } from '../../specs/repo-sync/bitbucket-host-client.ts'
import { serverCommentsOf } from '../../specs/repo-sync/bitbucket-server-client.ts'
import { HostRequestError } from '../../specs/repo-sync/host-error-types.ts'
import { personOf } from '../../specs/repo-sync/request-to-read.ts'
import { ApprovalRefused, commitOrNone, PUSH_PAGES, type BranchPush, type OwnAccount } from '../host.ts'
import { besideOf, bitbucketBuild, FILES_MAX, headMoved, OVERTAKEN } from './bitbucket.ts'
import { changedFileOf, isRefused, openPullRequests, spanOf, type Talk, type TalkComment, type TalkHost, type ToWrite } from './connected.ts'

const { read: READ, write: WRITE } = SERVER_PERMISSIONS
const CHANGE_TRIES = 3

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const decoded = (v: string): string => {
  try {
    return decodeURIComponent(v)
  } catch {
    return v
  }
}

/** Where a comment goes; null: the line is not in the difference. */
export function anchorOf(file: Pick<ComparedFileChanges, 'path' | 'previousPath' | 'patch'>, place: ToWrite['place']): Obj | null {
  const where = { diffType: 'EFFECTIVE', path: file.path, ...(file.previousPath ? { srcPath: file.previousPath } : {}) }
  if (place === null) return where
  const span = spanOf(file.patch, place)
  if (!span) return null
  const { sign } = span.end
  return { ...where, line: place.line, lineType: sign === '+' ? 'ADDED' : sign === '-' ? 'REMOVED' : 'CONTEXT', fileType: place.side === 'new' ? 'TO' : 'FROM' }
}

function commentOf(c: Obj): TalkComment {
  const by = obj(c.author)
  return {
    id: c.id as number,
    body: text(c.text) ?? '',
    writer: typeof by.id === 'number' && typeof by.name === 'string' ? { login: by.name, accountId: String(by.id), isProgram: by.type === 'SERVICE' } : null,
  }
}

export function talkOf(first: Obj): Talk {
  const answers = (c: Obj): Obj[] => (Array.isArray(c.comments) ? c.comments.map(obj) : []).filter((a) => typeof a.id === 'number').flatMap((a) => [a, ...answers(a)])
  const [isTask, isClosed, isDone] = [first.severity === 'BLOCKER', first.threadResolved === true, first.state === 'RESOLVED']
  const closer = obj(isClosed ? first.threadResolver : first.resolver).id
  const by = obj(first.author).id
  return {
    key: String(first.id),
    closed: !isClosed && !(isTask && isDone) ? 'no' : closer !== undefined && closer !== by ? 'person' : 'unsure',
    ...(isTask && isClosed !== isDone ? { isHalfOpen: true as const } : {}),
    comments: [first, ...answers(first).sort((a, b) => (a.id as number) - (b.id as number))].map(commentOf),
  }
}

export function bitbucketServerTalks(client: BitbucketHostClient): TalkHost {
  const at = (number: number, commentId?: number | string): string => `/pull-requests/${number}/comments${commentId === undefined ? '' : `/${commentId}`}`

  const say = async (number: number, body: string, more: Obj = {}): Promise<Obj & { id: number }> => {
    const made = objectOf(client.ok('comments.create', await client.send('comments.create', at(number), { method: 'POST', json: { text: body, ...more }, scope: WRITE })))
    if (typeof made.id !== 'number') throw new HostRequestError('bitbucket', 'comments.create', 201, 'Bitbucket gave the comment no id.', false)
    return { ...made, id: made.id }
  }
  /** Changes a comment as `how` says from what it is; null: nothing to change. */
  const edit = async (number: number, commentId: string, how: (comment: Obj) => Obj | null): Promise<void> => {
    for (let attempt = 1; ; attempt++) {
      const comment = await client.find('comments.get', at(number, commentId), { scope: READ })
      const json = comment && how(comment)
      if (!json) return
      const res = await client.send('comments.update', at(number, commentId), { method: 'PUT', json: { ...json, version: comment.version } })
      if (res.status === 409 && attempt < CHANGE_TRIES) continue
      client.ok('comments.update', res)
      return
    }
  }
  const change = async (number: number, commentId: number, body: string): Promise<boolean> => (await client.updateComment(number, commentId, body)) === 'updated'
  const isAt = async (number: number, headSha: string): Promise<boolean> => (await client.pullRequest(number))?.head === headSha

  /** Every answer names the account of the token; a relay may keep that to itself. */
  const accountName = async (): Promise<string | null> => {
    const name = client.ok('repos.get', await client.send('repos.get', '', { scope: READ })).headers.get('x-ausername')
    return name ? decoded(name) : null
  }
  const decide = (number: number, us: OwnAccount, json: Obj) => client.send('pull_requests.decide', `/pull-requests/${number}/participants/${encodeURIComponent(us.accountId!)}`, { method: 'PUT', json: { user: { name: us.login }, ...json } })

  return {
    product: 'bitbucket_server',
    relayProblem: () => client.relayProblem,
    open: (max) => openPullRequests(client.openRequests(max)),
    async readPullRequest(number) {
      const pr = await client.pullRequest(number)
      return pr && { ...pullRequestDataOfBitbucket(pr, pr.head ?? ''), author: pr.author?.login ?? null }
    },
    // the server keeps it for the pull requests of forks too
    checkoutOf: (pr) => ({ ref: `refs/pull-requests/${pr.number}/from` }),
    async changedFiles(number) {
      const { files, isMore } = await client.filesToRead(number, FILES_MAX)
      return { files: files.map(changedFileOf), more: isMore }
    },
    async me() {
      const login = (await accountName())?.toLowerCase()
      if (login === undefined) return null
      return (writer) => writer.login.toLowerCase() === login
    },
    talks: async (number) => (await serverCommentsOf(client, number)).map(talkOf),

    async beside(number, headSha, paths) {
      const files = new Map((await client.listPullRequestFiles(number, FILES_MAX, true, paths)).files.map((f) => [f.path, f]))
      if (!(await isAt(number, headSha))) throw headMoved()
      return besideOf(() => isAt(number, headSha), async (what) => {
        const file = files.get(what.path)
        const anchor = file ? anchorOf(file, what.place) : null
        if (!anchor) return null
        let made: Obj & { id: number }
        try {
          made = await say(number, what.body, { anchor, ...(what.isTask ? { severity: 'BLOCKER' } : {}) })
        } catch (err) {
          if (isRefused(err)) return null
          throw err
        }
        return {
          id: made.id,
          async takeBack() {
            // a relay deletes nothing
            const isGone = await client.send('comments.delete', `${at(number, made.id)}?version=${Number(made.version) || 0}`, { method: 'DELETE' }).then((res) => res.status < 300, () => false)
            if (!isGone && (await change(number, made.id, OVERTAKEN)) && what.isTask) await edit(number, String(made.id), () => ({ severity: 'NORMAL' }))
          },
        }
      })
    },
    change,
    async setClosed(number, key, how) {
      const isClosed = how !== 'open'
      await edit(number, key, (c) => ((c.threadResolved === true) === isClosed ? null : { threadResolved: isClosed }))
      await edit(number, key, (c) => (c.severity !== 'BLOCKER' || (c.state === 'RESOLVED') === isClosed ? null : { state: isClosed ? 'RESOLVED' : 'OPEN' }))
    },
    async reply(number, key, body) {
      try {
        return (await say(number, body, { parent: { id: Number(key) } })).id
      } catch (err) {
        if (isRefused(err) || (err instanceof HostRequestError && err.status === 404)) return null
        throw err
      }
    },
    say: async (number, body) => (await say(number, body)).id,
    // the list of who may do what is for the admins of a repository
    mayWrite: async () => null,
    async markSeen(number, commentId) {
      const [project = '', repository = ''] = (await client.nameThere()).split('/')
      await client.send('comments.react', `//comment-likes/latest/projects/${encodeURIComponent(project)}/repos/${encodeURIComponent(repository)}/pull-requests/${number}/comments/${commentId}/reactions/eyes`, { method: 'PUT', json: {} })
    },
    approvals: {
      /** Whoever wrote our summary, as on Bitbucket Cloud: the list of users does not name the account of a project's token. */
      async us(number, summaryId) {
        const by = summaryId === null ? {} : obj((await client.find('comments.get', at(number, summaryId), { scope: READ }))?.author)
        const own = { login: text(by.name), accountId: text(by.slug) }
        if (own.login !== null && own.accountId !== null) return { ...own, isProgram: by.type === 'SERVICE' }
        const login = own.login ?? (await accountName())
        if (login === null) return null
        const { values } = objectOf(client.ok('users.find', await client.send('users.find', `//api/latest/users?filter=${encodeURIComponent(login)}&limit=100`, { scope: READ })))
        const user = (Array.isArray(values) ? values.map(obj) : []).find((u) => u.name === login)
        // a relay of an older version does not pass the slug on; a name of these signs is its own
        const slug = text(user?.slug) ?? (/^[a-z0-9._-]+$/.test(login) ? login : null)
        return slug === null ? null : { login, accountId: slug, isProgram: user?.type === 'SERVICE' }
      },
      async standing(number, us) {
        const pr = await client.find('pull_requests.get', `/pull-requests/${number}`, { scope: READ })
        const mine = [pr?.reviewers, pr?.participants].flatMap((l) => (Array.isArray(l) ? l.map(obj) : [])).find((p) => obj(p.user).name === us.login)
        return mine?.status === 'APPROVED' ? { ref: us.accountId!, commit: text(mine.lastReviewedCommit) } : null
      },
      /** https://developer.atlassian.com/server/bitbucket/rest/v819/api-group-pull-requests/: `lastReviewedCommit` holds it to the commit that was read. */
      async give(number, headSha, us) {
        if (!(await isAt(number, headSha))) return 'moved'
        const res = await decide(number, us, { status: 'APPROVED', lastReviewedCommit: headSha })
        if (res.status === 409 && !(await isAt(number, headSha))) return 'moved'
        if (res.status >= 300) throw new ApprovalRefused(messageOf(res))
        return { ref: us.accountId!, commit: headSha }
      },
      async take(number, _approval, us) {
        client.ok('pull_requests.unapprove', await decide(number, us, { status: 'UNAPPROVED' }))
      },
      /**
       * https://developer.atlassian.com/server/bitbucket/rest/v1002/api-group-pull-requests/: the activities, the newest first. `RESCOPED` is a push to one of the two branches, with the commits before
       * and after. What was pushed before the opening is of whoever opened it: only an admin of the repository may ask for earlier pushes.
       */
      async pushes({ number, headSha }) {
        const all = await client.pages('pull_requests.activities', `/pull-requests/${number}/activities?limit=100`, PUSH_PAGES * 100, { scope: READ })
        if (!all || all.more) return null
        const found: BranchPush[] = []
        for (const a of all.items) {
          const who = obj(a.user)
          const person = personOf(who.id, who.name, who.displayName)
          const by = person && { ...person, isProgram: who.type === 'SERVICE' }
          const [before, after] = [commitOrNone(a.previousFromHash), commitOrNone(a.fromHash)]
          if (a.action === 'RESCOPED' && after !== null && after !== before) found.push({ before, after, by })
          if (a.action === 'OPENED') found.push({ before: null, after: found.length === 0 ? headSha : (found.at(-1)!.before ?? ''), by })
        }
        return found
      },
    },
    showCheck: (which, state, url) => bitbucketBuild(client, which, state, url),
  }
}
