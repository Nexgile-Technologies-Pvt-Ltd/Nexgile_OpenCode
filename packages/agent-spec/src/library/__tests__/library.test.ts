/** A table that several projects use: what is the same table, what each project keeps for itself, and what is different between two versions (FLW-4). */
import { describe, expect, test } from 'bun:test'
import { good } from '../../check/__tests__/helpers.ts'
import { readPackage } from '../../files/index.ts'
import type { Rule, Variant } from '../../schema/rules.ts'
import { differenceOf, forLibrary, forProject, isSameTable } from '../index.ts'

const { rules } = readPackage(good('delays')).package!.model
const [points, reasons, signs, level] = ['delay-points', 'delay-reasons', 'delay-signs', 'delay-level'].map((name) => rules[name]!) as [Rule, Rule, Rule, Rule]
const changed = (rule: Rule, change: (next: any) => void): Rule => {
  const next = structuredClone(rule)
  change(next)
  return next
}
const APPROVED: NonNullable<Rule['approved']> = { by: 'user:lead', at: '2027-11-30T08:00:00Z', digest: 'a'.repeat(64), tested: false }
const NOTHING = { rows: { added: 0, changed: 0, removed: 0, moved: false }, columns: { added: 0, changed: 0, removed: 0 }, fits: false, otherwise: false, variants: { added: 0, changed: 0, removed: 0, chosen: false }, words: false }

describe('what each project says for itself', () => {
  test('a table is the same whoever answers for it, and another one when a word or a number of it is another', () => {
    for (const own of [{ owner: 'role:warehouse' }, { state: 'draft' }, { version: 4 }, { approved: APPROVED }, { valid: { from: '2028-02-01', until: null } }, { source: { kind: 'person', ref: 'Kim' } }]) expect(isSameTable(points, { ...points, ...own } as Rule)).toBe(true)
    for (const change of [(next: any) => (next.title = 'x'), (next: any) => delete next.description, (next: any) => (next.table.rows[0].then.points = 11), (next: any) => (next.table.fits = 'largest'), (next: any) => (next.input.properties.days_late.title = 'x'), (next: any) => next.table.rows.reverse()]) {
      expect(isSameTable(points, changed(points, change))).toBe(false)
    }
  })

  test('the library keeps nobody\'s approval', () => {
    const kept = forLibrary({ ...points, approved: APPROVED }, 'delay-points', 3)
    expect([kept.version, kept.state, 'approved' in kept, isSameTable(kept, points)]).toEqual([3, 'draft', false, true])
    expect(points.state).toBe('approved')
  })

  test('a project that gets it for the first time has to approve it', () => {
    const one = forProject(forLibrary(points, points.id, 1), null, null)
    expect([one.version, one.state, one.owner]).toEqual([1, 'draft', points.owner])
  })

  test('the owner stays, and so do the source and the days when the project has said others', () => {
    const [one, two] = [forLibrary(points, points.id, 1), forLibrary(changed(points, (next) => { next.table.rows[0].then.points = 15; next.valid.from = '2028-06-01' }), points.id, 2)]
    const here = { ...one, state: 'approved', approved: APPROVED, owner: 'role:warehouse' } as Rule
    const next = forProject(two, here, one)
    expect([next.version, next.owner, next.valid.from, next.state, 'approved' in next]).toEqual([2, 'role:warehouse', '2028-06-01', 'draft', false])
    const days = { from: '2028-03-01', until: '2028-12-31' }
    expect(forProject(two, { ...here, valid: days } as Rule, one).valid).toEqual(days)
    // without the version that it came from, nobody knows what the project said itself: it stays
    expect(forProject(two, here, null).valid).toEqual(here.valid)
  })

  test('an approval stays when nothing is different for the one who gave it', () => {
    const [one, two] = [forLibrary(points, points.id, 1), forLibrary(points, points.id, 2)]
    const here = { ...one, state: 'approved', approved: APPROVED } as Rule
    expect(forProject(two, here, one)).toEqual({ ...here, version: 2 })
    // the days for which it holds are a part of what somebody approved
    expect(forProject({ ...two, valid: { from: '2029-01-01', until: null } } as Rule, here, one).state).toBe('draft')
  })
})

describe('what is different between two versions', () => {
  test('nothing, the words, the way and the rest', () => {
    expect(differenceOf(points, { ...points, version: 2, owner: 'role:warehouse' })).toEqual(NOTHING)
    expect(differenceOf(points, { ...points, title: 'x' })).toEqual({ ...NOTHING, words: true })
    expect(differenceOf(points, changed(points, (next) => (next.table.fits = 'largest')))).toEqual({ ...NOTHING, fits: true })
    // the way it goes without the word is the same way
    expect(differenceOf(changed(points, (next) => delete next.table.fits), changed(points, (next) => (next.table.fits = 'one'))).fits).toBe(false)
    expect(differenceOf(level, changed(level, (next) => (next.table.order.level = ['today', 'now', 'later'])))).toEqual({ ...NOTHING, fits: true })
    expect(differenceOf(points, changed(points, (next) => (next.table.otherwise = { points: 0 })))).toEqual({ ...NOTHING, otherwise: true })
  })

  test('rows are counted by their name', () => {
    const next = changed(points, ({ table }) => {
      table.rows[3].then.points = 50
      table.rows[1].note = 'Another word'
      table.rows.splice(0, 1)
      table.rows.push({ id: 'new', when: {}, then: { points: 1 } })
    })
    expect(differenceOf(points, next).rows).toEqual({ added: 1, changed: 2, removed: 1, moved: false })
    // the order says something only where the table goes by it
    const turned = (rule: Rule) => differenceOf(rule, changed(rule, ({ table }) => table.rows.reverse())).rows
    expect([turned(points).moved, turned(reasons).moved, turned({ ...points, table: { ...points.table!, fits: 'first' } } as Rule).moved, turned({ ...points, table: { ...points.table!, fits: 'list_by_row' } } as Rule).moved]).toEqual([false, false, true, true])
    // one that is gone moves nobody
    const first = { ...points, table: { ...points.table!, fits: 'first' } } as Rule
    expect(differenceOf(first, changed(first, ({ table }) => table.rows.shift())).rows).toEqual({ added: 0, changed: 0, removed: 1, moved: false })
  })

  test('a column that comes or goes changes no row', () => {
    const next = changed(points, (rule) => {
      rule.input.properties.country = { type: 'string', title: 'Country' }
      delete rule.input.properties.orders
      rule.input.properties.key_account.title = 'Important'
      for (const row of rule.table.rows) {
        delete row.when.orders
        row.when.country = { is: 'DE' }
      }
    })
    expect(differenceOf(points, next)).toEqual({ ...NOTHING, columns: { added: 1, changed: 1, removed: 1 } })
  })

  test('the name of a list or of a number of rows is a column too', () => {
    const [before] = Object.keys(reasons.output.properties)
    const renamed = changed(reasons, (rule) => {
      rule.output.properties = { why: rule.output.properties[before!] }
      rule.output.required = ['why']
    })
    expect(differenceOf(reasons, renamed)).toEqual({ ...NOTHING, columns: { added: 0, changed: 1, removed: 0 } })
    const column = changed(reasons, (rule) => (Object.values<any>(rule.output.properties[before!].items.properties)[0].title = 'x'))
    expect(differenceOf(reasons, column).columns).toEqual({ added: 0, changed: 1, removed: 0 })
    const counted = Object.keys(signs.output.properties)[0]!
    expect(differenceOf(signs, changed(signs, (rule) => (rule.output.properties[counted].title = 'x'))).columns).toEqual({ added: 0, changed: 1, removed: 0 })
  })
})

describe('a table with variants', () => {
  const country = readPackage(good('countries')).package!.model.rules['refund-by-country']!
  const [austria, switzerland] = country.table!.variants!.of as [Variant, Variant]
  const variant = (rule: Rule, id: string) => rule.table!.variants!.of.find((one) => one.id === id)!

  test('who approved a variant, and who answers for it, is for each project', () => {
    const kept = forLibrary(country, 'refunds', 2)
    expect(kept.table!.variants!.of.map(({ state, approved }) => [state, approved])).toEqual([['draft', undefined], ['draft', undefined], ['draft', undefined]])
    expect(isSameTable(kept, country)).toBe(true)
    expect(isSameTable(changed(country, ({ table }) => (table.variants.of[0].owner = 'role:other')), country)).toBe(true)
    expect(isSameTable(changed(country, ({ table }) => (table.variants.of[0].values = ['AT', 'DE'])), country)).toBe(false)
  })

  test('a newer version takes the approval only from what it changes', () => {
    const [one, two] = [forLibrary(country, country.id, 1), forLibrary(changed(country, ({ table }) => (table.variants.of[0].cells.small.when.amount = { at_most: '250.00' })), country.id, 2)]
    const mine = changed({ ...one, state: 'approved', approved: APPROVED }, ({ table }) => {
      for (const variant of table.variants.of) Object.assign(variant, { state: 'approved', approved: APPROVED })
      table.variants.of[1].owner = 'role:switzerland-head'
    })
    const next = forProject(two, mine, one)
    expect([next.state, next.approved]).toEqual(['approved', APPROVED])
    expect(variant(next, 'austria')).toMatchObject({ state: 'draft', cells: { small: { when: { amount: { at_most: '250.00' } } } } })
    expect(variant(next, 'austria')).not.toHaveProperty('approved')
    expect(variant(next, 'switzerland')).toEqual({ ...switzerland, owner: 'role:switzerland-head', approved: APPROVED })
    // the basis changed: whoever approves it looks again, and the variants stay as they were approved
    const other = forProject(forLibrary(changed(country, ({ table }) => (table.rows[2].then.who = 'legal')), country.id, 3), mine, one)
    expect(other.state).toBe('draft')
    expect(other.table!.variants!.of.map(({ state }) => state)).toEqual(['approved', 'approved', 'approved'])
    // another field chooses: that is another question for each of them
    const by = forProject(forLibrary(changed(country, ({ table }) => (table.variants.by = 'reason')), country.id, 4), mine, one)
    expect([by.state, ...by.table!.variants!.of.map(({ state }) => state)]).toEqual(['draft', 'draft', 'draft', 'draft'])
    // nothing is new
    expect(forProject(forLibrary(country, country.id, 5), mine, one)).toEqual({ ...mine, version: 5 })
  })

  test('what is different is counted by variants', () => {
    const next = changed(country, ({ table }) => {
      table.variants.of[0].cells.small.when.amount = { at_most: '250.00' }
      table.variants.of.splice(1, 1)
      table.variants.of.push({ ...austria, id: 'italy', title: 'Italy', values: ['IT'] })
    })
    expect(differenceOf(country, next)).toEqual({ ...NOTHING, variants: { added: 1, changed: 1, removed: 1, chosen: false } })
    expect(differenceOf(country, changed(country, ({ table }) => (table.variants.when_none = 'refuse')))).toEqual({ ...NOTHING, variants: { ...NOTHING.variants, chosen: true } })
    expect(differenceOf(country, changed(country, ({ table }) => (table.variants.when_none = 'basis')))).toEqual(NOTHING)
    expect(differenceOf(country, changed(country, ({ table }) => delete table.variants))).toEqual({ ...NOTHING, variants: { added: 0, changed: 0, removed: 3, chosen: false } })
  })
})
