/**
 * OPS-10 step 4: the sign-off lines of docs/launch/<product>.md. A sign-off counts only when the line is ticked and has
 * who checked, a real date that is not in the future and within the window, and a link to the private record.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { labelKey, parseSignoffs, SIGNOFF_FILES, SignoffBook } from '../signoffs'
import { removeRepos, writeRepo } from './world'

afterAll(removeRepos)

const NOW = new Date('2027-01-15T12:00:00Z')
const book = (text: string | null) => new SignoffBook('docs/launch/cloud.md', text, NOW)
const SPEC = { label: 'Pen test retest letter' }
const MONTHLY = { label: 'Suspension drill on staging', windowDays: 30 }

describe('parseSignoffs', () => {
  test('reads the id, label, name, date and link of each line, and leaves other lines alone', () => {
    const lines = parseSignoffs(
      [
        '# Cloud launch',
        '',
        '- [x] G08 Pen test retest letter (checked by Aryan, 2027-01-10, https://drive.example/private/retest)',
        '  - [ ] G10 Suspension drill on staging',
        '- [X] GA06 On-call rota has at least 3 people (checked by Dana Lee, 2027-01-02, #512)',
        '- [x] P02 Counsel signed off the terms (checked by counsel, 2027-01-03, docs/legal/publishing.md#sign-off)',
        '- a list item that is not a sign-off',
        '- [x] X01 Not an id of the gate (checked by A, 2027-01-01, #1)',
      ].join('\n'),
    )
    expect(lines).toEqual([
      { line: 3, checked: true, id: 'G08', label: 'Pen test retest letter', by: 'Aryan', date: '2027-01-10', link: 'https://drive.example/private/retest', raw: '- [x] G08 Pen test retest letter (checked by Aryan, 2027-01-10, https://drive.example/private/retest)' },
      { line: 4, checked: false, id: 'G10', label: 'Suspension drill on staging', by: null, date: null, link: null, raw: '- [ ] G10 Suspension drill on staging' },
      { line: 5, checked: true, id: 'GA06', label: 'On-call rota has at least 3 people', by: 'Dana Lee', date: '2027-01-02', link: '#512', raw: '- [X] GA06 On-call rota has at least 3 people (checked by Dana Lee, 2027-01-02, #512)' },
      { line: 6, checked: true, id: 'P02', label: 'Counsel signed off the terms', by: 'counsel', date: '2027-01-03', link: 'docs/legal/publishing.md#sign-off', raw: '- [x] P02 Counsel signed off the terms (checked by counsel, 2027-01-03, docs/legal/publishing.md#sign-off)' },
    ])
  })

  test('labels match without regard to case, spaces or a final full stop', () => {
    expect(labelKey('Pen  test Retest letter.')).toBe(labelKey('pen test retest letter'))
  })
})

describe('SignoffBook.answer', () => {
  test('a complete line passes with its evidence (file, line, link), never the record itself', () => {
    const answer = book('intro\n- [x] G08 Pen test retest letter (checked by Aryan, 2027-01-10, https://drive.example/private/retest)\n').answer('G08', SPEC)
    expect(answer).toEqual({ outcome: 'pass', detail: 'signed off by Aryan on 2027-01-10', evidence: 'docs/launch/cloud.md:2 https://drive.example/private/retest' })
  })

  const missing: Array<[string, string, RegExp]> = [
    ['not ticked', '- [ ] G08 Pen test retest letter (checked by Aryan, 2027-01-10, #1)', /not ticked \(docs\/launch\/cloud\.md:1\)/],
    ['no name, date or link at all', '- [x] G08 Pen test retest letter', /no "checked by" name/],
    ['no name', '- [x] G08 Pen test retest letter (checked by , 2027-01-10, #1)', /no "checked by" name/],
    ['no date', '- [x] G08 Pen test retest letter (checked by Aryan)', /no date/],
    ['no link', '- [x] G08 Pen test retest letter (checked by Aryan, 2027-01-10)', /no link to the record/],
    ['not a date', '- [x] G08 Pen test retest letter (checked by Aryan, 10 January, #1)', /"10 January" is not a date/],
    ['an impossible date', '- [x] G08 Pen test retest letter (checked by Aryan, 2027-02-30, #1)', /"2027-02-30" is not a date/],
    ['a link that is not one', '- [x] G08 Pen test retest letter (checked by Aryan, 2027-01-10, see-drive)', /"see-drive" is not a link/],
    ['an http link', '- [x] G08 Pen test retest letter (checked by Aryan, 2027-01-10, http://drive.example/x)', /is not a link/],
    ['a date in the future', '- [x] G08 Pen test retest letter (checked by Aryan, 2027-01-16, #1)', /dated 2027-01-16, in the future/],
  ]
  for (const [what, line, detail] of missing) {
    test(`${what} counts as missing`, () => {
      const answer = book(line).answer('G08', SPEC)
      expect(answer.outcome).toBe('missing')
      expect(answer.detail).toMatch(/^sign-off "G08 Pen test retest letter" missing: /)
      expect(answer.detail).toMatch(detail)
    })
  }

  test('no line, another row\'s line or no file count as missing', () => {
    expect(book('- [x] G10 Pen test retest letter (checked by A, 2027-01-10, #1)').answer('G08', SPEC).detail).toBe('sign-off "G08 Pen test retest letter" missing: no line in docs/launch/cloud.md')
    expect(book(null).answer('G08', SPEC).detail).toBe('sign-off "G08 Pen test retest letter" missing: docs/launch/cloud.md does not exist')
  })

  test('a sign-off with a window expires: 30 days old passes, 31 days old is missing', () => {
    expect(book('- [x] G10 Suspension drill on staging (checked by A, 2026-12-16, #1)').answer('G10', MONTHLY).outcome).toBe('pass')
    const old = book('- [x] G10 Suspension drill on staging (checked by A, 2026-12-15, #1)').answer('G10', MONTHLY)
    expect(old).toMatchObject({ outcome: 'missing' })
    expect(old.detail).toMatch(/dated 2026-12-15, 31 days ago \(at most 30\)/)
  })

  test('a sign-off without a window does not expire', () => {
    expect(book('- [x] G08 Pen test retest letter (checked by A, 2020-01-01, #1)').answer('G08', SPEC).outcome).toBe('pass')
  })

  test('with a sign-off repeated each month, the newest dated line decides', () => {
    const text = ['- [x] G10 Suspension drill on staging (checked by A, 2026-11-01, #1)', '- [x] G10 Suspension drill on staging (checked by B, 2027-01-10, #2)', '- [ ] G10 Suspension drill on staging'].join('\n')
    expect(book(text).answer('G10', MONTHLY)).toMatchObject({ outcome: 'pass', detail: 'signed off by B on 2027-01-10' })
    const stale = ['- [x] G10 Suspension drill on staging (checked by B, 2027-01-10, #2)', '- [x] G10 Suspension drill on staging (checked by A, 2026-11-01, #1)'].join('\n')
    expect(book(stale).answer('G10', MONTHLY).outcome).toBe('pass')
    const newestUnticked = ['- [x] G10 Suspension drill on staging (checked by A, 2026-11-01, #1)', '- [ ] G10 Suspension drill on staging (checked by B, 2027-01-10, #2)'].join('\n')
    expect(book(newestUnticked).answer('G10', MONTHLY).detail).toMatch(/not ticked/)
  })

  test("each product reads its own file", () => {
    const root = writeRepo({
      [SIGNOFF_FILES.cloud]: '- [x] G19 Onboarding guide followed by someone outside the team (checked by A, 2027-01-10, #1)\n',
      [SIGNOFF_FILES.specs]: '- [ ] G19 Onboarding guide followed by someone outside the team\n',
    })
    const spec = { label: 'Onboarding guide followed by someone outside the team' }
    expect(SignoffBook.read(root, 'cloud', NOW).answer('G19', spec).outcome).toBe('pass')
    expect(SignoffBook.read(root, 'specs', NOW).answer('G19', spec)).toMatchObject({ outcome: 'missing', detail: expect.stringContaining('docs/launch/specs.md:1') })
    expect(SignoffBook.read(writeRepo({}), 'cloud', NOW).exists).toBe(false)
  })
})
