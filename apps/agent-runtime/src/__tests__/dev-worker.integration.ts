/** `nexgile-agents dev` with an action worker (ADK-4): its answers are in the recording, so a colleague needs no worker. */
import { startWorker, type RunningWorker } from '@nexgile/adk/worker'
import { startVendors, type MadeUpVendors } from '@nexgile/agent-runtime/testing'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { comeIn, devFolders, type Dev, type DevFolders } from './dev-command.ts'
import { digestOf, PAPERS_FILES, papersFunctions, papersWorkflow } from './papers.ts'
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

test('the files that a worker gets and makes are in the recording, byte for byte', async () => {
  const folder = join(folders.root, 'papers')
  for (const [path, text] of packageOf({ ...papersWorkflow('stamps', ['stamp', 'pages', 'file'], '{ stamped: "${steps.stamp.output.stamped}", cover: "${steps.pages.output.cover}", receipt: "${steps.file.output.receipt}" }'), ...PAPERS_FILES }, 'papers')) {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), text)
  }
  writeFileSync(join(folder, '.nexgile-dev.yaml'), 'features: [files]\nconnections:\n  papers: { kind: worker }\n')
  const recording = join(folders.root, 'papers.json')
  const dev = folders.start(folder, ['--record', recording])
  const link = (await dev.line(LINK))[1]!
  await dev.line(/^A saved file is in use for the next run\./)
  const developer = await comeIn(link, 'developer@localhost')
  const papers = papersFunctions()
  const made = await developer.call('POST', '/access-keys', { name: 'papers', role: 'worker', worker: { connection: 'papers', functions: papers.functions.map(({ name }) => name) }, endsAt: new Date(Date.now() + 86_400_000).toISOString() })
  const helper = startWorker({ address: new URL(link).origin, key: made.body.key, connection: 'papers', functions: papers.functions, log: () => {}, stopsAtSignals: false })
  helper.ended.catch(() => {})
  const { id: letter } = (await developer.call('POST', '/files?name=letter.txt', new TextEncoder().encode('Dear all'))).body
  expect(await developer.call('POST', '/workflows/stamps/runs', { input: { ref: 'L-1', letter } })).toMatchObject({ status: 201 })
  await dev.line(/^L-1 is in papers\.json now, which has 1 run\.$/)
  await helper.stop({ withinSeconds: 0 })
  await end(dev)
  const { runs } = JSON.parse(readFileSync(recording, 'utf8'))
  const files = runs[0].calls.flatMap(({ answer }: any) => answer?.files ?? []) as Array<{ name: string; bytes: string }>
  expect(files.map(({ name, bytes }) => [name, digestOf(Buffer.from(bytes, 'base64'))])).toEqual([['Gestempelt – letter.txt', digestOf(papers.gave.get('stamp')!)], ['cover.txt', digestOf(papers.gave.get('cover')!)], ['receipt.txt', digestOf(papers.gave.get('receipt')!)]])

  const colleague = join(folders.root, 'colleague of papers')
  cpSync(folder, colleague, { recursive: true, filter: (path) => !/[\\/]\.nexgile[\\/]?$/.test(path) })
  const replay = folders.start(colleague, ['--replay', recording])
  await replay.line(/^L-1: as in the recording, 4 steps\.$/)
  await end(replay)
  expect(papers.got).toHaveLength(3)
}, 90_000)
