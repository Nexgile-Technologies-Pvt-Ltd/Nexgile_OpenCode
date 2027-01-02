/** What the words of a source say about the tax in an amount, and what they do not say. */
import { describe, expect, test } from 'bun:test'
import { EMPTY_MAP } from '../../entry/index.ts'
import { withPeoplesWords } from '../../entry/asked.ts'
import { answers, draftsOf, fileOf, group, object, read } from '../../from-openapi/__tests__/api.ts'
import { memoryDatabase, table } from '../../from-sql/__tests__/memory-database.ts'
import { draftFromDatabase, placeDrafts } from '../../from-sql/index.ts'
import { taxesIn, taxSaid } from '../tax.ts'

const amount = (more: object = {}) => ({ type: 'string', format: 'decimal', ...more })
const taxes = (fields: Record<string, object>) => { const { taxes: said, guess } = taxesIn(fields); return [said, guess] as const }

describe('what somebody has written about an amount', () => {
  test('says that it is without the tax', () => {
    for (const text of [
      'Net amount without tax', 'Price excl. VAT', 'Total (excluding sales tax)', 'amount before tax', 'Value, tax excluded', 'VAT not included', 'not including VAT', 'Net of taxes', 'Betrag ohne MwSt', 'Nettowert ohne gesetzliche Umsatzsteuer', 'Preis exkl. MwSt.', 'MwSt. nicht enthalten',
      'Montant hors taxes', 'Montant HT', 'Prix unitaire HT', 'Total sans TVA', 'Importe sin IVA', 'IVA no incluido', 'Precio antes de impuestos', 'Importo senza IVA', 'IVA esclusa', "Totale al netto dell'IVA", 'Valor sem impostos', '税抜金額', '不含税金额', '부가세 별도',
    ]) expect([text, taxSaid(text)]).toEqual([text, 'excluded'])
  })
  test('says that the tax is in it', () => {
    for (const text of [
      'What the customer pays, with tax', 'Price incl. VAT', 'including VAT', 'incl. 19% VAT', 'inkl. 7,7 % MwSt', 'H.T. was before, now T.T.C.', 'Tax included', 'VAT inclusive', 'Betrag inkl. MwSt', 'einschließlich der Umsatzsteuer', 'MwSt enthalten', 'Montant TTC', 'Prix toutes taxes comprises', 'Precio con IVA', 'IVA incluido', 'Impuestos incluidos',
      'Prezzo IVA inclusa', 'Totale compresa IVA', 'Valor com impostos', 'Impostos incluídos', '税込価格', '含税金额', '价税合计', '부가세 포함',
    ]) expect([text, taxSaid(text)]).toEqual([text, 'included'])
  })
  test('says nothing, and then nothing is said', () => {
    for (const text of [
      '', 'Net amount', 'Gross weight', 'Amount of the order', 'Tax code of the country', 'With or without tax', 'Profit before tax', 'Gewinn vor Steuern', 'Gehalt ohne Steuer', 'earnings before taxes', 'The price for taxis', 'Price without taxi', 'Hamburg HT 4711', 'Betrag mit Steuerkennzeichen', 'Customers with VAT number', 'amount without tax code', 'plus VAT', '税前利润', 'Total of the exhibition',
    ]) expect([text, taxSaid(text)]).toEqual([text, null])
  })
})

describe('the amounts of a table', () => {
  test('by their names', () => {
    expect(taxes({ price_excl_vat: amount(), TotalInclTax: amount(), total_ttc: amount(), montant_ht: amount(), betrag_ohne_mwst: amount(), tax_amount: amount(), MwStBetrag: amount(), MWSBP: amount(), 税抜金額: amount(), 消費税: amount() })[0]).toEqual({
      price_excl_vat: 'excluded', TotalInclTax: 'included', total_ttc: 'included', montant_ht: 'excluded', betrag_ohne_mwst: 'excluded', tax_amount: 'alone', MwStBetrag: 'alone', MWSBP: 'alone', 税抜金額: 'excluded', 消費税: 'alone',
    })
  })
  test('what somebody wrote about it counts more than its name, and only an amount has it', () => {
    expect(taxes({ net_amount: amount({ description: 'Despite its name this is the total including VAT.' }), total_ttc: amount({ title: 'Total HT' }), excl_tax: { type: 'boolean' }, tax_no: { type: 'string' }, tax_rate: amount(), vat_percent: amount(), weight_excl_tax: amount() })).toEqual([{ net_amount: 'included', total_ttc: 'excluded' }, null])
  })
  test('a net amount with the tax beside it is a guess, and a person is asked', () => {
    expect(taxes({ NETWR: amount(), MWSBK: amount(), brutto: amount() })).toEqual([{ NETWR: 'excluded', MWSBK: 'alone', brutto: 'included' }, {
      value: { NETWR: 'excluded', brutto: 'included' }, text: 'Is the tax left out of "NETWR"? Is the tax in "brutto"?', reason: 'The tax stands beside it by itself, in "MWSBK".',
    }])
    expect(taxes({ net_amount: amount(), net_weight: amount(), vat: amount() })[0]).toEqual({ net_amount: 'excluded', vat: 'alone' })
  })
  test('without the tax beside it, or with a discount, net and gross say nothing', () => {
    for (const fields of <Record<string, object>[]>[{ net_amount: amount(), gross_amount: amount() }, { price: amount(), vat: amount() }, { net_price: amount(), tax_rate: amount() }]) expect(taxes(fields)).toEqual([{}, null])
    expect(taxes({ gross_price: amount(), discount: amount(), net_price: amount(), tax_amount: amount() })).toEqual([{ tax_amount: 'alone' }, null])
  })
})

describe('a draft', () => {
  test('from a database takes it out of the comments and the names, and asks about what is only beside it', async () => {
    const tables = [
      table('dbo.VBRK', { VBELN: 'integer', NETWR: 'decimal', MWSBK: 'decimal' }, { primaryKey: ['VBELN'] }),
      table('shop.orders', { id: 'integer', total: 'decimal', shipping: 'decimal', price_excl_vat: 'decimal' }, { primaryKey: ['id'], comments: { total: 'What the customer pays, including VAT.' } }),
    ]
    const reader = memoryDatabase(tables)
    const drafts = await draftFromDatabase({ reader, tables: tables.map(({ schema, name }) => ({ schema, name })), questions: true })
    const { map } = await placeDrafts(EMPTY_MAP, reader, drafts, { kind: 'program', name: 'from-sql' }, '2026-12-25T00:00:00Z', { ask: 'warehouse' })
    const of = (at: string) => { const { content, open } = map.entries.find(({ kind, content }) => kind === 'object' && content.table === at)!; return [Object.entries(content.fields as Record<string, { tax?: string; column?: string }>).map(([name, { column, tax }]) => [column ?? name, tax]), (open ?? []).filter(({ code }) => code === 'tax')] }
    expect(of('shop.orders')).toEqual([[['id', undefined], ['total', 'included'], ['shipping', undefined], ['price_excl_vat', 'excluded']], []])
    expect(of('dbo.VBRK')).toEqual([[['VBELN', undefined], ['NETWR', 'excluded'], ['MWSBK', 'alone']], [expect.objectContaining({ kind: 'guess', field: 'fields', risk: 'middle', reason: 'The tax stands beside it by itself, in "MWSBK".' })]])
  })
  test('from the description of a service has it in the thing, and the answer of the call stays as it was', async () => {
    const drafts = await draftsOf(fileOf({ '/invoices/{id}': { get: answers(group({ id: { type: 'string' }, total: { type: 'number', description: 'With VAT.' }, net: { type: 'string', format: 'decimal' }, vat_amount: { type: 'number' } })) } }))
    expect(object(drafts, 'invoice')!.fields).toMatchObject({ total: { tax: 'included' }, net: { tax: 'excluded' }, vat_amount: { tax: 'alone' } })
    expect(JSON.stringify(read(drafts, 'GET /invoices/{id}').output)).not.toContain('"tax"')
  })
  test('that is made again leaves what people have said about it', () => {
    const entry = (fields: object) => ({ id: 'order', questions: { connection: 'erp', rows: [] }, fields }) as never
    const taxOf = (found: object, known: object) => (withPeoplesWords(entry({ total: amount(found) }), entry({ total: amount(known) })).fields as { total: { tax?: string } }).total.tax
    expect([taxOf({}, { tax: 'included' }), taxOf({ tax: 'excluded' }, { tax: 'included' }), taxOf({ tax: 'excluded' }, {}), taxOf({}, {})]).toEqual(['included', 'included', 'excluded', undefined])
  })
})
