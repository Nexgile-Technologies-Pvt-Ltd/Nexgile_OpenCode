/** One test over several variants of a decision table: a test of its own for each of them, all from the same case. */
import type { Rule } from '../schema/rules.ts'
import type { PackageTest } from '../schema/tests.ts'
import type { Json } from '../schema/values.ts'
import { BASIS, type Variant } from '../schema/variants.ts'
import { basisDecides, inputFor } from '../tables/index.ts'

export interface TestInVariant {
  /** The id of the variant, or "basis". */
  variant: string
  /** Null for the basis: each page has its own word for it. */
  title: string | null
  /** The same test for this variant alone, or why there is none. */
  test: Omit<PackageTest, 'variants'> | string
}

/** The tests that this one stands for. Null when it is a test like any other one. */
export function overVariants(rule: Pick<Rule, 'id' | 'input' | 'table'>, test: PackageTest): TestInVariant[] | null {
  const { variants: over, ...single } = test
  if (!over) return null
  const variants = rule.table?.variants
  if (!variants) return [{ variant: BASIS, title: null, test: `The table of the rule "${rule.id}" has no variants.` }]
  const all: (Variant | null)[] = over.in === 'all' ? [...(basisDecides(rule, variants) ? [null] : []), ...variants.of] : []
  const named = over.in === 'all' ? [] : over.in.map((id) => (id === BASIS ? null : (variants.of.find((one) => one.id === id) ?? id)))
  return [...all, ...named].map((one): TestInVariant => {
    if (typeof one === 'string') return { variant: one, title: null, test: `The table of the rule "${rule.id}" has no variant "${one}".` }
    const said = { variant: one?.id ?? BASIS, title: one?.title ?? null }
    const input = inputFor(rule, variants, one, single.input as Json)
    if (input === null) return { ...said, test: `Every value of "${variants.by}" has a variant, so the basis decides nothing.` }
    const other = over.but && Object.hasOwn(over.but, said.variant) ? over.but[said.variant]! : null
    const { state: _state, output: _output, ...rest } = single.expect
    return { ...said, test: { ...single, input: input as PackageTest['input'], ...(other && { expect: { ...rest, ...other } }) } }
  })
}
