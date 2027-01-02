/** What the check of a database said stands in the reader's language; that the German page shows it so is in `company-map-walk-first-answer.e2e.ts`. */
import { expect, test } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { PlatformApiError } from '@nexgile/platform-client'
import { checkWords, isBehind } from '../words'

setupI18n()
const words = (line: string) => checkWords(line, i18n.t)

test('in English each line stays as the check said it', () => {
  for (const line of ['The server answers in 12 ms.', 'It can read 2 tables and views.', 'It can read 1,234 tables and views.', 'The server takes the account.']) expect(words(line)).toBe(line)
})
test('what the database hides from the account is said with the names, and after five of them with how many more there are', () => {
  const rows = (names: string) => words(`The database shows this account only some rows of ${names}, by a rule of its own. A number counts only those.`)
  expect(rows('crm.deals')).toStartWith('The database shows this account only some of the rows of crm.deals, by a rule of its own.')
  expect(rows('a.b and a.c')).toContain('the rows of a.b and a.c, by')
  expect(rows('a.1, a.2, a.3, a.4, a.5 and 1,200 more tables')).toContain('the rows of a.1, a.2, a.3, a.4, a.5, and 1,200 more, by')
  expect(words('The database does not show this account what stands in orders.amount, and gives something else in its place, such as 0 or "xxxx". No number is made of it.')).toContain('what stands in orders.amount, and gives something else in its place, such as 0 or “xxxx”')
  expect(words('The database can give this account something else than what stands in sales.vat and sales.cost, such as 0 or "xxxx", and does not say whether it does.')).toContain('what stands in sales.vat and sales.cost, such as 0 or “xxxx”')
})
test('what a server said itself is never taken for a line of the check', () => {
  for (const line of ['', 'FATAL: It can read 12 tables and views.', 'It can read , tables and views. <b>', 'The server answers in {{time}} ms.', 'It can read 1 tables and views.\nand more']) expect(words(line)).toBe(line)
})
test('a page is behind until it has the version that somebody else saved', () => {
  const refused = (details: object) => new PlatformApiError({ status: 409, code: 'conflict', message: 'no', details } as never)
  const conflict = refused({ reason: 'version_conflict', currentVersion: 5 })
  expect([4, 5, 6].map((version) => isBehind(conflict, version))).toEqual([true, false, false])
  // one that says nothing of a version, and none at all, hold nobody up
  for (const other of [refused({ reason: 'is_paused' }), new TypeError('Failed to fetch'), null]) expect(isBehind(other, 1)).toBe(false)
})
