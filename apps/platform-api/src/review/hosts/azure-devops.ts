/**
 * Azure DevOps for the automatic review (PRQ-3). Version 7.1 of its API, read 2026-12-31.
 *
 * - A finding is a thread (https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-threads/create). It names the place on the right side
 *   (the file now) or on the left (the file before), and the iteration in which it was seen: with it Azure DevOps follows the lines through later pushes.
 *   Without the change's number in the iteration it would not. An iteration is one push; the one of the commit that was read is taken, not the last one.
 * - Azure DevOps takes any line of any file. So the line is looked up in the iteration's difference here, and a finding whose line is not there stands
 *   at its file. The differences are made from the files' two sides, which come in one archive.
 * - A comment has a number only within its thread: here its number is `thread * 1000 + comment`.
 * - The thread of a finding is open ("Active"), so that a branch policy "Check for comment resolution" counts it; the summary's is closed from the start.
 *   Azure DevOps does not say who closed a thread.
 * - The check is a status of the pull request on the iteration (`nexgile/review`), which a branch policy can ask for.
 */
import { AZURE_COMPARE_MAX_FILES, messageOf, type AzureDevOpsHostClient, type AzureStatusState, type Change } from '../../specs/repo-sync/azure-host-client.ts'
import { itemsOf, objectOf } from '../../modules/git/azure-devops/api.ts'
import type { ComparedFileChanges } from '../../modules/git/github/client.ts'
import { pullRequestDataOfAzure } from '../../drift/connected-host.ts'
import { HostRequestError } from '../../specs/repo-sync/host-error-types.ts'
import { personOf } from '../../specs/repo-sync/request-to-read.ts'
import { ApprovalRefused, commitOrNone, PUSH_PAGES, REVIEW_CHECK_NAME, type BranchPush, type CheckState, type OwnAccount } from '../host.ts'
import { changedFileOf, isRefused, openPullRequests, spanOf, type Talk, type TalkComment, type TalkHost, type ToWrite } from './connected.ts'

/** Files of a pull request whose differences are made. */
const FILES_MAX = 1_000
const COMMENTS_IN_THREAD = 1_000
export const AZURE_REVIEW_STATUS = { genre: 'nexgile', name: 'review' } as const

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)

/** A service principal, or an account that Azure DevOps made for a service of its own. */
const isProgram = (identity: Obj): boolean => /^(?:svc|aadsp|s2s)\./.test(text(identity.descriptor) ?? '')

/** The number of a comment for the review, and back. */
export const azureCommentId = (thread: number, comment: number): number => thread * COMMENTS_IN_THREAD + comment
export const azureThreadOf = (id: number): { thread: number; comment: number } => ({ thread: Math.floor(id / COMMENTS_IN_THREAD), comment: id % COMMENTS_IN_THREAD })

const STATES: Readonly<Record<NonNullable<CheckState['conclusion']>, AzureStatusState>> = {
  success: 'succeeded', failure: 'failed', cancelled: 'error',
  // a policy lets only `succeeded` and `notApplicable` through: its words say what it is
  neutral: 'succeeded', skipped: 'notApplicable',
}
const CLOSED = new Set(['fixed', 'wontfix', 'closed', 'bydesign'])

/** Where a comment goes; null: the line is not in the difference. */
export function threadContextOf(file: { change: Change; patch: string | null }, place: ToWrite['place']): Obj | null {
  // for a file that is gone too this is where it was
  const filePath = `/${file.change.path}`
  if (place === null) return { filePath }
  const span = spanOf(file.patch, place)
  if (!span) return null
  const [first, last] = [place.startLine ?? place.line, place.line]
  const from = { line: first, offset: 1 }
  const to = { line: last, offset: span.end.text.replace(/\r$/, '').length + 1 }
  return place.side === 'new' ? { filePath, rightFileStart: from, rightFileEnd: to } : { filePath, leftFileStart: from, leftFileEnd: to }
}

function talkOf(t: Obj): Talk | null {
  const thread = t.id
  if (typeof thread !== 'number' || t.isDeleted === true) return null
  const list = (Array.isArray(t.comments) ? t.comments.map(obj) : []).filter((c) => c.commentType !== 'system' && typeof c.id === 'number' && c.id < COMMENTS_IN_THREAD)
  // the first one says whose conversation it is, also when it was deleted: then the finding has no comment any more
  if (!list[0] || list[0].isDeleted === true) return null
  const comments = list.filter((c) => c.isDeleted !== true).map((c): TalkComment => {
    const by = obj(c.author)
    const id = text(by.id)
    return {
      id: azureCommentId(thread, c.id as number),
      body: text(c.content) ?? '',
      writer: id === null ? null : { login: text(by.uniqueName) ?? text(by.displayName) ?? '', accountId: id.toLowerCase(), isProgram: isProgram(by) },
    }
  })
  return { key: String(thread), closed: CLOSED.has(String(t.status).toLowerCase()) ? 'unsure' : 'no', comments }
}

export function azureTalks(client: AzureDevOpsHostClient): TalkHost {
  const at = (number: number, rest: string): string => `/pullRequests/${number}/threads${rest}`
  const comment = (body: string, parent = 0) => ({ parentCommentId: parent, content: body, commentType: 'text' })
  const made = (op: string, body: Obj): number => {
    const first = obj(Array.isArray(body.comments) ? body.comments[0] : null)
    if (typeof body.id !== 'number' || typeof first.id !== 'number') throw new HostRequestError('azure_devops', op, 200, 'Azure DevOps gave the comment no id.', false)
    return azureCommentId(body.id, first.id)
  }

  const vote = (number: number, us: OwnAccount, value: 10 | 0) => client.send('reviewers.vote', `/pullRequests/${number}/reviewers/${encodeURIComponent(us.accountId!)}`, { method: 'PUT', json: { id: us.accountId, vote: value } })
  const voteOf = async (number: number, us: OwnAccount): Promise<number> => {
    const list = itemsOf(client.ok('reviewers.list', await client.send('reviewers.list', `/pullRequests/${number}/reviewers`)))
    const mine = list.find((r) => text(r.id)?.toLowerCase() === us.accountId)
    return typeof mine?.vote === 'number' ? mine.vote : 0
  }

  return {
    product: 'azure_devops',
    open: (max) => openPullRequests(client.openRequests(max)),
    async readPullRequest(number) {
      const pr = await client.pullRequest(number, { labels: true })
      return pr && { ...pullRequestDataOfAzure(pr), author: pr.author?.login ?? null }
    },
    // it keeps the merge of a fork's pull request here, of which the fork's commit is a parent, but no branch at that commit
    checkoutOf: (pr) => (pr.fork ? { ref: `refs/pull/${pr.number}/merge`, commit: pr.headSha } : { ref: `refs/heads/${pr.headRef}`, commit: pr.headSha }),
    async changedFiles(number) {
      const { files, isMore } = await client.filesToRead(number, FILES_MAX)
      return { files: files.map(changedFileOf), more: isMore }
    },
    async me() {
      const id = await client.currentUserId()
      return (writer) => writer.accountId === id
    },
    talks: async (number) => itemsOf(client.ok('threads.list', await client.send('threads.list', at(number, '')))).flatMap((t) => talkOf(t) ?? []).sort((a, b) => Number(a.key) - Number(b.key)),

    async beside(number, headSha, paths) {
      const iteration = await client.iterationAt(number, headSha)
      if (!iteration) throw new HostRequestError('azure_devops', 'iterations.list', 200, 'Azure DevOps has not looked at the last push to the pull request yet.', true)
      const wanted = iteration.files.slice(0, AZURE_COMPARE_MAX_FILES).filter((f) => paths.has(f.path))
      const diffs = new Map((await client.diffsOf(wanted)).map((d): [string, ComparedFileChanges] => [d.path, d]))
      const files = new Map(wanted.map((change) => [change.path, { change, patch: diffs.get(change.path)?.patch ?? null }]))
      const write = async (what: ToWrite): Promise<number | null> => {
        const file = files.get(what.path)
        const threadContext = file ? threadContextOf(file, what.place) : null
        if (!file || !threadContext) return null
        // twice the same: the comparison with what both branches have in common, which is the one that was read
        const pullRequestThreadContext = { ...(file.change.tracking === undefined ? {} : { changeTrackingId: file.change.tracking }), iterationContext: { firstComparingIteration: iteration.id, secondComparingIteration: iteration.id } }
        try {
          return made('threads.create', objectOf(client.ok('threads.create', await client.send('threads.create', at(number, ''), { method: 'POST', json: { comments: [comment(what.body)], status: 'active', threadContext, pullRequestThreadContext } }))))
        } catch (err) {
          if (isRefused(err)) return null
          throw err
        }
      }
      return { write }
    },
    async change(number, commentId, body) {
      const { thread, comment: id } = azureThreadOf(commentId)
      const res = await client.send('comments.update', at(number, `/${thread}/comments/${id}`), { method: 'PATCH', json: { content: body } })
      // only its author changes a comment
      if (res.status === 403 || res.status === 404) return false
      client.ok('comments.update', res)
      return true
    },
    async setClosed(number, key, how) {
      client.ok('threads.update', await client.send('threads.update', at(number, `/${encodeURIComponent(key)}`), { method: 'PATCH', json: { status: how === 'solved' ? 'fixed' : how === 'closed' ? 'closed' : 'active' } }))
    },
    async reply(number, key, body) {
      const said = await client.find('comments.create', at(number, `/${encodeURIComponent(key)}/comments`), { method: 'POST', json: comment(body, 1) })
      return typeof said?.id === 'number' ? azureCommentId(Number(key), said.id) : null
    },
    say: async (number, body) => made('threads.create', objectOf(client.ok('threads.create', await client.send('threads.create', at(number, ''), { method: 'POST', json: { comments: [comment(body)], status: 'closed' } })))),

    // what a person may do is told only to who may manage permissions
    mayWrite: async () => null,
    async markSeen(number, commentId) {
      const { thread, comment: id } = azureThreadOf(commentId)
      // it has one sign for a comment, a "like"
      await client.send('comments.like', at(number, `/${thread}/comments/${id}/likes`), { method: 'POST', json: {} })
    },
    approvals: {
      // a service principal and the account of a person sign in alike here
      us: async () => ({ login: null, accountId: await client.currentUserId(), isProgram: false }),
      standing: async (number, us) => ((await voteOf(number, us)) > 0 ? { ref: us.accountId!, commit: null } : null),
      /** https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-reviewers/create-pull-request-reviewer. A vote names no commit: the newest one is asked for before it. */
      async give(number, headSha, us) {
        const pr = await client.pullRequest(number)
        if (pr?.sha !== headSha) return 'moved'
        const res = await vote(number, us, 10)
        if (res.status >= 300) throw new ApprovalRefused(messageOf(res))
        return { ref: us.accountId!, commit: headSha }
      },
      async take(number, _approval, us) {
        client.ok('reviewers.vote', await vote(number, us, 0))
      },
      checks: (number, headSha) => client.checksOfPush(number, headSha),
      /** https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pushes/list */
      async pushes({ headRef }, isEnough) {
        const name = `refs/heads/${headRef}`
        const found: BranchPush[] = []
        for (let page = 0; page < PUSH_PAGES; page++) {
          const query = `searchCriteria.refName=${encodeURIComponent(name)}&searchCriteria.includeRefUpdates=true&$top=100&$skip=${page * 100}`
          const pushes = itemsOf(client.ok('pushes.list', await client.send('pushes.list', `/pushes?${query}`)))
          for (const p of pushes.sort((a, b) => Number(b.pushId) - Number(a.pushId))) {
            const update = (Array.isArray(p.refUpdates) ? p.refUpdates.map(obj) : []).find((u) => u.name === name)
            const after = commitOrNone(update?.newObjectId)
            if (after === null) continue
            const who = obj(p.pushedBy)
            const by = personOf(text(who.id)?.toLowerCase(), who.uniqueName, who.displayName)
            found.push({ before: commitOrNone(update?.oldObjectId), after, by: by && { ...by, isProgram: isProgram(who) } })
          }
          if (pushes.length < 100 || isEnough(found)) break
        }
        return found
      },
    },
    async showCheck({ number, headSha }, state, url) {
      const wanted: AzureStatusState = state.status !== 'completed' ? 'pending' : STATES[state.conclusion ?? 'neutral']
      await client.showStatus(number, headSha, { state: wanted, description: `${REVIEW_CHECK_NAME}: ${state.line ?? state.title ?? ''}`, targetUrl: url, context: AZURE_REVIEW_STATUS })
    },
  }
}
