/** The made-up reader of bills (EVA-5): it writes down what stands there, also a total that is wrong, so that the program that judges has something to find. */
import { expect, test } from 'bun:test'
import { readBill } from '../made-up-bill-reader.ts'

test('it writes down the number, the days, each line and the total', () => {
  expect(readBill('INV-0001, ordered 2 March 2026, delivered 15 March 2026. Lamp 120.00, bulb 4.5. Total 124.50 euros.')).toEqual({
    number: 'INV-0001', ordered: '2026-03-02', delivered: '2026-03-15', lines: [{ text: 'Lamp', amount: '120.00' }, { text: 'bulb', amount: '4.50' }], total: '124.50',
  })
})

test('it corrects nothing: neither a wrong total nor a delivery before its order', () => {
  expect(readBill('INV-0002, ordered 9 March 2026, delivered 5 March 2026. Tür für Müller 80.00, Rabatt -5.00. Total: 90.00 euros.')).toEqual({
    number: 'INV-0002', ordered: '2026-03-09', delivered: '2026-03-05', lines: [{ text: 'Tür für Müller', amount: '80.00' }, { text: 'Rabatt', amount: '-5.00' }], total: '90.00',
  })
})

test('what is missing in the letter is missing in its answer, and a letter that is no bill makes no line', () => {
  expect(readBill('Desk 10.00. Total 10 euros.')).toEqual({ number: '', lines: [{ text: 'Desk', amount: '10.00' }], total: '10.00' })
  expect(readBill('')).toEqual({ number: '', lines: [], total: '0.00' })
})
