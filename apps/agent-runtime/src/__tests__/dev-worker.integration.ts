/** `nexgile-agents dev` with an action worker (ADK-4): its answers are in the recording, so a colleague needs no worker. */
import { startWorker, type RunningWorker } from '@nexgile/adk/worker'
import { startVendors, type MadeUpVendors } from '@nexgile/agent-runtime/testing'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { comeIn, devFolders, type Dev, type DevFolders } from './dev-command.ts'
import { FILES, shopFunctions, shopWorkflow } from './worker-shop.ts'

const LINK = /^Open (http:\/\/\S+)$/

let folders: DevFolders
let vendors: MadeUpVendors
let worker: RunningWorker | undefined
beforeAll(async () => {
  folders = await devFolders()
  vendors = await startVendors()
}, 30_000)
afterAll(async () => {
  await worker?.stop({ withinSeconds: 0 }).catch(() => {})
  await vendors?.close()
  await folders?.remove()
})
const end = async (dev: Dev): Promise<void> => {
  dev.process.kill('SIGINT')
  expect(await dev.ended).toBe(0)
}

test('a worker takes part in dev, and a replay needs none', async () => {
  const folder = join(folders.root, 'shop')
  const files = packageOf({ ...shopWorkflow('returns', ['read', 'code', 'agent', 'action'], '{ tax: "${steps.tax.output.tax}", refund: "${steps.book.output.refundId}" }'), ...FILES })
  for (const [path, text] of files) {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), text)
  }
  writeFileSync(join(folder, '.nexgile-dev.yaml'), `connections:
  shop: { kind: worker }
models:
  connections: { made-up: { kind: openai-compatible, address: "${vendors.address}/v1", key: none } }
  roles: { main: { connection: made-up, model: made-up, prices: { input: "1.00", output: "5.00" } } }
`)
  const recording = join(folders.root, 'shop.json')
  const dev = folders.start(folder, ['--record', recording])
  const link = (await dev.line(LINK))[1]!
  await dev.line(/^A saved file is in use for the next run\./)
  expect(dev.read()).not.toContain('error')
  const developer = await comeIn(link, 'developer@localhost')
  // it waits, and then a worker comes
  vendors.plan({ kind: 'tool', name: 'get-order', input: '{"order":"A-120"}' }, { kind: 'text', text: ['{"reason":"broken"}'] })
  expect(await developer.call('POST', '/workflows/returns/runs', { input: { order: 'A-120' } })).toMatchObject({ status: 201 })
  const made = await developer.call('POST', '/access-keys', { name: 'shop', role: 'worker', worker: { connection: 'shop', functions: ['getOrder', 'computeTax', 'getRefund', 'bookRefund'] }, endsAt: new Date(Date.now() + 86_400_000).toISOString() })
  expect(made).toMatchObject({ status: 201 })
  const shop = shopFunctions()
  worker = startWorker({ address: new URL(link).origin, key: made.body.key, connection: 'shop', functions: shop.functions, log: () => {}, stopsAtSignals: false })
  worker.ended.catch(() => {})
  await dev.line(/^A-120 is in shop\.json now, which has 1 run\.$/)
  expect(shop.did).toHaveLength(6)
  await worker.stop({ withinSeconds: 0 })
  await end(dev)
  // each question once, although the first one waited
  const { runs } = JSON.parse(readFileSync(recording, 'utf8'))
  expect(runs[0].calls.map(({ kind, step }: { kind: string; step: string }) => `${kind} ${step}`).filter((call: string) => !/^(?:cost|model)/.test(call))).toEqual(['read order', 'function tax', 'read why', 'read book', 'write book', 'read book'])

  const colleague = join(folders.root, 'colleague')
  cpSync(folder, colleague, { recursive: true, filter: (path) => !/[\\/]\.nexgile/.test(path) })
  const asked = vendors.seen.length
  const replay = folders.start(colleague, ['--replay', recording])
  await replay.line(/^A-120: as in the recording, 5 steps\.$/)
  await end(replay)
  expect([vendors.seen.length, shop.did.length]).toEqual([asked, 6])
}, 90_000)
