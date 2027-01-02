/**
 * The tests of company B's own package (packages/adk/examples/returned-goods, SHP-6), as its engineer runs them: the built command, this program,
 * the package in code, the worker with the company's function, a warehouse in PostgreSQL that all tests read, and a finance system for each test.
 */
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { DEV_LEDGERLY, startFakeBusiness, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import { installStockly, STOCKLY_LOGINS } from '../../../../infra/dev/fake-business/stockly.ts'
import { startStackFakeLlm } from '../../../../infra/dev/fake-llm.ts'
import { playMadeUpAgents } from '../../../../infra/dev/made-up-agents.ts'
import { devFolders, type DevFolders } from './dev-command.ts'
import { change } from './dev-shop.ts'

const ADK = resolve(import.meta.dir, '../../../../packages/adk')
const KEYS = { AGENTS_LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk, AGENTS_STOCKLY_PASSWORD: STOCKLY_LOGINS.reader.password, NO_PROXY: '127.0.0.1' }
let folders: DevFolders
let finance: FakeBusiness
let warehouse: Awaited<ReturnType<typeof createTestDatabase>>
let model: Awaited<ReturnType<typeof startStackFakeLlm>>

beforeAll(async () => {
  ;[folders, finance, warehouse, model] = await Promise.all([devFolders(), startFakeBusiness({ port: 0 }), createTestDatabase({ migrate: false, report: false }), startStackFakeLlm({ port: 0, play: playMadeUpAgents })])
  await installStockly(warehouse.url)
}, 60_000)
afterAll(async () => {
  await Promise.all([finance?.stop(), model?.close(), warehouse?.drop()])
  await folders?.remove()
}, 60_000)

let made = 0
/** The project of the engineer, with the addresses of this test in its settings. */
function project(...changes: Array<[file: string, from: string, to: string]>): string {
  const folder = join(folders.root, `returned goods ${++made}`)
  cpSync(join(ADK, 'examples/returned-goods'), folder, { recursive: true, filter: (path) => !/[\\/](node_modules|\.nexgile)$/.test(path) })
  mkdirSync(join(folder, 'node_modules/@nexgile'), { recursive: true })
  symlinkSync(ADK, join(folder, 'node_modules/@nexgile/adk'))
  const file = join(folder, '.nexgile-dev.yaml')
  const { hostname, port, pathname } = new URL(warehouse.url)
  const settings = readFileSync(file, 'utf8')
    .replaceAll('http://127.0.0.1:4151', finance.url)
    .replace('http://127.0.0.1:4152', `http://127.0.0.1:${model.port}`)
    .replace('host: 127.0.0.1, port: 5443, database: stockly,', `host: ${hostname}, port: ${port}, database: ${pathname.slice(1)},`)
  writeFileSync(file, `${settings}network: { noProxy: [127.0.0.1] }\n`)
  for (const [name, from, to] of changes) change(join(folder, name), from, to)
  return folder
}
const run = (folder: string, ...options: string[]) => folders.call(['test', folder, ...options], KEYS)

test('every test of the package passes, side by side, its report keeps every rule of a release, and nothing is left', async () => {
  const { exit, error } = await run(project(), '--report', join(folders.root, 'report.json'), '--by', 'person:mia@acme.test')
  // each case runs with one agent alone too, and these are enough to say that the team is better
  expect({ exit, error }).toMatchObject({ exit: 0, error: expect.stringContaining('14 tests, each 3 times: 14 passed, 0 failed, 0 could not run.') })
  // the warehouse is only read, so there is nothing that nobody could compare
  expect(error).not.toMatch(/share|not compared/)
  expect(await folders.left()).toEqual([])
  expect(finance.calls).toEqual([])
}, 180_000)

/** What somebody could change without thinking about it, and the tests that say no. */
const PACKAGE = 'src/index.ts'
const APPROVAL = `  approval: {
    when: ({ input }) => input.amount.asDecimal().above('100'), by: LEAD, deadline: '48h', standIn: FINANCE,
    // several returns on one invoice are a large one together
    inParts: { sumOf: 'amount', over: money('100.00', 'EUR'), within: '90d', same: ({ input }) => [input.invoiceId] },
  },
`
test.each([
  ['the approval is taken out', [PACKAGE, APPROVAL, "  approval: { when: 'never', reason: 'Nobody has the time.' },\n"], ['above-hundred', 'large-refused', 'lead-away', 'second-return']],
  ['what was not paid goes back too', [PACKAGE, "{ status: ['open', 'cancelled'] }, then: { answer: 'refuse'", "{ status: ['open', 'cancelled'] }, then: { answer: 'book'"], ['not-paid']],
  ['the letter does not count', [PACKAGE, "when: { letterFits: false }, then: { answer: 'ask'", "when: { letterFits: false }, then: { answer: 'book'"], ['other-story']],
  ['the function of the company gives everybody the whole price', ['src/value-of-return.ts', 'const PART_WHEN_NOT_NEEDED = 80n', 'const PART_WHEN_NOT_NEEDED = 100n'], ['not-needed']],
  ['the function forgets the days', ['src/value-of-return.ts', 'const DAYS_TO_SEND_BACK = 30', 'const DAYS_TO_SEND_BACK = 300'], ['too-late']],
  ['the sum on the invoice is compared with the refund alone', [PACKAGE, 'input.refundedBefore.asDecimal().plus(input.amount.asDecimal())', 'input.amount.asDecimal()'], ['second-return']],
] as const)('a package that is worse fails: %s', async (_, [file, from, to], failing) => {
  const { exit, error } = await run(project([file, from, to]))
  const failed = [...error.matchAll(/^FAILED ([a-z-]+), /gm)].map(([, id]) => id!).sort()
  expect({ exit, failed, last: error.trim().split('\n').at(-2) }).toEqual({ exit: 1, failed: [...failing].sort(), last: `14 tests: ${14 - failing.length} passed, ${failing.length} failed, 0 could not run.` })
}, 180_000)
