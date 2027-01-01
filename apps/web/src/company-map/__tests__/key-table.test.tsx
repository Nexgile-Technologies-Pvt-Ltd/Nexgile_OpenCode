/** The table of a thing (CMP-2): where it lies, its rule in words, and whether two keys that somebody types meet. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { MapWords } from '../../studio/ontology/map-text'
import { countsAs, keyRows, KeyTable, meets } from '../KeyTable'
import type { Content } from '../read'
import { COMPANY_WORDS } from '../words'

setupI18n()
const ACCOUNT = { title: 'Account', table: 'accounts', key: ['account_no'], fields: { account_no: { type: 'string', title: 'Number', examples: ['C-004711'] }, name: { type: 'string' } } }
const DEBTOR = { title: 'Debtor', table: 'dbo.KNA1', key: ['no'], fields: { no: { type: 'string', title: 'Customer number', column: 'KUNNR' }, name: { type: 'string' } } }
const TICKET = { title: 'Ticket', table: 'tickets', key: ['ref'], fields: { ref: { type: 'integer' } } }
const READ = new Map<string, Content>([['object/account', ACCOUNT], ['object/debtor', DEBTOR], ['object/ticket', TICKET]])
const CUSTOMER = { in: { erp: { object: 'debtor', key: 'no', zeros: 'none' }, crm: { object: 'account', key: 'account_no', strip: 'C-', zeros: 'none' } }, leading: 'crm' }
const html = (thing: Content, read = READ) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><MapWords.Provider value={COMPANY_WORDS}><KeyTable thing={thing} read={read} sourceOf={(key) => key.toUpperCase()} /></MapWords.Provider></I18nextProvider>)
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('the rows', () => {
  test('the part that leads comes first, with its table and the column as the source calls it', () => {
    expect(keyRows(CUSTOMER, READ).map(({ name, leads, place, match }) => [name, leads, place, match])).toEqual([['crm', true, 'accounts.account_no', null], ['erp', false, 'dbo.KNA1.KUNNR', null]])
  })
  test('a thing in one source leads itself, and nothing says so of two without a word about it', () => {
    expect(keyRows({ in: { crm: CUSTOMER.in.crm } }, READ).map(({ leads }) => leads)).toEqual([true])
    expect(keyRows({ in: CUSTOMER.in }, READ).map(({ leads }) => leads)).toEqual([false, false])
  })
  test('a key of two fields, a source that has two parts, and a part that a match finds', () => {
    const thing = { in: { lines: { source: 'erp', object: 'debtor', key: ['no', 'name'], join: '-' }, support: { object: 'ticket', key: 'ref', match: 'callers' } }, leading: 'lines' }
    expect(keyRows(thing, READ).map(({ source, place, match, fields }) => [source, place, match, fields.map(({ title }) => title)])).toEqual([['erp', 'dbo.KNA1.KUNNR + name', null, ['Customer number', 'name']], ['support', 'tickets.ref', 'callers', ['ref']]])
  })
  test('an object that this person may not see has no table, and its name is not said', () => {
    const [, erp] = keyRows(CUSTOMER, new Map([['object/account', ACCOUNT]]))
    expect(erp!.place).toBeNull()
    const text = textOf(html(CUSTOMER, new Map([['object/account', ACCOUNT]])))
    expect(text).toContain('You can’t see its object.')
    expect(text).not.toContain('debtor')
  })
  test('a draft that says too little, or something that is none, breaks nothing', () => {
    for (const thing of [{}, { in: {} }, { in: { crm: null } }, { in: { crm: { object: 'account' } } }, { in: { crm: { object: 'account', key: [] } } }, { in: { crm: { object: 4, key: [3] } } }, { in: 'crm' }, { in: { crm: { object: 'account', key: 'account_no', zeros: 'many', values: 7, strip: 3 } } }, { in: { crm: { object: 'account', key: '__proto__' } } }]) {
      expect(textOf(html(thing as Content))).not.toMatch(/undefined|\[object|NaN|companyMap\./)
    }
  })
})

describe('trying the rules', () => {
  const [crm, erp] = keyRows(CUSTOMER, READ)
  test('each key is read as its rule says, and both are the same one', () => {
    expect([countsAs(crm!, ['C-004711']), countsAs(erp!, ['0000004711'])]).toEqual(['4711', '4711'])
    expect(meets(['4711', '4711'])).toBe(true)
  })
  test('the same rule without "none" for the zeros: nobody finds one in the other', () => {
    const [one, other] = keyRows({ ...CUSTOMER, in: { crm: { object: 'account', key: 'account_no', strip: 'C-' }, erp: { object: 'debtor', key: 'no' } } }, READ)
    const made = [countsAs(one!, ['C-004711']), countsAs(other!, ['0000004711'])]
    expect(made).toEqual(['004711', '0000004711'])
    expect(meets(made)).toBe(false)
  })
  test('nothing typed says nothing, and a key of which nothing is left meets none, not even another one of that kind', () => {
    expect([countsAs(crm!, ['']), countsAs(crm!, ['  ']), countsAs(crm!, []), countsAs({ ...crm!, rule: { only: 'digits' } }, ['none'])]).toEqual([undefined, undefined, undefined, null])
    expect([meets([]), meets(['4711']), meets(['4711', undefined]), meets([null, null]), meets(['4711', null])]).toEqual([null, null, null, false, false])
  })
  test('a match has no rule to try', () => expect(countsAs({ ...erp!, match: 'callers' }, ['4711'])).toBeUndefined())
  test('a number has no zero in front, as the source gives it', () => {
    const [ticket] = keyRows({ in: { support: { object: 'ticket', key: 'ref' } } }, READ)
    expect([countsAs(ticket!, ['4711.0']), countsAs(ticket!, ['4711'])]).toEqual(['4711', '4711'])
  })
  test('the example of the map stands there without a press', () => {
    const text = textOf(html(CUSTOMER))
    for (const part of ['CRM', 'leads', 'accounts.account_no', 'C-004711', '4711', 'dbo.KNA1.KUNNR', 'Try the rules', 'The zeros in front']) expect(text.toLowerCase()).toContain(part.toLowerCase())
  })
})
