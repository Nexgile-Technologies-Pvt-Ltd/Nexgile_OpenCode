/** How an agent says in which form long lists stand in what its model reads (STP-4, docs/agents/short-lists.md). */
import { expect, test } from 'bun:test'
import { listsOf } from '../agent.ts'

test('one word is for all places, and an object says it for each of them', () => {
  expect(listsOf('itself')).toEqual({ as: 'itself' })
  expect(listsOf({ as: 'table', tools: 'json', answer: 'itself' })).toEqual({ as: 'table', tools: 'json', answer: 'itself' })
  expect(listsOf({ tools: 'itself', input: undefined })).toEqual({ tools: 'itself' })
})

test('another word and another place are refused where they are written', () => {
  for (const wrong of ['toon', '', 5, null, ['table']]) expect(() => listsOf(wrong as never)).toThrow(`"lists" says how lists stand in what the model reads: 'itself', or { as: 'itself', tools: 'json', answer: 'table' }.`)
  expect(() => listsOf({ output: 'table' } as never)).toThrow('output')
})
