/**
 * Ten questions over one company in two systems (`two-sources.ts`), and what each place answers to them (USE-2): Ask in the web app, `nexgile data`, and a chat of the desktop app. An answer stands on the
 * same card in the web app and in the desktop app, so both are read in one way.
 */
import type { Locator, Page } from '@playwright/test'
import { ask, call, ended } from './company-map-ask.ts'
import { TURNOVER_BY_REGION, TURNOVER_IN_ALL } from './two-sources.ts'

export const one = (query: string, more: object = {}) => call('count_with_map', { query, row: 'last', no_check: 'There is only one way to count it.', ...more })
export const lines = (query: string, label_column: string, value_column: string, more: object = {}) => call('count_with_map', { query, row: 'all', label_column, value_column, no_check: 'There is only one way to count it.', ...more })
export const TEN = [
  ['What was our turnover?', one('SELECT turnover FROM invoice')],
  ['How many invoices did we send?', one('SELECT count(*) AS n FROM invoice', { unit: 'invoices' })],
  ['What did customers with an open complaint buy?', one(TURNOVER_IN_ALL, { unit: 'EUR' })],
  ['Turnover of December?', one("SELECT turnover FROM invoice WHERE sent_on >= DATE '2026-12-01' AND sent_on < DATE '2027-01-01'", { period: 'December 2026' })],
  ['How many complaints are open?', one("SELECT count(*) AS n FROM complaint WHERE state = 'open'", { unit: 'complaints' })],
  ['Turnover with open complaints by region?', lines(TURNOVER_BY_REGION, 'region', 'turnover', { unit: 'EUR' })],
  ['How many customers in each region?', lines('SELECT region, count(*) AS n FROM account GROUP BY region ORDER BY region', 'region', 'n', { unit: 'customers' })],
  ['How many complaints by state?', lines('SELECT state, count(*) AS n FROM complaint GROUP BY state ORDER BY state', 'state', 'n')],
  ['Turnover of the North?', one("SELECT sum(i.amount) AS turnover FROM invoice i JOIN customer c ON c.customer_no = i.customer_no WHERE c.region = 'North'", { unit: 'EUR' })],
  ['How many customers do we have?', one('SELECT count(*) AS n FROM account', { unit: 'customers' })],
] as const

export type Value = string | Record<string, string>
/** What a program reads: the one number, or the value of each line. */
export interface Json { answered: boolean; value: string | null; lines: Array<{ of: string[]; value: string }> | null; number: { id: string } | null; notes: string[]; why?: string; message?: string; as?: string }
export const valueOf = ({ value, lines }: Json) => value ?? Object.fromEntries((lines ?? []).map(({ of, value }) => [of[0], value]))
/** Asks in the web app. */
export async function inTheApp(page: Page, question: string): Promise<Value> {
  const shown = await ask(page, question)
  await ended(shown, 'card')
  return onTheCard(shown)
}
/** The value with all its digits, or the one of each line. */
export async function onTheCard(shown: Locator): Promise<Value> {
  const number = shown.locator('[data-answer-number]')
  if ((await number.count()) > 0) return (await number.getAttribute('data-answer-number'))!
  return Object.fromEntries(await shown.locator('[data-point]').evaluateAll((points) => points.map((point) => [point.getAttribute('data-point')!, point.getAttribute('title')!.split(': ').at(-1)!])))
}
/** What the card says beside its value (ACR-6): in how many ways it was counted, which rows have no partner, and what each source gave. The time of a source is of each question, so it is left out. */
export const besideOf = async (shown: Locator): Promise<{ counted: string[]; missing: string[]; from: string[] }> => ({
  counted: await shown.locator('[data-answer-check]').allTextContents(), missing: await shown.locator('[data-missing]').allTextContents(), from: await shown.locator('[data-source-of-answer] > span:last-child').allTextContents(),
})
