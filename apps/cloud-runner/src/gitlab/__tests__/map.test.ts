/**
 * RUN-19 step 3: a GitLab merge request in `gh pr view`'s shape (the thread's PR card and watcher) and as the chat
 * chip's `WatchedPr`.
 */
import { describe, expect, test } from 'bun:test'
import { failedChecks } from '@nexgile/shared/threads/pr-watch'
import type { GitLabApprovals, GitLabMr, GitLabNote } from '../client.ts'
import { NO_APPROVALS, inlineCommentsOf, mergeStateOf, pipelineChecks, prStateOf, prViewOf, reviewDecisionOf, threadPrOfMr, watchedPrOf } from '../map.ts'

const WEB = 'https://gitlab.example.com/acme/platform/api/-/merge_requests/7'
const SHA = 'a'.repeat(40)

function mr(over: Partial<GitLabMr> = {}): GitLabMr {
  return {
    iid: 7, title: 'Add the cache', description: 'Body', state: 'opened', draft: false, web_url: WEB,
    source_branch: 'feature/cache', target_branch: 'main', sha: SHA,
    head_pipeline: null, detailed_merge_status: 'mergeable', diff_refs: { base_sha: 'b'.repeat(40) },
    ...over,
  }
}

function note(id: number, over: Partial<GitLabNote> = {}): GitLabNote {
  return { id, type: null, body: `note ${id}`, author: { username: 'ana' }, system: false, discussionId: `d${id}`, ...over }
}

const approvedBy = (...users: string[]): GitLabApprovals => ({ approved: users.length > 0, approvals_required: 0, approvals_left: 0, approved_by: users.map(username => ({ user: { username } })) })

describe('pipelineChecks', () => {
  test('no pipeline: no checks', () => {
    expect(pipelineChecks(mr())).toEqual([])
    expect(pipelineChecks(mr({ head_pipeline: undefined }))).toEqual([])
  })

  test.each([
    ['success', 'COMPLETED', 'SUCCESS'],
    ['failed', 'COMPLETED', 'FAILURE'],
    ['canceled', 'COMPLETED', 'CANCELLED'],
    ['skipped', 'COMPLETED', 'SKIPPED'],
    ['created', 'QUEUED', null],
    ['waiting_for_resource', 'QUEUED', null],
    ['preparing', 'QUEUED', null],
    ['pending', 'QUEUED', null],
    ['scheduled', 'QUEUED', null],
    ['running', 'IN_PROGRESS', null],
    ['canceling', 'IN_PROGRESS', null],
    ['manual', 'WAITING', null],
    ['RUNNING', 'IN_PROGRESS', null],
    ['something_new', 'IN_PROGRESS', null],
  ])('pipeline %s is one check %s / %s with its address', (status, checkStatus, conclusion) => {
    const [check, ...rest] = pipelineChecks(mr({ head_pipeline: { id: 3, status, web_url: 'https://gitlab.example.com/acme/platform/api/-/pipelines/3' } }))
    expect(rest).toEqual([])
    expect(check).toEqual({ __typename: 'CheckRun', name: 'pipeline', workflowName: 'GitLab', status: checkStatus, conclusion, detailsUrl: 'https://gitlab.example.com/acme/platform/api/-/pipelines/3' })
  })

  test('a failed pipeline is told to the thread as "GitLab / pipeline" with its address', () => {
    const view = prViewOf(mr({ head_pipeline: { id: 3, status: 'failed', web_url: 'https://gitlab.example.com/p/-/pipelines/3' } }))
    expect(failedChecks(view)).toEqual([{ key: `check:${SHA}:GitLab / pipeline:https://gitlab.example.com/p/-/pipelines/3`, name: 'GitLab / pipeline', check: 'pipeline', url: 'https://gitlab.example.com/p/-/pipelines/3' }])
  })
})

describe('state, merge state and review', () => {
  test.each([
    ['opened', 'OPEN'], ['locked', 'OPEN'], ['merged', 'MERGED'], ['closed', 'CLOSED'], ['MERGED', 'MERGED'],
  ])('state %s is %s', (state, expected) => {
    expect(prStateOf({ state })).toBe(expected as 'OPEN')
  })

  test.each([
    ['mergeable', false, 'MERGEABLE', 'CLEAN'],
    ['conflict', false, 'CONFLICTING', 'DIRTY'],
    ['broken_status', true, 'CONFLICTING', 'DIRTY'],
    ['need_rebase', false, 'MERGEABLE', 'BEHIND'],
    ['draft_status', false, 'UNKNOWN', 'DRAFT'],
    ['unchecked', false, 'UNKNOWN', 'UNKNOWN'],
    ['checking', false, 'UNKNOWN', 'UNKNOWN'],
    ['approvals_syncing', false, 'UNKNOWN', 'UNKNOWN'],
    ['', false, 'UNKNOWN', 'UNKNOWN'],
    ['not_approved', false, 'UNKNOWN', 'BLOCKED'],
    ['ci_must_pass', false, 'UNKNOWN', 'BLOCKED'],
    ['ci_still_running', false, 'UNKNOWN', 'BLOCKED'],
    ['discussions_not_resolved', false, 'UNKNOWN', 'BLOCKED'],
    ['not_open', false, 'UNKNOWN', 'BLOCKED'],
  ])('detailed_merge_status %s (has_conflicts %s) is %s / %s', (status, hasConflicts, mergeable, mergeStateStatus) => {
    expect(mergeStateOf({ detailed_merge_status: status, has_conflicts: hasConflicts })).toEqual({ mergeable: mergeable as 'MERGEABLE', mergeStateStatus })
  })

  test('review: changes requested first, then approvals still needed, then approved', () => {
    expect(reviewDecisionOf({ detailed_merge_status: 'requested_changes' }, approvedBy('lee'))).toBe('CHANGES_REQUESTED')
    expect(reviewDecisionOf({ detailed_merge_status: 'not_approved' }, { ...approvedBy('lee'), approvals_required: 2, approvals_left: 1 })).toBe('REVIEW_REQUIRED')
    expect(reviewDecisionOf({ detailed_merge_status: 'mergeable' }, approvedBy('lee'))).toBe('APPROVED')
    expect(reviewDecisionOf({ detailed_merge_status: 'mergeable' }, NO_APPROVALS)).toBeNull()
  })
})

describe('prViewOf', () => {
  test('the merge request in gh pr view\'s shape', () => {
    const view = prViewOf(mr({ draft: true, merge_when_pipeline_succeeds: true }), approvedBy('lee'))
    expect(view).toMatchObject({
      number: 7, title: 'Add the cache', url: WEB, state: 'OPEN', isDraft: true, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
      reviewDecision: 'APPROVED', headRefOid: SHA, baseRefOid: 'b'.repeat(40), baseRefName: 'main', autoMergeRequest: { by: 'gitlab' },
      reviews: [{ id: 'approval:lee', author: { login: 'lee' }, authorAssociation: 'MEMBER', body: '', state: 'APPROVED' }],
    })
    expect(prViewOf(mr({ work_in_progress: true })).isDraft).toBe(true)
    expect(prViewOf(mr()).autoMergeRequest).toBeNull()
    expect(prViewOf(mr({ sha: null })).headRefOid).toBeUndefined()
  })

  test('comments: live general notes with their address; system, resolved, empty and diff notes are left out', () => {
    const notes = [
      note(1, { body: 'Please rename it' }),
      note(2, { system: true, body: 'added 1 commit' }),
      note(3, { resolvable: true, resolved: true }),
      note(4, { body: '   ' }),
      note(5, { type: 'DiffNote', position: { new_path: 'src/a.ts', new_line: 4 } }),
      note(6, { author: { username: 'renovate', bot: true } }),
    ]
    const view = prViewOf(mr(), NO_APPROVALS, notes, { visibility: 'private' })
    expect(view.comments).toEqual([
      { id: 'note:1', author: { login: 'ana' }, authorAssociation: 'MEMBER', body: 'Please rename it', url: `${WEB}#note_1`, ref: '1', talk: 'd1' },
      { id: 'note:6', author: { login: 'renovate', is_bot: true }, authorAssociation: 'MEMBER', body: 'note 6', url: `${WEB}#note_6`, ref: '6', talk: 'd6' },
    ])
  })

  test('an author counts as a member only on a private project, or when they approved', () => {
    const notes = [note(1, { author: { username: 'Lee' } }), note(2, { author: { username: 'stranger' } })]
    for (const visibility of ['public', 'internal', null, undefined]) {
      const view = prViewOf(mr(), approvedBy('lee'), notes, { visibility })
      expect(view.comments!.map(c => [c.author?.login, c.authorAssociation])).toEqual([['Lee', 'MEMBER'], ['stranger', 'NONE']])
    }
    expect(prViewOf(mr(), NO_APPROVALS, notes, { visibility: 'PRIVATE' }).comments!.map(c => c.authorAssociation)).toEqual(['MEMBER', 'MEMBER'])
  })
})

describe('inlineCommentsOf', () => {
  test('diff notes as inline comments, on the new line (else the old one), with their address', () => {
    const notes = [
      note(1),
      note(2, { type: 'DiffNote', body: 'Off by one', position: { new_path: 'src/a.ts', new_line: 12 } }),
      note(3, { type: 'DiffNote', body: 'Removed?', author: { username: 'ci', bot: true }, position: { old_path: 'src/old.ts', new_path: null, old_line: 3, new_line: null } }),
      note(4, { type: 'DiffNote', resolvable: true, resolved: true, position: { new_path: 'src/a.ts', new_line: 1 } }),
      note(5, { type: 'DiffNote', position: { new_line: 1 } }),
    ]
    expect(inlineCommentsOf({ web_url: WEB }, notes, NO_APPROVALS, { visibility: 'private' })).toEqual([
      { id: 2, user: { login: 'ana', type: 'User' }, author_association: 'MEMBER', body: 'Off by one', path: 'src/a.ts', line: 12, html_url: `${WEB}#note_2`, ref: '2', talk: 'd2' },
      { id: 3, user: { login: 'ci', type: 'Bot' }, author_association: 'MEMBER', body: 'Removed?', path: 'src/old.ts', line: 3, html_url: `${WEB}#note_3`, ref: '3', talk: 'd3' },
    ])
    expect(inlineCommentsOf({ web_url: WEB }, notes, NO_APPROVALS, { visibility: 'public' }).map(c => c.author_association)).toEqual(['NONE', 'NONE'])
  })
})

describe('threadPrOfMr', () => {
  const at = '2026-12-04T10:00:00.000Z'

  test('the card\'s record: the project path as repo, the iid as number', () => {
    expect(threadPrOfMr(mr({ head_pipeline: { id: 1, status: 'running' } }), 'acme/platform/api', at)).toEqual({
      number: 7, url: WEB, repo: 'acme/platform/api', title: 'Add the cache', state: 'open', checks: 'pending', review: 'none', mergeable: 'mergeable', into: 'main', at,
    })
  })

  test.each([
    [{ state: 'merged' }, { state: 'merged' }],
    [{ state: 'closed' }, { state: 'closed' }],
    [{ draft: true, detailed_merge_status: 'draft_status' }, { state: 'draft', mergeable: 'unknown' }],
    [{ head_pipeline: { id: 1, status: 'failed' } }, { checks: 'failing' }],
    [{ head_pipeline: { id: 1, status: 'success' } }, { checks: 'passing' }],
    // GitHub's semantics on the card: a cancelled check is done, not failing
    [{ head_pipeline: { id: 1, status: 'canceled' } }, { checks: 'passing' }],
    [{ head_pipeline: { id: 1, status: 'manual' } }, { checks: 'pending' }],
    [{ detailed_merge_status: 'conflict' }, { mergeable: 'conflicting' }],
  ] as Array<[Partial<GitLabMr>, Record<string, string>]>)('%j is %j', (over, expected) => {
    expect(threadPrOfMr(mr(over), 'acme/platform/api', at)).toMatchObject(expected)
  })

  test('review from the approvals', () => {
    expect(threadPrOfMr(mr(), 'p/q', at, approvedBy('lee')).review).toBe('approved')
    expect(threadPrOfMr(mr(), 'p/q', at, { ...NO_APPROVALS, approvals_required: 1, approvals_left: 1 }).review).toBe('review_required')
    expect(threadPrOfMr(mr({ detailed_merge_status: 'requested_changes' }), 'p/q', at).review).toBe('changes_requested')
  })
})

describe('watchedPrOf', () => {
  test('the chat chip\'s merge request', () => {
    expect(watchedPrOf(mr({ head_pipeline: { id: 1, status: 'success' } }), approvedBy('lee'), [])).toEqual({
      number: 7, title: 'Add the cache', url: WEB, state: 'open', headRef: 'feature/cache', baseRef: 'main', checks: 'success',
      reviewDecision: 'approved', mergeState: 'clean', unresolvedThreads: 0, headOid: SHA,
    })
  })

  test.each([
    [null, 'none'], ['success', 'success'], ['skipped', 'success'], ['failed', 'failure'], ['canceled', 'failure'],
    ['running', 'pending'], ['manual', 'pending'], ['created', 'pending'],
  ])('pipeline %s rolls up to %s (canceled counts as failed, as GitHub\'s rollup does)', (status, checks) => {
    const head_pipeline = status ? { id: 1, status } : null
    expect(watchedPrOf(mr({ head_pipeline }), NO_APPROVALS, []).checks).toBe(checks as 'none')
  })

  test.each([
    [{ state: 'merged' }, 'merged', 'clean'],
    [{ state: 'closed', detailed_merge_status: 'not_open' }, 'closed', 'blocked'],
    [{ draft: true, detailed_merge_status: 'draft_status' }, 'draft', 'draft'],
    [{ detailed_merge_status: 'need_rebase' }, 'open', 'behind'],
    [{ detailed_merge_status: 'conflict' }, 'open', 'conflicting'],
    [{ detailed_merge_status: 'checking' }, 'open', 'unknown'],
  ] as Array<[Partial<GitLabMr>, string, string]>)('%j: state %s, merge state %s', (over, state, mergeState) => {
    expect(watchedPrOf(mr(over), NO_APPROVALS, [])).toMatchObject({ state, mergeState })
  })

  test('review decisions, and no head when GitLab gave none', () => {
    expect(watchedPrOf(mr({ detailed_merge_status: 'requested_changes' }), NO_APPROVALS, []).reviewDecision).toBe('changes_requested')
    expect(watchedPrOf(mr(), { ...NO_APPROVALS, approvals_left: 1 }, []).reviewDecision).toBe('review_required')
    expect(watchedPrOf(mr(), NO_APPROVALS, []).reviewDecision).toBe('none')
    expect(watchedPrOf(mr({ sha: null }), NO_APPROVALS, []).headOid).toBe('')
  })

  test('unresolved threads: resolvable notes not resolved, one per discussion; system notes never count', () => {
    const notes = [
      note(1, { resolvable: true, resolved: false, discussionId: 'x' }),
      note(2, { resolvable: true, resolved: false, discussionId: 'x' }),
      note(3, { resolvable: true, resolved: false, discussionId: 'y' }),
      note(4, { resolvable: true, resolved: true, discussionId: 'z' }),
      note(5, { resolvable: false, discussionId: 'w' }),
      note(6, { resolvable: true, resolved: false, system: true, discussionId: 'v' }),
      note(7, { resolvable: true, resolved: false, discussionId: '' }),
    ]
    expect(watchedPrOf(mr(), NO_APPROVALS, notes).unresolvedThreads).toBe(3)
  })
})
