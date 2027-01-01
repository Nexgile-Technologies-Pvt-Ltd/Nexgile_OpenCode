/** The record of a run leads to the document as it was then: which addresses do, and what the page reads from them. */
import { describe, expect, test } from 'bun:test'
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { pageOfDocument } from '../../chat/source-place.ts'
import { sentenceOf } from '../../runs/sentence.ts'
import { views, wordsFor } from '../../runs/__tests__/made-up.ts'
import { documentOf } from '../address.ts'

const HERE = 'areas/finance/knowledge-bases/refund-rules/document?name=night+limits&version=3'

describe('the page of a document', () => {
  test('is found in the address that the search has written, wherever the Console stands', () => {
    for (const before of ['https://agents.acme.test', 'http://127.0.0.1:4150', 'https://acme.test/some/agents', '']) expect(pageOfDocument(`${before}/${HERE}`)).toBe(HERE)
    for (const other of [null, '', 'https://acme.test/returns', `https://agents.acme.test/${HERE}#x`, 'https://agents.acme.test/areas/finance/knowledge-bases/refund-rules', 'https://agents.acme.test/areas/finance/knowledge-bases/a/b/document?name=x', `x${HERE}`, 'javascript:alert(1)'])
      expect({ other, page: pageOfDocument(other) }).toEqual({ other, page: null })
  })

  test('reads its name and its version, and a version that is none counts as the one that answers', () => {
    const asked = (words: string) => documentOf(new URLSearchParams(words))
    expect(asked('name=night+limits%2F%C3%BC.md&version=3')).toEqual({ name: 'night limits/ü.md', version: 3, from: null, part: null, at: null })
    expect(asked('name=a&part=4&at=12-40,55-80')).toMatchObject({ part: 4, at: '12-40,55-80' })
    for (const at of ['', '5', '5-', '1-2;3-4', '1-2,', '1'.repeat(1200)]) expect({ at, is: asked(`name=a&at=${at}`).at }).toEqual({ at, is: null })
    for (const version of ['', '0', '-1', '1.5', 'x', 'NaN', '1e400', '9007199254740993']) expect({ version, is: asked(`name=a&version=${version}`).version }).toEqual({ version, is: null })
    expect(asked('')).toEqual({ name: '', version: null, from: null, part: null, at: null })
  })
})

test('a read in the record names a page for each document of a knowledge base, and the place of each other one', () => {
  const document = { page: 'night limits', title: 'Refund rules', address: `https://agents.acme.test/${HERE}`, version: '3', changedAt: null, why: null, approval: null }
  const read = (documents: object[]) => ({ type: 'action.done', v: 3, requestKey: 'read', receipt: 'O-1', output: ['x'], allowedBy: [], saw: null, notes: [], documents }) as unknown as RunEvent
  const factsOf = (documents: object[]) => {
    const [view] = views([read(documents)])
    return sentenceOf(view!, { action: () => undefined, wasUnknown: () => false, isOtherModel: () => false }, wordsFor('en', [view!])).facts
  }
  const pagesOf = (documents: object[]) => factsOf(documents).flatMap(({ pages = [] }) => pages)
  expect(pagesOf([document, { ...document, title: 'A page of an intranet', address: 'https://acme.test/returns' }, { ...document, title: 'One without an address', address: null }])).toEqual([{ name: 'Refund rules', to: HERE }])
  // one that was left out stands there too: the answer had nothing of it, and a person may want to know what it was
  expect(pagesOf([{ ...document, title: 'An older one', why: 'not_approved' }])).toEqual([])
  expect(pagesOf([])).toEqual([])
  // a page of the web is named once, and nothing leads to an address that is none
  const outsideOf = (...addresses: Array<string | null>) => factsOf(addresses.map((address) => ({ ...document, title: 'Opening hours', address }))).flatMap(({ outside = [] }) => outside.map(({ name, url }) => [name, url.href]))
  expect(outsideOf('https://customs.example.test/offices', 'https://customs.example.test/offices', `https://agents.acme.test/${HERE}`)).toEqual([['Opening hours', 'https://customs.example.test/offices']])
  expect(outsideOf(null, '', 'returns.md', 'javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd')).toEqual([])
})
