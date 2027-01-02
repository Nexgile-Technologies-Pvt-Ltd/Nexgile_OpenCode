/** DSI-4: what the terms' schemas and `@nexgile/spec-model/terms` share stays equal. */
import { expect, test } from 'bun:test'
import { CreateSpecTermBody, SPEC_TERM_LANGUAGES, SPEC_TERM_LIMITS } from '@nexgile/platform-client'
import { TERM_LANGUAGES, TERM_LIMITS } from '@nexgile/spec-model/terms'

test('the languages and the limits of a term are the same in the client and the model', () => {
  expect([...SPEC_TERM_LANGUAGES]).toEqual([...TERM_LANGUAGES])
  const { promptTerms: _terms, promptChars: _chars, promptMeaningChars: _meaning, promptMapWords: _mapWords, promptMapChars: _mapChars, ...limits } = TERM_LIMITS
  expect(SPEC_TERM_LIMITS).toMatchObject(limits)
})

test('a term needs only its word: without a language it gets that of the project', () => {
  expect(CreateSpecTermBody.parse({ term: ' customer ' })).toEqual({ term: 'customer', meaning: '', allowed: [], avoid: [], exceptions: [], codeName: null, state: 'agreed', ownerUserId: null })
})
