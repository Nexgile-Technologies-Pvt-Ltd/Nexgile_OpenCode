/** #2305: what a person is told when a check of the repository itself stopped a commit or a push. */
import { describe, expect, test } from 'bun:test'
import { HOOK_ENDS, hookOutput, hookStopOf, hookStopText } from '../hook-words'

describe('what a check of the repository said', () => {
  test('goes through a text and comes back as it was', () => {
    for (const end of HOOK_ENDS) {
      for (const hook of ['pre-commit', undefined]) {
        for (const output of ['', '1 problem (1 error)\n\nsrc/a.ts:3  no-unused-vars']) {
          const stop = { end, ...(hook ? { hook } : {}), output }
          expect(hookStopOf(hookStopText(stop))).toEqual(stop)
        }
      }
    }
  })

  test('another text is none of it, also one that only looks like it', () => {
    for (const text of ['', 'There are no staged changes to commit', 'A check of this repository said no.', `git: ${hookStopText({ end: 'refused', hook: 'pre-commit', output: '' })}`]) expect(hookStopOf(text)).toBeNull()
  })

  test('is read without colours and without the lines that it wrote over again', () => {
    expect(hookOutput('\x1b[31mred\x1b[0m and \x1b[1;32mgreen\x1b[39m\r\nRunning 1/3\rRunning 2/3\rRunning 3/3\n\x1b]0;title\x07done\r\n\n')).toBe('red and green\nRunning 3/3\ndone')
  })

  test('is cut at its beginning, where it is long: what failed stands at the end', () => {
    const lines = Array.from({ length: 500 }, (_, at) => `line ${at}`)
    const cut = hookOutput(lines.join('\n'))
    expect(cut.split('\n')).toHaveLength(60)
    expect(cut).toEndWith('line 499')
    const long = hookOutput(Array.from({ length: 50 }, (_, at) => `${at} ${'x'.repeat(400)}`).join('\n'))
    expect(long.length).toBeLessThanOrEqual(6_000)
    expect(long).toMatch(/^\d+ x/)
    expect(hookOutput('y'.repeat(9_000))).toBe('y'.repeat(6_000))
  })
})
