/**
 * #811: a scripted thread pushes its own branch alone (support/scripted.ts). `threadBranchIn` reads the branch from the
 * thread's shell results; `landingPush` builds the one push Auto mode passes on to its reviewer (HND-07's
 * `ownBranchPushCommands`), and refuses to guess when no result names a branch.
 */
import { describe, expect, it } from 'bun:test'
import { ownBranchPushCommands } from '../../../../../packages/shared/src/threads/approvals.ts'
import { threadBranch } from '../../../../../packages/shared/src/threads/worktrees.ts'
import { landingPush, SHOW_BRANCH, threadBranchIn } from '../scripted.ts'

const BRANCH = threadBranch('proj_1a2b3c4d', { threadId: 'thread_01234567', title: 'Release notes 9f8e7d6c' })

/** A thread request whose history holds these shell results, as the fake model server receives it. */
const bodyWith = (...results: Array<string | Array<{ type: 'text'; text: string }>>) => ({
  messages: [
    { role: 'system', content: 'You are a thread.' },
    { role: 'user', content: 'Add the file, commit it and push the branch.' },
    ...results.flatMap((content, i) => [
      { role: 'assistant', tool_calls: [{ id: `call_${i}`, type: 'function', function: { name: 'bash', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: `call_${i}`, content },
    ]),
  ],
})

const commitOutput = (branch: string) => `[${branch} 4f1c2d3] Add NOTES-9f8e7d6c.md\n 1 file changed, 1 insertion(+)\n create mode 100644 NOTES-9f8e7d6c.md\n${branch}\n`

describe('threadBranchIn', () => {
  it('is the thread branch that `git commit` and `git branch --show-current` print', () => {
    expect(BRANCH).toBe('nexgile/thread-1a2b3c4d/release-notes-9f8e7d6c')
    expect(threadBranchIn([commitOutput(BRANCH)])).toBe(BRANCH)
  })

  it('reads a result whose lines came JSON-escaped, and the second thread of a title (`-2`)', () => {
    const second = threadBranch('proj_1a2b3c4d', { threadId: 'thread_01234567', title: 'Release notes 9f8e7d6c' }, 2)
    expect(threadBranchIn([JSON.stringify({ output: commitOutput(second), exitCode: 0 })])).toBe(second)
  })

  it('takes the newest result that names one, and the last name in it', () => {
    const other = threadBranch('proj_1a2b3c4d', { threadId: 'thread_01234567', title: 'Fix the failing test' })
    expect(threadBranchIn([commitOutput(other), 'nothing to commit', `switched from ${other} to ${BRANCH}`])).toBe(BRANCH)
  })

  it('is undefined when no result names a thread branch (main, HEAD, another prefix, an empty list)', () => {
    expect(threadBranchIn(['main', 'HEAD', 'nexgile/other-1a2b3c4d/x', 'nexgile/thread-short/x', ''])).toBeUndefined()
    expect(threadBranchIn([])).toBeUndefined()
  })
})

describe('landingPush', () => {
  it('is `git push -u origin <its own branch>` alone: one of the pushes Auto mode passes on (HND-07)', () => {
    const command = landingPush(bodyWith(commitOutput(BRANCH)))
    expect(command).toBe(`git push -u origin ${BRANCH}`)
    expect(ownBranchPushCommands(BRANCH)).toContain(command)
    expect(command).not.toMatch(/&&|;|\|\||HEAD/)
  })

  it('reads a result sent as text parts', () => {
    expect(landingPush(bodyWith([{ type: 'text', text: commitOutput(BRANCH) }]))).toBe(`git push -u origin ${BRANCH}`)
  })

  it('throws, naming the command to add and the last result, when no result names the branch', () => {
    expect(() => landingPush(bodyWith('fatal: not a git repository'))).toThrow(SHOW_BRANCH)
    expect(() => landingPush(bodyWith('fatal: not a git repository'))).toThrow('fatal: not a git repository')
    expect(() => landingPush({ messages: [{ role: 'user', content: 'Push it.' }] })).toThrow(SHOW_BRANCH)
    expect(() => landingPush(undefined)).toThrow(SHOW_BRANCH)
  })
})
