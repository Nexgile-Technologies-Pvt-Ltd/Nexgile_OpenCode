/** The search language of the fake Confluences: a test that writes a question has to hear what Confluence would say to it. */
import { describe, expect, test } from 'bun:test'
import { type Findable, questionOf } from './fakes/fake-confluence-cql.ts'

const NOW = Date.parse('2027-03-31T09:00:00Z')
const HOUR = 3_600_000
const page = (more: Partial<Findable>): Findable => ({ type: 'page', id: '1', space: 'OPS', labels: [], title: '', text: more.title ?? '', parent: null, above: [], container: null, creator: ['mia'], contributors: ['mia'], created: NOW - 10 * HOUR, lastmodified: NOW - 10 * HOUR, ...more })
const ALL = [
  page({ id: '1', title: 'How we close the month', labels: ['finance'] }),
  page({ id: '2', title: 'Laser printers', space: 'SALES', parent: '1', above: ['1'], text: 'Laser printers from 1,200 €', creator: ['eddie'], contributors: ['eddie', 'adam'], created: NOW - 2 * HOUR, lastmodified: NOW - HOUR }),
  page({ id: '3', title: 'It is "over"', space: 'SALES', labels: ['finance', 'old'], parent: '2', above: ['1', '2'], created: NOW - 400 * HOUR, lastmodified: NOW - 300 * HOUR }),
  page({ id: '4', type: 'comment', text: 'Really?', container: '2' }),
]
const found = (cql: string) => {
  const question = questionOf(cql, { now: NOW, me: 'mia' })
  return typeof question === 'string' ? question : ALL.filter((one) => question.fits(one)).map(({ id }) => id).join('')
}

describe('a question', () => {
  test.each([
    ['', '1234'],
    ['type = page', '123'],
    ['type = page AND space = "sales"', '23'],
    ['space = OPS OR space = SALES AND label = old', '134'],
    ['(space = OPS OR space = SALES) AND label = old', '3'],
    ['NOT space = OPS', '23'],
    ['type = page and not (label = old or label = finance)', '2'],
    ['label in (old, "nothing")', '3'],
    ['type = page AND label not in (old)', '12'],
    ['label != finance and type = page', '2'],
    ['ancestor = 1', '23'],
    ['parent = 1', '2'],
    ['container = 2', '4'],
    ['title ~ "printers laser"', '2'],
    ['title ~ "prin*"', '2'],
    ['title ~ "prin"', ''],
    ['text ~ "1,200"', '2'],
    ['title !~ "laser" and type = page', '13'],
    [String.raw`title = "It is \"over\""`, '3'],
    [`title = 'It is "over"'`, '3'],
    ['creator = currentUser() and type = page', '13'],
    ['contributor = adam', '2'],
    ['lastmodified > now("-2h")', '2'],
    ['lastmodified >= now(-2h) and created < now()', '2'],
    ['created >= "2027-03-31 07:00"', '2'],
    ['created < "2027/03/20"', '3'],
    ['created > now("-2w") and type = page', '12'],
  ])('%s', (cql, ids) => expect(found(cql)).toBe(ids))

  test('has an order of its own', () => {
    const order = (cql: string) => (questionOf(cql, { now: NOW, me: 'mia' }) as { order: unknown }).order
    expect([order('type = page'), order('type = page ORDER BY created desc, title'), order('order by lastModified asc')]).toEqual([[], [{ field: 'created', isDown: true }, { field: 'title', isDown: false }], [{ field: 'lastmodified', isDown: false }]])
  })
})

test.each([
  ['colour = red', 'No field exists with name: colour'],
  ['space ~ OPS', "The operator '~' is not supported for the field 'space'"],
  ['text = "x"', "The operator '=' is not supported for the field 'text'"],
  ['created ~ "2027-03-31"', "The operator '~' is not supported"],
  ['title ~ "x', 'Could not parse cql'],
  ['title ~ x"', 'Could not parse cql'],
  ['(space = OPS', 'Could not parse cql'],
  ['space = OPS)', 'Could not parse cql'],
  ['space = OPS space = SALES', 'Could not parse cql'],
  ['space in OPS', 'Could not parse cql'],
  ['space =', 'Could not parse cql'],
  ['"space" = OPS', 'Could not parse cql'],
  ['created > "yesterday"', 'Could not parse cql'],
  ['created > now("-2x")', 'Could not parse cql'],
  ['creator = somebody()', 'Could not parse cql'],
  ['type = page ORDER created', 'Could not parse cql'],
  ['type = page ORDER BY colour', 'Could not parse cql'],
])('%s is refused', (cql, words) => expect(found(cql)).toContain(words))
