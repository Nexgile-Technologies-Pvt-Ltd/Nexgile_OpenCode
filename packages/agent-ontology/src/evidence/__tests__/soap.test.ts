/** A service with SOAP whose WSDL file changed, seen from the reads and actions that call it: those of the drafts, and those that a person wrote. */
import { describe, expect, test } from 'bun:test'
import { draftsOf, fileOf } from '../../from-openapi/__tests__/api.ts'
import { asks, takes, wsdlOf } from '../../from-openapi/__tests__/wsdl-files.ts'
import { changesFor, DescribedService, type Need, type ServiceNeed } from '../index.ts'
import { evidenceIn, needsFor, say, type Parts } from './entries.ts'

const field = (name: string, type = 'xs:string', more = '') => `<xs:element name="${name}" type="${type}"${more}/>`
const STOCK = takes('GetStock', field('ArticleNo') + field('Hall', 'xs:string', ' minOccurs="0"'), field('ArticleNo') + field('Pieces', 'xs:int') + asks('Place', field('Hall') + field('Shelf')))
const BOOK = takes('BookStock', field('ArticleNo') + field('Pieces', 'xs:int') + asks('For', field('Order')), field('Number'))
const file = (stock = STOCK, book = BOOK, more: Partial<Parameters<typeof wsdlOf>[0]> = {}) => wsdlOf({ operations: ['GetStock', 'BookStock'], types: stock + book, ...more })
const now = file()

const factsOf = (needs: readonly Need[], text: string, path?: string) => {
  const service = DescribedService.read(text, path)
  if ('why' in service) throw new Error(service.why)
  return evidenceIn(service.evidence(needs.find((one): one is ServiceNeed => one.kind === 'service')!))
}
const told = (needs: readonly Need[], before: string, after: string, path?: string): string[] => say(changesFor(factsOf(needs, before, path).facts, factsOf(needs, after, path)))

const text = { type: 'string' }
const CALL = { method: 'POST', path: '/services/stock', soap: { version: '1.1', body: '<q:GetStock xmlns:q="http://stock.example/2011"><q:ArticleNo>${input.article}</q:ArticleNo></q:GetStock>' } }
/** As a person writes it: with prefixes of its own, a fixed value, and names of its own for the inputs. */
const WRITTEN: Parts = {
  reads: {
    stock: {
      connection: 'ledgerly', input: { type: 'object', properties: { article: text } },
      call: CALL,
      output: { type: 'object', properties: { Pieces: { type: 'integer' }, Place: { type: 'object', properties: { Shelf: text } } } },
    },
  },
}
const BOOKING: Parts = {
  actions: {
    book: {
      connection: 'ledgerly', input: { type: 'object', properties: { article: text, pieces: { type: 'integer' }, order: text } }, key_sent_as: { field: 'MessageID' },
      call: { method: 'POST', path: '/services/stock', soap: { version: '1.1', header: '<a:MessageID xmlns:a="http://www.w3.org/2005/08/addressing"/>', body: '<q:BookStock xmlns:q="http://stock.example/2011"><q:ArticleNo>${input.article}</q:ArticleNo><q:Pieces>${input.pieces}</q:Pieces><q:For><q:Order>${input.order}</q:Order></q:For></q:BookStock>' } },
    },
  },
}

describe('what a person wrote', () => {
  const [stock, book] = [needsFor(WRITTEN), needsFor(BOOKING)]
  test('all operations have one address, and the element that is sent tells them apart', () => {
    expect(stock).toMatchObject([{ kind: 'service', operations: [{ method: 'POST', path: '/services/stock#GetStock', sends: { query: [], body: { fields: { ArticleNo: null } } } }] }])
    expect(book).toMatchObject([{ operations: [{ path: '/services/stock#BookStock', sends: { body: { fields: { ArticleNo: null, Pieces: null, For: { fields: { Order: null } } } } } }] }])
  })
  test('nothing changed, or something that the entry does not use', () => {
    for (const needs of [stock, book]) expect(told(needs, now, now)).toEqual([])
    expect(told(stock, now, file(undefined, takes('BookStock', field('Other'))))).toEqual([])
    expect(told(stock, now, file(STOCK.replace(field('Pieces', 'xs:int'), field('Pieces', 'xs:int') + field('Reserved', 'xs:int'))))).toEqual([])
  })
  test('the operation is gone', () => {
    expect(told(stock, now, wsdlOf({ operations: ['BookStock'], types: BOOK }))).toEqual(['broken: The operation "POST /services/stock#GetStock" is gone.'])
  })
  test('an element of the answer is gone, also inside of another one, and one that is sent', () => {
    expect(told(stock, now, file(STOCK.replace(field('Pieces', 'xs:int'), field('Count', 'xs:int'))))).toEqual([expect.stringContaining('broken: The field "Pieces" of the answer of "POST /services/stock#GetStock" is gone. Perhaps it is "Count" now')])
    expect(told(stock, now, file(STOCK.replace(field('Shelf'), '')))).toEqual(['broken: The field "Shelf" of the answer of "POST /services/stock#GetStock" is gone.'])
    expect(told(book, now, file(undefined, BOOK.replace(field('Order'), field('Case'))))).toEqual(expect.arrayContaining([expect.stringContaining('broken: The field "For.Order"')]))
  })
  test('another type, and an element that has to be there now', () => {
    expect(told(book, now, file(undefined, BOOK.replace(field('Pieces', 'xs:int'), field('Pieces', 'xs:date'))))).toEqual([expect.stringMatching(/^broken: .*"Pieces"/)])
    expect(told(stock, now, file(STOCK.replace(' minOccurs="0"', '')))).toEqual([expect.stringMatching(/^broken: .*"Hall"/)])
  })
  test('the address of the connection can have the beginning of the path', () => {
    const short = needsFor({ reads: { stock: { ...WRITTEN.reads!['stock'], call: { ...CALL, path: '/stock' } } } })
    expect(told(short, now, now, '/services')).toEqual([])
    expect(factsOf(short, now, '/services').missing).toEqual([])
    expect(factsOf(short, now, '/elsewhere').missing).toMatchObject([{ what: 'the operation "POST /stock#GetStock"' }])
  })
})

test('the drafts of a file rest on it, and none of them misses anything in it', async () => {
  const drafts = await draftsOf(now, { ref: 'ledgerly', connection: 'ledgerly' })
  for (const { kind, content } of drafts.finds) {
    if (kind !== 'read' && kind !== 'action') continue
    const needs = needsFor({ [`${kind}s`]: { [content['id'] as string]: content } } as Parts)
    expect(needs).toMatchObject([{ kind: 'service' }])
    expect(factsOf(needs, now)).toMatchObject({ missing: [], wrong: [] })
    expect(told(needs, now, now)).toEqual([])
  }
})

test('XML without SOAP, a text and a table: what nothing is known about counts as no change', () => {
  const output = { type: 'array', items: { type: 'object', properties: { day: text } } }
  const parts: Parts = {
    reads: {
      prices: { connection: 'ledgerly', call: { method: 'GET', path: '/prices.csv', answer: { kind: 'csv', limit: 5 } }, input: { type: 'object', properties: { day: text } }, output },
      note: { connection: 'ledgerly', call: { method: 'POST', path: '/notes', xml: '<Note lang="${input.lang}"><No>${input.no}</No></Note>' }, input: { type: 'object', properties: { no: text, lang: text } }, output: { type: 'object', properties: { Text: text } } },
    },
  }
  expect(needsFor(parts, 'prices')).toMatchObject([{ operations: [{ path: '/prices.csv', sends: { query: ['day'], body: 'nothing', answer: null } }] }])
  expect(needsFor(parts, 'note')).toMatchObject([{ operations: [{ path: '/notes', sends: { query: [], body: { fields: { _lang: null, No: null } } } }] }])
  // the description of such a service says that it answers with a table, and nothing more
  const described = fileOf({ '/prices.csv': { get: { parameters: [{ name: 'day', in: 'query', schema: text }], responses: { 200: { description: 'ok', content: { 'text/csv': {} } } } } }, '/notes': { post: { requestBody: { content: { 'text/xml': { schema: text } } }, responses: { 200: { description: 'ok', content: { 'text/xml': {} } } } } } })
  for (const id of ['prices', 'note']) expect(factsOf(needsFor(parts, id), described)).toMatchObject({ missing: [], wrong: [] })
})
