/**
 * The package test of the example "orders" (FLW-3), as somebody has it in a terminal: `nexgile-agents test` with a shop and a price book that
 * are made for each test. What the step `data` calculates there is what the Runtime calculates (data-troubles.integration.ts), and a test that
 * expects something else fails.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { cpSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { devFolders, type DevFolders } from './dev-command.ts'
import { change } from './dev-shop.ts'

const EXAMPLE = resolve(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/orders')
type State = { shop?: { orders: Array<{ orderId: string }> }; 'price-book'?: { prices: unknown[] } }
let folders: DevFolders
let outside: Bun.Server<undefined>
/** The systems that are made for the tests that run now. */
const worlds = new Map<string, State>()

beforeAll(async () => {
  folders = await devFolders()
  outside = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname, origin } = new URL(request.url)
      if (pathname === '/worlds') {
        const id = crypto.randomUUID().slice(0, 8)
        const { start } = (await request.json()) as { start: State }
        worlds.set(id, start)
        const url = `${origin}/worlds/${id}`
        return Response.json({ id, url, urls: { shop: `${url}/shop`, 'price-book': `${url}/book` } })
      }
      const [, id = '', way = ''] = /^\/worlds\/([^/]+)(.*)$/.exec(pathname) ?? []
      const state = worlds.get(id)
      if (!state) return new Response(null, { status: 404 })
      if (request.method === 'DELETE') return Response.json({ gone: worlds.delete(id) })
      if (way === '/_dev/state') return Response.json(state)
      if (way === '/_dev/settle') return Response.json({})
      if (way === '/book/prices') return Response.json(state['price-book']?.prices ?? [])
      const order = state.shop?.orders.find(({ orderId }) => way === `/shop/orders/${orderId}`)
      return order ? Response.json(order) : new Response(null, { status: 404 })
    },
  })
}, 60_000)
afterAll(async () => {
  await outside?.stop(true)
  await folders?.remove()
}, 60_000)

function example(name: string): string {
  const folder = join(folders.root, name)
  cpSync(EXAMPLE, folder, { recursive: true })
  const connection = (system: string) => `  ${system}:\n    kind: http\n    settings: { url: "${outside.url.origin}/nowhere", sign_in: none }\n    test: { worlds: "${outside.url.origin}/worlds", system: ${system} }\n`
  writeFileSync(join(folder, '.nexgile-dev.yaml'), `connections:\n${connection('shop')}${connection('price-book')}network: { noProxy: [127.0.0.1] }\n`)
  return folder
}

test('the test of the package passes: prices, sums, days in Berlin and the table of the supplier', async () => {
  const { exit, error } = await folders.call(['test', example('right')], {})
  expect({ exit, last: error.split('\n').at(-3) }).toEqual({ exit: 0, last: '1 test: 1 passed, 0 failed, 0 could not run.' })
  expect(worlds.size).toBe(0)
}, 60_000)

test('a list that is put together in another way makes it fail, with what is not true', async () => {
  const folder = example('wrong')
  change(join(folder, 'workflows/price-order.yaml'), '"part = number", "left")', '"part = number", "both")')
  const { exit, error } = await folders.call(['test', folder], {})
  expect(exit).toBe(1)
  expect(error).toContain('${output.without_price} == 1 is not true')
}, 60_000)

test('rows that a test writes as CSV, two sheets in one file, become the lines of an order', async () => {
  const folder = join(folders.root, 'sheets')
  cpSync(resolve(EXAMPLE, '../bulk-order'), folder, { recursive: true })
  const { exit, error } = await folders.call(['test', folder], {})
  expect({ exit, error }).toEqual({ exit: 0, error: expect.stringContaining('1 test: 1 passed, 0 failed, 0 could not run.') })
  change(join(folder, 'tests/two-sheets.yaml'), '3;P-20;;', 'three;P-20;;')
  const wrong = await folders.call(['test', folder], {})
  expect(wrong.exit).toBe(1)
  expect(wrong.error).toContain('In row 6 the cell of "Pieces" (A6) is not a whole number.')
}, 60_000)
