/**
 * GitLab for the automatic review (PRQ-3), on gitlab.com and on servers of their own, also through the relay (relay/git-requests.ts).
 *
 * - A finding is a discussion with a position (https://docs.gitlab.com/api/discussions/#create-a-merge-request-thread-in-the-merge-request-diff).
 *   The position names the three commits of a version of the difference and the line in it: a line that came has only `new_line`, one that went only
 *   `old_line`, one that stayed has both. So the lines are looked up in the difference of the very version that was read
 *   (https://docs.gitlab.com/api/merge_requests/#get-a-single-merge-request-diff-version), which a later push does not change. GitLab moves the
 *   comment along with its line itself.
 * - GitLab answers 400 for a line that is not in the difference. Then the finding stands at its file (`position_type: file`), and where that is
 *   refused too, only in the summary.
 * - A solved finding resolves its discussion; that takes the Developer role, or being the author of the merge request (403 otherwise).
 * - The summary is a note, the check a commit status on the source branch (https://docs.gitlab.com/api/commits/#set-the-pipeline-status-of-a-commit).
 */
import { createHash } from 'node:crypto'
import { pullRequestDataOfMergeRequest } from '../../drift/connected-host.ts'
import { HostAccessError, HostRequestError } from '../../specs/repo-sync/host-error-types.ts'
import { gitlabChecks } from '@nexgile/shared/threads/host-checks'
import { checkOf, personOf } from '../../specs/repo-sync/request-to-read.ts'
import { gitlabMessage, type GitLabCommitState, type GitLabHostClient } from '../../specs/repo-sync/gitlab-host-client.ts'
import { ApprovalRefused, commitOrNone, PUSH_PAGES, REVIEW_CHECK_NAME, type BranchPush, type CheckState, type OwnAccount } from '../host.ts'
import { changedFileOf, isRefused, openPullRequests, type Talk, type TalkComment, type TalkHost, type ToWrite } from './connected.ts'

/** GitLab.com shows the differences of at most 3,000 files, a server of its own 1,000 or what its admin set. */
const FILES_MAX = 3_000
const FILES_STEP = 1_000
const DISCUSSIONS_MAX = 3_000
/** As many as `approvals/facts.ts` takes for a list that may go on. */
const STATUSES_MAX = 100
/** `access_level` of a Developer, who may push. */
const DEVELOPER = 30
/** The accounts of a project's or a group's own access token (https://docs.gitlab.com/user/project/settings/project_access_tokens/#bot-users-for-projects). */
const BOT = /^(?:project|group)_\d+_bot(?:_|$)/

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : [])

/** Where a line stands on both sides, as GitLab counts: a line that came has the number of the next old line as its old one. */
interface Numbers {
  sign: '+' | '-' | ' '
  old: number
  now: number
}

/** The lines of a difference by their number: those that are there now, and those that went. */
export function numbersOf(patch: string): { now: Map<number, Numbers>; before: Map<number, Numbers> } {
  const [now, before] = [new Map<number, Numbers>(), new Map<number, Numbers>()]
  let at: { old: number; now: number } | null = null
  const rows = patch.split('\n')
  if (rows.at(-1) === '') rows.pop()
  for (const row of rows) {
    const head = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(row)
    if (head) at = { old: Number(head[1]), now: Number(head[2]) }
    else if (at && !row.startsWith('\\')) {
      const sign = row[0] === '+' || row[0] === '-' ? row[0] : ' '
      const line: Numbers = { sign, ...at }
      if (sign !== '-') now.set(at.now++, line)
      if (sign !== '+') before.set(at.old++, line)
    }
  }
  return { now, before }
}

export interface Version {
  base_sha: string
  start_sha: string
  head_sha: string
  files: Map<string, { old_path: string; new_path: string; lines: ReturnType<typeof numbersOf> }>
}

/** The position of a comment; null: the line is not in the difference. */
export function positionOf(v: Version, { path, place }: Pick<ToWrite, 'path' | 'place'>): Obj | null {
  const file = v.files.get(path)
  if (!file) return null
  const { base_sha, start_sha, head_sha } = v
  const where = { base_sha, start_sha, head_sha, old_path: file.old_path, new_path: file.new_path }
  if (place === null) return { position_type: 'file', ...where }
  const lines = place.side === 'new' ? file.lines.now : file.lines.before
  const [end, start] = [lines.get(place.line), lines.get(place.startLine ?? place.line)]
  if (!end || !start) return null
  const numbers = (l: Numbers) => ({ ...(l.sign !== '-' ? { new_line: l.now } : {}), ...(l.sign !== '+' ? { old_line: l.old } : {}) })
  const code = createHash('sha1').update(file.new_path).digest('hex')
  const edge = (l: Numbers) => ({ line_code: `${code}_${l.old}_${l.now}`, ...(l.sign === ' ' ? {} : { type: l.sign === '+' ? 'new' : 'old' }), ...numbers(l) })
  return { position_type: 'text', ...where, ...numbers(end), ...(start === end ? {} : { line_range: { start: edge(start), end: edge(end) } }) }
}

const STATES: Readonly<Record<NonNullable<CheckState['conclusion']>, GitLabCommitState>> = {
  success: 'success', failure: 'failed', cancelled: 'canceled',
  // GitLab has no grey one that lets a merge through where "Pipelines must succeed" is on: its words say what it is
  neutral: 'success', skipped: 'success',
}

function commentOf(note: Obj): TalkComment | null {
  const by = obj(note.author)
  if (typeof note.id !== 'number') return null
  return {
    id: note.id,
    body: typeof note.body === 'string' ? note.body : '',
    writer: typeof by.id === 'number' && typeof by.username === 'string' ? { login: by.username, accountId: String(by.id), isProgram: BOT.test(by.username) } : null,
  }
}

function talkOf(d: Obj): Talk | null {
  const notes = list(d.notes).filter((n) => n.system !== true)
  const comments = notes.flatMap((n) => commentOf(n) ?? [])
  const first = notes[0]
  if (typeof d.id !== 'string' || !first || comments.length === 0) return null
  const [closer, author] = [obj(first.resolved_by).id, obj(first.author).id]
  return { key: d.id, closed: first.resolved !== true ? 'no' : closer !== undefined && closer !== author ? 'person' : 'unsure', comments }
}

/** The version of the difference that belongs to this commit, with the lines of its files. */
export async function versionAt(client: GitLabHostClient, number: number, headSha: string): Promise<Version> {
  const { items } = await client.listed('merge_requests.versions', `/merge_requests/${number}/versions`, 1_000)
  const found = items.find((v) => v.head_commit_sha === headSha)
  const [base, start] = [found?.base_commit_sha, found?.start_commit_sha]
  // it makes the version a moment after the push
  if (typeof found?.id !== 'number' || typeof base !== 'string' || typeof start !== 'string') throw new HostRequestError('gitlab', 'merge_requests.versions', 200, 'GitLab has no version of the difference for this commit yet.', true)
  const diffs = list(obj(await client.call<unknown>({ op: 'merge_requests.version', path: `/merge_requests/${number}/versions/${found.id}`, timeoutMs: 60_000, maxBytes: 32 * 1024 * 1024 })).diffs)
  const files: Version['files'] = new Map()
  for (const d of diffs) {
    const [before, now] = [d.old_path, d.new_path]
    if (typeof before !== 'string' || typeof now !== 'string') continue
    files.set(d.deleted_file === true ? before : now, { old_path: before, new_path: now, lines: numbersOf(typeof d.diff === 'string' ? d.diff : '') })
  }
  return { base_sha: base, start_sha: start, head_sha: headSha, files }
}

export function gitLabTalks(client: GitLabHostClient): TalkHost {
  const at = (number: number, rest = ''): string => `/merge_requests/${number}${rest}`

  const approvals = async (number: number): Promise<Obj> => obj(await client.call<unknown>({ op: 'merge_requests.approvals', path: at(number, '/approvals') }))
  const approvedBy = (said: Obj, us: OwnAccount): boolean => list(said.approved_by).some((a) => String(obj(a.user).id) === us.accountId)
  const unapprove = async (number: number): Promise<void> => {
    const res = await client.send({ op: 'merge_requests.unapprove', method: 'POST', path: at(number, '/unapprove') })
    // 404: there is none
    if (res.status >= 300 && res.status !== 404) throw new HostRequestError('gitlab', 'merge_requests.unapprove', res.status, 'GitLab did not take the approval back.', false)
  }

  return {
    product: 'gitlab',
    relayProblem: () => client.relayProblem,
    open: (max) => openPullRequests(client.openRequests(max)),
    async readPullRequest(number) {
      const mr = await client.driftMergeRequest(number)
      return mr && { ...pullRequestDataOfMergeRequest(mr), author: mr.author?.login ?? null }
    },
    // GitLab keeps the head of every merge request there, that of a fork too
    checkoutOf: (pr) => ({ ref: `refs/merge-requests/${pr.number}/head` }),
    async changedFiles(number) {
      const { files, isMore } = await client.filesToRead(number, FILES_MAX)
      // it stops at its limit and does not say so
      return { files: files.map(changedFileOf), more: isMore || (files.length > 0 && files.length % FILES_STEP === 0) }
    },
    async me() {
      const id = String(await client.currentUserId())
      return (writer) => writer.accountId === id
    },
    talks: async (number) => (await client.listed('discussions.list', at(number, '/discussions'), DISCUSSIONS_MAX)).items.flatMap((d) => talkOf(d) ?? []),

    async beside(number, headSha) {
      const version = await versionAt(client, number, headSha)
      const write = async (what: ToWrite): Promise<number | null> => {
        const position = positionOf(version, what)
        if (!position) return null
        try {
          const made = await client.call<unknown>({ op: 'discussions.create', method: 'POST', path: at(number, '/discussions'), json: { body: what.body, position } })
          return list(obj(made).notes)[0]?.id as number
        } catch (err) {
          if (isRefused(err)) return null
          throw err
        }
      }
      return { write }
    },
    async change(number, commentId, body) {
      const path = at(number, `/notes/${commentId}`)
      const res = await client.send({ op: 'notes.update', method: 'PUT', path, json: { body } })
      if (res.status === 403 || res.status === 404) return false
      if (res.status >= 300) throw new HostRequestError('gitlab', 'notes.update', res.status, 'GitLab did not take the text of a comment.', false)
      return true
    },
    async setClosed(number, key, how) {
      await client.call({ op: 'discussions.resolve', method: 'PUT', path: at(number, `/discussions/${encodeURIComponent(key)}`), json: { resolved: how !== 'open' } })
    },
    async reply(number, key, body) {
      const made = await client.call<Obj>({ op: 'discussions.reply', method: 'POST', path: at(number, `/discussions/${encodeURIComponent(key)}/notes`), json: { body } }, 'null')
      return typeof made?.id === 'number' ? made.id : null
    },
    say: (number, body) => client.createMergeRequestNote(number, body),

    /** Developers and above may push (https://docs.gitlab.com/api/project_members/#retrieve-a-member-of-a-project-including-inherited-and-invited-members). */
    async mayWrite({ accountId }) {
      if (!/^\d{1,15}$/.test(accountId)) return false
      const res = await client.send({ op: 'members.get', path: `/members/all/${accountId}` })
      if (res.status === 404) return false
      if (res.status !== 200) return null
      const member = obj(res.json())
      return member.state === 'active' && typeof member.access_level === 'number' && member.access_level >= DEVELOPER
    },
    async markSeen(number, commentId) {
      await client.send({ op: 'notes.award', method: 'POST', path: at(number, `/notes/${commentId}/award_emoji`), json: { name: 'eyes' } })
    },
    approvals: {
      async us() {
        const me = obj(await client.call<unknown>({ op: 'users.current', path: '/user', absolute: true }))
        if (typeof me.id !== 'number') return null
        const login = typeof me.username === 'string' ? me.username : null
        return { login, accountId: String(me.id), isProgram: me.bot === true || BOT.test(login ?? '') }
      },
      standing: async (number, us) => (approvedBy(await approvals(number), us) ? { ref: us.accountId!, commit: null } : null),
      /** https://docs.gitlab.com/api/merge_request_approvals/#approve-a-merge-request: `sha` holds it to the commit that was read. */
      async give(number, headSha, us) {
        const now = await approvals(number)
        // one that stayed from an older commit, which GitLab does not name: it is given anew
        if (approvedBy(now, us)) await unapprove(number)
        else if (now.user_can_approve === false) throw new ApprovalRefused('This account cannot approve the merge request (user_can_approve: false).')
        let res
        try {
          res = await client.send({ op: 'merge_requests.approve', method: 'POST', path: at(number, '/approve'), json: { sha: headSha } })
        } catch (err) {
          // GitLab says 401 to an account that may not approve, as to a token that is no good. This one was good a moment ago
          if (!(err instanceof HostAccessError) || err.reason !== 'token_refused') throw err
          await client.currentUserId()
          throw new ApprovalRefused('401 Unauthorized')
        }
        if (res.status === 409) return 'moved'
        if (res.status >= 300) throw new ApprovalRefused(gitlabMessage(res))
        return { ref: us.accountId!, commit: headSha }
      },
      take: (number) => unapprove(number),
      /**
       * https://docs.gitlab.com/api/events/#list-all-visible-events-for-a-project: the pushes of the whole project, the newest first. One that changed many branches at once names none of
       * them, so what it brought stays unknown.
       */
      async pushes({ headRef }, isEnough) {
        const found: BranchPush[] = []
        for (let page = 1; page <= PUSH_PAGES; page++) {
          const events = list(await client.call<unknown>({ op: 'events.pushed', path: '/events', query: { action: 'pushed', sort: 'desc', per_page: 100, page } }))
          for (const e of events) {
            const [push, author] = [obj(e.push_data), obj(e.author)]
            const after = commitOrNone(push.commit_to)
            if (after === null || push.ref_type !== 'branch' || push.ref !== headRef) continue
            const by = personOf(author.id ?? e.author_id, author.username ?? e.author_username, author.name)
            found.push({ before: commitOrNone(push.commit_from), after, by: by && { ...by, isProgram: BOT.test(by.login ?? '') } })
          }
          if (events.length < 100 || isEnough(found)) break
        }
        return found
      },
      /**
       * The jobs and statuses of the commit by their names (https://docs.gitlab.com/api/commits/#list-the-statuses-of-a-commit), and the newest pipeline as `pipeline`. One of
       * another commit is still to come for this one. A pipeline that only holds statuses from outside is ours alone in a repository without CI, and says nothing. A job that waits for
       * a person to start it says nothing either.
       */
      async checks(number, headSha) {
        const word = (status: unknown, name: string, url: unknown) => gitlabChecks({ status: String(status), web_url: typeof url === 'string' ? url : null }).map((c) => checkOf({ ...c, name }))
        const { items } = await client.listed('statuses.list', `/repository/commits/${headSha}/statuses`, STATUSES_MAX)
        const pipeline = obj(obj(await client.call<unknown>({ op: 'merge_requests.get', path: at(number) })).head_pipeline)
        const newest = typeof pipeline.status !== 'string' || pipeline.source === 'external' ? [] : word(pipeline.sha === headSha ? pipeline.status : 'pending', 'pipeline', pipeline.web_url)
        return [...items.flatMap((s) => (typeof s.name === 'string' ? word(s.status === 'manual' ? 'skipped' : s.status, s.name, s.target_url) : [])), ...newest]
      },
    },
    async showCheck({ number, headSha }, state, url) {
      const mr = await client.driftMergeRequest(number)
      if (!mr) throw new HostRequestError('gitlab', 'merge_requests.get', 404, 'The merge request is gone.', false)
      // the source branch is the ref on which GitLab shows it
      const ref = mr.fork ? null : mr.sourceBranch
      const wanted: GitLabCommitState = state.status === 'queued' ? 'pending' : state.status === 'in_progress' ? 'running' : STATES[state.conclusion ?? 'neutral']
      const description = state.line ?? state.title ?? ''
      const now = await client.latestCommitStatus(headSha, REVIEW_CHECK_NAME, ref)
      if (now?.status === wanted && (now.description ?? '') === description) return
      await client.setCommitStatus(headSha, { state: wanted, name: REVIEW_CHECK_NAME, ref, targetUrl: url, description })
    },
  }
}
