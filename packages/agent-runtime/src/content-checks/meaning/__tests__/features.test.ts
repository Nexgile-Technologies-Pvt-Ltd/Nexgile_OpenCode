/** The model was trained with the hashes of whole names of features. Here they are hashed piece by piece, and it has to come out the same. */
import { expect, test } from 'bun:test'
import { featuresOf, ROWS } from '../features.ts'
import { hashOf, KnownWords } from '../known-words.ts'
import { wordsOf } from '../words.ts'

const none = KnownWords.of([], 1)
const lists = { firstOften: KnownWords.of(['petra'], 100), first: none, familyOften: none, family: none, small: KnownWords.of(['der'], 100), large: none }

test('each feature of a word is the hash of its whole name', () => {
  const words = wordsOf('Kunde: Petra Müller\nder 4711')
  const { rows, ends } = featuresOf(words, lists)
  expect([ends.length, ends.at(-1)]).toEqual([words.length, rows.length])
  const at = words.findIndex(({ text }) => text === 'Müller')
  const named = [
    '', 'wmuller', 'WXxmuller', 'sXx', 'l;', 'L;Xx', 'e2er', 'e3ler', 'e4ller', 'b3mul', 'EXxuller', 'mull', 'mlle', '-1petra', '+1\n', '-2:', '+2der', '-1wpetra|Xx', '+1wXx|\n', '-21:|petra', '+12\n|der', '-1sXx|Xx', '+1sXx|n',
    '3sXx|Xx|n', '5s:|Xx|Xx|n|x', '-1lF;|;', '+1l;|', '-1LF;|Xx', '+1L|n', '-1etra', '+1e\n', 'p2zXx', 'hkunde|Xx',
  ]
  expect([...rows.subarray(ends[at - 1], ends[at])]).toEqual(named.map((name) => hashOf(name) & (ROWS - 1)))
})

test('a word of any length has room for its features', () => {
  const words = wordsOf(`${'a'.repeat(10_000)} ${'Straßenbahnhaltestelle '.repeat(500)}`)
  const { rows, ends } = featuresOf(words, lists)
  expect(rows).toHaveLength(ends.at(-1)!)
  expect(Math.max(...[...ends].map((end, i) => end - (ends[i - 1] ?? 0)))).toBeLessThanOrEqual(44)
})
