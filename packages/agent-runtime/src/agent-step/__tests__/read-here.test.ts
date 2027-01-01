import { describe, expect, test } from 'bun:test'
import type { SourceDocument } from '../../contracts/documents.ts'
import { markAsData } from '../data-text.ts'
import { ofDocuments, ofInput, ofMemory, ofPackage, pagesOf, partsOf } from '../read-here.ts'

const document = (page: string, more = {}) => ({ page: `rules/${page}`, version: '7', title: `The ${page}`, address: `https://docs.acme.test/${page}`, changedAt: null, why: null, places: [], ...more }) as unknown as SourceDocument
const from = { title: 'find-rules: lost', tool: 'read:find-rules', receipt: 'seen-2' }

describe('what the agent has read, as sources', () => {
  test('the marks of the data are gone, and what stands around them stays', () => {
    expect(partsOf(`${markAsData('read a', 'One.\nTwo.')}\n\n5 more entries are there.\n${markAsData('read b', 'Three.')}`)).toEqual([{ place: '', text: 'One.\nTwo.' }, { place: '', text: '5 more entries are there.' }, { place: '', text: 'Three.' }])
    expect(partsOf('The order was not found.')).toEqual([{ place: '', text: 'The order was not found.' }])
    expect(partsOf('')).toEqual([])
  })

  test('a file by its pages', () => {
    expect(pagesOf('[Page 1]\nOne.\n\n[see below]\n\nmore\n\n[Page 2]\nTwo.')).toEqual([{ place: 'Page 1', text: 'One.\n\n[see below]\n\nmore' }, { place: 'Page 2', text: 'Two.' }])
    expect(pagesOf('Only text.')).toEqual([{ place: '', text: 'Only text.' }])
    expect(pagesOf('A head.\n\n[Page 1]\n\n\n[Page 2]\nTwo.')).toEqual([{ place: '', text: 'A head.\n\n[Page 1]\n' }, { place: 'Page 2', text: 'Two.' }])
  })

  test('each found document is one source with its places, its version and its day', () => {
    const [refunds, lamps] = [document('refunds', { changedAt: '2026-05-04T10:00:00Z' }), document('lamps')]
    const entries = [{ title: refunds.title, address: refunds.address, place: 'page 3', text: 'One.' }, { title: lamps.title, address: lamps.address, place: '', text: 'Two.' }, { title: refunds.title, address: refunds.address, place: 'page 9', text: 'Three.' }]
    expect(ofDocuments(markAsData('read find-rules', JSON.stringify(entries)), [refunds, lamps], from)).toEqual([
      { kind: 'read', title: 'The refunds', tool: 'read:find-rules', receipt: 'seen-2', document: { page: 'rules/refunds', version: '7', address: refunds.address }, parts: [{ place: '', text: 'Version 7, changed on 2026-05-04' }, { place: 'page 3', text: 'One.' }, { place: 'page 9', text: 'Three.' }] },
      { kind: 'read', title: 'The lamps', tool: 'read:find-rules', receipt: 'seen-2', document: { page: 'rules/lamps', version: '7', address: lamps.address }, parts: [{ place: '', text: 'Version 7' }, { place: '', text: 'Two.' }] },
    ])
  })

  test('the customer that a document names is a part of it, once, in both forms of an entry', () => {
    const [deal, lamps] = [document('deal'), document('lamps')]
    const about = [{ thing: 'customer', title: 'Customer', key: 'C-004711', name: 'Nordwerk Handels GmbH', in: 'crm', place: 'Parties', is_asked: true }, { thing: 'order', title: 'Order', key: null, name: null, in: 'erp', place: '', is_asked: false, may_be: [{ key: '17', name: null }, { key: '18', name: null }] }]
    const names = { place: '', text: 'about Customer C-004711 (Nordwerk Handels GmbH) in crm' }
    const entries = ['page 1', 'page 2'].map((place) => ({ title: deal.title, address: deal.address, place, text: 'One.', about }))
    expect(ofDocuments(markAsData('read x', JSON.stringify([...entries, { title: lamps.title, address: lamps.address, place: '', text: 'Two.', about: [about[1]] }])), [deal, lamps], from).map(({ parts }) => parts.slice(1))).toEqual([
      [{ place: 'page 1', text: 'One.' }, names, { place: 'page 2', text: 'One.' }], [{ place: '', text: 'Two.' }],
    ])
    const asText = `${deal.title}, page 1\n${deal.address}, version 7, about Customer C-004711 (Nordwerk Handels GmbH) in crm, named at Parties\n\nOne.`
    expect(ofDocuments(markAsData('read x', JSON.stringify([asText])), [deal], from)[0]!.parts.slice(1)).toEqual([{ place: 'page 1', text: 'One.' }, { ...names, text: `${names.text}, named at Parties` }])
  })

  test('a document that the package does not let the agent use names no source of its own', () => {
    const old = document('refunds', { why: 'not_approved' })
    const [only, ...more] = ofDocuments(markAsData('read find-rules', JSON.stringify([{ title: old.title, address: old.address, place: '', text: 'One.' }])), [old], from)
    expect(more).toEqual([])
    expect(only).toMatchObject({ title: 'find-rules: lost' })
    expect(only).not.toHaveProperty('document')
  })

  test('entries that are texts, and an answer that was shortened', () => {
    const refunds = document('refunds')
    const asText = `${refunds.title}, page 3\n${refunds.address}, version 7\n\nOne.`
    expect(ofDocuments(markAsData('read x', JSON.stringify([asText])), [refunds], from)).toMatchObject([{ title: 'The refunds', parts: [{ text: 'Version 7' }, { place: 'page 3', text: 'One.' }] }])
    expect(ofDocuments(markAsData('read x', '[{"title": "The ref'), [refunds], from)).toEqual([{ kind: 'read', ...from, isData: true, parts: [{ place: '', text: '[{"title": "The ref' }] }])
  })

  test('of the memory, not what the agent has just written there', () => {
    const text = markAsData('memory', JSON.stringify([{ number: '1.1', text: 'Mine.' }, { number: '1.2', text: 'Older.' }]))
    expect(ofMemory(text, new Set(['Mine.'])).parts).toEqual([{ place: '', text: '[{"number":"1.2","text":"Older."}]' }])
    expect(ofMemory('Nothing is remembered.', new Set()).parts).toEqual([{ place: '', text: 'Nothing is remembered.' }])
  })

  test('what the package says, and what the step was given', () => {
    expect(ofInput({ order: '4711' })).toMatchObject({ kind: 'input', isData: true, parts: [{ place: '', text: '{"order":"4711"}' }] })
    expect(ofPackage({ role: 'You help.', instructions: 'Lamps have 24 months.', knowledge: [{ title: 'object:order', content: { id: 'text' } }] as never, prompts: [{ id: 'tone', title: 'The tone', text: 'Be kind.', values: { shop: 'Acme' } }] as never }).map(({ kind, title, parts }) => [kind, title, parts.map((one) => one.text)])).toEqual([
      ['package', 'The instructions of the agent', ['You help.\n\nLamps have 24 months.']], ['package', 'The tone', ['Be kind.', '{"shop":"Acme"}']], ['package', 'object:order', ['{"id":"text"}']],
    ])
  })
})
