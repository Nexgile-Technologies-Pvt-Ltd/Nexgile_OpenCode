/** What is not paid yet, and what is late: two numbers (#2481). */
import { expect, test } from 'bun:test'
import { lateForOpen } from '../index.ts'

const late = [{ title: 'Turnover' }, { title: 'Amount overdue', also: ['overdue_amount'] }]
test.each([
  'How much of what we billed in November 2026 is still not paid?', 'How much money is outstanding?', 'Which amount has not been paid yet?', 'What do our customers owe us?', 'How high are our open invoices?', 'How high are our open customer invoices?',
  'Wie viel ist noch nicht bezahlt?', 'Wie hoch sind unsere offenen Posten?', 'Wie hoch sind unsere Außenstände?', 'Quel montant n’est pas encore payé ?', '¿Cuánto está pendiente de cobro?', 'Quanto non è stato… non pagato?', 'Quanto temos em aberto?', '未入金の金額は？', '미수 금액은 얼마인가요?', '还有多少未付款？',
])('%s', (asking) => expect(lateForOpen(asking, late)).toBe('Amount overdue'))
test.each([
  'How much money is overdue today?', 'How much of the overdue money is still not paid?', 'Wie viel ist überfällig und noch nicht bezahlt?', 'What was our turnover in December?', 'How many contracts are open?', 'How many bills did we pay late?', '逾期未付的金额是多少？',
])('not: %s', (asking) => expect(lateForOpen(asking, late)).toBeNull())
test('a number that is called so itself, or none of the company, is no other one', () => {
  for (const numbers of [[], [{ title: 'Turnover' }], [{ title: 'Open items' }], [{ title: 'Overdue amount', also: ['outstanding'] }], [{ title: 'Related orders' }]]) expect([numbers, lateForOpen('How much is outstanding?', numbers)]).toEqual([numbers, null])
  expect(lateForOpen('Wie viel ist noch nicht bezahlt?', [{ title: 'Überfällige Rechnungen' }])).toBe('Überfällige Rechnungen')
})
