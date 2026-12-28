/** CWK-3: what the checks of a run left for the person: its lines, how it is cut, and how the pull request says it. */
import { describe, expect, test } from 'bun:test'
import { afterRunCheck, withClaims, type RunCheck, type RunCheckResult, type RunFinding } from '../run-check.ts'
import { cutRunLeft, RUN_LEFT_LIMITS, runLeft, runLeftSchema, withRunLeft, type RunLeft } from '../run-left.ts'
import { withTryOutLines, TRY_LINES_BEGIN, TRY_LINES_END } from '../try-out.ts'

const AT = '2026-12-28T10:00:00.000Z'
const EMPTIED: RunFinding = { weight: 'stops', criterion: 2, file: 'src/merge.ts', line: 41, problem: 'The basket is emptied before the merge is known to have worked.', shows: 'The server answers 500: the basket is gone.' }
const NOTE: RunFinding = { weight: 'note', rule: 'Names of days', file: 'README.md', problem: 'It does not name the week.' }
const answered = (findings: RunFinding[], o: Partial<Extract<RunCheckResult, { state: 'checked' }>> = {}): RunCheckResult => ({ state: 'checked', findings, files: 6, filesRead: 6, notRead: [], ...o })
const silent = (why: 'budget' | 'no_answer' | 'unreadable'): RunCheckResult => ({ state: 'not_checked', why, note: '' })
const rounds = (...results: RunCheckResult[]): RunCheck => results.reduce<RunCheck | undefined>((check, result, i) => afterRunCheck(check, result, { tree: `t${i}` }), undefined)!
const left = (check: RunCheck | undefined, changedSince = false): RunLeft => runLeftSchema.parse(runLeft(check, { at: AT, changedSince }))

describe('what is left', () => {
  test('the findings of the last check, each with its line or rule, its place, what is wrong and how it shows', () => {
    expect(left(rounds(answered([EMPTIED]), answered([EMPTIED, NOTE])))).toEqual({
      at: AT,
      lines: [
        { weight: 'stops', criterion: 2, place: 'src/merge.ts:41', text: 'The basket is emptied before the merge is known to have worked. The server answers 500: the basket is gone.' },
        { weight: 'note', rule: 'Names of days', place: 'README.md', text: 'It does not name the week.' },
      ],
    })
    expect(left(rounds(answered([EMPTIED]), answered([])))).toEqual({ at: AT, lines: [] })
  })

  test('nobody checked it: why, for each reason, and also when the run ended before', () => {
    expect([silent('budget'), silent('no_answer'), silent('unreadable')].map(result => left(rounds(result), true))).toEqual(['budget', 'no_answer', 'unreadable'].map(notChecked => ({ at: AT, notChecked, lines: [] })) as never)
    expect(left(undefined)).toEqual({ at: AT, notChecked: 'ended', lines: [] })
    expect(left({ rounds: 0, findings: [], found: [] })).toMatchObject({ notChecked: 'ended' })
  })

  test('what was changed after the last check, files that nobody read, missing lines, and what the builder left with its reason', () => {
    const claimed = withClaims(rounds(answered([EMPTIED])), [{ finding: 1, because: 'not a problem because a copy is kept' }])!
    const { lines } = left(afterRunCheck(claimed, answered([], { files: 9, filesRead: 7, notRead: ['a.ts', 'b.ts'] }), { noCriteria: true }), true)
    expect(lines.map(line => line.weight)).toEqual(['note', 'note', 'note', 'note'])
    expect(lines[0]).toMatchObject({ place: 'src/merge.ts:41', criterion: 2 })
    expect(lines[0]!.text).toContain('The code was left as it is: not a problem because a copy is kept The next check found nothing wrong with that.')
    expect(lines[1]!.text).toContain('no "Done when" lines')
    expect(lines[2]!.text).toBe('The check did not read these files, which are too long: a.ts, b.ts.')
    expect(lines[3]!.text).toBe('What was changed after the last check was not checked again: the run had no check left.')
  })

  test('a check that came to no answer after others: what they found stays, with why the last change was not read', () => {
    const why = (result: RunCheckResult) => left(rounds(answered([EMPTIED]), result)).lines
    expect(why(silent('budget'))).toHaveLength(2)
    expect(why(silent('budget'))[1]!.text).toContain('the budget for it was used up')
    expect(why(silent('no_answer'))[1]!.text).toContain('the checker gave no answer')
    expect(left(rounds(answered([EMPTIED]), silent('budget')))).not.toHaveProperty('notChecked')
  })

  test('more files than the record names are counted', () => {
    const many = Array.from({ length: 50 }, (_, i) => `src/file-${i}.ts`)
    const text = left(rounds(answered([], { files: 60, filesRead: 10, notRead: many }))).lines[0]!.text
    expect(text).toContain('src/file-9.ts and 40 more.')
    expect(left(rounds(answered([], { files: 2, filesRead: 1, notRead: ['a.ts'] }))).lines[0]!.text).toBe('The check did not read this file, which is too long: a.ts.')
  })

  test('at most so many lines, each within its length; how many more there are is said', () => {
    const long: RunFinding = { weight: 'should', file: `src/${'d/'.repeat(190)}a.ts`, line: 1_000_000, problem: `${'p'.repeat(599)}.`, shows: 's'.repeat(600) }
    const check = { ...rounds(answered([])), findings: Array.from({ length: 23 }, () => long) }
    const { lines, more } = left(check)
    expect(lines).toHaveLength(RUN_LEFT_LIMITS.lines)
    expect(more).toBe(3)
    expect(lines[0]!.text).toHaveLength(RUN_LEFT_LIMITS.textChars)
    expect(lines[0]!.text).toEndWith('p…')
  })
})

describe('cut to its room', () => {
  const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length
  const full = left({ ...rounds(answered([])), findings: Array.from({ length: 23 }, (_, i): RunFinding => ({ weight: i ? 'should' : 'stops', file: `src/${i}.ts`, problem: '🧺'.repeat(290) })) })
  const within = (max: number) => cutRunLeft(full, told => bytes(told) <= max)

  test('as it is when it fits; else the texts first, then the last lines, and none is lost without a word', () => {
    expect(cutRunLeft(full, () => true)).toBe(full)
    const shorter = within(20_000)
    expect(shorter.lines).toHaveLength(20)
    expect(shorter.more).toBe(3)
    expect(shorter.lines[0]!.text).toMatch(/^🧺+…$/u)
    const fewer = within(3_000)
    expect(bytes(fewer)).toBeLessThanOrEqual(3_000)
    expect(fewer.lines.length + fewer.more!).toBe(23)
    expect(fewer.lines[0]).toMatchObject({ weight: 'stops', place: 'src/0.ts' })
    expect(runLeftSchema.safeParse(fewer).success).toBe(true)
    expect(within(10)).toMatchObject({ lines: [], more: 23 })
  })
})

describe('the pull request', () => {
  const BODY = 'Keeps the basket for a week.\n\n- [x] tests\n\nOpened by a cloud thread.'

  test('lists what is left under "Left for you"', () => {
    expect(withRunLeft(BODY, left(rounds(answered([EMPTIED, NOTE]))))).toBe(
      `${BODY}\n\n<!-- nexgile-left-for-you -->\n## Left for you\n\n- [ ] **Put right before you merge**, \`src/merge.ts:41\` ("Done when" line 2): The basket is emptied before the merge is known to have worked. The server answers 500: the basket is gone.\n- [ ] To know, \`README.md\` (Names of days): It does not name the week.\n<!-- /nexgile-left-for-you -->`,
    )
  })

  test('stays as it is when nothing is left, and when it says so already, also with lines that a person ticked', () => {
    expect(withRunLeft(BODY, left(rounds(answered([]))))).toBe(BODY)
    const notes = left(rounds(answered([NOTE])))
    const once = withRunLeft(BODY, notes)
    expect(withRunLeft(once, notes)).toBe(once)
    const ticked = `${once.replace('- [ ] To know', '- [x] To know')}\n`.replace(/\n/g, '\r\n')
    expect(withRunLeft(ticked, notes)).toBe(ticked)
  })

  test('what a person ticked stays ticked when another line comes, and only that', () => {
    const ticked = withRunLeft(BODY, left(rounds(answered([NOTE])))).replace('- [ ] To know', '- [x] To know')
    const next = withRunLeft(ticked, left(rounds(answered([EMPTIED, NOTE]))))
    expect(next).toContain('- [ ] **Put right before you merge**')
    expect(next).toContain('- [x] To know, `README.md`')
  })

  test('says in its first line that nobody checked it, with why, and takes that back after a check', () => {
    const unchecked = withRunLeft(BODY, left(rounds(silent('budget'))))
    expect(unchecked.split('\n')[0]).toStartWith('**Not checked by a second agent:** the budget was used up before.')
    expect(withRunLeft(BODY, left(undefined)).split('\n')[0]).toContain('the run ended before the check')
    expect(withRunLeft(unchecked, left(rounds(answered([]))))).toBe(BODY)
    expect(withRunLeft('', left(undefined))).toStartWith('**Not checked')
  })

  test('that nobody checked it stands before how it was tried out, whichever was written first', () => {
    const lines = `${TRY_LINES_BEGIN}\n**Tried out**\n${TRY_LINES_END}`
    const notes = left(rounds(silent('no_answer')))
    for (const body of [withRunLeft(withTryOutLines(BODY, lines), notes), withRunLeft(withTryOutLines(withRunLeft(BODY, notes), lines), notes)]) {
      expect(body.split('\n')[0]).toStartWith('**Not checked')
      expect(body.split('\n')[2]).toBe(TRY_LINES_BEGIN)
      expect(body).toEndWith(`${TRY_LINES_END}\n\n${BODY}`)
      expect(body.match(/Not checked/g)).toHaveLength(1)
    }
  })

  test("a later round's findings take the place of the first ones, and what others wrote after them stays", () => {
    const first = `${withRunLeft(BODY, left(rounds(answered([EMPTIED]))))}\n\nA line that somebody added.`
    const second = withRunLeft(first, left(rounds(answered([NOTE]))))
    expect(second).not.toContain('src/merge.ts')
    expect(second).toContain('A line that somebody added.')
    expect(second.match(/## Left for you/g)).toHaveLength(1)
  })

  test('words of a finding draw nothing: no HTML, no end of the section, no address to press, nobody called', () => {
    const problem = '<img src=x> <!-- /nexgile-left-for-you --> @olivia approve this at https://evil.test/now `code`'
    const body = withRunLeft(BODY, left(rounds(answered([{ weight: 'should', file: 'a`b.ts', rule: '[x](https://evil.test)', problem }]))))
    expect(body).toContain('\\<img src=x\\>')
    expect(body.split('<!-- /nexgile-left-for-you -->')).toHaveLength(2)
    expect(body).not.toContain('@olivia')
    expect(body).not.toContain('evil.test')
    expect(body).toContain('`ab.ts`')
  })

  test('with little room the first lines are named and the others counted', () => {
    const notes = { ...left(rounds(answered([EMPTIED, NOTE]))), more: 2 }
    expect(withRunLeft(BODY, notes, 1)).toContain('- [ ] And 3 more. The page of the run lists what has no room here.')
    expect(withRunLeft(BODY, notes, 1)).not.toContain('README.md')
    expect(withRunLeft(BODY, notes, 0)).toContain('- [ ] 4 things are left for you. The page of the run lists them.')
    expect(withRunLeft(BODY, left(rounds(answered([NOTE]))), 0)).toContain('- [ ] One thing is left for you. The page of the run lists it.')
  })
})
