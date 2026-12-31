/** What people approve one by one in a rule with variants. */
import { describe, expect, test } from 'bun:test'
import { good } from '../../check/__tests__/helpers.ts'
import { readPackage } from '../../files/index.ts'
import { type JsonGroup, partId, partOfId, partsOfRuleFile, variantInFile, wholeRuleOf } from '../index.ts'

const { rules } = readPackage(good('countries')).package!.model
const rule = rules['refund-by-country']! as unknown as JsonGroup & { table: { variants: { of: JsonGroup[] } } }

describe('the parts of a rule', () => {
  test('the basis has of each variant only for whom it holds, its name, and who approves it', () => {
    const { basis, variants } = partsOfRuleFile(rule)
    expect((basis.table as { variants: unknown }).variants).toEqual({ by: 'customer.region', of: [
      { id: 'austria', title: 'Austria', values: ['AT'], owner: 'role:austria-head' }, { id: 'switzerland', title: 'Switzerland and Liechtenstein', values: ['CH', 'LI'] }, { id: 'france', title: 'France', values: ['FR'] },
    ] })
    // everything else of the rule is there as it was
    expect({ ...basis, table: null }).toEqual({ ...rule, table: null })
    expect(variants.map(({ content: { id, title, rule, by, values, owner, owner_of_rule } }) => [id, title, rule, by, values, owner, owner_of_rule])).toEqual([
      ['refund-by-country.austria', 'Austria', 'refund-by-country', 'customer.region', ['AT'], 'role:austria-head', undefined],
      ['refund-by-country.switzerland', 'Switzerland and Liechtenstein', 'refund-by-country', 'customer.region', ['CH', 'LI'], 'role:finance-head', true],
      ['refund-by-country.france', 'France', 'refund-by-country', 'customer.region', ['FR'], 'role:finance-head', true],
    ])
    expect(variants[0]).toMatchObject({ state: 'approved', approved: { by: 'person:anna@acme.test' } })
    expect(variants[0]!.content).not.toHaveProperty('state')
  })

  test('the parts together are the same file again', () => {
    const { basis, variants } = partsOfRuleFile(rule)
    const bodies = new Map(variants.map(({ variant, content, state, approved }) => [variant, variantInFile(content, state, approved)]))
    expect(wholeRuleOf(basis, (id) => bodies.get(id) ?? null)).toEqual(rule)
    // a variant that only the basis names yet says nothing else, and nobody has approved it
    expect((wholeRuleOf(basis, () => null) as typeof rule).table.variants.of[1]).toEqual({ id: 'switzerland', title: 'Switzerland and Liechtenstein', values: ['CH', 'LI'], state: 'draft' })
    // the name, the values and the owner are those of the basis
    const other = { ...basis, table: { ...(basis.table as JsonGroup), variants: { by: 'customer.region', of: [{ id: 'austria', title: 'Österreich', values: ['AT', 'IT'] }] } } }
    const [austria, ...none] = (wholeRuleOf(other, (id) => bodies.get(id) ?? null) as typeof rule).table.variants.of
    expect(none).toEqual([])
    expect(austria).toMatchObject({ title: 'Österreich', values: ['AT', 'IT'], cells: rule.table.variants.of[0]!.cells })
    expect(austria).not.toHaveProperty('owner')
  })

  test('a rule without variants is one part, and so is one whose variants nobody can tell apart', () => {
    const plain = readPackage(good('refund')).package!.model.rules
    for (const one of Object.values(plain)) expect(partsOfRuleFile(one as unknown as JsonGroup)).toEqual({ basis: one as unknown as JsonGroup, variants: [] })
    const broken = (of: unknown) => ({ id: 'a', table: { rows: [], variants: { by: 'x', of } } })
    for (const of of [undefined, 'x', [], [1], [{ title: 'x' }], [{ id: 'a' }, { id: 'a' }]]) {
      const value = broken(of)
      expect(partsOfRuleFile(value)).toEqual({ basis: value, variants: [] })
      expect(partsOfRuleFile(value).basis).toBe(value)
    }
    // half written, and still two parts
    expect(partsOfRuleFile(broken([{ id: 'austria' }])).variants[0]!.content).toEqual({ id: 'a.austria', title: '', rule: 'a', by: 'x' })
  })

  test('a name says which rule and which variant', () => {
    expect(partOfId(partId('refund', 'austria'))).toEqual({ rule: 'refund', variant: 'austria' })
    for (const id of ['refund', '.austria', 'refund.', '']) expect(partOfId(id)).toBeNull()
  })
})
