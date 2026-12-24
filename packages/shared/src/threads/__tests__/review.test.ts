/**
 * THR-11 (#152): the browser-safe rules of Review changes, Apply to my folder and Move to a thread.
 */

import { describe, expect, it } from 'bun:test'
import {
  APPLY_REFUSAL_KEYS,
  MOVE_REFUSAL_KEYS,
  applyOffered,
  canReviewChanges,
  moveBackDisabledKey,
  moveBackState,
  movedBackMessage,
  movedChatMessage,
  reviewCommentsMessage,
  reviewRows,
  threadChangesNote,
  threadMoveRef,
  threadTurnRef,
} from '../review.ts'
import en from '../../i18n/locales/en.json'

describe('refs', () => {
  it('keeps a turn start and a move under the thread\'s eight characters', () => {
    expect(threadTurnRef('thr_0123456789ab')).toBe('refs/nexgile/turns/01234567')
    expect(threadMoveRef('thr_0123456789ab')).toBe('refs/nexgile/moves/01234567')
  })
})

describe('threadChangesNote', () => {
  it('says which set is listed', () => {
    expect(threadChangesNote({ kind: 'worktree', show: 'all', base: 'origin/main' })).toEqual({ key: 'threads.review.note.all', values: { branch: 'origin/main' } })
    expect(threadChangesNote({ kind: 'worktree', show: 'all', base: 'origin/main', comparedWith: 'origin/release' })).toEqual({ key: 'threads.review.note.all', values: { branch: 'origin/release' } })
    expect(threadChangesNote({ kind: 'folder', show: 'all' })).toEqual({ key: 'threads.review.note.folder', values: {} })
    expect(threadChangesNote({ kind: 'worktree', show: 'last_turn', lastTurnAt: 't' })).toEqual({ key: 'threads.review.note.lastTurn', values: { time: 't' } })
    expect(threadChangesNote({ kind: 'folder', show: 'last_turn', lastTurnAt: 't' })).toEqual({ key: 'threads.review.note.lastTurnFolder', values: { time: 't' } })
  })
})

describe('what is offered', () => {
  it('reviews a thread with a worktree still there, or a started thread in its folder', () => {
    expect(canReviewChanges({ worktree: '/w', folder: '' })).toBe(true)
    expect(canReviewChanges({ worktree: '/w', worktreeRemovedAt: 'x', folder: '' })).toBe(false)
    expect(canReviewChanges({ sessionId: 's', folder: '/f' })).toBe(true)
    expect(canReviewChanges({ folder: '/f' })).toBe(false)
  })

  it('offers Apply for a worktree thread only', () => {
    expect(applyOffered({ worktree: '/w' })).toBe(true)
    expect(applyOffered({ worktree: '/w', worktreeRemovedAt: 'x' })).toBe(false)
    expect(applyOffered({})).toBe(false)
  })

  it('offers Move back for a started, idle, open worktree thread', () => {
    const t = { worktree: '/w', sessionId: 's' }
    expect(moveBackState(t)).toBe('offered')
    expect(moveBackState({ ...t, running: true })).toBe('hidden')
    expect(moveBackState({ ...t, resolvedAt: 'x' })).toBe('hidden')
    expect(moveBackState({ sessionId: 's' })).toBe('hidden')
    expect(moveBackState({ ...t, worktreeRemovedAt: 'x' })).toBe('worktree_removed')
    expect(moveBackDisabledKey('worktree_removed')).toBe('threads.moveBack.worktreeRemoved')
  })

  it('hides Move back while the thread lands, and disables it across several repositories', () => {
    const t = { worktree: '/w', sessionId: 's' }
    const pr = { number: 1, url: 'u', repo: 'o/r', state: 'open', checks: 'pending', review: 'none', at: 'x' } as const
    expect(moveBackState({ ...t, pr: { ...pr, mergeWhenReady: true } })).toBe('hidden')
    expect(moveBackState({ ...t, pr: { ...pr, state: 'merged', mergeWhenReady: true } })).toBe('offered')
    expect(moveBackState({ ...t, pr })).toBe('offered')
    const several = moveBackState({ ...t, repos: [{ folder: '/r', worktree: '/r-w', branch: 'b', base: 'main' }] as never })
    expect(several).toBe('several_repositories')
    expect(moveBackDisabledKey(several)).toBe('threads.apply.refused.severalRepositories')
    expect(moveBackDisabledKey('offered')).toBeUndefined()
  })

  it('words every refusal', () => {
    const keys = en as Record<string, string>
    for (const key of [...Object.values(APPLY_REFUSAL_KEYS), ...Object.values(MOVE_REFUSAL_KEYS)]) {
      expect(keys[key]).toBeString()
    }
    expect(keys[APPLY_REFUSAL_KEYS.local_edits]).toContain('{{files}}')
    expect(keys[APPLY_REFUSAL_KEYS.unsaved]).toContain('{{files}}')
  })
})

describe('reviewCommentsMessage', () => {
  it('quotes each comment\'s file and line', () => {
    const one = reviewCommentsMessage([{ path: 'app.ts', line: 3, side: 'new', quote: 'export const a = 2\n', text: ' Use a constant. ' }])
    expect(one).toBe('A comment on your changes:\n\napp.ts:3\n> export const a = 2\n\nUse a constant.')
    const two = reviewCommentsMessage([
      { path: 'a.ts', line: 1, side: 'new', quote: 'x', text: 'one' },
      { path: 'b.ts', line: 7, side: 'old', quote: 'y', text: 'two' },
    ])
    expect(two.startsWith('2 comments on your changes:')).toBe(true)
    expect(two).toContain('b.ts, removed line 7\n> y\n\ntwo')
  })
})

describe('moved chat messages', () => {
  it('tells a moved chat where it works now and how it reports', () => {
    const text = movedChatMessage({
      projectName: 'Shop', title: 'Fix login', worktree: '/wt', branch: 'nexgile/thread-1/fix-login', base: 'main',
      folder: '/repo', files: ['app.ts'], trailer: 'Nexgile-Thread: 1/2', landing: 'Open a PR.',
    })
    expect(text).toContain('the thread "Fix login" of the project "Shop"')
    expect(text).toContain('/wt, on the branch nexgile/thread-1/fix-login (started from main)')
    expect(text).toContain('- app.ts')
    expect(text).toContain('Open a PR.')
    expect(text).toContain('report_to_project')
    const back = movedBackMessage({ folder: '/repo', files: [] })
    expect(back).toContain('/repo')
    expect(back).toContain('- (none)')
  })
})

describe('reviewRows', () => {
  it('numbers changed lines before and after, with context and gaps', () => {
    const before = 'a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n'
    const after = 'a\nb\nc\nD\ne\nf\ng\nh\ni\nj\nk\n'
    const rows = reviewRows(before, after, 1)
    expect(rows).toEqual([
      { kind: 'gap', text: '' },
      { kind: 'context', oldNo: 3, newNo: 3, text: 'c' },
      { kind: 'removed', oldNo: 4, text: 'd' },
      { kind: 'added', newNo: 4, text: 'D' },
      { kind: 'context', oldNo: 5, newNo: 5, text: 'e' },
      { kind: 'gap', text: '' },
      { kind: 'context', oldNo: 10, newNo: 10, text: 'j' },
      { kind: 'added', newNo: 11, text: 'k' },
    ])
  })

  it('lists a new file as added lines and a deleted one as removed lines', () => {
    expect(reviewRows(null, 'x\ny\n')).toEqual([{ kind: 'added', newNo: 1, text: 'x' }, { kind: 'added', newNo: 2, text: 'y' }])
    expect(reviewRows('x\n', null)).toEqual([{ kind: 'removed', oldNo: 1, text: 'x' }])
    expect(reviewRows('same\n', 'same\n')).toEqual([])
  })
})
