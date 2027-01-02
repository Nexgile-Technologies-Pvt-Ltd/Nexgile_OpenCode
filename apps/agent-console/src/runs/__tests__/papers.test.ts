/** The documents of a run with the customers that they name (USE-11). */
import { describe, expect, test } from 'bun:test'
import { hasPapers } from '../has-papers.ts'
import { papersOf, quoteOf } from '../papers.ts'
import type { RunEventView } from '../types.ts'

const ADDRESS = (name: string): string => `https://tools.example.com/agents/areas/finance/knowledge-bases/contracts/document?name=${name}&version=1`
const nordwerk = { title: 'Customer', key: 'C-004711', name: 'Nordwerk Handels GmbH', in: 'crm', place: 'Parties', is_asked: true }
const part = (name: string, place: string, text: string, about: unknown[]) => ({ title: `Paper ${name}`, place, text, address: ADDRESS(name), about })
const view = (number: number, event: unknown, values = 'shown') => ({ number, at: '2027-06-01T09:00:00Z', actor: { kind: 'agent', id: 'papers' }, values, event }) as unknown as RunEventView
const search = (output: unknown, { key = 'tool-1', input = { question: 'when is an invoice due', customer: 'Nordwerk' } as unknown, number = 4, pages = ['a.md', 'b.md'] } = {}): RunEventView[] => [
  view(number, { type: 'action.asked', v: 1, tool: { kind: 'read', id: 'find-papers' }, requestKey: key, input }),
  view(number + 3, { type: 'action.done', v: 6, requestKey: key, documents: pages.map((page) => ({ page: `knowledge/contracts/${page}`, title: page, address: ADDRESS(page), why: null })), output }),
]
const OUTPUT = [
  part('a.md', 'Page 3', 'We deliver to hall 1. Each invoice is due 30 days after its date. The rest is law.', [nordwerk]),
  part('a.md', 'Page 5', 'Late deliveries cost 1 percent.', [nordwerk]),
  part('b.md', 'Notes', 'Nordwerk called.', [nordwerk, { ...nordwerk, key: 'C-000022', name: 'Birke AG', is_asked: false }, { title: 'Order', key: null, name: null, is_asked: false, may_be: [{ key: '1', name: null }, { key: '2', name: null }] }]),
]

describe('what a run has found in documents', () => {
  test('says whose documents were asked for, and of each one where, in which words, and whom it names', () => {
    const events = search(OUTPUT)
    expect(hasPapers(events)).toBeTrue()
    expect(papersOf(events)).toEqual([{
      event: 7, at: '2027-06-01T09:00:00Z', read: 'find-papers', bases: ['contracts'], askedFor: [{ title: 'Customer', key: 'C-004711', name: 'Nordwerk Handels GmbH' }],
      papers: [
        { title: 'Paper a.md', address: ADDRESS('a.md'), places: [{ place: 'Page 3', quote: 'Each invoice is due 30 days after its date' }, { place: 'Page 5', quote: 'Late deliveries cost 1 percent' }], names: [{ title: 'Customer', key: 'C-004711', name: 'Nordwerk Handels GmbH' }], open: [] },
        { title: 'Paper b.md', address: ADDRESS('b.md'), places: [{ place: 'Notes', quote: 'Nordwerk called' }], names: [{ title: 'Customer', key: 'C-004711', name: 'Nordwerk Handels GmbH' }, { title: 'Customer', key: 'C-000022', name: 'Birke AG' }], open: ['Order'] },
      ],
    }])
  })
  test('a search that names nobody, an answer that the reader may not see, and a read of tables are none of it', () => {
    const quiet = search(OUTPUT.map((row) => ({ ...row, about: [] })))
    const hidden = search(undefined)
    const plain = search(['Paper a.md\nhttps://x.test\nWe deliver.'])
    const table = search({ columns: [], rows: [] }, { pages: [] })
    for (const events of [quiet, hidden, plain, table, []]) expect([hasPapers(events), papersOf(events)]).toEqual([false, []])
  })
  test('several searches stand in the order of the run, and one without a customer asks for nobody', () => {
    const found = papersOf([...search(OUTPUT), ...search([part('a.md', '', 'Nordwerk pays.', [{ ...nordwerk, is_asked: false }])], { key: 'tool-2', number: 20, pages: ['a.md'] })])
    expect(found.map(({ event, askedFor }) => [event, askedFor.length])).toEqual([[7, 1], [23, 0]])
  })
  test('what a system gives in an odd form breaks nothing', () => {
    expect(papersOf(search([null, 7, 'x', { about: 'no' }, { about: [null, 3, { key: 'x' }, { title: 'Customer', key: 7, name: '' }] }])).flatMap(({ papers }) => papers)).toEqual([{ title: '', address: '', places: [], names: [{ title: 'Customer', key: null, name: null }], open: [] }])
  })
})

describe('the words of a part', () => {
  test('are the sentence that was searched, and without one the first', () => {
    expect(quoteOf('# Payment\n\nAll is well. An invoice is due after 30 days; late ones cost.', 'invoice due')).toBe('An invoice is due after 30 days')
    expect(quoteOf('First one. Second one.', 'zebra')).toBe('First one')
    expect(quoteOf('', 'zebra')).toBe('')
  })
  test('are cut behind a word when they are long', () => {
    const quote = quoteOf(`The parties agree that ${'the goods are delivered '.repeat(10)}`, 'goods')
    expect(quote).toMatch(/^The parties agree .* …$/)
    expect(quote.length).toBeLessThan(95)
    expect(quoteOf('x'.repeat(300), 'goods')).toHaveLength(92)
  })
})
