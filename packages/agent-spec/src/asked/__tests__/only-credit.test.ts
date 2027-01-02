/** Whether the map says nothing against some rows but that they are credit notes, which are in a number of the company with their minus (#2481). */
import { expect, test } from 'bun:test'
import { isOnlyCredit, LOOKS_PAST } from '../index.ts'

const note = (says: string, rows = ''): string => `The map says of "Kind" of "Document": "${says}" ${LOOKS_PAST}${rows}.`

test.each([
  'R = Rechnung, G = Gutschrift R: invoice; G: credit note.', 'R: invoice, G: credit memo with a negative amount', 'F : facture, A : avoir', 'G: Gutschrift, negativ', 'F: factura, N: nota de crédito', 'F: fattura, N: nota di credito', 'R: 請求, G: 赤伝',
])('%s', (says) => expect([isOnlyCredit(note(says)), isOnlyCredit(note(says, ': "R" 383 and "G" 17'))]).toEqual([true, true]))
test.each([
  'void: entered by mistake, it does not count', 'G: a credit note, its amount is taken off.', 'G: credit note, X: cancelled', 'G: Gutschrift, S: storniert', 'G: credit note. It is no invoice.', '10: web, 20: shop', 'N : avoir, ne compte pas',
])('not: %s', (says) => expect(isOnlyCredit(note(says))).toBe(false))
