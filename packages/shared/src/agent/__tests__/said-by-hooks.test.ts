import { describe, expect, it } from 'bun:test'
import { AFTER_SUMMARY_MAX_CHARS } from '../core/after-summary.ts'
import { ONE_HOOK_CHARS, partsOf, saidByHooks } from '../claude-agent/said-by-hooks.ts'

const input = { hook_event_name: 'SessionStart' }
/** What the hooks say, in the order in which they come. */
async function said(hooks: ReturnType<typeof saidByHooks>): Promise<string> {
  const came: string[] = []
  await Promise.all(hooks.map(async hook => {
    const answer = await hook(input, '', { signal: new AbortController().signal }) as { hookSpecificOutput?: { additionalContext: string } }
    if (answer.hookSpecificOutput) came.push(answer.hookSpecificOutput.additionalContext)
  }))
  return came.join('')
}

describe('a long text that several hooks say', () => {
  it.each([
    ['short', 'A rule.'],
    ['in lines', Array.from({ length: 900 }, (_, n) => `- Rule ${n} of this folder, in a few words.`).join('\n')],
    ['one line', 'x'.repeat(30_000)],
    ['of signs that take two places', `a${'🦉'.repeat(14_000)}`],
    ['as long as it may be, in lines that cut badly', `${'y'.repeat(4_760)}\n`.repeat(20).slice(0, AFTER_SUMMARY_MAX_CHARS)],
  ])('is whole and in order: %s', async (_, text) => {
    expect(await said(saidByHooks(async () => text))).toBe(text)
    for (const part of partsOf(text)) {
      expect(part.length).toBeLessThanOrEqual(ONE_HOOK_CHARS)
      expect(part.isWellFormed()).toBe(true)
    }
  })

  it('is asked for once each time, and is nothing when there is none or asking failed', async () => {
    const answers: (string | null | Error)[] = ['first', null, new Error('gone'), 'last']
    let asked = 0
    const hooks = saidByHooks(async () => {
      const answer = answers[asked++]!
      if (answer instanceof Error) throw answer
      return answer
    })
    expect([await said(hooks), await said(hooks), await said(hooks), await said(hooks)]).toEqual(['first', '', '', 'last'])
    expect(asked).toBe(4)
  })
})
