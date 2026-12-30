import { expect, setDefaultTimeout, test } from 'bun:test'
import { slowOn } from '@nexgile/agent-spec/testing'
import { inOneLine } from '../from-documents/quotes.ts'

setDefaultTimeout(120_000)

test('a sentence of a document is read in a time that grows with its length', () => {
  expect(slowOn({ inOneLine })).toEqual([])
})
