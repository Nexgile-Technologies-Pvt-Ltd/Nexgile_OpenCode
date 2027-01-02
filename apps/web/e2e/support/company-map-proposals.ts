/**
 * Proposals in the graph of the company map (GRF-3, docs/cloud/company-map-graph.md): what programs found in the made-up company of `company-map-graph.ts`, with what they counted for it.
 * The keys in `examples` are nobody's.
 */
import { expect, type Locator, type Page } from '@playwright/test'
import { graphPath } from './company-map-graph.ts'
import { sendDrafts } from './company-map.ts'
import type { TestOrg } from './fixtures.ts'
import { en } from './session-checks.ts'

export type Draft = Parameters<typeof sendDrafts>[2][number]
type Point = NonNullable<Draft['open']>[number]
const from = (connection: string, place: string) => ({ kind: 'database', ref: connection, place })
/** A guess of a program: so sure it is, of so many keys so many have a partner. */
export const guess = (code: 'same_thing' | 'guessed_link', text: string, sure: number, [found, of]: readonly [number, number], examples: ReadonlyArray<readonly [string, string, string]>, field?: string): Point => ({
  kind: 'guess', code, ...(field !== undefined && { field }), risk: sure >= 0.9 ? 'low' : 'middle', text, reason: `${found} of ${of} keys have a partner.`,
  evidence: { sure, keys: { found, of }, examples: examples.map(([here, there, common]) => ({ here, there, common })) },
})

export const CUSTOMER: Draft = {
  kind: 'thing', content: {
    id: 'customer', title: 'Customer', description: 'Who buys from us, in the shop and at the help desk.', leading: 'company', leads: { name: 'company' },
    in: { company: { object: 'buyer', key: 'id' }, support: { object: 'client', key: 'client_no', strip: 'C-', zeros: 'none' } }, source: from('company', 'shop.customers'),
  },
  open: [guess('same_thing', 'Are the rows of Client the same things as those of Buyer?', 0.97, [970, 1000], [['C-70417', '70417', '70417'], ['C-00982', '982', '982'], ['C-30055', '30055', '30055']], 'in.support')],
}
export const ASKED: Draft = {
  kind: 'link', content: { id: 'asked', title: 'was asked by', from: { object: 'ticket', fields: ['customer_id'] }, to: { object: 'buyer', fields: ['id'] }, many: 'from', source: from('support', 'help.tickets') },
  open: [guess('guessed_link', 'Does customer_id in Ticket hold the number of Buyer?', 0.93, [6021, 6210], [['88120', '88120', '88120'], ['90033', '90033', '90033']])],
}
export const SENT: Draft = {
  kind: 'link', content: { id: 'sent', title: 'belongs to', from: { object: 'parcel', fields: ['order_id'] }, to: { object: 'shop-order', fields: ['id'] }, many: 'from', source: from('company', 'stock.deliveries') },
  open: [guess('guessed_link', 'Does order_id in Parcel hold the number of Shop order?', 0.99, [4980, 5000], [['700412', '700412', '700412']])],
}
/** Two columns that hold small numbers, and nothing else speaks for it. */
export const WRONG: Draft = {
  kind: 'link', content: { id: 'given', title: 'was given to', from: { object: 'parcel', fields: ['id'] }, to: { object: 'buyer', fields: ['id'] }, many: 'from', source: from('company', 'stock.deliveries') },
  open: [
    guess('guessed_link', 'Does id in Parcel hold the number of Buyer?', 0.62, [1980, 5000], [['61200', '61200', '61200']]),
    { kind: 'warning', code: 'speaks_against', risk: 'middle', text: 'Both columns only count up. 3,020 parcels have a number that no buyer has.' },
  ],
}
export const TICKETS: Draft = {
  kind: 'number', content: {
    id: 'tickets', title: 'Number of tickets', description: 'Everything that somebody asked the help desk.', object: 'ticket', formula: 'count()', unit: 'tickets',
    source: { kind: 'document', ref: 'help-desk-report.pdf', place: 'page 3', quote: 'We count every ticket that came in, also those that were closed on the same day.' },
  },
}
/** About money, so it is approved by itself. */
export const REFUNDED: Draft = { kind: 'number', content: { id: 'refunded', title: 'Paid back', description: 'The totals of the orders that were paid back.', object: 'shop-order', formula: 'sum(total)', where: 'state == "refunded"', unit: 'EUR', source: from('company', 'shop.orders.total') } }
/** Only a person knows what it means. */
export const GUEST: Draft = {
  kind: 'word', content: { id: 'guest', title: 'Guest', description: 'Somebody who buys without an account.', source: { kind: 'person', ref: 'Olivia', place: 'at the till' } },
  open: [{ kind: 'question', code: 'meaning', risk: 'middle', text: 'Do guests count as buyers?' }],
}
export const PROPOSALS: readonly Draft[] = [CUSTOMER, ASKED, SENT, WRONG, TICKETS, REFUNDED, GUEST]
/** Those that may be approved with one press. */
export const SURE = ['thing/customer', 'link/asked', 'link/sent', 'number/tickets']

/** What a program found comes in, and all of it waits. */
export async function propose(page: Page, org: TestOrg, drafts: readonly Draft[] = PROPOSALS): Promise<void> {
  const { added, ...rest } = await sendDrafts(page, org, drafts)
  expect(added, JSON.stringify(rest)).toBe(drafts.length)
}

// ── the page ──

export const say = (key: string, values?: Record<string, string | number>): string => en(`companyMap.graph.decide.${key}`, values)
export const list = (page: Page): Locator => page.locator('[data-proposals]')
export const line = (page: Page, key: string): Locator => page.locator(`[data-proposal-line="${key}"]`)
export const lines = (page: Page): Promise<string[]> => page.locator('[data-proposal-line]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.proposalLine!))
export const proposal = (page: Page, key?: string): Locator => page.locator(key === undefined ? '[data-proposal]' : `[data-proposal="${key}"]`)
export const together = (page: Page): Locator => page.locator('[data-settings-dialog="map-together"]')
export const said = (page: Page): Locator => page.locator('[data-decided]').first()

/** The graph stands, and the list of what waits beside it. */
export async function openProposals(page: Page, org: Pick<TestOrg, 'slug'>, query = ''): Promise<void> {
  await page.goto(graphPath(org, query))
  await expect(page.locator('[data-stop]').first()).toBeVisible({ timeout: 30_000 })
}
