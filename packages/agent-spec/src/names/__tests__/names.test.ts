import { expect, test } from 'bun:test'
import { isInCurrency } from '../index.ts'

test('the unit of an amount of money, as a model or a map writes it', () => {
  for (const unit of ['EUR', 'usd', ' CHF ', '€', '$', '£', 'Euro', 'euros', 'Dollar', 'Franken', 'francs']) expect([unit, isInCurrency(unit)]).toEqual([unit, true])
  for (const unit of ['', '%', 'days', 'Tage', 'kg', 'invoices', 'Gutschriften', 'sek.', 'EUR per day', 'Europe', 'hours']) expect([unit, isInCurrency(unit)]).toEqual([unit, false])
})
