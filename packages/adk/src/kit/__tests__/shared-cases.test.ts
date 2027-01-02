/**
 * The shared list of expressions (packages/agent-spec/src/expr/__tests__/cases.json), written with the methods of the kit: the functions
 * that reshape lists, days and texts. Each one has to be exactly the text of the list, and give what the list says. The kit for Python
 * does the same with the same list (sdks/python/tests/expression_cases.py).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { dataOfType, checkExpression, evaluate, type ExprType, type ExprValues } from '@nexgile/agent-spec/expr'
import { describing, expressionText, ExpressionError, fieldNames, fieldValues, root, workingDaysBetween } from '../expr.ts'

type Case = { id: string; text: string; gives?: unknown; fails?: string; refused?: string }
const shared = JSON.parse(readFileSync(resolve(import.meta.dir, '../../../../agent-spec/src/expr/__tests__/cases.json'), 'utf8')) as { types: { input: ExprType }; values: ExprValues; cases: Case[] }
const { types, values } = shared
const NEW = shared.cases.filter(({ id }) => /^(shape|calendar|exchange)-/.test(id))

// The values have no types here: the list is a file of JSON. ./list-types.ts has its own test.
const WRITTEN: Record<string, (input: any) => unknown> = {
  'shape-1': (i) => i.orderLines.mergedWith(i.priceList, 'part = number'),
  'shape-2': (i) => i.orderLines.mergedWith(i.priceList, 'part = number', 'left'),
  'shape-3': (i) => i.orderLines.mergedWith(i.priceList, 'part = number', 'both'),
  'shape-4': (i) => i.offers.mergedWith(i.offers, 'part', 'both'),
  'shape-5': (i) => i.offers.mergedWith(i.offers, 'part'),
  'shape-6': (i) => i.orderLines.mergedWith(i.noLines, 'part', 'both'),
  'shape-7': (i) => i.noLines.mergedWith(i.orderLines, 'part'),
  'shape-8': (i) => i.orderLines.mergedWith(i.orderLines, 'part, plant', 'both'),
  'shape-9': (i) => i.orderLines.mergedWith(i.priceList, 'part'),
  'shape-10': (i) => i.orderLines.mergedWith(i.priceList, 'part = number', 'right'),
  'shape-11': (i) => i.orderLines.mergedWith(i.offers, 'quantity'),
  'shape-12': (i) => i.orderLines.mergedWith(i.tags, 'part'),
  'shape-13': (i) => i.orderLines.groupedBy('plant'),
  'shape-14': (i) => i.orderLines.groupedBy('plant, part'),
  'shape-15': (i) => i.noLines.groupedBy('part'),
  'shape-16': (i) => i.offers.groupedBy('part'),
  'shape-17': (i) => i.orderLines.groupedBy('plant, plant'),
  'shape-18': (i) => i.orderLines.sumsBy('plant', 'weight'),
  'shape-19': (i) => i.orderLines.sumsBy('plant, part', 'weight, quantity'),
  'shape-20': (i) => i.priceList.sumsBy('currency', 'price'),
  'shape-21': (i) => i.priceList.sumsBy('number', 'price'),
  'shape-22': (i) => i.orderLines.sumsBy('plant', 'part'),
  'shape-23': (i) => i.noLines.sumsBy('part', 'weight'),
  'shape-24': (i) => i.tags.inChunks(2),
  'shape-25': (i) => i.nothing.inChunks(2),
  'shape-26': (i) => i.tags.inChunks(0),
  'shape-27': (i) => i.tags.inChunks(2).flattened(),
  'shape-28': (i) => i.groups.flattened('tags'),
  'shape-29': (i) => i.tags.flattened(),
  'shape-30': (i) => fieldNames(i.sums),
  'shape-31': (i) => fieldValues(i.sums),
  'shape-32': (i) => fieldValues(i.sums).sum(),
  'calendar-37': (i) => i.invoiceDate.plus(2, 'weeks'),
  'calendar-38': (i) => i.invoiceDate.plus(-1, 'days'),
  'calendar-42': (i) => i.twiceAt.plus(1, 'hours'),
  'calendar-43': (i) => i.twiceAt.plus(1, 'days'),
  'calendar-49': () => workingDaysBetween('2027-12-23', '2027-12-27'),
  'calendar-50': (i) => workingDaysBetween('2027-12-23', '2027-12-27', i.holidays),
  'calendar-51': () => workingDaysBetween('2027-12-27', '2027-12-23'),
  'calendar-52': () => workingDaysBetween('2027-12-25', '2027-12-26'),
  'calendar-53': (i) => workingDaysBetween(i.invoiceDate, i.tags),
  'calendar-56': (i) => i.twiceAt.monthEnd(),
  'calendar-57': (i) => i.invoiceDate.written('dd.MM.yyyy'),
  'calendar-58': (i) => i.twiceAt.written('dd.MM.yyyy HH:mm XXX'),
  'calendar-59': (i) => i.twiceAt.plus(1, 'hours').written('dd.MM.yyyy HH:mm XXX'),
  'calendar-60': (i) => i.twiceAt.written('EEEE, d. MMMM yyyy, H:mm', { zone: 'America/New_York', language: 'de' }),
  'calendar-67': (i) => i.twiceAt.written('HH:mm', { zone: 'Europe/Berlim' }),
  'calendar-70': (i) => i.germanTime.asMoment('dd.MM.yyyy HH:mm'),
  'calendar-71': (i) => i.germanTime.asMoment('dd.MM.yyyy HH:mm', { zone: 'UTC' }),
  'exchange-80': (i) => i.composed.hashed().is(i.decomposed.hashed()),
  'exchange-89': (i) => i.json.asJson(),
  'exchange-90': (i) => i.brokenJson.asJson(),
  'exchange-93': (i) => i.table.asRows('part = Part, price = Unit price: decimal, note = Note: text?', { separator: ';', language: 'de' }),
  'exchange-94': (i) => i.table.asRows('part = Part, price = Unit price: decimal', { separator: ';' }),
  'exchange-95': (i) => i.table.asRows('Part, Price', { separator: ';' }),
  'exchange-96': (i) => i.table.asRows('part = Part: money'),
  'exchange-97': (i) => i.table.asRows('Unit price: decimal', { separator: ';' }),
  'exchange-100': (i) => i.orderLines.asCsv('part = Part number, weight, quantity', { separator: ';', language: 'de' }),
  'exchange-101': (i) => i.priceList.asCsv('number, price, note'),
  'exchange-102': (i) => i.groups.asCsv('id, tags'),
  'exchange-103': (i) => i.noLines.asCsv('part'),
  'exchange-109': (i) => i.price.writtenIn('de'),
  'exchange-118': (i) => i.orderLines.mergedWith(i.priceList, 'part = number', 'both').length().above(2),
  'exchange-119': (i) => i.orderLines.asShortTable(),
  'exchange-120': (i) => i.groups.asShortTable(),
  'exchange-121': (i) => i.noLines.asShortTable(),
  'exchange-125': (i) => i.orderLines.asShortTable().asShortRows(),
  'exchange-137': (i) => i.amount.writtenAs('K-XXXX'),
  'exchange-138': (i) => i.amount.writtenAs('2027-0000'),
  'exchange-141': (i) => i.orderLines.sharing('100', 'share'),
  'exchange-142': (i) => i.orderLines.sharing(i.price, 'freight', { by: 'weight' }),
  'exchange-143': (i) => i.orderLines.sharing('7', 'pallets', { by: 'quantity', digits: 0 }),
  'exchange-144': (i) => i.orderLines.sharing('-0.05', 'credit'),
  'exchange-145': (i) => i.orderLines.sharing(i.yen, 'freight', { by: 'quantity' }),
  'exchange-146': (i) => i.orderLines.sharing(i.price, 'freight', { by: 'weight' }).sum('freight').is(i.price),
  'exchange-147': (i) => i.orderLines.sharing('0.005', 'share'),
  'exchange-148': (i) => i.orderLines.sharing('0.005', 'share', { digits: 3 }),
  'exchange-149': (i) => i.noLines.sharing('100', 'share'),
  'exchange-150': (i) => i.priceList.sharing('100', 'share', { by: 'price' }),
  'exchange-151': (i) => i.orderLines.sharing('100', 'weight'),
  'exchange-152': (i) => i.orderLines.sharing('100', 'share', { by: 'part' }),
  'exchange-153': (i) => i.tags.sharing('100', 'share'),
  'exchange-154': (i) => i.price.inParts(3),
  'exchange-160': (i) => i.yen.inParts(7),
  'exchange-161': (i) => i.quantity.inParts(2, 0),
  'exchange-162': (i) => i.total.inParts(7).sum().is(i.total),
}

const input = () => root('input', dataOfType(types.input, { type: 'string' })!, 'the input')
const textOf = (make: (input: any) => unknown): string => {
  const text = (value: unknown) => expressionText(value, 'the case')
  return text(describing(() => make(input()), text) as never)
}

describe('the shared list of expressions, written with the kit', () => {
  for (const { id, text, gives, fails, refused } of NEW) {
    const make = WRITTEN[id]
    if (make === undefined) continue
    test(`${id}: ${text}`, () => {
      expect(textOf(make)).toBe(text)
      const { expression, errors } = checkExpression(text, types)
      expect(errors[0]?.code).toBe(refused as never)
      if (refused !== undefined) return
      const outcome = evaluate(expression!, values)
      if (fails === undefined) expect(outcome).toMatchObject({ ok: true, value: gives })
      else expect(outcome).toMatchObject({ ok: false, problem: { code: fails } })
    })
  }

  // the kit has no methods for a value that is written out at the start, such as format_date(2027-01-03, …): it is no value of the case
  test('what is not here begins with a fixed value', () => {
    const known = new Set([...Object.keys(WRITTEN), 'shape-33'])
    const missing = NEW.filter(({ id }) => !known.has(id)).map(({ text }) => text)
    for (const text of missing) expect(text).toMatch(/^(sum\()?[a-z0-9_]+\((-?\d|"|date_add\(2|hash\()/)
    expect([...known].filter((id) => !NEW.some((one) => one.id === id))).toEqual([])
  })

  test('shape-33: what is no object has no names of fields, and the kit says so where it is written', () => {
    expect(NEW.find(({ id }) => id === 'shape-33')).toMatchObject({ text: 'keys(${input.tags})', refused: 'wrong_type' })
    expect(() => textOf((i) => fieldNames(i.tags))).toThrow(ExpressionError)
    expect(() => textOf((i) => fieldNames(i.tags))).toThrow('fieldNames() takes an object of the case, such as input.customer.')
  })
})
