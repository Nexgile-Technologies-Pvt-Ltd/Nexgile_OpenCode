/**
 * One thread does the work of everybody: a pattern that begins anew at each sign of a long letter stood still for half a minute, and nobody got a page (#2215).
 * Each of these letters is of 100 KB, as one with a log, a list or a picture in its text.
 */
import { expect, test } from 'bun:test'
import { runAgentStep } from '../index.ts'
import { PlayedModel, says, services, stepRequest } from './support.ts'

const SIZE = 100_000
const BEGINS = 'I am writing for my mother. Her lamp is broken, and this is what stands on its screen: '

test.each<[string, string]>([
  ['a form, or the lines of a log', 'state: it is off\n'],
  ['a picture as letters, or a key', 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVph'],
  ['a program without a space', '{"id":17,"on":{"a":[1,2]}},'],
  ['moments', '2027-01-04 09:12:44 the lamp is off.\n'],
  ['numbers beside each other', '100 200 300 '],
  ['numbers with their groups', "'111'222"],
  ['tags that nobody has closed', '<pre> <code> '],
  ['a language without spaces', '我的灯坏了'],
  ['French without an end', "je n'ai pas "],
  ['signs to quote', '> > '],
  ['a table', '| lamp | 1 | 49.90 EUR |\n'],
  ['one word', 'lamp '],
])('%s', async (_, piece) => {
  const text = BEGINS + piece.repeat(SIZE / piece.length)
  const input = { mail: { from: 'Ben Weber <ben@post.test>', subject: 'Lamp', text } }
  const begun = performance.now()
  const result = await runAgentStep({ ...stepRequest({ outputSchema: { type: 'string' } }), input }, services(new PlayedModel([says('"We have read it."')])))
  expect(result.kind).toBe('done')
  expect(performance.now() - begun).toBeLessThan(3_000)
})
