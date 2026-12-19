/**
 * EDT-8: the Skills page's table of the ratings people gave the agent's comments, per skill and month, rendered with
 * `react-dom/server`. Its request and the counts run against a database in
 * `apps/platform-api/src/specs/__tests__/comments.integration.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type SkillRatings } from '@nexgile/platform-client'
import { formatMonth } from '../../../format'
import { en, render, textOf } from '../../__tests__/fixtures'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { FIRST_RATING_MONTH, monthOf, shiftMonth, SkillRatingsSection, SkillRatingsTable, type RatingsState } from '../SkillRatings'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`

const ratings = (over: Partial<SkillRatings> = {}): SkillRatings => ({
  month: '2026-12',
  items: [
    { skill: { id: id(1), name: 'review-specs', title: 'Review specs', deleted: false }, up: 3, down: 1 },
    { skill: { id: id(2), name: 'split-stories', title: null, deleted: false }, up: 0, down: 2 },
    { skill: { id: id(3), name: 'old-skill', title: 'Old <skill> & co', deleted: true }, up: 1, down: 0 },
    { skill: { id: id(4), name: null, title: null, deleted: true }, up: 1200, down: 0 },
    { skill: null, up: 2, down: 1 },
  ],
  total: { up: 1205, down: 3 },
  ...over,
})

const table = (state: RatingsState, month = '2026-12') => render(<SkillRatingsTable state={state} month={month} locale="en" onRetry={() => {}} />)

describe('the months of the ratings', () => {
  test('a time falls in its UTC month, also in the last millisecond of a year', () => {
    expect(monthOf(Date.parse('2026-12-19T10:00:00.000Z'))).toBe('2026-12')
    expect(monthOf(Date.parse('2026-12-31T23:59:59.999Z'))).toBe('2026-12')
    expect(monthOf(Date.parse('2027-01-01T00:00:00.000Z'))).toBe('2027-01')
    expect(monthOf(Date.parse('2026-03-01T00:30:00.000+01:00'))).toBe('2026-02')
  })

  test('the month before and after, across a year in both directions', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2027-01', -1)).toBe('2026-12')
    expect(shiftMonth('2026-05', -1)).toBe('2026-04')
    expect(shiftMonth('2026-05', 0)).toBe('2026-05')
    expect(shiftMonth('2026-05', -17)).toBe('2024-12')
  })

  test('a month reads as its name and year, in UTC; anything else reads as nothing', () => {
    expect(formatMonth('2026-12', { locale: 'en' })).toBe('December 2026')
    expect(formatMonth('2027-01', { locale: 'en' })).toBe('January 2027')
    expect(formatMonth('2026-12', { locale: 'de' })).toBe('Dezember 2026')
    for (const bad of ['', '2026-13', '2026-00', '2026-1', '26-12', '2026-12-01', 'December']) expect(formatMonth(bad, { locale: 'en' })).toBe('')
  })
})

describe('the table of one month', () => {
  test('a row per skill with its title, else its name; a deleted skill is marked; comments without a skill have their own row', () => {
    const markup = table({ status: 'ready', ratings: ratings() })
    expect(markup).toContain('data-skill-ratings-table')
    expect(textOf(markup)).toContain(en('specs.skills.ratings.caption', { month: 'December 2026' }))
    const rows = [...markup.matchAll(/<tr[^>]*data-skill-rating="([^"]*)"[^>]*>(.*?)<\/tr>/g)].map((m) => [m[1], textOf(m[2]!)])
    expect(rows).toEqual([
      ['review-specs', 'Review specs 3 1'],
      ['split-stories', 'split-stories 0 2'],
      ['old-skill', `${en('specs.skills.ratings.deleted', { title: 'Old <skill> & co' })} 1 0`],
      [id(4), `${en('specs.skills.ratings.deleted', { title: en('specs.skills.ratings.unknownSkill') })} 1,200 0`],
      ['', `${en('specs.skills.ratings.noSkill')} 2 1`],
    ])
    // the title is text, never markup
    expect(markup).not.toContain('<skill>')
    expect(markup).toContain('Old &lt;skill&gt; &amp; co')
  })

  test('the total counts each comment once, with the numbers of the locale', () => {
    const markup = table({ status: 'ready', ratings: ratings() })
    const total = /<tr[^>]*data-skill-ratings-total[^>]*>(.*?)<\/tr>/.exec(markup)
    expect(textOf(total![1]!)).toBe(`${en('specs.skills.ratings.total')} 1,205 3`)
  })

  test('the columns have headers and the emoji are hidden from screen readers', () => {
    const markup = table({ status: 'ready', ratings: ratings() })
    expect(markup.match(/<th scope="col"/g)).toHaveLength(3)
    expect(markup.match(/<th scope="row"/g)).toHaveLength(6)
    expect(markup).toContain('<span aria-hidden="true">👍 </span>')
    expect(markup).toContain('<span aria-hidden="true">👎 </span>')
  })

  test('a month nobody rated says so, naming the month', () => {
    const markup = table({ status: 'ready', ratings: ratings({ month: '2025-02', items: [], total: { up: 0, down: 0 } }) }, '2025-02')
    expect(markup).toContain('data-skill-ratings-empty')
    expect(markup).not.toContain('<table')
    expect(textOf(markup)).toBe(en('specs.skills.ratings.empty', { month: 'February 2025' }))
  })

  test('while it reads, rows that stand in for it with their label; a failed read has the Specs sentence and Retry', () => {
    const loading = table({ status: 'loading' })
    expect(loading).toContain(en('specs.skills.ratings.loading'))
    expect(loading).not.toContain('<table')
    const failed = table({ status: 'error', error: new PlatformApiError({ code: 'internal', message: 'boom', status: 500 }) })
    expect(failed).not.toContain('<table')
    expect(failed).toContain('<button')
    expect(failed).not.toContain('boom')
  })
})

describe('the section', () => {
  const client: SpecsClient = { call: () => new Promise(() => {}) } as SpecsClient
  const section = (now: number) =>
    render(<SkillRatingsSection client={client} orgId={id(10)} projectId={id(11)} now={() => now} />)

  test('opens on the current month: its heading, the words, the month named, Next month disabled and Previous month not', () => {
    const markup = section(Date.parse('2026-12-19T10:00:00.000Z'))
    expect(markup).toContain('data-skill-ratings="2026-12"')
    const text = textOf(markup)
    expect(text).toContain(en('specs.skills.ratings.heading'))
    expect(text).toContain(en('specs.skills.ratings.intro'))
    expect(text).toContain('December 2026')
    expect(markup).toMatch(/<h2 id="([^"]+)"[^>]*>/)
    const headingId = /<h2 id="([^"]+)"/.exec(markup)![1]
    expect(markup).toContain(`aria-labelledby="${headingId}"`)
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*data-skill-ratings-next=""/)
    expect(markup).not.toMatch(/<button[^>]*disabled=""[^>]*data-skill-ratings-previous=""/)
    expect(markup).toContain('aria-live="polite"')
  })

  test(`Previous month stops at ${FIRST_RATING_MONTH}, the first month the API takes`, () => {
    expect(FIRST_RATING_MONTH).toBe('2020-01')
    const markup = section(Date.parse('2020-01-15T10:00:00.000Z'))
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*data-skill-ratings-previous=""/)
  })
})
