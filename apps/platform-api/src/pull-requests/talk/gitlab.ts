/**
 * GitLab (PRQ-5), on gitlab.com and on servers of their own. Its API (https://docs.gitlab.com/api/draft_notes/, https://docs.gitlab.com/api/discussions/,
 * https://docs.gitlab.com/api/merge_request_approvals/, https://docs.gitlab.com/api/merge_requests/), read 2026-12-31.
 *
 * - A review is made of draft notes, which only their author sees, and is published as a whole. So a comment that GitLab does not take leaves nothing behind.
 * - Drafts that the person began at GitLab stay there: `ids` names ours since 19.7. An older server publishes all of them at once, so there ours go one by one when
 *   there are others.
 * - "Ask for changes" is the state of the reviewer. GitLab makes it "reviewed", without a word, for whoever may not ask, so it is looked at afterwards.
 * - Where a project has merge trains (https://docs.gitlab.com/api/merge_trains/, read 2027-01-02, #2305) a plain merge goes past the train and stops the pipelines of
 *   everybody in it, so a merge request is put into the train here, whoever presses.
 * - A line of a comment that begins with `/merge` is an order at GitLab. None of them leaves here (`withoutQuickActions`, packages/shared/src/threads/quick-actions.ts).
 */
import { isGitlabProgram } from '@nexgile/shared/threads/host-checks'
import type { GitLabHostClient } from '../../specs/repo-sync/gitlab-host-client.ts'
import { HostRequestError } from '../../specs/repo-sync/host-error-types.ts'
import { personOf } from '../../specs/repo-sync/request-to-read.ts'
import { positionOf, versionAt } from '../../review/hosts/gitlab.ts'
import { HeadMoved, HostAway, HostRefused, list, obj, PartRefused, placeOf, taken, takenPart, text, timeOf, whole, wordsOf, type CommentToSend, type Decision, type HostComment, type HostConversation, type HostTalk, type HostVoice, type MergeWay, type Obj, type Said, type Say, type Spot } from './host.ts'

const NAME = 'GitLab'
const DISCUSSIONS_MAX = 3_000

function commentOf(note: Obj, url: string): HostComment {
  const by = obj(note.author)
  const id = String(whole(note.id))
  return { id, author: personOf(by.id, by.username, by.name), isProgram: isGitlabProgram(by), body: text(note.body) ?? '', at: timeOf(note.created_at), url: `${url}#note_${id}`, verdict: null }
}

function spotOf(position: Obj): Spot | null {
  const [now, before] = [whole(position.new_line), whole(position.old_line)]
  const side = now !== null ? 'new' : 'old'
  const [path, line] = [text(side === 'new' ? position.new_path : position.old_path), now ?? before]
  if (!path || line === null) return null
  const start = whole(obj(obj(position.line_range).start)[side === 'new' ? 'new_line' : 'old_line'])
  return { path, side, from: start !== null && start <= line ? start : line, to: line }
}

export function conversationsAtGitLab(discussions: readonly Obj[], head: string, url: string): HostConversation[] {
  return discussions.flatMap((d) => {
    const notes = list(d.notes).filter((n) => n.system !== true && whole(n.id) !== null)
    const [first, key] = [notes[0], text(d.id)]
    if (!first || !key) return []
    const position = obj(first.position)
    const spot = position.position_type === 'text' ? spotOf(position) : null
    // GitLab moves a position along as long as its line is there
    const isOutdated = spot !== null && position.head_sha !== head
    return [{ key, path: text(position.new_path) ?? text(position.old_path), spot: isOutdated ? null : spot, isOutdated, isSolved: first.resolved === true, comments: notes.map((n) => commentOf(n, url)) }]
  })
}

export function gitLabTalk(client: GitLabHostClient): HostTalk {
  return {
    async conversations(number, head, url) {
      const { items, isMore } = await client.listed('discussions.list', `/merge_requests/${number}/discussions`, DISCUSSIONS_MAX)
      return { conversations: conversationsAtGitLab(items, head, url), isMore }
    },
    /** https://docs.gitlab.com/api/projects/: `merge_method` of the project, and whether commits may be, or are always, made one. */
    async ways() {
      const project = obj(await client.call<unknown>({ op: 'projects.get', path: '' }))
      if (project.merge_trains_enabled === true) return ['queue']
      const whole: MergeWay = project.merge_method === 'ff' ? 'fast_forward' : project.merge_method === 'rebase_merge' ? 'rebase_merge' : 'merge'
      const squash = project.squash_option
      return squash === 'never' ? [whole] : squash === 'always' ? ['squash'] : squash === 'default_on' ? ['squash', whole] : [whole, 'squash']
    },
  }
}

interface DraftNote {
  id: number
  body: string
  /** Where it stands, or the conversation that it answers; empty: below the merge request. */
  at: string
}
// one below the merge request has a position too, with nothing in it
const atOf = (position: Obj, replyTo: string | null): string => replyTo ?? (!position.new_path && !position.old_path ? '' : JSON.stringify([position.head_sha, position.old_path, position.new_path, whole(position.old_line), whole(position.new_line)]))

/** Why GitLab does not merge (`detailed_merge_status`, https://docs.gitlab.com/api/merge_requests/#merge-status); its refusal itself says only "Method Not Allowed". */
const NOT_YET: Readonly<Record<string, string | undefined>> = {
  approvals_syncing: 'its approvals are being counted', checking: 'it is still being checked', unchecked: 'it is still being checked', preparing: 'it is still being prepared', ci_must_pass: 'its pipeline has to pass first',
  ci_still_running: 'its pipeline still runs', commits_status: 'its branch has no commits', conflict: 'it has conflicts', discussions_not_resolved: 'all threads have to be resolved first', draft_status: 'it is a draft', jira_association_missing: 'its title or text has to name a Jira issue',
  merge_request_blocked: 'another merge request blocks it', merge_time: 'it may only be merged later', need_rebase: 'it has to be rebased first', not_approved: 'it needs an approval first', not_open: 'it is not open', requested_changes: 'a reviewer asked for changes',
  security_policy_violations: 'a security policy holds it', status_checks_must_pass: 'its status checks have to pass first', locked_paths: 'a file in it is locked', locked_lfs_files: 'a file in it is locked', title_regex: 'its title does not fit the rule of the project',
}

/** A merge request in the train (`status` of a merge train car). */
const IN_TRAIN = new Set(['idle', 'fresh', 'stale', 'merging'])

/** `reads`: the connection, which looks up the lines; `say`: whoever writes; `login`: their name there, null for the connection. */
export function gitLabVoice(reads: GitLabHostClient, say: Say, login: string | null): HostVoice {
  const at = (number: number, rest: string): string => `/merge_requests/${number}${rest}`
  /** GitLab describes no pages for this list and gives the whole of it each time; should one have pages, they are read as well. */
  const draftsOf = async (number: number): Promise<DraftNote[]> => {
    const found = new Map<number, DraftNote>()
    for (let page = 1; page <= 10; page++) {
      const said = taken(await say('draft_notes.list', { path: at(number, `/draft_notes?per_page=100&page=${page}`) }), NAME)
      const before = found.size
      const some = list(said.body)
      for (const d of some) if (whole(d.id) !== null) found.set(d.id as number, { id: d.id as number, body: text(d.note) ?? '', at: atOf(obj(d.position), text(d.discussion_id)) })
      if (some.length < 100 || found.size === before) break
    }
    return [...found.values()]
  }
  const versionOf = async (number: number, head: string) => {
    try {
      return await versionAt(reads, number, head)
    } catch (err) {
      if (err instanceof HostRequestError && err.retryable) throw new HostAway(err.message)
      throw err
    }
  }
  const publish = async (number: number, ids: readonly number[], decision: Decision): Promise<Said> =>
    say('draft_notes.publish', {
      method: 'POST', path: at(number, '/draft_notes/bulk_publish'), json: { ids, ...(decision === 'approve' || login === null ? {} : { reviewer_state: decision === 'ask_for_changes' ? 'requested_changes' : 'reviewed' }) },
    })
  const approve = async (number: number, head: string): Promise<void> => {
    const said = await say('approve', { method: 'POST', path: at(number, '/approve'), json: { sha: head } })
    if (said.status < 300) return
    if (said.status === 409) throw new HeadMoved(wordsOf(said, NAME))
    // it answers 401 to whoever approved before, and to whoever may not
    const approvals = obj(taken(await say('approvals', { path: at(number, '/approvals') }), NAME).body)
    if (approvals.user_has_approved === true) return
    throw new PartRefused('decision', null, said.status === 401 ? 'GitLab does not let you approve this merge request. The rules of the project can keep its author and whoever committed to it from that.' : wordsOf(said, NAME))
  }
  /** What the merge request says about them; null: GitLab has no such list. */
  const myState = async (number: number): Promise<string | undefined | null> => {
    const said = await say('reviewers', { path: at(number, '/reviewers') })
    return said.status === 200 ? (text(list(said.body).find((r) => text(obj(r.user).username)?.toLowerCase() === login?.toLowerCase())?.state) ?? undefined) : null
  }

  return {
    async send({ number, head, decision, body, comments }, notes) {
      // a program that stopped had asked for them already
      if (decision === 'ask_for_changes' && comments.length === 0 && body === '' && (await myState(number)) === 'requested_changes') return
      if (comments.length > 0 || body !== '' || decision === 'ask_for_changes') {
        const before = await draftsOf(number)
        const version = comments.some((c) => c.spot) ? await versionOf(number, head) : null
        const made: number[] = []
        /** Our drafts go again: what is not sent stays with the person, not at GitLab. */
        const undo = async () => {
          for (const id of made) await say('draft_notes.delete', { method: 'DELETE', path: at(number, `/draft_notes/${id}`) }).catch(() => {})
        }
        const draft = async (comment: CommentToSend | null): Promise<void> => {
          const position = comment?.spot ? positionOf(version!, { path: comment.spot.path, place: placeOf(comment.spot) }) : null
          if (comment?.spot && !position) throw new PartRefused('comment', comment.id, 'This line is not in the changes that GitLab shows for this commit.')
          const note = comment?.body ?? body
          // a program that stopped had written it already
          const there = before.findIndex((d) => d.body.trim() === note.trim() && d.at === atOf(position ?? {}, comment?.replyTo ?? null))
          if (there >= 0) {
            made.push(before.splice(there, 1)[0]!.id)
            return
          }
          const said = await say('draft_notes.create', { method: 'POST', path: at(number, '/draft_notes'), json: { note, ...(position ? { position } : {}), ...(comment?.replyTo ? { in_reply_to_discussion_id: comment.replyTo } : {}) } })
          const id = whole(obj(takenPart(said, NAME, comment ? 'comment' : 'body', comment?.id ?? null).body).id)
          if (id === null) throw new HostAway('GitLab did not say which draft it made.')
          made.push(id)
        }
        try {
          for (const comment of comments) await draft(comment)
          if (body !== '') await draft(null)
        } catch (err) {
          await undo()
          throw err
        }
        if (before.length > 0 && decision === 'ask_for_changes') {
          await undo()
          throw new PartRefused('decision', null, 'You began comments at GitLab that are not published yet, and they would go along. Publish or delete them there first.')
        }
        const all = { comments: comments.map((c) => c.id), body: body !== '' }
        await notes.tries(all)
        if (before.length === 0) {
          const said = await publish(number, made, decision)
          if (said.status >= 300) await undo()
          taken(said, NAME)
          await notes.stands(all)
        }
        for (const [n, id] of before.length === 0 ? [] : made.entries()) {
          taken(await say('draft_note.publish', { method: 'PUT', path: at(number, `/draft_notes/${id}/publish`) }), NAME)
          const comment = comments[n]
          await notes.stands({ comments: comment ? [comment.id] : [], body: !comment })
        }
      }
      if (decision === 'approve') await approve(number, head)
      if (decision !== 'ask_for_changes') return
      const state = await myState(number)
      if (state !== null && state !== 'requested_changes') throw new PartRefused('decision', null, 'GitLab does not let you ask for changes in this merge request.')
    },

    async merge(number, head, way) {
      const hasTrains = way === 'queue' || (await reads.call<unknown>({ op: 'projects.get', path: '' }).then((project) => obj(project).merge_trains_enabled === true, () => false))
      // in the train: as one commit or not as the merge request itself says, when nobody chose
      const said = hasTrains
        ? await say('merge_train', { method: 'POST', path: `/merge_trains/merge_requests/${number}`, json: { sha: head, ...(way === 'squash' ? { squash: true } : {}) } })
        : await say('merge', { method: 'PUT', path: at(number, '/merge'), json: { sha: head, squash: way === 'squash' } })
      if (said.status === 409) throw new HeadMoved(wordsOf(said, NAME))
      if (said.status < 300) return !hasTrains && obj(said.body).state === 'merged' ? 'merged' : 'asked'
      // pressed twice
      if (hasTrains && IN_TRAIN.has(text(obj((await say('merge_train.get', { path: `/merge_trains/merge_requests/${number}` })).body).status) ?? '')) return 'asked'
      // 401: they may not merge into this branch, or their access is over; the second question tells which
      const status = text(obj(taken(await say('merge_requests.get', { path: at(number, '') }), NAME).body).detailed_merge_status)
      if (said.status === 401 || said.status === 403) throw new HostRefused('words', 'GitLab does not let you merge into this branch.')
      const why = status === null ? undefined : NOT_YET[status]
      throw new HostRefused('words', why ? `GitLab does not merge it: ${why}.` : wordsOf(said, NAME))
    },
  }
}
