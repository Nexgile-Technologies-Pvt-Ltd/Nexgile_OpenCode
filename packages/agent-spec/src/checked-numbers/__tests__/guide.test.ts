/** The guide `docs/agents/checked-numbers.md`: what it shows is right, and what it says holds. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { codes } from '../../check/__tests__/helpers.ts'
import { write } from '../../check/examples/index.ts'
import { checkData, DataSchemaSchema, TEXT_FORMATS } from '../../schema/index.ts'
import { CHECKED_NUMBERS, hiddenNumberProblem, IBAN_LENGTHS, isRightNumber, NUMBER_EXAMPLES, plainNumber } from '../index.ts'

const page = readFileSync(join(import.meta.dir, '../../../../../docs/agents/checked-numbers.md'), 'utf8').replaceAll('\r\n', '\n')
const blocks = [...page.matchAll(/```yaml\n# (.*)\n([\s\S]*?)```/g)].map(([, what, text]) => ({ what: what!, text: text! }))
const block = (what: string): string => blocks.find((one) => one.what === what)!.text

test('the shape takes the numbers of the page, in each way in which it writes them', () => {
  const shape = DataSchemaSchema.parse(parse(block('a shape')))
  expect(checkData(shape, { account: NUMBER_EXAMPLES.iban, bank: NUMBER_EXAMPLES.bic })).toEqual([])
  const written = /^\*\*How somebody writes it.*$/m.exec(page)![0]
  const ways = [...written.matchAll(/`([^`]+)`/g)].map(([, text]) => plainNumber('iban', text!))
  expect(ways.length).toBe(4)
  expect(new Set(ways)).toEqual(new Set([NUMBER_EXAMPLES.iban]))
})

test('the workflow is a good one in a package that is there', () => {
  const before = codes('credit')
  expect(codes('credit', write('workflows/new-account.yaml', block('workflows/new-account.yaml')))).toEqual(before)
  expect(blocks).toHaveLength(2)
})

test('the table names every word, and what it says about them holds', () => {
  const words = [...page.matchAll(/^\| `([a-z-]+)` \|/gm)].map(([, word]) => word!).slice(1)
  expect(words).toEqual([...CHECKED_NUMBERS])
  for (const word of words) expect(TEXT_FORMATS as readonly string[]).toContain(word)
  expect(page).toContain(`in the ${Object.keys(IBAN_LENGTHS).length} countries`)
  expect(page).toContain(hiddenNumberProblem('iban'))
})

test('one wrong digit is always found, and in an IBAN two that changed places too', () => {
  const swapped = { iban: 0, 'routing-number': 0, gtin: 0 }
  for (const kind of ['iban', 'routing-number', 'gtin'] as const) {
    const right = NUMBER_EXAMPLES[kind]
    for (let at = 0; at < right.length; at++) {
      if (!/\d/.test(right[at]!)) continue
      for (const digit of '0123456789') if (digit !== right[at]) expect([right, at, digit, isRightNumber(kind, right.slice(0, at) + digit + right.slice(at + 1))]).toEqual([right, at, digit, false])
      const next = right[at + 1]
      if (next !== undefined && next !== right[at] && isRightNumber(kind, right.slice(0, at) + next + right[at] + right.slice(at + 2))) swapped[kind]++
    }
  }
  expect(swapped.iban).toBe(0)
})
