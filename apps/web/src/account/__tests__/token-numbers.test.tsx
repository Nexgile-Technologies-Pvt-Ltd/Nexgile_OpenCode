/** USE-9: choosing the numbers of the company map that a token may ask: what a row shows and what a press changes. `apps/web/e2e/token-numbers.e2e.ts` walks the two dialogs. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CompanyMapNumberOffer } from '@nexgile/platform-client'
import { NumberRow, splitsFor, tickNumber, tickSplit } from '../tokens/NumberChoice'
import { mayAskNumbers } from '../tokens/TokenNumbersDialog'

const TURNOVER: CompanyMapNumberOffer = {
  id: 'turnover',
  title: 'Turnover',
  description: 'Without cancelled orders.',
  unit: 'EUR',
  noDays: null,
  splits: [{ by: 'order.region', title: 'Region', way: [], isPrivate: false }, { by: 'order.customer', title: 'Customer', way: [], isPrivate: true }],
  noToken: null,
}
const row = (number: CompanyMapNumberOffer, more: Partial<Parameters<typeof NumberRow>[0]> = {}) => renderToStaticMarkup(<NumberRow number={number} chosen={null} isFull={false} id="n" onTick={() => {}} onSplit={() => {}} {...more} />)
const boxOf = (html: string) => /<input[^>]*data-token-number-box=""[^>]*>/.exec(html)![0]

describe('the numbers of a token', () => {
  test('a number is ticked once, its splits with it, and both go again', () => {
    const one = tickNumber([], 'turnover', true)
    expect(one).toEqual([{ id: 'turnover', by: [] }])
    expect(tickNumber(one, 'turnover', true)).toEqual(one)
    const split = tickSplit(tickNumber(one, 'orders', true), 'turnover', 'order.region', true)
    expect(split).toEqual([{ id: 'turnover', by: ['order.region'] }, { id: 'orders', by: [] }])
    expect(tickSplit(split, 'turnover', 'order.region', true)).toEqual(split)
    expect(tickSplit(split, 'turnover', 'order.region', false)).toEqual([{ id: 'turnover', by: [] }, { id: 'orders', by: [] }])
    // a split of a number that is not chosen changes nothing
    expect(tickSplit([], 'turnover', 'order.region', true)).toEqual([])
    expect(tickNumber(split, 'turnover', false)).toEqual([{ id: 'orders', by: [] }])
    // ticked again it starts without its splits: nothing comes back that somebody took out
    expect(tickNumber(tickNumber(split, 'turnover', false), 'turnover', true).at(-1)).toEqual({ id: 'turnover', by: [] })
  })

  test('a field that gives a line for each customer is not offered', () => {
    expect(splitsFor(TURNOVER).map(({ by }) => by)).toEqual(['order.region'])
    const html = row(TURNOVER, { chosen: { id: 'turnover', by: ['order.region'] } })
    expect(html).toContain('data-token-number-split="order.region"')
    expect(html).not.toContain('order.customer')
    // splits show only for a number that is ticked
    expect(row(TURNOVER)).not.toContain('data-token-number-split=')
  })

  test('a field behind other tables says over which ones', () => {
    const far = (way: string[]) => row({ ...TURNOVER, splits: [{ by: 'region.name', title: 'Name (Region)', way, isPrivate: false }] }, { chosen: { id: 'turnover', by: [] } })
    expect(far(['Order', 'Sales office']).replaceAll(/<[^>]*>/g, '')).toEndWith('Name (Region) web.apiTokens.numbers.over')
    expect(far([])).not.toContain('data-token-number-way')
  })

  test('a number that no token gets says why and cannot be ticked, but one that was chosen before can be taken out', () => {
    const closed = { ...TURNOVER, noToken: 'Its source shows each person other rows.' }
    expect(row(closed)).toContain('Its source shows each person other rows.')
    expect(boxOf(row(closed))).toContain('disabled')
    expect(boxOf(row(closed, { chosen: { id: 'turnover', by: [] } }))).not.toContain('disabled')
    expect(boxOf(row(TURNOVER))).not.toContain('disabled')
    expect(boxOf(row(TURNOVER, { isFull: true }))).toContain('disabled')
    expect(boxOf(row(TURNOVER, { isFull: true, chosen: { id: 'turnover', by: [] } }))).not.toContain('disabled')
  })

  test('the unit stands behind the title, but not when the title says it already', () => {
    expect(row(TURNOVER)).toContain('> EUR</span>')
    expect(row({ ...TURNOVER, title: 'Open claims', unit: 'Claims' })).not.toContain('> Claims</span>')
    expect(row({ ...TURNOVER, unit: null })).not.toContain('> EUR</span>')
  })

  test('words of the map are shown as they are, never as markup', () => {
    const html = row({ ...TURNOVER, title: '<img src=x onerror=alert(1)>', description: '<b>bold</b>', unit: '<i>' })
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<b>')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })

  test('only a token with the permission for it has numbers', () => {
    expect(mayAskNumbers({ scopes: ['company_map:ask', 'org:read'] })).toBe(true)
    expect(mayAskNumbers({ scopes: ['company_map:read', 'company_map:write'] })).toBe(false)
  })
})
