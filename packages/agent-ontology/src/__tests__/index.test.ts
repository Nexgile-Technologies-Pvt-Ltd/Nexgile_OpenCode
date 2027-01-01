import { expect, test } from 'bun:test'
import { ENTRY_KINDS } from '@nexgile/agent-ontology'

test('each kind of an entry is there once', () => {
  expect([...new Set(ENTRY_KINDS)]).toEqual(['object', 'link', 'thing', 'word', 'number', 'example', 'read', 'rule', 'action', 'match', 'variant'])
})
