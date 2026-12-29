/** QAL-2: what the bug of an earlier answer is told when its difference is answered again (drift/differences/bug.ts). */
import { describe, expect, test } from 'bun:test'
import { COMMENT_LIMITS } from '@nexgile/platform-client'
import { bugAgain, type BugInput } from '../differences/bug.ts'

const bug = (more: Partial<BugInput> = {}): BugInput => ({
  number: 3, url: 'https://app.test/o/acme/specs/PA/differences/3', question: 'After how many days does a contract end?',
  right: { what: 'REQ-PRL-005 in Premium reminders', says: 'A contract ends after *60* days.', value: '60 days' },
  code: [{ repository: 'acme/pa', path: 'cobol/PRMDUE02.cbl', from: 75, to: 75, commit: 'a'.repeat(40), url: null, says: 'IF WS-DAYS-LATE > 45', value: '45 days' }],
  others: [], pullRequest: null, decidedBy: 'Olivia Owner', reason: null, criterion: 'REQ-PRL-005', ...more,
})
const START = '[Difference 3](https://app.test/o/acme/specs/PA/differences/3) is decided again: Olivia Owner says that the code is wrong.'

describe('a difference that is answered again', () => {
  test('the bug says it already, or since now: one sentence', () => {
    expect(bugAgain(bug(), 'same')).toBe(`${START} What this item says still counts.`)
    expect(bugAgain(bug(), 'new')).toBe(`${START} This item says now what is right.`)
  })

  test('somebody wrote into it: what is right stands in the comment, as it is written', () => {
    const said = bugAgain(bug(), 'own')
    expect(said).toStartWith(`${START} Somebody wrote into this item, so its words stay.`)
    expect(said).toContain('**What is right**, in REQ-PRL-005 in Premium reminders:\n\n> A contract ends after \\*60\\* days.')
    expect(said).toContain('**In the code**: `cobol/PRMDUE02.cbl`, line 75.')
  })

  test('where not everybody who reads the bug may open the document, it is quoted nowhere', () => {
    const said = bugAgain(bug(), 'own', true)
    expect(said).toContain('stands on the page of the difference')
    expect(said).not.toMatch(/REQ-PRL-005|60|PRMDUE02/)
  })

  test('a very long text fits into a comment', () => {
    expect([...bugAgain(bug({ right: { what: 'x', says: 'word '.repeat(20_000), value: null } }), 'own')].length).toBeLessThanOrEqual(COMMENT_LIMITS.bodyChars)
  })
})
