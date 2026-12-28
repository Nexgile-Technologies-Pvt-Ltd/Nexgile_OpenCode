/**
 * IMP-2: what a drift check says of tests that hold today's behaviour (pure parts): which files are the product's, how a
 * test names a rule, which changed tests should have stayed, the conclusion, and what the Git host shows. The way from a
 * pull request to its check run is in `specs/holds/__tests__/holds.integration.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { DRIFT_HELD_FILES_MAX, DRIFT_HELD_RULES_MAX, DriftReport } from '@nexgile/platform-client'
import { driftConclusion, driftCounts } from '../conclusion.ts'
import { changeOfHeld, heldChangesOf, kindOfFile, namesRule, testsOnly, type DriftHeld } from '../held.ts'
import { heldLines, HELD_HEADING, verdictOutput } from '../summary.ts'
import type { ChangedFile } from '../uncovered.ts'

const rule = (n: number, tests: string[] = [], ref: string | null = `REQ-SHOP-00${n}`) => ({ ruleId: `r${n}`, ref, text: `Rule ${n} of the shop.`, tests })
const file = (path: string, over: Partial<ChangedFile> = {}): ChangedFile => ({ path, removed: false, patch: null, ...over })
const patch = (...lines: string[]) => `@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}`
const none = new Set<string>()

describe('what a file is', () => {
  test.each([
    ['test', ['test/cart.test.ts', 'src/__tests__/a.ts', 'src/cart_test.go', 'src/test/java/shop/CartTest.java', 'test/__snapshots__/a.snap', 'src/a.snap', 'jest.config.js', 'web/vitest.workspace.ts', 'karma.conf.js', '.mocharc.yml', 'pytest.ini', 'phpunit.xml.dist', 'Shop.runsettings', 'tsconfig.test.json', 'db/fixtures/orders.json']],
    ['build', ['package.json', 'web/package-lock.json', 'bun.lock', 'pom.xml', 'src/Shop.csproj', 'Directory.Build.props', 'go.sum', 'requirements-dev.txt', '.github/workflows/ci.yml', 'tsconfig.build.json', 'build.gradle.kts']],
    ['text', ['README.md', 'docs/tests.adoc', '.nexgile/specs/raise/tasks.md', 'CHANGELOG.txt']],
    // settings and data can be the product's rules: they count as the product
    ['product', ['src/cart.ts', 'config/limits.yaml', 'appsettings.json', 'db/procs/raise.sql', 'src/karma.ts', 'src/contest/entry.ts', 'src/latest.ts', 'Dockerfile', 'public/logo.svg', 'src/snapshots/restore.ts', 'spec/pricing.ts']],
  ] as const)('%s', (kind, paths) => {
    expect(paths.map((p) => [p, kindOfFile(p)])).toEqual(paths.map((p) => [p, kind]))
  })
})

describe('a test names a rule', () => {
  test.each([
    ["test('REQ-SHOP-003: 5 percent at 100.00', …", true],
    ['def test_req_shop_003_at_the_limit():', true],
    ['void testReqShop003AtTheLimit() {', true],
    ['public void ReqShop003_AtTheLimit()', true],
    ['// REQ SHOP 003', true],
    ["test('REQ-SHOP-0031: another')", false],
    ["test('XREQ-SHOP-003')", false],
    ["test('REQ-SHOP-030')", false],
    ['', false],
  ])('%s: %p', (text, names) => {
    expect(namesRule(text, rule(3))).toBe(names)
  })

  test('a rule without an id by its first words', () => {
    const long = { ref: null, text: `An order of 100.00 or more gets 5 percent off, but only ${'very '.repeat(20)}often.` }
    expect(namesRule("test('an order of 100.00 or more gets 5 percent off, but only very very', …", long)).toBe(true)
    expect(namesRule("test('an order of 100.00 or more')", long)).toBe(false)
  })
})

describe('a pull request for tests of today', () => {
  test('product files are counted at both ends of a move; build files are named; the tests of each rule are found in what is added', () => {
    const { held, tests } = testsOnly(
      [
        file('test/cart.test.ts', { patch: patch("test('REQ-SHOP-001: 99.99', () => {})", "test('REQ-SHOP-002', () => {})") }),
        file('test/other.test.ts', { patch: "@@ -1 +1 @@\n-test('REQ-SHOP-003')\n+test('else')" }),
        file('test/gone.test.ts', { removed: true, patch: "@@ -1 +0,0 @@\n-test('REQ-SHOP-003')" }),
        file('test/limits.ts', { from: 'src/limits.ts' }),
        file('src/cart.ts', { patch: patch('// REQ-SHOP-003') }),
        file('package.json'),
        file('README.md'),
      ],
      [rule(3), rule(1), rule(2)],
      new Set(['r2']),
    )
    expect(held).toEqual({
      product: { files: ['src/cart.ts', 'src/limits.ts'], total: 2, others: ['package.json'] },
      kept: { files: [], total: 0 },
      rules: [
        { rule: 'REQ-SHOP-002', isChanged: true, isTouched: true, tests: ['test/cart.test.ts'] },
        { rule: 'REQ-SHOP-001', isChanged: false, isTouched: true, tests: ['test/cart.test.ts'] },
        { rule: 'REQ-SHOP-003', isChanged: false, isTouched: false, tests: [] },
      ],
      total: 3,
    })
    expect([...tests]).toEqual([['r3', []], ['r1', ['test/cart.test.ts']], ['r2', ['test/cart.test.ts']]])
    expect(heldChangesOf(held)).toBe(2)
  })

  test('only tests: nothing to warn of', () => {
    const { held } = testsOnly([file('test/a.test.ts', { patch: patch("it('REQ-SHOP-001')") }), file('jest.config.js')], [rule(1)], none)
    expect([held.product, heldChangesOf(held)]).toEqual([{ files: [], total: 0, others: [] }, 0])
  })

  test('long lists are cut and counted, and fit the report', () => {
    const { held } = testsOnly(Array.from({ length: 60 }, (_, i) => file(`src/f${String(i).padStart(2, '0')}${'x'.repeat(1_200)}.ts`)), Array.from({ length: 80 }, (_, i) => rule(i)), none)
    expect([held.product!.files.length, held.product!.total, held.rules.length, held.total]).toEqual([DRIFT_HELD_FILES_MAX, 60, DRIFT_HELD_RULES_MAX, 80])
    expect(DriftReport.shape.verdict.safeParse({ items: [], unexpected: [], specUpdates: [], heldBehavior: held }).error).toBeUndefined()
  })
})

describe('the pull request of a change', () => {
  const holds = [rule(1, ['test/cart.test.ts']), rule(2, ['test/cart.test.ts']), rule(3, ['test/price.test.ts']), rule(4, []), rule(5, ['test/far.test.ts'])]

  test('the tests of a changed rule need a new value; a test that holds only other rules should have stayed', () => {
    const held = changeOfHeld([file('src/cart.ts'), file('test/cart.test.ts'), file('test/price.test.ts')], holds, new Set(['r1', 'r4']))!
    expect(held).toEqual({
      product: null,
      kept: { files: ['test/price.test.ts'], total: 1 },
      rules: [
        { rule: 'REQ-SHOP-001', isChanged: true, isTouched: true, tests: ['test/cart.test.ts'] },
        { rule: 'REQ-SHOP-004', isChanged: true, isTouched: false, tests: [] },
        { rule: 'REQ-SHOP-002', isChanged: false, isTouched: true, tests: ['test/cart.test.ts'] },
        { rule: 'REQ-SHOP-003', isChanged: false, isTouched: true, tests: ['test/price.test.ts'] },
      ],
      total: 4,
    })
    expect(heldChangesOf(held)).toBe(1)
  })

  test('a removed or moved test of a rule that stays counts', () => {
    expect(changeOfHeld([file('test/price.test.ts', { removed: true })], holds, none)!.kept.files).toEqual(['test/price.test.ts'])
    expect(changeOfHeld([file('test/new.test.ts', { from: 'test/far.test.ts' })], holds, none)!.kept.files).toEqual(['test/far.test.ts'])
  })

  test('nothing held is touched or changed: nothing is said', () => {
    expect(changeOfHeld([file('src/cart.ts')], holds, none)).toBeNull()
    expect(changeOfHeld([file('src/cart.ts')], holds, new Set(['other']))).toBeNull()
  })
})

describe('the conclusion, the count and what the host shows', () => {
  const verdict = { items: [{ key: 'NEX-1', verdict: 'matches' as const, evidence: 'ok' }], unexpected: [], specUpdates: [], differences: [], differencesLeft: 0 }
  const held = (over: Partial<DriftHeld> = {}): DriftHeld => ({ product: null, kept: { files: [], total: 0 }, rules: [], total: 0, ...over })
  const product = (files: string[], others: string[] = [], total = files.length) => ({ files, total, others })
  const outputOf = (h: DriftHeld, over = {}) => verdictOutput({ counts: driftCounts(verdict, 0, null, null, h), verdict: { ...verdict, heldBehavior: h }, repositoryPrivate: true, detailsUrl: 'https://app.test/d', itemUrl: (k: string) => `https://app.test/i/${k}`, reviewUrl: null, ...over })

  test('a file that should have stayed keeps a check from success; the setting decides how loud it is', () => {
    const clean = held({ product: product([], ['package.json']) })
    const bad = held({ product: product(['src/a.ts']) })
    const stay = held({ kept: { files: ['test/a.test.ts'], total: 1 } })
    expect([driftConclusion(verdict, 'failure', null, clean), driftConclusion(verdict, 'failure', null, null), driftConclusion(verdict, 'neutral', null, bad), driftConclusion(verdict, 'failure', null, bad), driftConclusion(verdict, 'failure', null, stay)]).toEqual(['success', 'success', 'neutral', 'failure', 'failure'])
    expect([driftCounts(verdict, 0, null, null, bad).heldChanges, driftCounts(verdict, 0, null, null, clean).heldChanges, 'heldChanges' in driftCounts(verdict, 0)]).toEqual([1, 0, false])
  })

  test('the title says it, because a list of checks shows nothing else; a public repository gets no path and no id', () => {
    const h = held({ product: product(['src/a.ts', 'src/b.ts']), rules: [{ rule: 'REQ-SHOP-001', isChanged: true, isTouched: false, tests: [] }], total: 1 })
    expect(outputOf(h).title).toBe('1 of 1 work item matches the spec, but 2 changed files should stay as they are')
    expect(outputOf(held({ kept: { files: ['t.test.ts'], total: 1 } })).title).toBe('1 of 1 work item matches the spec, but 1 changed file should stay as it is')
    expect(outputOf(held()).title).toBe('1 of 1 work item matches the spec')
    const open = outputOf(h, { repositoryPrivate: false })
    expect(open.summary).toContain('2 changed files should stay as they are')
    expect(open.summary).not.toMatch(/src\/|REQ-SHOP/)
  })

  test('tests of today: a warning with the files, the build files, and the rules no test names', () => {
    const rules = [{ rule: 'REQ-SHOP-001', isChanged: true, isTouched: true, tests: ['t'] }, { rule: 'REQ-`2` | @octocat', isChanged: false, isTouched: false, tests: [] }, { rule: null, isChanged: false, isTouched: false, tests: [] }]
    const summary = outputOf(held({ product: product(['src/a|b.ts'], ['package.json'], 30), rules, total: 3 })).summary
    expect(summary).toContain(`\n\n${HELD_HEADING}\n- Warning: this pull request is for tests of how the code behaves today, and it changes files of the product: \`src/a\\|b.ts\`, 29 more\n- Files of the build, to look at: \`package.json\`\n- No test here names \`REQ-'2' \\| @octocat\`, 1 rule without an id\n`)
    expect(heldLines(held({ product: product([]), rules: rules.slice(0, 1), total: 1 }))).toEqual(['- No file of the product is changed: only tests, and what tests read'])
  })

  test('a change: the tests of each changed rule, those not changed yet, and the ones that should have stayed', () => {
    const rules = [
      { rule: 'REQ-SHOP-001', isChanged: true, isTouched: true, tests: ['test/a.test.ts'] },
      { rule: 'REQ-SHOP-002', isChanged: true, isTouched: false, tests: ['test/b.test.ts'] },
      { rule: null, isChanged: true, isTouched: false, tests: [] },
      { rule: 'REQ-SHOP-003', isChanged: false, isTouched: true, tests: ['test/c.test.ts'] },
    ]
    expect(heldLines(held({ kept: { files: ['test/c.test.ts'], total: 1 }, rules, total: 4 }))).toEqual([
      '- Warning: these tests hold only rules that no spec of this pull request changes, so they should stay as they are: `test/c.test.ts`',
      '- `REQ-SHOP-001` changes, so its tests need a new value: `test/a.test.ts`',
      '- `REQ-SHOP-002` changes, so its tests need a new value: `test/b.test.ts` (not changed yet)',
      '- A rule without an id changes; no test of this repository is known to hold it',
    ])
  })
})
