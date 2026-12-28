/** A first template made of the data: every value has a place, the check has nothing to say about it, and it can be filled at once. */
import { describe, expect, test } from 'bun:test'
import type { ExprType } from '../../expr/index.ts'
import type { Json } from '../../schema/index.ts'
import { checkPlaces, freeNames, readTemplate, starterTemplate, TEMPLATE_KINDS, type TemplateKind, unusedNames, withTexts } from '../index.ts'

const text: ExprType = { kind: 'text' }
const data: ExprType = {
  kind: 'object',
  fields: {
    order_number: { type: text },
    answerBy: { type: { kind: 'date' } },
    supplier: { type: { kind: 'object', fields: { name: { type: text }, contact: { type: text, optional: true } } } },
    agreement: { type: { kind: 'object', fields: { number: { type: text }, until: { type: { kind: 'date' }, optional: true } } }, optional: true },
    lines: { type: { kind: 'list', of: { kind: 'object', fields: { part: { type: text }, missing: { type: { kind: 'whole' } }, note: { type: text, optional: true } } } } },
    tags: { type: { kind: 'list', of: text } },
    is_urgent: { type: { kind: 'boolean' } },
  },
}
const made = (kind: TemplateKind, more: Partial<Parameters<typeof starterTemplate>[0]> = {}) => {
  const written = starterTemplate({ kind, title: 'Letter to *the* supplier_1', data, ...more })
  if (!written.ok) throw new Error(written.message)
  return readTemplate(kind, written.bytes)
}
const values: Record<string, Json> = { order_number: 'B-4711', answerBy: '2026-12-31', supplier: { name: 'Example & Sons' }, lines: [{ part: 'P-20', missing: 9 }, { part: 'P-21', missing: 1, note: 'scratched' }], tags: ['new', 'large'], is_urgent: true }

describe.each([...TEMPLATE_KINDS])('%s', (kind) => {
  test('has a place for each value, and nothing in it is wrong', () => {
    const template = made(kind)
    expect(template.problems).toEqual([])
    expect(checkPlaces(template.places, data)).toEqual([])
    expect(unusedNames(template.places, data)).toEqual([])
  })

  test('can be filled at once, also when all that can be missing is not there and the lists are empty', () => {
    const template = made(kind)
    for (const some of [values, { ...values, agreement: { number: 'A-1', until: '2027-01-01' }, supplier: { name: 'Example', contact: 'Ms Example' } }, { ...values, lines: [], tags: [], is_urgent: false }]) {
      expect(template.fill(some, data, { language: 'en', timeZone: 'Europe/Berlin' })).toMatchObject({ ok: true })
    }
  })

  test('is the same file each time, and has a place in it for each text of a model', () => {
    expect(starterTemplate({ kind, title: 'A', data })).toEqual(starterTemplate({ kind, title: 'A', data }))
    if (kind === 'xlsx') return
    const { places, problems } = made(kind, { free: ['letter', 'reason'] })
    expect([problems, freeNames(places, data)]).toEqual([[], ['letter', 'reason']])
    expect(checkPlaces(places, withTexts(data, ['letter', 'reason']))).toEqual([])
  })

  test('without any data it has its title and no place', () => {
    const template = made(kind, { data: { kind: 'object', fields: {} } })
    expect([template.problems, template.places]).toEqual([[], []])
    expect(template.fill({}, { kind: 'object', fields: {} }, { timeZone: 'UTC' })).toMatchObject({ ok: true })
  })

  test('of very many fields it takes the first ones, and stays without a mistake', () => {
    const many: ExprType = { kind: 'object', fields: Object.fromEntries(Array.from({ length: 80 }, (_, n) => [`f${n}`, { type: n % 10 === 0 ? { kind: 'list', of: { kind: 'object', fields: Object.fromEntries(Array.from({ length: 40 }, (__, m) => [`c${m}`, { type: text }])) } } : text } as const])) }
    const template = made(kind, { data: many })
    expect([template.problems, checkPlaces(template.places, many)]).toEqual([[], []])
    expect(template.places.length).toBe(35)
  })
})
