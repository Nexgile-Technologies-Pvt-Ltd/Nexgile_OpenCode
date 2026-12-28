/** Whether the places of a template fit its data. Everything that this check lets through can be written. */
import { describe, expect, test } from 'bun:test'
import { wordFile } from '../blank.ts'
import { textOfValue } from '../data.ts'
import { checkPlaces, readTemplate, unusedNames } from '../index.ts'
import type { ExprType } from '../../expr/index.ts'
import type { Json } from '../../schema/values.ts'
import { LANGUAGE_NAMES } from '../../expr/languages.ts'
import { date, decimal, fields, list, money, partsOf, text, time, whole, WRITING, yes } from './office.ts'

const placesIn = (words: string) => readTemplate('docx', wordFile(words.split('\n').map((line) => `<w:p><w:r><w:t>${line}</w:t></w:r></w:p>`).join('')).bytes()).places
const TYPE = fields({ number: text, 'due?': date, 'owner?': fields({ name: text, 'phone?': text }), lines: list(fields({ part: text, 'due?': text, number: text })), tags: list(text), 'extra?': list(text), isLate: yes, letter: text, total: money, any: { kind: 'unknown' } })
const check = (words: string) => checkPlaces(placesIn(words), TYPE).map(({ code, message }) => `${code}: ${message}`)

describe('the check', () => {
  test.each([
    '{{number}} {{total}} {{isLate}} {{any}} {{any.of.it}}', '{{#lines}}{{part}} {{total}} {{@number}}{{/lines}}', '{{#tags}}{{.}}{{/tags}}', '{{#due}}until {{due}}{{/due}}', '{{#owner}}{{name}} {{owner.name}}{{/owner}}', '{{#owner.name}}{{owner.name}}{{/owner.name}}',
    '{{#owner}}{{#phone}}{{phone}}{{/phone}}{{/owner}}', '{{^extra}}none{{/extra}}{{#extra}}{{.}}{{/extra}}', '{{#lines}}{{#due}}{{due}}{{/due}}{{/lines}}', '{{#isLate}}{{number}}{{/isLate}}', '{{free letter}}', '{{#any}}{{any}} {{.}}{{/any}}', '{{#any}}{{part}} {{#lines}}{{part}} {{colour}}{{/lines}}{{/any}}', '{{#due}}{{#lines}}{{part}}{{/lines}} {{due}}{{/due}}',
  ])('takes %s', (words) => {
    expect(check(words)).toEqual([])
  })

  test.each([
    ['{{nummer}}', 'unknown_name: {{nummer}}: the step gives no "nummer". Do you mean "number"? There are "number", "due", "owner", "lines", "tags", "extra", "isLate", "letter", "total", "any".'],
    ['{{owner.mail}}', 'unknown_name: {{owner.mail}}: the step gives no "mail". There are "name", "phone".'],
    ['{{number.x}}', 'unknown_name: {{number.x}}: the step gives no "x". There is a text, without names in it.'],
    ['{{part}}', 'unknown_name: {{part}}: the step gives no "part". There are "number", "due", "owner", "lines", "tags", "extra", "isLate", "letter", "total", "any".'],
    ['{{lines}}', 'wrong_kind: {{lines}} is a list, and a place holds one value. Write {{#lines}} before what is there for each entry, and {{/lines}} behind it.'],
    ['{{#owner}}{{owner}}{{/owner}}', 'wrong_kind: {{owner}} holds several values: "name", "phone". Write one of them, such as {{owner.name}}.'],
    ['{{#lines}}{{.}}{{/lines}}', 'wrong_kind: {{.}} holds several values: "part", "due", "number". Write one of them, such as {{part}}.'],
    ['{{free total}}', 'wrong_kind: {{free total}} is a place for a text that somebody writes freely, and this is an amount of money. Leave out "free".'],
    ['{{@number}}', 'wrong_kind: {{@number}} is the number of an entry, and this place stands in no list.'],
    ['{{due}}', 'may_be_missing: {{due}} can be missing. Write {{#due}} before the words that belong to it, and {{/due}} behind them. Then all of them are left out together.'],
    ['{{owner.name}}', 'may_be_missing: {{owner.name}} can be missing. Write {{#owner}} before the words that belong to it, and {{/owner}} behind them. Then all of them are left out together.'],
    ['{{#owner}}{{phone}}{{/owner}}', 'may_be_missing: {{phone}} can be missing. Write {{#phone}} before the words that belong to it, and {{/phone}} behind them. Then all of them are left out together.'],
    // the one of the entry, and not the one outside that is there
    ['{{#due}}{{#lines}}{{due}}{{/lines}}{{/due}}', 'may_be_missing: {{due}} can be missing. Write {{#due}} before the words that belong to it, and {{/due}} behind them. Then all of them are left out together.'],
    ['{{^due}}{{due}}{{/due}}', 'may_be_missing: {{due}} can be missing. Write {{#due}} before the words that belong to it, and {{/due}} behind them. Then all of them are left out together.'],
  ])('of %s says %s', (words, message) => {
    expect(check(words)).toEqual([message])
  })

  test('knows which names of the data no place uses', () => {
    expect(unusedNames(placesIn('{{number}}{{#lines}}{{part}}{{total}}{{/lines}}{{^extra}}x{{/extra}}{{#owner}}{{name}}{{/owner}}'), TYPE)).toEqual(['due', 'tags', 'isLate', 'letter', 'any'])
    // the number of an entry is not the one outside
    expect(unusedNames(placesIn('{{#lines}}{{number}}{{/lines}}'), fields({ number: text, lines: list(fields({ number: text })) }))).toEqual(['number'])
  })
})

test('what the check lets through is written for any data of this type', () => {
  let seed = 11
  const next = (most: number) => (seed = (seed * 48_271) % 2_147_483_647) % most
  const names = ['a', 'b', 'c', 'd']
  const typeOf = (depth: number): ExprType => {
    const kinds = depth > 2 ? 5 : 8
    const kind = next(kinds)
    return kind < 5 ? [text, whole, yes, date, decimal][kind]! : kind === 5 ? list([text, whole][next(2)]!) : kind === 6 ? list(thingOf(depth + 1)) : thingOf(depth + 1)
  }
  const thingOf = (depth: number): ExprType => fields(Object.fromEntries(names.slice(0, 1 + next(4)).map((name) => [`${name}${next(3) === 0 ? '?' : ''}`, typeOf(depth)])))
  const valueOf = (type: ExprType): Json => {
    if (type.kind === 'list') return Array.from({ length: next(4) }, () => valueOf(type.of))
    if (type.kind === 'object') return Object.fromEntries(Object.entries(type.fields).filter(([, { optional }]) => !optional || next(2) === 0).map(([name, { type: one }]) => [name, valueOf(one)]))
    return type.kind === 'whole' ? next(100) : type.kind === 'boolean' ? next(2) === 0 : type.kind === 'date' ? '2027-01-31' : type.kind === 'decimal' ? '1.50' : ['x', '', '{{a}}', '<b>&'][next(4)]!
  }
  const wordsOf = (depth: number): string => Array.from({ length: 1 + next(3) }, () => {
    const name = names[next(4)]!
    const kind = next(depth > 3 ? 2 : 4)
    return kind === 0 ? `{{${name}}}` : kind === 1 ? 'word ' : `{{${kind === 2 ? '#' : '^'}${name}}}${next(2) ? '\n' : ''}${wordsOf(depth + 1)}{{/${name}}}`
  }).join('')
  const counts = { refused: 0, written: 0 }
  for (let round = 0; round < 3_000; round++) {
    const [type, words] = [thingOf(0), wordsOf(0)]
    const template = readTemplate('docx', wordFile(words.split('\n').map((line) => `<w:p><w:r><w:t>${line}</w:t></w:r></w:p>`).join('')).bytes())
    if (template.problems.length > 0) continue
    const found = checkPlaces(template.places, type)
    const written = template.fill(valueOf(type), type, WRITING)
    if (found.length > 0) counts.refused++
    else {
      counts.written++
      expect({ round, words, written: written.ok || written.message }).toEqual({ round, words, written: true })
    }
  }
  expect(counts.refused).toBeGreaterThan(300)
  expect(counts.written).toBeGreaterThan(300)
}, 60_000)

test('what no schema describes is known by what stands there', () => {
  const unknown: ExprType = { kind: 'unknown' }
  const words = '{{#lines}}{{part}}: {{count}} of {{weight}}{{#note}}, {{note}}{{/note}}{{#sizes}} {{.}}{{/sizes}}. {{/lines}}{{#owner}}{{owner.name}} {{#isHere}}is here{{/isHere}}{{/owner}} {{order}}'
  const lines: Json[] = [{ part: 'P-1', count: 2, weight: 1.5, sizes: [1, 2] }, { part: 'P-2', count: 3, weight: 4, note: 'broken', order: 'inside' }]
  const template = readTemplate('docx', wordFile(`<w:p><w:r><w:t>${words}</w:t></w:r></w:p>`).bytes())
  const said = (data: Json, type: ExprType) => {
    const written = template.fill(data, type, WRITING)
    return written.ok ? partsOf(written.bytes)['word/document.xml']!.replace(/<[^>]*>/g, '').trim() : written.message
  }
  const all: { [name: string]: Json } = { lines, owner: { name: 'Ada', isHere: true }, order: 'O-1' }
  const text1 = 'P-1: 2 of 1.5 1 2. P-2: 3 of 4, broken. Ada is here O-1'
  for (const type of [unknown, fields({ lines: unknown, owner: unknown, order: text }), fields({ lines: list(unknown), owner: fields({ name: unknown, isHere: unknown }), order: text })]) {
    expect(checkPlaces(template.places, type)).toEqual([])
    expect(said(all, type)).toBe(text1)
  }
  // an entry shows its own value in place of the one outside, and one that leaves it out has none
  expect(said({ ...all, lines: [null, lines[1]!] }, unknown)).toStartWith('There is no value for {{part}} in “')
  expect(said({ lines: [], order: 'O-1' }, unknown)).toBe('O-1')
  expect(said({ lines: [{ part: 'P-1', count: 1 }], order: 'O-1' }, unknown)).toStartWith('There is no value for {{weight}}')
  expect(said({ lines: null, owner: null, order: null }, unknown)).toStartWith('There is no value for {{order}}')
})

test('a value is written as each language writes it', () => {
  const said = LANGUAGE_NAMES.map((language) => `${language}: ${textOfValue('2026-03-09', date, { ...WRITING, language })} ${textOfValue('1234.50', money, { ...WRITING, language })} ${textOfValue(true, yes, { ...WRITING, language })} ${textOfValue(false, yes, { ...WRITING, language })}`)
  expect(said.map((one) => one.replaceAll('\u00a0', '~').replaceAll('\u202f', '~'))).toMatchSnapshot()
  expect([textOfValue('0471', text, { ...WRITING, language: 'de' }), textOfValue(12345, whole, { ...WRITING, language: 'de' }), textOfValue('2026-12-28T23:30:00Z', time, { ...WRITING, language: 'de' }), textOfValue('soon', date, WRITING), textOfValue('soon', time, WRITING)]).toEqual(['0471', '12345', '29.12.2026 00:30', 'soon', 'soon'])
})
