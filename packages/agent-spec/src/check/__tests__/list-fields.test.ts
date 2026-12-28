import { expect, test } from 'bun:test'
import { swap } from '../examples/index.ts'
import { found } from './helpers.ts'

const FILE = 'workflows/price-order.yaml'

test('a field of a list that may be missing in an item: the repair names the field, and following it is right', () => {
  const withResult = (list: string) => found('orders', swap(FILE, `'len(where(\${steps.together.output.marked}, "has_price", "==", false))'`, `'len(pick(${list}, "currency"))'`))
  const [finding, ...others] = withResult('${steps.together.output.all}')
  expect(others).toEqual([])
  expect(finding).toMatchObject({ code: 'may_be_missing', file: FILE, severity: 'warning', message: expect.stringContaining('"currency" may be missing in an item') })
  expect(finding!.fix).toContain('take only the items that have it, with where(…, "currency")')
  expect(withResult('where(${steps.together.output.all}, "currency")')).toEqual([])
})
