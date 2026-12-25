/** The example package `examples/refund`: it is valid, and every state with which one of its tests begins is one that Ledgerly can have. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import { type FakeBusiness, startFakeBusiness } from '../../../../../infra/dev/fake-business.ts'

const folder = join(import.meta.dir, '../../../examples/refund')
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

test('it has the cases that a refund needs', () => {
  expect(Object.keys(pkg.tests).sort()).toEqual([
    'above-the-limit', 'at-the-limit', 'hidden-order', 'large-refund', 'late-answer', 'lost-answer', 'nobody-answers', 'not-paid-yet', 'paid-back-before', 'part-of-the-money', 'refused-by-finance',
    'small-refund', 'three-letters-of-a-day', 'two-letters-at-once', 'unknown-customer',
  ])
  // each of them looks at the ledger, also those in which nothing may happen
  expect(Object.values(pkg.tests).filter(({ expect: { actions } }) => !actions?.some(({ action }) => action === 'book-refund'))).toEqual([])
})

test('Ledgerly can begin each case', () => {
  for (const { start } of Object.values(pkg.tests)) {
    const world = business.openWorld(start as Record<string, unknown>)
    expect((world.state().ledgerly as { invoices: unknown[] }).invoices.length).toBeGreaterThan(0)
    world.close()
  }
})
