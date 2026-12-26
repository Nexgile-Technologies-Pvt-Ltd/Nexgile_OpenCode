/** Rules with a table of every kind of column and cell, out of a number. */
import { pick, randomFrom } from '../../files/__tests__/random.ts'
import type { DataSchema, ObjectData } from '../../schema/data.ts'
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
