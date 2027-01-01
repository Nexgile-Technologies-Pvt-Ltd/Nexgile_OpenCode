/** The model was trained with the hashes of whole names of features. Here they are hashed piece by piece, and it has to come out the same. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { featuresOf, KnownSums, ROWS } from '../features.ts'
import { hashOf, KnownWords } from '../known-words.ts'
import { MEANINGS, readWeights } from '../model.ts'
import { wordsOf } from '../words.ts'
import { peopleTexts } from '../../__tests__/people-texts.ts'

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
  // the order says nothing: they are added up
  const sorted = (rows: Iterable<number>) => [...rows].sort((a, b) => a - b)
  expect(sorted(rows.subarray(ends[at - 1], ends[at]))).toEqual(sorted(named.map((name) => hashOf(name) & (ROWS - 1))))
})

test('a word of any length has room for its features', () => {
  const words = wordsOf(`${'a'.repeat(10_000)} ${'Straßenbahnhaltestelle '.repeat(500)}`)
  const { rows, ends } = featuresOf(words, lists)
  expect(rows).toHaveLength(ends.at(-1)!)
  expect(Math.max(...[...ends].map((end, i) => end - (ends[i - 1] ?? 0)))).toBeLessThanOrEqual(44)
})

test('the sums that are kept for each word are those of its rows, in every text and after they began again', () => {
  const weights = readWeights(readFileSync(new URL('../model.bin', import.meta.url)))
  const count = MEANINGS.count
  const known = new KnownSums(weights.rows as Int8Array, count, weights.lists)
  const slow = (words: ReturnType<typeof wordsOf>): Float64Array => {
    const { rows, ends } = featuresOf(words, weights.lists)
    const out = new Float64Array(words.length * count)
    for (let i = 0, at = 0; i < words.length; i++) for (; at < ends[i]!; at++) for (let label = 0; label < count; label++) out[i * count + label]! += weights.rows[rows[at]! * count + label]!
    return out
  }
  const texts = ['', 'Petra', '\n', '\n\n', 'a b', ...peopleTexts().slice(0, 120).map(({ text }) => text)]
  // more different words than it keeps
  const many = (from: number) => Array.from({ length: 30_000 }, (_, i) => `w${(from + i).toString(36).replace(/\d/g, (digit) => 'qrstuvwxyz'[Number(digit)]!)}`).join(' ')
  for (const text of [...texts, many(0), many(40_000), many(80_000), ...texts.slice(0, 20)]) {
    const words = wordsOf(text)
    expect(Buffer.compare(Buffer.from(known.of(words).buffer), Buffer.from(slow(words).buffer))).toBe(0)
  }
})
