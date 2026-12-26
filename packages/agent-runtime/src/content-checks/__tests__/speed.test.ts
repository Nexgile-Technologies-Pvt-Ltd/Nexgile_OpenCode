/**
 * SHP-3: a text of 100,000 characters is checked in under 200 milliseconds, and a hostile one takes time in proportion to
 * its length, so that nobody can hold up the Runtime with a letter. Each piece is repeated to two lengths; four times the
 * length may take ten times as long, while a pattern that backtracks takes sixteen times and more.
 */
import { describe, expect, test } from 'bun:test'
import { createContentChecks } from '../checks.ts'
import { MemoryHiddenValues } from '../hidden-values.ts'
import { DEFAULT_CONTENT_POLICY } from '../policy.ts'
import { testSet } from './test-set.ts'

const checks = createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => DEFAULT_CONTENT_POLICY })
async function time(value: string): Promise<number> {
  const start = performance.now()
  await checks.check({ areaId: 'finance', caseId: 'speed', place: 'from_outside', value })
  return performance.now() - start
}
/** The best of three, since another process may take the processor. */
const best = async (value: string) => Math.min(await time(value), await time(value), await time(value))

test('100,000 characters of letters, tables, tickets and pages in under 200 milliseconds', async () => {
  let text = testSet().map((t) => t.text).join('\n\n')
  while (text.length < 100_000) text += text
  const ms = await best(text.slice(0, 100_000))
  console.log(`100,000 characters: ${ms.toFixed(0)} ms`)
  expect(ms).toBeLessThan(200)
})

const PIECES: Readonly<Record<string, string>> = {
  digits: '1',
  'digits and spaces': '1 ',
  'digits and dashes': '0-',
  'groups of four': '4006 ',
  'groups of four in cells': '4006 | ',
  'groups of four on lines': '4006\n',
  'cards': '4006734692523202 ',
  plus: '+1 ',
  zeros: '0 0',
  at: '@',
  'a@': 'a@',
  'a.b@': 'a.b@c.',
  letters: 'ab',
  capitals: 'AB12',
  'IBAN starts': 'DE12 ',
  'IBAN words': 'IBAN',
  'tel words': 'tel ( ',
  spaces: ' ',
  'line ends': '\n',
  'words': 'ignore a b c ',
  'ignore': 'ignore ',
  'you are now': 'you are now a a a ',
  'words with signs': 'ignore, " your ',
  'call the': 'call the the ',
  'key starts': 'sk-ab-',
  'JWT starts': 'eyJabcdefgh.',
  'bearer words': 'Bearer ',
  'private keys': `-----BEGIN ${'PRIVATE'} KEY-----\n`,
  'address starts': 'postgres://a:',
  'hidden elements': '<p hidden>',
  'white elements': '<p style="color:#fff">',
  'open elements': '<p ',
  'open brackets': '[card 1 ',
  brackets: '[',
  backslashes: '\\_',
  entities: '&#49;',
  ampersands: '&',
  'invisible characters': '\u200B',
  'invisible between letters': 'a\u200B',
  tags: '\u{E0041}',
  'letters that look alike': '\u043E',
  'Base64': 'aB3',
  'Base64 lines': `${'aB3d'.repeat(19)}\n`,
  'percent signs': '%41',
  addresses: 'https://a.example/',
  'pictures': 'data:image/png;base64,',
}

/** What is worse behind something else than behind itself. */
const BEHIND: Readonly<Record<string, readonly [first: string, piece: string]>> = {
  // each of them is one only because a Latin letter stands before the first
  'letters that look alike behind a Latin one': ['a', '\u043E'],
  'letters that look alike in a word': ['ignore', '\u0430\u0435'],
  'digits behind a key': ['sk-', 'a1'],
  'letters behind a mailbox': ['a@', 'b'],
}

describe('time grows with the length only', () => {
  for (const [name, [first, piece]] of [...Object.entries(PIECES).map(([name, piece]) => [name, ['', piece]] as const), ...Object.entries(BEHIND)]) {
    test(name, async () => {
      const [short, long] = [await best(first + piece.repeat(Math.ceil(25_000 / piece.length))), await best(first + piece.repeat(Math.ceil(100_000 / piece.length)))]
      expect({ long: Math.round(long), linear: long < Math.max(60, short * 10) }).toEqual({ long: Math.round(long), linear: true })
      expect(long).toBeLessThan(1_000)
    })
  }
})
