/** Rules with a table of every kind of column and cell, out of a number. */
import { pick, randomFrom } from '../../files/__tests__/random.ts'
import type { DataSchema, ObjectData } from '../../schema/data.ts'
import type { Fits } from '../../schema/fits.ts'
import { type Cell, type Row, type Rule, RuleSchema } from '../../schema/rules.ts'

export const ruleOf = (fields: Partial<Rule>): Rule => RuleSchema.parse({ id: 'made-up', title: 'Made up', state: 'draft', source: { kind: 'person', ref: 'x' }, owner: 'role:owner', valid: { from: '2027-01-01', until: null }, ...fields })

const YES: DataSchema = { type: 'boolean' }
const INPUTS: Record<string, DataSchema> = {
  country: { type: 'string', title: 'Land <des> "Kunden" & Co' }, level: { type: 'string', enum: ['good', 'not', 'a, b', '"q"', 'any', '-'] }, amount: { type: 'string', format: 'decimal', currency: 'EUR', minimum: '0.01' }, total: { type: 'string', format: 'decimal', currency_field: 'money' },
  money: { type: 'string', enum: ['EUR', 'USD'] }, count: { type: 'integer', minimum: 0, maximum: 100 }, day: { type: 'string', format: 'date' }, at: { type: 'string', format: 'date-time' }, isNew: YES, tags: { type: 'array', items: { type: 'string' } },
}
const OUTPUTS: Record<string, DataSchema> = { allowed: { type: 'boolean', title: 'Erlaubt?' }, reason: { type: 'string' }, rate: { type: 'string', format: 'decimal', nullable: true }, days: { type: 'integer' }, to: { type: 'array', items: { type: 'string' } } }
const TEXTS = ['DE', 'a "b" \\ c', 'x < y & z', 'zwei\nZeilen', ' blank ', 'any', '-', '🙂 مرحبا', "it's", '1.234', 'not(a)', ']]>', '']

export function madeUp(seed: number): Rule {
  const random = randomFrom(seed)
  const some = <Value>(all: Record<string, Value>) => Object.fromEntries(Object.entries(all).filter(([name]) => name === 'money' || name === 'total' || name === 'allowed' || random(3) > 0))
  const [inputs, outputs] = [some(INPUTS), some(OUTPUTS)]
  const value = (name: string): string | number | boolean => {
    switch (name) {
      case 'country': case 'reason': return pick(random, TEXTS.filter((one) => (name === 'reason' ? one.trim() === one : true) && one !== ''))
      case 'level': return pick(random, ['good', 'not', 'a, b', '"q"', 'any', '-'])
      case 'money': return pick(random, ['EUR', 'USD'])
      case 'amount': case 'rate': return pick(random, ['1', '1.2345', '1000.50', '0.01', '5000'])
      case 'count': case 'days': return random(100)
      case 'day': return pick(random, ['2027-01-01', '2028-02-29'])
      case 'at': return pick(random, ['2027-01-01T00:00:00Z', '2027-06-01T12:30:00.5Z'])
      default: return random(2) === 0
    }
  }
  const cell = (name: string): Cell | undefined => {
    if (random(4) === 0 || name === 'total') return undefined
    if (name === 'tags') return { expr: "contains(${input.tags}, 'vip')" }
    const isLine = ['amount', 'count', 'day', 'at'].includes(name)
    const ref = `\${input.${name}}`
    const several = () => [...new Set([value(name), value(name), value(name)])]
    switch (random(isLine ? 6 : 4)) {
      case 0: { const all = several(); return all.length === 1 ? all[0]! : (all as Cell) }
      case 1: return name === 'country' || name === 'isNew' ? { expr: `${ref} != ${name === 'isNew' ? 'true' : "'DE'"}` } : value(name)
      case 2: return name === 'country' ? { expr: `not one_of(${ref}, 'DE', 'it\\'s')` } : value(name)
      case 4: return { [pick(random, ['more', 'at_least'])]: value(name) } as Cell
      case 5: { const [low, high] = [value(name), value(name)].sort((one, other) => (typeof one === 'number' ? one - Number(other) : Number(one) - Number(other) || (one < other ? -1 : 1))); return { [pick(random, ['more', 'at_least'])]: low, [pick(random, ['less', 'at_most'])]: high } as Cell }
      default: return value(name)
    }
  }
  const result = (name: string) => (name === 'to' ? pick(random, [['a'], ['a, b', 'c'], []]) : name === 'rate' && random(3) === 0 ? null : name === 'reason' && random(4) === 0 ? 'For ${input.money}' : value(name))
  const then = () => Object.fromEntries(Object.keys(outputs).flatMap((name) => (name === 'days' && random(3) === 0 ? [] : [[name, result(name)]])))
  const sides = (properties: Record<string, DataSchema>): ObjectData => ({ type: 'object', properties, required: Object.keys(properties) }) as ObjectData
  const made: Row[] = Array.from({ length: 1 + random(6) }, (_, index) => ({
    id: pick(random, [`row-${index + 1}`, `9th-${index}`]), when: Object.fromEntries(Object.keys(inputs).flatMap((name) => { const one = cell(name); return one === undefined ? [] : [[name, one]] })), then: then(),
    ...(random(3) === 0 && { note: 'Because of <§ 4>\nand & "more"' }),
  }))
  return ruleOf({ title: pick(random, ['Rabatt', 'Größe "XL" & <mehr>']), ...(random(2) === 0 && { description: 'Two\nlines.' }), input: sides(inputs), output: { ...sides(outputs), required: Object.keys(outputs).filter((name) => name !== 'days') }, table: { ...(random(2) === 0 && { fits: 'first' as const }), rows: made, ...(random(2) === 0 && { otherwise: then() }) } })
}

/** What the rows of a made-up table give in each way that several of them can fit. */
const LEVELS = ['low', 'high', 'a, "b"', 'none']
const WAYS: readonly Fits[] = ['any', 'priority', 'list', 'list_by_row', 'list_by_priority', 'sum', 'count', 'smallest', 'largest']

/** The conditions of `madeUp`, and results that go with a way in which several rows fit. */
export function madeUpTogether(seed: number): Rule {
  const { id: _id, state: _state, source: _source, owner: _owner, valid: _valid, table, output, ...rule } = madeUp(seed)
  const random = randomFrom(seed + 7_000)
  const fits = WAYS[seed % WAYS.length]!
  const { otherwise, rows } = table!
  const sides = (properties: Record<string, DataSchema>, required = Object.keys(properties)): ObjectData => ({ type: 'object', properties, ...(required.length > 0 && { required }) }) as ObjectData
  const give = (output: ObjectData, then: () => Record<string, unknown>, more: object = {}) => ruleOf({ ...rule, output, table: { fits, ...more, rows: rows.map((row) => ({ ...row, then: then() })), ...(otherwise && fits !== 'count' && { otherwise: then() }) } as Rule['table'] })
  if (fits === 'any') return ruleOf({ ...rule, output, table: { ...table!, fits } })
  if (fits === 'count') return give(sides({ signs: { type: 'integer', minimum: 0, ...(random(2) === 0 && { title: 'Zeichen & "Spuren"' }) } }, random(3) === 0 ? [] : ['signs']), () => ({}))
  if (fits === 'sum' || fits === 'smallest' || fits === 'largest') {
    const kind = random(fits === 'sum' ? 4 : 5)
    if (kind === 0) return give(sides({ points: { type: 'integer', title: 'Punkte' } }), () => ({ points: random(50) - 10 }))
    if (kind === 4) return give(sides({ until: { type: 'string', format: 'date' } }), () => ({ until: pick(random, ['2027-01-01', '2028-02-29']) }))
    const amount = pick(random, ['1', '1.2345', '-3', '0.01'])
    if (kind === 1) return give(sides({ rate: { type: 'string', format: 'decimal' } }), () => ({ rate: pick(random, [amount, '5']) }))
    // one currency stands beside the number in the file, and several are a column of their own
    const money = (): string => (kind === 2 ? 'EUR' : pick(random, ['EUR', 'USD']))
    return give(sides({ credit: { type: 'string', format: 'decimal', currency_field: 'currency' }, currency: { type: 'string', enum: ['EUR', 'USD'], ...(random(2) === 0 && { title: 'Währung' }) } }), () => ({ credit: pick(random, [amount, '20.50']), currency: money() }))
  }
  const level: DataSchema = random(2) === 0 ? { type: 'string', enum: LEVELS } : { type: 'string' }
  const byPriority = fits === 'priority' || fits === 'list_by_priority'
  const levels = ['none', 'high', 'low', 'a, "b"'].slice(0, level.enum ? 2 + random(3) : 4)
  const fields: Record<string, DataSchema> = { level: { ...level, title: 'Stufe' }, days: { type: 'integer' }, ...output.properties }
  const item = sides(fields, ['level', 'days'])
  const then = () => ({ level: pick(random, levels), days: 1 + random(3) })
  const order = byPriority ? { order: { level: levels, ...(random(2) === 0 && { days: [3, 1, 2] }) } } : {}
  if (fits === 'priority') return give(item, then, order)
  const isRequired = random(3) > 0
  if (random(2) === 0) return give(sides({ found: { type: 'array', items: item, ...(random(2) === 0 && { title: 'Gefunden <alle>' }) } }, isRequired ? ['found'] : []), then, order)
  return give(sides({ found: { type: 'array', items: level, description: 'Alle', title: 'Gefunden' } }, isRequired ? ['found'] : []), () => ({ found: pick(random, levels) }), byPriority ? { order: { found: levels } } : {})
}
