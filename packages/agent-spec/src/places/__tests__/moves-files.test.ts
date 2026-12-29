/** Which calls need an area with files. */
import { expect, test } from 'bun:test'
import { fixture, fixtureNames } from '../../schema/__tests__/fixtures.ts'
import type { Read } from '../../schema/index.ts'
import { movesFiles } from '../index.ts'

const input = { type: 'object', properties: { letter: { type: 'string', format: 'file' }, papers: { type: 'array', items: { type: 'string', format: 'file' } }, sender: { type: 'object', properties: { photo: { type: 'string', format: 'file' }, name: { type: 'string' } } } } }
const moves = (call: Record<string, unknown>) => movesFiles({ call, input } as unknown as Pick<Read, 'call' | 'input'>)

test('one that sends a file, takes one, or says something of one', () => {
  for (const call of [
    { method: 'POST', path: '/x', as: 'file', body: '${input.letter}' },
    { method: 'GET', path: '/x', answer: { kind: 'file' } },
    { method: 'PUT', path: '/x/{letter.name}' },
    { method: 'POST', path: '/x', body: { content: '${input.letter.base64}' } },
    { method: 'POST', path: '/x', body: { first: '${input.papers[0].sha256}' } },
    { method: 'POST', path: '/x', xml: '<photo>${input.sender.photo.base64}</photo>' },
  ]) expect([call, moves(call)]).toEqual([call, true])
})

test('no other one: the number of a file in a text is what it was before', () => {
  for (const call of [
    { method: 'GET', path: '/x/{letter}' },
    { method: 'POST', path: '/x', body: { letter: '${input.letter}', all: '${input.papers}', name: '${input.sender.name}' } },
    { method: 'GET', path: '/x', answer: { kind: 'xml' } },
    { text: 'select 1' },
  ]) expect([call, moves(call)]).toEqual([call, false])
  const movers = fixtureNames.filter((name) => {
    const { reads, actions } = fixture(name)
    return [...Object.values(reads), ...Object.values(actions)].some(movesFiles)
  })
  expect(movers).toEqual(['contract-changes', 'signed-contract'])
})
