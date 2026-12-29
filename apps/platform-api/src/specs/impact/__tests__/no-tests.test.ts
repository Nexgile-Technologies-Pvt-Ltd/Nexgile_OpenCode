/** When the list of a repository's files says that it has no test at all, and when it does not say it (`../no-tests.ts`). */
import { describe, expect, test } from 'bun:test'
import type { TreeFile } from '../../design-docs/tree-cache.ts'
import { hasNoTest } from '../no-tests.ts'

const tree = (paths: string[], truncated = false) => ({ files: new Map(paths.map((p): [string, TreeFile] => [p, { sha: 'a', size: 1, type: 'blob' }])), truncated })
const SHOP = ['README.md', 'package.json', 'src/checkout/discount.ts', 'src/checkout/page.tsx', 'scripts/deploy.sh', 'db/schema.sql', '.github/workflows/ci.yml', 'Dockerfile', 'public/logo.png']

describe('hasNoTest', () => {
  test('a repository whose languages name their tests, and that has none', () => {
    expect(hasNoTest(tree(SHOP))).toBe(true)
    for (const one of ['Shop.java', 'app/shop.py', 'shop.go', 'lib/shop.rb', 'Shop.php', 'Shop.cs', 'Shop.vue']) expect([one, hasNoTest(tree([one]))]).toEqual([one, true])
    // the documents that Nexgile exports are no code
    expect(hasNoTest(tree([...SHOP, 'specs/discount/requirements.md', 'docs/testing.md']))).toBe(true)
  })

  test('one test anywhere is one', () => {
    for (const one of ['src/checkout/discount.test.ts', 'tests/run.sh', 'e2e/checkout.ts', 'features/checkout.feature', 'src/test/java/ShopTest.java', 'shop_test.go', 'cypress/a.js']) expect([one, hasNoTest(tree([...SHOP, one]))]).toEqual([one, false])
  })

  test('nobody is sure: a cut list, a submodule, a name that hints at a test, a language that keeps its tests beside the code', () => {
    expect(hasNoTest(tree(SHOP, true))).toBe(false)
    const withModule = tree(SHOP)
    withModule.files.set('vendor/shared', { sha: 'b', size: null, type: 'commit' })
    expect(hasNoTest(withModule)).toBe(false)
    // Django's own name for them, a folder of Jasmine's, a script that is run by hand, and a name that only looks like one
    for (const one of ['shop/tests.py', 'spec/discount.js', 'scripts/verify-prices.js', 'src/latest.ts', 'db/check_test.sql']) expect([one, hasNoTest(tree([...SHOP, one]))]).toEqual([one, false])
    for (const one of ['src/lib.rs', 'src/main.zig', 'PAY01.cbl', 'db/payroll_api.pkb', 'src/Cemetery.pas']) expect([one, hasNoTest(tree([...SHOP, one]))]).toEqual([one, false])
  })

  test('a repository without code says nothing', () => {
    expect(hasNoTest(tree([]))).toBe(false)
    expect(hasNoTest(tree(['README.md', 'package.json', 'db/schema.sql']))).toBe(false)
  })
})
