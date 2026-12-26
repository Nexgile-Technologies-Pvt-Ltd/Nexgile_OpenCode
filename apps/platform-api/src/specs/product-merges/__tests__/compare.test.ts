/** RPL-8: what the agent reads of the rows, and what it may say of one. */
import { describe, expect, test } from 'bun:test'
import type { MergeSide } from '@nexgile/platform-client'
import { checkSaid, MERGE_PAGE, mergePage, type ComparedFeature, type ComparedRow } from '../compare.ts'

const feature = (side: MergeSide, title: string, ...rules: string[]): ComparedFeature => ({ side, title, rules: rules.map((text, n) => ({ id: `${side}-${title}-${n}`, ref: `REQ-${side.toUpperCase()}-00${n + 1}`, text, code: null })) })
const row = (id: string, ...features: ComparedFeature[]): ComparedRow => ({ id, name: features[0]!.title, toLookAt: true, open: true, features })
const both = (id: string, title = id) => row(id, feature('a', title, `The ${title} takes cards.`), feature('b', title, `The ${title} takes cash.`))

describe('mergePage', () => {
  test('a few rows at a time, from the last one on, and how many are left', () => {
    const rows = Array.from({ length: 12 }, (_, n) => both(`r${n}`))
    const first = mergePage(rows, {})!
    expect([first.rows.map((r) => r.row), first.next, first.left]).toEqual([['r0', 'r1', 'r2', 'r3', 'r4'], 'r4', 7])
    const last = mergePage(rows, { after: 'r9' })!
    expect([last.rows.map((r) => r.row), last.next, last.left]).toEqual([['r10', 'r11'], null, 0])
    expect(mergePage(rows, { after: 'r11' })).toEqual({ rows: [], next: null, left: 0, alone: 0 })
    expect(mergePage(rows, { after: 'gone' })).toBeNull()
    expect(mergePage([], {})).toEqual({ rows: [], next: null, left: 0, alone: 0 })
    // rows that somebody chose for since are passed over, and `after` may be one of them
    expect(mergePage(rows.map((r) => ({ ...r, toLookAt: r.id !== 'r4' && r.id !== 'r5' })), { after: 'r4' })!.rows.map((r) => r.row)).toEqual(['r6', 'r7', 'r8', 'r9', 'r10'])
  })

  test('only the named rows, also when somebody looked at them', () => {
    const rows = [both('1'), { ...both('2'), toLookAt: false }]
    expect(mergePage(rows, { only: ['2'] })!.rows.map((r) => r.row)).toEqual(['2'])
    expect(mergePage(rows, { only: ['2', '3'] })).toBeNull()
  })

  test('a row that one product has is shown with the rows of others that read like it, once for each two', () => {
    const rows = [
      row('1', feature('a', 'Till', 'The till prints a receipt for every sale.', 'The till opens the drawer.')),
      row('2', feature('a', 'Weather', 'It shows the weather.')),
      row('3', feature('b', 'Cash desk', 'The desk prints a receipt for every sale.', 'The desk opens the drawer.')),
    ]
    const page = mergePage(rows, {})!
    expect(page.rows.map((r) => [r.row, r.alike.map((a) => a.row)])).toEqual([['1', ['3']]])
    // the weather reads like nothing: it is on no page, and counted
    expect(page.alone).toBe(1)
    // one that somebody looked at is not offered
    expect(mergePage(rows.map((r) => ({ ...r, toLookAt: r.id !== '3' })), {})).toEqual({ rows: [], next: null, left: 0, alone: 2 })
  })

  test('long rows: fewer on a page, always one; many rules and long ones are cut and counted', () => {
    const long = (id: string) => row(id, feature('a', id, ...Array.from({ length: 40 }, () => 'x'.repeat(1_000))), feature('b', id, 'It works.'))
    const page = mergePage([long('1'), long('2')], {})!
    expect([page.rows.map((r) => r.row), page.next, page.left]).toEqual([['1'], '1', 1])
    const [a] = page.rows[0]!.features
    expect([a!.rules.length, a!.more, a!.rules[0]!.text.length]).toEqual([MERGE_PAGE.rulesPerFeature, 10, MERGE_PAGE.ruleChars])
  })
})

describe('checkSaid', () => {
  const rows = [both('1'), both('2'), row('3', feature('a', 'Alone', 'It works.')), row('4', feature('b', 'Lonely')), { ...both('5'), open: false }, row('6', feature('a', 'bare'), feature('b', 'bare', 'It works.'))]
  const issue = (said: Parameters<typeof checkSaid>[1][number]) => checkSaid(rows, [said]).issues.join(' ')

  test('a difference in at most three sentences, on rules of every product that has some', () => {
    const good = checkSaid(rows, [{ row: '1', difference: 'A takes cards. B takes cash, e.g. coins. Nothing else.', rules: ['a-1-0', 'b-1-0'] }])
    expect(good).toEqual({ issues: [], said: [{ row: '1', difference: 'A takes cards. B takes cash, e.g. coins. Nothing else.', rules: [{ id: 'a-1-0', text: 'The 1 takes cards.' }, { id: 'b-1-0', text: 'The 1 takes cash.' }], same: null }] })
    const sentence = 'The first product takes cards and the second one does not.'
    expect(issue({ row: '1', difference: Array(3).fill(sentence).join(' '), rules: ['a-1-0', 'b-1-0'] })).toBe('')
    expect(issue({ row: '1', difference: Array(4).fill(sentence).join(' '), rules: ['a-1-0', 'b-1-0'] })).toContain('at most 3 sentences')
    expect(issue({ row: '1', difference: Array(4).fill(`- ${sentence}`).join('\n'), rules: ['a-1-0', 'b-1-0'] })).toContain('at most 3 sentences')
    expect(issue({ row: '1', difference: 'One.', rules: ['a-1-0'] })).toContain('name a rule of product B')
    expect(issue({ row: '1', difference: 'One.' })).toContain('name a rule of product A')
    expect(issue({ row: '1', difference: 'One.', rules: ['a-1-0', 'b-2-0'] })).toContain('not of this row')
    // a feature without rules has none to name
    expect(issue({ row: '6', difference: 'A has no rules.', rules: ['b-bare-0'] })).toBe('')
  })

  test('what it cannot say', () => {
    expect(issue({ row: '9', difference: 'x' })).toContain('no such row')
    expect(issue({ row: '5', difference: 'x', rules: ['a-5-0', 'b-5-0'] })).toContain('in the target already')
    expect(issue({ row: '1' })).toContain('either difference or same')
    expect(issue({ row: '1', difference: 'x', same: '2' })).toContain('either difference or same')
    expect(issue({ row: '3', difference: 'x' })).toContain('only one product has it')
    expect(checkSaid(rows, [{ row: '3', same: '4' }, { row: '3', same: '4' }]).issues.join()).toContain('names a row twice')
  })

  test('that two rows are the same feature: of two products, and not made', () => {
    expect(checkSaid(rows, [{ row: '3', same: '4' }]).said).toEqual([{ row: '3', difference: null, rules: [], same: '4' }])
    expect(issue({ row: '3', same: '3' })).toContain('names no other row')
    expect(issue({ row: '3', same: '9' })).toContain('names no other row')
    expect(issue({ row: '3', same: '5' })).toContain('in the target already')
    expect(checkSaid([row('1', feature('a', 'x')), row('2', feature('a', 'y'))], [{ row: '1', same: '2' }]).issues.join()).toContain('of one product')
  })

  test('one wrong saying keeps all of them back', () => {
    expect(checkSaid(rows, [{ row: '3', same: '4' }, { row: '9', same: '4' }]).said).toEqual([])
  })
})
