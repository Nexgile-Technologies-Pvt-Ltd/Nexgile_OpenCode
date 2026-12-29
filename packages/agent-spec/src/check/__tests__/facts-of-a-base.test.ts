/** Questions over the facts of a knowledge base (docs/agents/knowledge-facts.md), said before a release. */
import { describe, expect, test } from 'bun:test'
import { describeChanges } from '../../changes/index.ts'
import { readPackage } from '../../files/index.ts'
import { swap } from '../examples/example.ts'
import { ReadSchema, TestBaseDocumentsSchema, useOf } from '../../schema/index.ts'
import { checkPackage } from '../index.ts'
import { changed, codes, found, good } from './helpers.ts'

const NAME = 'waiting-orders'
const READ = 'ontology/reads/ask-plant.yaml'
const TEST = 'tests/order-behind-a-part.yaml'
const model = (files: ReadonlyMap<string, Uint8Array>) => {
  const read = readPackage(files)
  if (!read.ok) throw new Error('unreadable')
  return read.package
}

describe('a read of the facts', () => {
  test('explains, and never decides', () => {
    expect(useOf(model(good(NAME)).model.reads['ask-plant']!)).toBe('explain')
    expect(codes(NAME, swap(READ, 'limit: 50 }\n', 'limit: 50 }\nuse: decide\n'))).not.toEqual([])
  })
  test('belongs to a knowledge base, and to nothing else', () => {
    expect(codes(NAME, swap('connections.yaml', '    kind: knowledge\n    base: plant-documents\n', '    kind: documents\n'), swap('connections.yaml', 'access: person', 'access: itself'))).toContain(`WRONG_CONNECTION ${READ} call`)
    expect(codes('opening-hours', swap('ontology/reads/search-web.yaml', 'search: "${input.words}"', 'ask_facts: "${input.words}"'))).toContain('WRONG_CONNECTION ontology/reads/search-web.yaml call')
  })
  test('has a question and a limit up to 200, and gives a list', () => {
    const read = model(good(NAME)).model.reads['ask-plant']!
    const fits = (call: object) => ReadSchema.safeParse({ ...read, call }).success
    expect([fits({ ask_facts: '${input.question}', limit: 200 }), fits({ ask_facts: '${input.question}', limit: 201 }), fits({ ask_facts: '${input.question}', limit: 0 }), fits({ ask_facts: '${input.question}' }), fits({ ask_facts: '', limit: 5 })]).toEqual([true, false, false, false, false])
    expect(ReadSchema.safeParse({ ...read, output: { type: 'object', properties: { from: { type: 'string' } } } }).success).toBe(false)
  })
  test('another question is a change that a person reads', () => {
    const after = model(changed(NAME, swap(READ, 'limit: 50', 'limit: 90')))
    expect(describeChanges(model(good(NAME)), after).changes.map(({ key }) => key)).toEqual([expect.stringContaining('call')])
  })
})

describe('the facts that a test gives', () => {
  test('are said by the text beside them, whatever the signs of Markdown', () => {
    expect(checkPackage(changed(NAME, swap(TEST, 'Order 4711 waits for unit U-1. Order', 'Order **4711** waits for\n        unit U-1. Order'))).findings).toEqual([])
    expect(found(NAME, swap(TEST, 'words: Order 4712 waits for unit U-2.', 'words: Order 4712 is ready.'))).toMatchObject([{ code: 'TEST_FACT_NOT_SAID', file: TEST, path: ['start', 'plant', 1, 'facts', 1, 'words'], message: expect.stringContaining('"Order book"') }])
  })
  test('that are struck out do not hold', () => {
    expect(codes(NAME, swap(TEST, 'Part P-20 is built into unit U-1.\n      facts', '[struck out: Part P-20 is built into unit U-1.]\n      facts'))).toEqual([`TEST_FACT_NOT_SAID ${TEST} start.plant[0].facts[0].words`])
  })
  test('name both things and what they are', () => {
    const fact = { from: 'P-20', from_kind: 'Part', relation: 'is built into', to: 'U-1', to_kind: 'Unit', words: 'P-20 is in U-1.' }
    const fits = (one: object) => TestBaseDocumentsSchema.safeParse([{ title: 'A list', text: 'P-20 is in U-1.', facts: [one] }]).success
    expect(fits(fact)).toBe(true)
    for (const field of Object.keys(fact)) expect([field, fits({ ...fact, [field]: undefined })]).toEqual([field, false])
    expect(fits({ ...fact, since: '2027' })).toBe(false)
  })
})
