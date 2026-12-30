import { describe, expect, test } from 'bun:test'
import { placesOfName, placesOfRule, swappedNames } from '../name-places.ts'
import { textPieces } from '../value-places.ts'
import { namePattern } from '../value-search.ts'

const swap = (was: string, now: string, more: Parameters<typeof swappedNames>[2] = {}) => swappedNames(was, now, more).map((n) => [n.was, n.now])

describe('a name that is another one now', () => {
  test.each([
    ['The Finance Lead approves it.', 'The Head of Finance approves it.', [['Finance Lead', 'Head of Finance']]],
    ['WHEN it is late THE Finance Lead SHALL approve.', 'WHEN it is late THE Finance Manager SHALL approve.', [['Finance Lead', 'Finance Manager']]],
    ['As a finance lead, I want to see it.', 'As a head of finance, I want to see it.', [['finance lead', 'head of finance']]],
    ['The finance lead shall approve it.', 'The controller shall approve it.', [['finance lead', 'controller']]],
    ['Press "Send off" to send it.', 'Press "Submit" to send it.', [['Send off', 'Submit']]],
    ['It opens in North Shop Admin today.', 'It opens in North Store Admin today.', [['North Shop Admin', 'North Store Admin']]],
    ['En tant que comptable, je vois la liste.', 'En tant que contrôleur, je vois la liste.', [['comptable', 'contrôleur']]],
    // only another wording
    ['The system shall send a letter.', 'The portal shall send a letter.', []],
    ['It sends a letter to the customer.', 'It sends a mail to the customer.', []],
    ['The invoice can be deleted.', 'The credit note can be deleted.', []],
    ['The Finance Lead approves it.', 'The Finance Leads approve it.', []],
    ['The Finance Lead approves it.', 'Nobody has to look at the page of an order again.', []],
    ['It ends after 5 days.', 'It ends after 7 days.', []],
    ['Invoices are held.', 'Orders are held.', []],
    ['', 'The Finance Lead approves it.', []],
  ])('%s', (was, now, expected) => expect(swap(was, now)).toEqual(expected))
  test('every German noun has a capital: who does something counts, and what the project has a list of', () => {
    expect(swap('Der Buchhalter muss die Rechnung freigeben.', 'Die Finanzleitung muss die Rechnung freigeben.', { language: 'de' })).toEqual([['Buchhalter', 'Finanzleitung']])
    expect(swap('Die Rechnung wird gelöscht.', 'Die Gutschrift wird gelöscht.', { language: 'de' })).toEqual([])
    expect(swap('Die Rechnung wird gelöscht.', 'Die Gutschrift wird gelöscht.', { language: 'de', known: ['Rechnung'] })).toEqual([['Rechnung', 'Gutschrift']])
  })
  test('its places, in titles, code and quotations, with the new name in their way', () => {
    const page = '# What the Finance Lead does\n\nThe Finance Lead approves. FinanceLeadership is another word. Ask the "Finance Lead".\n\n```\nrole: Finance Lead\n```\n'
    const places = placesOfName(textPieces(page), { was: 'Finance Lead', now: 'Head of Finance' })
    expect(places.map((p) => [p.piece.kind, p.written, p.text])).toEqual([['heading', 'Finance Lead', 'Head of Finance'], ['text', 'Finance Lead', 'Head of Finance'], ['text', 'Finance Lead', 'Head of Finance'], ['code', 'Finance Lead', 'Head of Finance']])
    for (const p of places) expect(p.sentence.slice(p.at, p.at + p.written.length)).toBe(p.written)
    expect(page).toMatch(new RegExp(namePattern('Finance Lead'), 'iu'))
    expect('nothing (of it)').not.toMatch(new RegExp(namePattern('C++ (old)'), 'iu'))
  })
})

describe('a rule that is gone', () => {
  const rule = { ref: '002.1', text: 'WHEN an invoice is above 5,000 euros THE SYSTEM SHALL ask the finance lead for an approval.' }
  test('is named by its number, or said again', () => {
    const page = 'See 002.1, not 002.12 or 1.002.1.\n\n- When an invoice is above 5,000 euros, the system shall ask the finance lead for an approval. It is quick.\n- An invoice is paid.\n'
    expect(placesOfRule(textPieces(page), rule).map((p) => [p.how, p.written])).toEqual([
      ['names', '002.1'],
      ['says', 'When an invoice is above 5,000 euros, the system shall ask the finance lead for an approval.'],
    ])
  })
  test('a short sentence without a number is in too many places', () => {
    expect(placesOfRule(textPieces('It is paid.\n\nIt is paid.'), { ref: null, text: 'It is paid.' })).toEqual([])
  })
})
