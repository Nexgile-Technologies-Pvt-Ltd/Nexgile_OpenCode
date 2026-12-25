/**
 * The example package `examples/refund-clerk` (ADK-7): it is valid, the made-up Ledgerly can begin each of its tests, and its tests pass.
 * A real area lets a release in only with tests that passed, so the example of an agent of another kit has them too. They try the
 * action alone, because the Runtime cannot run such an agent.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { type FakeBusiness, startFakeBusiness } from '../../../../../infra/dev/fake-business.ts'
import type { JsonObject } from '../../contracts/index.ts'
import { MemoryBench, type MemoryRoom } from '../../evals/__tests__/memory-bench.ts'
import { runTests } from '../../evals/run-tests.ts'

const folder = join(import.meta.dir, '../../../examples/refund-clerk')
const read = readPackage(new Map([...new Bun.Glob('**/*').scanSync(folder)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(folder, file)))])))
if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
const pkg = read.package.model

let business: FakeBusiness
beforeAll(async () => {
  business = await startFakeBusiness({ port: 0 })
})
afterAll(() => business.stop())

test('the example has no finding', () => {
  expect(checkPackage(read).findings).toEqual([])
})

test('it has the cases of the refund task, each tries the action alone and has to pass before a release', () => {
  expect(Object.keys(pkg.tests).sort()).toEqual(['above-the-limit-of-a-day', 'large-refund', 'refused-by-finance', 'small-refund'])
  for (const one of Object.values(pkg.tests)) {
    expect([one.id, one.action, one.must ?? true]).toEqual([one.id, 'book-refund', true])
    // each of them looks at the ledger and at what Ledgerly shows at the end
    expect([one.expect.actions?.length, one.expect.systems?.length]).toEqual([1, 1])
  }
})

test('Ledgerly can begin each case', () => {
  for (const { start } of Object.values(pkg.tests)) {
    const world = business.openWorld(start as Record<string, unknown>)
    expect((world.state().ledgerly as { invoices: unknown[] }).invoices.length).toBe(1)
    world.close()
  }
})

/**
 * The bench in memory has a small finance system with other names than Ledgerly. Here its rows get the names of Ledgerly, so the tests
 * of the package run as they are written but for the rows of the start.
 */
const asTheBenchWantsIt = (model: AgentPackage): AgentPackage => ({
  ...model,
  tests: Object.fromEntries(
    Object.entries(model.tests).map(([id, one]) => {
      const { invoices } = (one.start as { ledgerly: { invoices: Array<JsonObject & { id: string }> } }).ledgerly
      return [id, { ...one, start: { ledgerly: { invoices: invoices.map(({ id: invoiceId, ...row }) => ({ ...row, invoiceId })) } } }]
    }),
  ),
})
const likeLedgerly = ({ system }: MemoryRoom): void => {
  const found = system.invoice.bind(system)
  system.invoice = (input) => {
    const row = found(input) as JsonObject
    const { refunds } = (system as unknown as { rows: { refunds: Array<{ invoiceId: string; amount: string }> } }).rows
    const cents = refunds.filter(({ invoiceId }) => invoiceId === input.invoiceId).reduce((sum, { amount }) => sum + Math.round(Number(amount) * 100), 0)
    return { ...row, id: row.invoiceId!, currency: 'EUR', refunded: (cents / 100).toFixed(2) }
  }
}
const ran = async (model: AgentPackage) => (await runTests(new MemoryBench({ change: likeLedgerly }), asTheBenchWantsIt(model))).results.map(({ test: id, result, failures }) => [id, result, failures.map(({ check, message }) => `${check}: ${message}`)] as const)

// that bench knows no limits, so the case above the limit of a day is not one for it: `stored.integration.ts` tries the limit at the real gateway
const withoutLimitCase = (model: AgentPackage): AgentPackage => ({ ...model, tests: Object.fromEntries(Object.entries(model.tests).filter(([id]) => id !== 'above-the-limit-of-a-day')) })

test('each case of the approval passes', async () => {
  expect(await ran(withoutLimitCase(pkg))).toEqual([['large-refund', 'passed', []], ['refused-by-finance', 'passed', []], ['small-refund', 'passed', []]])
})

test('a package that asks a person only above 5,000 euros fails the case in which a person says no', async () => {
  const changed = structuredClone(pkg.actions['book-refund']!)
  changed.approval!.when = '${input.amount} > 5000'
  const results = await ran(withoutLimitCase({ ...pkg, actions: { ...pkg.actions, 'book-refund': changed } }))
  expect(results.filter(([, result]) => result !== 'passed').map(([id]) => id)).toContain('refused-by-finance')
  expect(results.find(([id]) => id === 'small-refund')![1]).toBe('passed')
})
