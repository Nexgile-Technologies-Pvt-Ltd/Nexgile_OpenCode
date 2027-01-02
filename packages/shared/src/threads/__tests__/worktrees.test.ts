/**
 * THR-05 (#146): what a thread reads about where it works, and the state of a thread whose
 * worktree's setup failed.
 */

import { describe, expect, it } from 'bun:test'
import { buildThreadFirstMessage, THREAD_ANSWER_LANGUAGE_RULE, THREAD_LANGUAGE_RULE } from '../thread-prompt.ts'
import { threadState } from '../state.ts'
import { latinSlug, setupBlocksStart, wantsWorktree, outputTail } from '../worktrees.ts'

describe('where a thread works', () => {
  const base = { projectName: 'Shop', title: 'Fix login', task: 'Fix the login form' }

  it('names its worktree, branch, base and trailer', () => {
    const text = buildThreadFirstMessage({
      ...base,
      folder: '/home/me/.nexgile/worktrees/thread-shop-01234567',
      worktree: { branch: 'nexgile/thread-1a2b3c4d/fix-login', base: 'origin/main', trailer: 'Nexgile-Thread: 1a2b3c4d/01234567' },
    })
    expect(text).toContain('You work in a git worktree of your own: /home/me/.nexgile/worktrees/thread-shop-01234567')
    expect(text).toContain('`nexgile/thread-1a2b3c4d/fix-login`, made from `origin/main`')
    expect(text).toContain('`Nexgile-Thread: 1a2b3c4d/01234567`')
    expect(text).not.toContain('Other threads may work there too')
  })

  it('says in which language it writes to the person, and in which to the repository', () => {
    const folder = '/home/me/.nexgile/worktrees/thread-shop-01234567'
    expect(buildThreadFirstMessage({ ...base, folder })).toContain(`## In which language\n${THREAD_LANGUAGE_RULE}`)
    // who changes no file writes only to the person
    for (const more of [{ folder, mode: 'chat' }, { folder: null }]) {
      const text = buildThreadFirstMessage({ ...base, ...more })
      expect(text).toContain(`## In which language\n${THREAD_ANSWER_LANGUAGE_RULE}\n`)
      expect(text).not.toContain('git log -10')
    }
  })

  it('says when a folder outside git gives it no worktree', () => {
    const text = buildThreadFirstMessage({ ...base, folder: '/data/notes', plainFolder: true })
    expect(text).toContain("You work in the project's folder itself: /data/notes.")
    expect(text).toContain('It is not a git repository, so you have no worktree or branch of your own.')
  })

  it('gives a worktree only to a thread that may change code and is isolated', () => {
    expect(wantsWorktree({ isolation: 'worktree' })).toBe(true)
    expect(wantsWorktree({ isolation: 'worktree', mode: 'chat' })).toBe(false)
    expect(wantsWorktree({ isolation: 'folder' })).toBe(false)
    // DOR-1: one from outside that only reads, reads its base branch as the remote has it, not a person's unfinished edits
    const outside = { id: 'o1', door: 'api', person: { id: 'eddie', name: 'Eddie Editor' }, text: 'Which test fails?' }
    expect(wantsWorktree({ isolation: 'worktree', mode: 'chat', outside })).toBe(true)
    expect(wantsWorktree({ isolation: 'folder', mode: 'chat', outside })).toBe(false)
  })
})

describe('a failed setup', () => {
  it('waits on the person until Retry setup or Start anyway', () => {
    const at = '2026-11-10T00:00:00.000Z'
    expect(threadState({ setup: { state: 'failed', at } })).toBe('needs_you')
    expect(threadState({ setup: { state: 'timed_out', at } })).toBe('needs_you')
    expect(threadState({ setup: { state: 'running', at } })).toBe('queued')
    expect(threadState({ setup: { state: 'skipped', at }, sessionId: 's' })).toBe('working')
    expect(threadState({ setup: { state: 'failed', at }, resolvedAt: at })).toBe('resolved')
    expect(setupBlocksStart({ state: 'failed', at })).toBe(true)
    expect(setupBlocksStart({ state: 'done', at })).toBe(false)
  })

  it('keeps the tail of long output', () => {
    expect(outputTail('abcdef', 3)).toBe('…def')
    expect(outputTail('abc', 3)).toBe('abc')
  })

  it('spells a title in Latin letters, without a hole where a letter has a mark', () => {
    expect(['Übersicht über Größen', 'Łódź, Ærø', 'CSV エクスポート', '商品案内', 'Kick-off (3. Dezember)'].map(latinSlug)).toEqual(['ubersicht-uber-grossen', 'lodz-aero', 'csv', '', 'kick-off-3-dezember'])
  })
})
