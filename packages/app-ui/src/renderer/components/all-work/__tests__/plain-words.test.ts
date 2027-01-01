/** LST (#2305): the list of all work shows what an agent wrote without the signs of its Markdown, and a command that somebody allows exactly as it is. */
import { expect, test } from 'bun:test'
import type { TFunction } from 'i18next'
import { askWords, plainWords } from '../work-words.ts'

test('the signs go, the words and the lines stay', () => {
  expect(plainWords('Done. The **README** says what the `shop` does.')).toBe('Done. The README says what the shop does.')
  expect(plainWords('## What changed\n\n- **`total.ts`** rounds *once*\n* see [the rule](https://example.test/a)\n1. then __merge__\n> quoted'))
    .toBe('What changed\n\n• total.ts rounds once\n• see the rule\n1. then merge\nquoted')
  expect(plainWords('| File | Lines |\n|---|:---:|\n| `a.ts` | 12 |')).toBe('File · Lines\na.ts · 12')
  expect(plainWords('Run this:\n```sh\nrm -rf **/dist # all\n```\nThen look.')).toBe('Run this:\nrm -rf **/dist # all\nThen look.')
})

test('what only looks like Markdown stays as it was written', () => {
  for (const text of ['2 * 3 * 4 = 24', 'a_long_name and __init__.py', 'src/**/*.ts', 'C# and F#', '#214 merged', 'array[0](x y)', '5 > 3', 'Ends with 100 %', '', 'ümläut 🚆 שלום'])
    expect(plainWords(text)).toBe(text)
  expect(plainWords('`**not bold**`')).toBe('**not bold**')
})

test('a long answer is read at once, also one that is made to be slow', () => {
  const began = performance.now()
  for (const text of ['*'.repeat(20_000), '['.repeat(20_000), '**a'.repeat(7_000), '|-'.repeat(10_000), '`'.repeat(20_000)]) plainWords(text)
  expect(performance.now() - began).toBeLessThan(1_000)
})

test('a question reads like words, and a command is not touched', () => {
  const t = ((key: string, values?: { text?: string }) => `${key}:${values?.text}`) as unknown as TFunction
  expect(askWords(t, { id: 'q', kind: 'question', text: 'Use **Stripe** or `PayPal`?', choices: [] })).toBe('Use Stripe or PayPal?')
  expect(askWords(t, { id: 'a', kind: 'approve', does: 'run', text: 'grep "**x**" *.md', reason: null })).toBe('allWork.ask.runThis:grep "**x**" *.md')
})
