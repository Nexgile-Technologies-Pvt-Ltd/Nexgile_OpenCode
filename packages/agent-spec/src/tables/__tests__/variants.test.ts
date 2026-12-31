import { describe, expect, test } from 'bun:test'
import type { Json } from '../../expr/index.ts'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import type { ObjectData } from '../../schema/data.ts'
import { type Rule, RuleSchema, type Table, type Variants } from '../../schema/rules.ts'
import { basisDecides, checkRule, checkTable, differenceFrom, evaluateRule, fieldsOfChoice, heldCells, inputFor, inputOf, type RuleResult, tableOf, variantFor } from '../index.ts'
import { allInOne, BASIS, COUNTRIES, INPUT, ruleWith, variantOf } from './countries.ts'

const run = { id: 'run-1', caseId: 'case-1', startedAt: '2027-03-27T23:30:00Z', timeZone: 'Europe/Berlin' }
const ready = (rule: Rule) => {
  const { checked, errors } = checkRule(rule)
  if (!checked) throw new Error(errors.map(({ message, path }) => `${path.join('.')}: ${message}`).join('\n'))
  return (input: Json): RuleResult => evaluateRule(checked, input, run)
}
const errorsOf = (rule: Rule) => checkRule(rule).errors.map(({ path, message }) => `${path.join('.')}: ${message}`)
/** The table with other variants, or with something else in one of them. */
const withVariant = (id: string, change: object, more: Partial<Variants> = {}) => {
  const rule = allInOne(more)
  return RuleSchema.parse({ ...rule, table: { ...rule.table, variants: { ...rule.table.variants, of: rule.table.variants.of.map((one) => (one.id === id ? { ...one, ...change } : one)) } } })
}

/** The same numbers in every run of the test. */
function made(seed: number): () => number {
  let state = seed
  return () => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0
    const mixed = Math.imul(state ^ (state >>> 12), 0x297a2d39)
    return ((mixed ^ (mixed >>> 15)) >>> 0) / 2 ** 32
  }
}

describe('one table for eleven countries', () => {
  test('5,000 made inputs are decided as by eleven tables, with the same row and the variant that decided', () => {
    const [codes, random] = [Object.keys(COUNTRIES), made(4711)]
    const single = new Map(codes.map((code) => [code, ready(ruleWith(COUNTRIES[code]!.table))]))
    const together = ready(allInOne())
    const borders = ['0.00', '0.01', '50.00', '50.01', '300.00', '300.01', '400.00', '400.01', '500.00', '500.01', '750.00', '750.01', '2000.00', '2000.01']
    let same = 0
    for (let nth = 0; nth < 5_000; nth++) {
      const code = codes[Math.floor(random() * codes.length)]!
      const amount = random() < 0.4 ? borders[Math.floor(random() * borders.length)]! : (random() * 3_000).toFixed(2)
      const input = { customer: { region: random() < 0.1 ? code.toLowerCase() : code }, amount, reason: ['broken', 'too late', 'changed mind'][Math.floor(random() * 3)]! }
      const [one, all] = [single.get(code)!(input), together(input)]
      if (!one.ok || !all.ok) throw new Error(`${JSON.stringify(input)}: ${one.ok ? '' : one.message} ${all.ok ? '' : all.message}`)
      expect(all).toEqual({ ...one, variant: COUNTRIES[code]!.title.toLowerCase() })
      same++
    }
    expect(same).toBe(5_000)
  })

  test('what a variant does not say comes from the basis, so a change of the basis reaches all, and the ones that have their own number keep it and are named', () => {
    const rule = allInOne()
    const now = ruleWith({ ...rule.table, rows: rule.table.rows.map((row) => (row.id === 'small' ? { ...row, when: { ...row.when, amount: { at_most: '400.00' } } } : row.id === 'medium' ? { ...row, when: { ...row.when, amount: { more: '400.00', at_most: '2000.00' } } } : row)) }) as typeof rule
    const decide = ready(now)
    const at = (region: string, amount: string) => { const said = decide({ customer: { region }, amount, reason: 'broken' }); return said.ok ? said.row : said.code }
    for (const region of ['DE', 'CH', 'FR', 'ES', 'NL', 'BE', 'LU', 'PL']) expect([region, at(region, '450.00')]).toEqual([region, 'medium'])
    expect([at('AT', '300.00'), at('AT', '300.01'), at('IT', '750.00'), at('IT', '750.01')]).toEqual(['small', 'medium', 'small', 'medium'])
    const held = now.table.variants.of.map((variant) => [variant.id, heldCells(now, variant).map(({ row, name }) => `${row}.${name}`)] as const).filter(([, cells]) => cells.length > 0)
    // Denmark has 400.00 of its own too: that is what the basis says now, so there is nothing to look at but its lower end
    expect(held).toEqual([['austria', ['small.amount', 'medium.amount']], ['italy', ['small.amount', 'medium.amount']], ['denmark', ['small.amount']]])
    expect(heldCells(now, now.table.variants.of[1]!)[0]).toEqual({ row: 'small', side: 'when', name: 'amount', own: { at_most: '300.00' }, basis: { at_most: '400.00' }, was: { at_most: '500.00' } })
    // before the change there is nothing to look at
    expect(rule.table.variants.of.flatMap((variant) => heldCells(rule, variant))).toEqual([])
  })

  test('a table and what it says else than the basis are the same thing: one makes the other', () => {
    const rule = allInOne()
    for (const code of Object.keys(COUNTRIES)) {
      const { table } = COUNTRIES[code]!
      expect(tableOf(rule, variantOf(code))).toEqual(table)
    }
    expect(variantOf('DE')).toEqual({ id: 'germany', title: 'Germany', values: ['DE'], state: 'approved' })
    expect(variantOf('AT').cells!.small).toEqual({ when: { amount: { at_most: '300.00' } }, basis: { when: { amount: { at_most: '500.00' } } } })
    expect(variantOf('CH')).toMatchObject({ without: ['late'], rows: [{ id: 'late-small' }, { id: 'late-other' }, { id: 'mind' }] })
    expect(variantOf('FR')).toMatchObject({ without: ['late'], otherwise: { then: { result: 'ask', role: 'head-of-france' }, basis: { then: { result: null, role: null } } } })
    expect(variantOf('LU').cells).toEqual({ medium: { then: { result: 'pay', role: null }, basis: { then: { result: 'ask', role: 'finance-head' } } } })
    expect(variantOf('DK').rows).toEqual([{ ...COUNTRIES.DK!.table.rows[0]!, before: 'small' }])
  })

  test('where the place of a row counts, a row that stands somewhere else is a row of its own', () => {
    const first: Table = { ...BASIS, fits: 'first' }
    const [small, medium, large, late] = BASIS.rows as [Table['rows'][0], Table['rows'][0], Table['rows'][0], Table['rows'][0]]
    const rule = ruleWith(first) as Rule & { table: Table }
    const moved = differenceFrom(rule, { fits: 'first', rows: [late, small, medium, large] })
    expect(moved).toEqual({ rows: [{ ...late, id: 'late-2', before: 'small' }], without: ['late'] })
    expect(tableOf(rule, moved).rows.map(({ id }) => id)).toEqual(['late-2', 'small', 'medium', 'large'])
    // where it does not count, nothing is different
    expect(differenceFrom(ruleWith(BASIS) as Rule & { table: Table }, { rows: [late, small, medium, large] })).toEqual({})
  })
})

describe('which variant holds', () => {
  const decide = ready(allInOne())
  const by = (customer: Json, more: object = {}) => { const said = decide({ ...(customer !== undefined && { customer }), amount: '350.00', reason: 'broken', ...more } as Json); return [said.variant, said.ok ? said.row : said.code] }

  test('large and small letters and spaces around the value are the same', () => {
    for (const region of ['AT', 'at', 'At', ' AT ']) expect(by({ region })).toEqual(['austria', 'medium'])
    expect(by({ region: 'A T' })).toEqual([null, 'small'])
  })

  test('another value, a missing one and none at all: the basis decides, and the answer says that it was the basis', () => {
    expect(by({ region: 'US' })).toEqual([null, 'small'])
    expect(by({})).toEqual([null, 'small'])
    expect(by(undefined as unknown as Json)).toEqual([null, 'small'])
    expect(by({ region: '' })).toEqual([null, 'small'])
  })

  test('null is no value either', () => {
    const rule = allInOne()
    const nullable = RuleSchema.parse({ ...rule, input: { ...rule.input, properties: { ...rule.input.properties, customer: { type: 'object', nullable: true, properties: { region: { type: 'string', nullable: true } } } } } })
    const said = ready(nullable)
    for (const customer of [null, { region: null }]) expect(said({ customer, amount: '350.00', reason: 'broken' })).toMatchObject({ ok: true, variant: null, row: 'small' })
  })

  test('a table that refuses decides nothing without a variant, and does not say the value', () => {
    const strict = ready(allInOne({ when_none: 'refuse' }))
    for (const customer of [{ region: 'secret-4711' }, {}, { region: '' }] as Json[]) {
      const said = strict({ customer, amount: '350.00', reason: 'broken' })
      expect(said).toMatchObject({ ok: false, code: 'no_variant' })
      expect(said.ok ? '' : said.message).toContain('"customer.region"')
      expect(JSON.stringify(said)).not.toContain('4711')
    }
    expect(strict({ customer: { region: 'AT' }, amount: '350.00', reason: 'broken' })).toMatchObject({ ok: true, variant: 'austria' })
  })

  test('by a whole number, and by yes and no', () => {
    const table = (name: string, values: [Json, Json]): Rule => {
      const rule = ruleWith(BASIS)
      const variants = { by: name, of: values.map((value, index) => ({ id: `v-${index}`, title: `V ${index}`, values: [value], cells: { small: { then: { result: index === 0 ? 'ask' : 'refuse' } } }, state: 'approved' })) }
      return RuleSchema.parse({ ...rule, input: { ...rule.input, properties: { ...rule.input.properties, level: { type: 'integer', nullable: true }, isVip: { type: 'boolean' } } }, table: { ...BASIS, variants } })
    }
    const small = { amount: '1.00', reason: 'broken' }
    const level = ready(table('level', [1, 2]))
    expect([level({ ...small, level: 1 }), level({ ...small, level: 2 }), level({ ...small, level: 3 }), level({ ...small, level: null })].map((said) => said.ok && [said.variant, said.output.result])).toEqual([['v-0', 'ask'], ['v-1', 'refuse'], [null, 'pay'], [null, 'pay']])
    const vip = ready(table('isVip', [true, false]))
    expect([vip({ ...small, isVip: true }), vip({ ...small, isVip: false }), vip(small)].map((said) => said.ok && said.variant)).toEqual(['v-0', 'v-1', null])
    // a text is never a number
    expect(errorsOf(table('level', ['1', 2]))).toEqual(['table.variants.of.0.values.0: "level" can never be this value, so the variant "V 0" would never hold for it. Here has to be a whole number, not a text.'])
  })

  test('a test and a try name the variant, and the case gets a value of it', () => {
    const rule = allInOne()
    const { variants } = rule.table
    const austria = variants.of[1]!
    expect(inputFor(rule, variants, austria, { amount: '1.00' })).toEqual({ amount: '1.00', customer: { region: 'AT' } })
    expect(inputFor(rule, variants, austria, { customer: { plan: 'gold', region: 'DE' } })).toEqual({ customer: { plan: 'gold', region: 'AT' } })
    // what means the variant already stays as it is, and so does a case for which none holds
    expect(inputFor(rule, variants, austria, { customer: { region: 'at' } })).toEqual({ customer: { region: 'at' } })
    expect(inputFor(rule, variants, null, { customer: { region: 'US' } })).toEqual({ customer: { region: 'US' } })
    expect(variantFor(variants, { customer: { region: 'at' } })).toBe(austria)
    // the basis gets a value that no variant has, when there is one
    const other = inputFor(rule, variants, null, { customer: { region: 'AT', plan: 'gold' } })
    expect(other).toMatchObject({ customer: { plan: 'gold' } })
    expect(variantFor(variants, other)).toBeNull()
    const input = (region: object) => ({ input: { ...rule.input, properties: { ...rule.input.properties, customer: { type: 'object', properties: { region } } } } }) as never
    expect(inputFor(input({ type: 'string', enum: ['AT', 'DE', 'US'] }), variants, null, { customer: { region: 'AT' } })).toEqual({ customer: { region: 'US' } })
    // without a value no variant fits, so nothing has to be changed
    expect(inputFor(input({ type: 'string', enum: ['AT', 'DE', 'US'] }), variants, null, {})).toEqual({})
    expect(inputFor(input({ type: 'string', enum: ['AT', 'DE'] }), variants, null, { customer: { region: 'AT' } })).toBeNull()
    expect(basisDecides(input({ type: 'string', enum: ['AT', 'DE'] }), variants)).toBe(false)
    expect(basisDecides(rule, variants)).toBe(true)
    expect(basisDecides(rule, { ...variants, when_none: 'refuse' })).toBe(false)
    const levels = { by: 'level', of: [{ ...austria, values: [0, 1, 2] }] }
    expect(inputFor({ input: { type: 'object', properties: { level: { type: 'integer' } } } }, levels, null, { level: 1 })).toEqual({ level: 3 })
    expect(inputFor({ input: { type: 'object', properties: { level: { type: 'integer', minimum: 0, maximum: 2 } } } }, levels, null, { level: 1 })).toBeNull()
    const short = { by: 'code', of: [{ ...austria, values: ['0', '1', 'O'] }] }
    expect(inputFor({ input: { type: 'object', properties: { code: { type: 'string', maxLength: 1 } } } }, short, null, { code: '0' })).toEqual({ code: '2' })
  })
})

describe('what is wrong with a variant', () => {
  test('two variants with the same value, also in other letters', () => {
    expect(errorsOf(withVariant('italy', { values: ['IT', 'at'] }))).toEqual(['table.variants.of.4.values.1: The variants "Austria" and "Italy" both hold for the value "at". Large and small letters are the same. Leave it to one of them.'])
    expect(errorsOf(withVariant('italy', { values: ['IT', 'it'] }))).toEqual(['table.variants.of.4.values.1: The variant "Italy" names the value "it" twice. Large and small letters are the same.'])
  })

  test('a row that is gone in the basis and changed, left out or named in a variant', () => {
    const rule = withVariant('austria', { without: ['large'], rows: [{ id: 'own', before: 'late', when: { reason: 'too late', amount: '0.00' }, then: { result: 'pay' } }] })
    const without = (ids: string[]) => RuleSchema.parse({ ...rule, table: { ...rule.table, rows: rule.table!.rows.filter(({ id }) => !ids.includes(id)) } })
    expect(errorsOf(without(['small'])).filter((one) => one.includes('.of.1.'))).toEqual(['table.variants.of.1.cells.small: The variant "Austria" says something else in the row "small". The basis has no row "small" any more. Take this out, or write the whole row under "rows".'])
    expect(errorsOf(without(['large', 'late'])).filter((one) => one.includes('.of.1.'))).toEqual([
      'table.variants.of.1.without.0: The variant "Austria" leaves the row "large" out. The basis has no row "large" any more. Take it out here.',
      'table.variants.of.1.rows.0.before: This row stands above the row "late". The basis has no row "late" any more. Name another one, or take "before" out.',
    ])
  })

  test('a row of its own with the name of one of the basis', () => {
    expect(errorsOf(withVariant('germany', { rows: [{ id: 'late', when: {}, then: { result: 'pay' } }] }))).toEqual(['table.variants.of.0.rows.0.id: The basis has a row "late" too. Give this one another id, or say under "cells" what is different in that one.'])
  })

  test('the field that chooses is not there any more, or is something else now', () => {
    expect(errorsOf(allInOne({ by: 'customer.country' }))).toEqual(['table.variants.by: The variants are chosen by "customer.country", and the input of this rule has no such field.'])
    expect(errorsOf(allInOne({ by: 'customer' }))[0]).toStartWith('table.variants.by: The variants are chosen by "customer", and that is')
    expect(errorsOf(allInOne({ by: 'amount' }))[0]).toStartWith('table.variants.by: The variants are chosen by "amount", and that is')
    const rule = allInOne()
    const asNumber = RuleSchema.parse({ ...rule, input: { ...rule.input, properties: { ...rule.input.properties, customer: { type: 'object', properties: { region: { type: 'integer' } } } } } })
    expect(errorsOf(asNumber)).toHaveLength(11)
    expect(errorsOf(asNumber)[0]).toBe('table.variants.of.0.values.0: "customer.region" can never be this value, so the variant "Germany" would never hold for it. Here has to be a whole number, not a text.')
  })

  test('a mistake in a cell is said where it stands, once: in the basis for all, and in a variant for that one', () => {
    const wrong = withVariant('austria', { cells: { small: { when: { amount: 'many' } } } })
    expect(errorsOf(wrong)).toHaveLength(1)
    expect(errorsOf(wrong)[0]).toStartWith('table.variants.of.1.cells.small.when.amount: ')
    const inBasis = RuleSchema.parse({ ...wrong, table: { ...wrong.table, rows: wrong.table!.rows.map((row) => (row.id === 'large' ? { ...row, then: { result: 'maybe' } } : row)) } })
    expect(errorsOf(inBasis).map((one) => one.split(':')[0])).toEqual(['table.rows.2.then.result', 'table.variants.of.1.cells.small.when.amount'])
    expect(errorsOf(withVariant('austria', { rows: [{ id: 'own', when: { reason: 'late' }, then: { result: 'pay' } }] }))[0]).toStartWith('table.variants.of.1.rows.0.when.reason: ')
    expect(errorsOf(withVariant('france', { otherwise: { then: { result: 'maybe' } } }))[0]).toStartWith('table.variants.of.3.otherwise.then.result: ')
  })

  test('the format refuses what no program could read: the same id twice, unknown fields, a row that is left out and changed, and more than 200 variants', () => {
    const issues = (change: object) => { const read = RuleSchema.safeParse({ ...allInOne(), table: { ...allInOne().table, variants: { ...allInOne().table.variants, ...change } } }); return read.success ? [] : read.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`) }
    const [one] = allInOne().table.variants.of
    const many = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `v-${index}`, title: `V ${index}`, values: [`v${index}`], state: 'draft' }))
    expect(issues({ of: many(200) })).toEqual([])
    expect(issues({ of: many(201) })[0]).toStartWith('table.variants.of: ')
    expect(issues({ of: [] })).toHaveLength(1)
    expect(issues({ of: [one, one] })).toEqual(['table.variants.of.1.id: The id "germany" is there twice in the variants.'])
    expect(issues({ of: [{ ...one, cells: { small: { when: { country: 'AT' } } } }] })).toEqual(['table.variants.of.0.cells.small.when.country: There is no field "country" in the input of this rule.'])
    expect(issues({ of: [{ ...one, cells: { small: { then: { country: 'AT' } } } }] })).toEqual(['table.variants.of.0.cells.small.then.country: There is no field "country" in the output of this rule.'])
    expect(issues({ of: [{ ...one, cells: { small: { note: 'why' } }, without: ['small', 'late', 'late'] }] })).toEqual([
      'table.variants.of.0.cells.small: This variant leaves the row "small" out, and says under "cells" what is different in it. Take one of the two out.', 'table.variants.of.0.without.2: The row "late" stands there twice.',
    ])
    expect(issues({ of: [{ ...one, cells: { small: {} } }] })[0]).toContain('Say what is different in this row')
    expect(issues({ of: [{ ...one, values: [] }] })).toHaveLength(1)
    expect(issues({ of: [{ ...one, more: 1 }] })).toHaveLength(1)
    expect(issues({ by: 'a.b.c.d.e' })[0]).toStartWith('table.variants.by: Name the field')
    expect(issues({ by: '' })).toHaveLength(1)
  })
})

describe('a variant as a whole table', () => {
  test('one that leaves all rows out decides nothing, or what it says for all other cases', () => {
    const without = BASIS.rows.map(({ id }) => id)
    const input = { customer: { region: 'AT' }, amount: '1.00', reason: 'broken' }
    expect(ready(withVariant('austria', { cells: undefined, without }))(input)).toMatchObject({ ok: false, code: 'no_row', message: 'In the variant "Austria": No row of the table fits this case.' })
    expect(ready(withVariant('austria', { cells: undefined, without, otherwise: { then: { result: 'refuse' } } }))(input)).toMatchObject({ ok: true, variant: 'austria', row: 'otherwise', output: { result: 'refuse' } })
  })

  test('"otherwise" of the basis goes when a variant says so', () => {
    const rule = ruleWith({ rows: BASIS.rows.slice(0, 1), otherwise: { result: 'ask', role: 'board' }, variants: { by: 'customer.region', of: [{ id: 'none', title: 'None', values: ['X'], otherwise: null, state: 'draft' }, { id: 'other', title: 'Other', values: ['Y'], otherwise: { then: { role: null } }, state: 'draft' }] } })
    const decide = ready(rule)
    const at = (region: string) => { const said = decide({ customer: { region }, amount: '999.00', reason: 'broken' }); return said.ok ? said.output : said.code }
    expect([at('X'), at('Y'), at('Z')]).toEqual(['no_row', { result: 'ask' }, { result: 'ask', role: 'board' }])
  })

  test('what overlaps or is missing is found in each of them', () => {
    const rule = withVariant('austria', { cells: { small: { when: { amount: { at_most: '600.00' } } } } }) as ReturnType<typeof allInOne>
    const [germany, austria] = rule.table.variants.of
    const check = (variant: typeof germany | null) => checkTable({ input: inputOf(rule, variant!), output: rule.output, table: tableOf(rule, variant!) })
    expect(check(null!)).toMatchObject({ overlaps: [], gaps: [] })
    expect(check(germany!)).toMatchObject({ overlaps: [], gaps: [] })
    expect(check(austria!)).toMatchObject({ overlaps: [{ rows: ['small', 'medium'] }], gaps: [] })
  })

  test('where the field that chooses is a column too, only the values of the variant come there', () => {
    const input = { type: 'object' as const, properties: { region: { type: 'string' as const, enum: ['DE', 'AT', 'CH'] }, amount: { type: 'integer' as const } }, required: ['region', 'amount'] }
    const table: Table = { rows: [{ id: 'de', when: { region: 'DE' }, then: { result: 'pay' } }], variants: { by: 'region', of: [{ id: 'others', title: 'Others', values: ['AT', 'CH'], rows: [{ id: 'all', when: { region: ['AT', 'CH'] }, then: { result: 'ask' } }], state: 'draft' }] } }
    const rule = RuleSchema.parse({ ...ruleWith(BASIS), input, table }) as Rule & { table: Table }
    const gaps = (variant: Parameters<typeof inputOf>[1]) => checkTable({ input: inputOf(rule, variant), output: rule.output, table: tableOf(rule, variant) }).gaps
    expect([gaps(null), gaps(rule.table.variants!.of[0]!)]).toEqual([[], []])
  })
})

test('a table without variants is read as before, and says nothing of a variant', () => {
  for (const name of ['refund', 'complaints', 'credit', 'delays'] as const) {
    for (const rule of Object.values(fixture(name).rules)) {
      const { checked, errors } = checkRule(rule)
      expect(errors).toEqual([])
      expect(JSON.stringify(checked)).not.toContain('variant')
    }
  }
  const said = ready(ruleWith(BASIS))({ customer: { region: 'AT' }, amount: '350.00', reason: 'broken' })
  expect(said).toEqual({ ok: true, output: { result: 'pay' }, row: 'small' })
})

test('the fields that can choose a variant: texts, whole numbers and yes or no, also inside of a group, and as deep as a table looks', () => {
  const text = { type: 'string' } as const
  const group = (properties: ObjectData['properties'], title?: string) => ({ type: 'object' as const, properties, ...(title !== undefined && { title }) })
  const input = group({
    region: { ...text, title: 'Region' }, amount: { type: 'string', format: 'decimal' }, day: { type: 'string', format: 'date' }, stores: { type: 'array', items: text }, isNew: { type: 'boolean' }, tier: { type: 'integer' },
    customer: group({ plan: text, address: group({ country: text, more: group({ four: text, deep: group({ five: text }) }) }) }, 'Customer'),
  })
  const found = fieldsOfChoice(input)
  expect(found.map(({ by }) => by)).toEqual(['region', 'isNew', 'tier', 'customer.plan', 'customer.address.country', 'customer.address.more.four'])
  expect(found.find(({ by }) => by === 'customer.plan')!.titles).toEqual(['Customer', 'plan'])
  // each of them is one that the check takes, and none of the others is
  const errors = (by: string) => {
    const read = RuleSchema.safeParse({
      ...ruleWith(BASIS), input: { ...input, properties: { ...INPUT.properties, ...input.properties } },
      table: { ...BASIS, variants: { by, of: [{ id: 'one', title: 'One', values: by === 'tier' ? [1] : by === 'isNew' ? [true] : ['x'], state: 'draft' }] } },
    })
    return read.success ? errorsOf(read.data) : read.error.issues.map(({ message }) => message)
  }
  for (const { by } of found) expect([by, errors(by)]).toEqual([by, []])
  for (const by of ['amount', 'day', 'stores', 'customer', 'customer.address.more.deep.five']) expect([by, errors(by).length > 0, found.some((one) => one.by === by)]).toEqual([by, true, false])
})
