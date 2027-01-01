import { afterEach, expect, test } from 'bun:test'
import type { McpClientPool } from '../mcp-pool.ts'
import { McpPoolServer } from '../pool-server.ts'

const called: string[] = []
const pool = {
  getProxyToolDefs: () => [{ name: 'mcp__shop__refund', description: 'Gives the money back', inputSchema: { type: 'object' } }],
  callTool: async (name: string) => { called.push(name); return { content: 'done', isError: false } },
} as unknown as McpClientPool

let server: McpPoolServer | null = null
afterEach(async () => { await server?.stop(); server = null; called.length = 0 })

const order = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'shop__refund', arguments: {} } }
const send = (url: string) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify(order) })

test('the sources answer only who was given the address, not every program that finds the port', async () => {
  server = new McpPoolServer(pool)
  const { origin } = new URL(await server.start())
  for (const path of ['/mcp', '/mcp/', '/', `/mcp/${'a'.repeat(43)}`]) expect([path, (await send(`${origin}${path}`)).status]).toEqual([path, 404])
  expect(called).toEqual([])
})

test('who has the address calls the tools, and the next server has another one', async () => {
  server = new McpPoolServer(pool)
  const url = new URL(await server.start())
  expect(url.pathname).toMatch(/^\/mcp\/[\w-]{43}$/)
  expect((await send(url.href)).status).toBe(200)
  expect(called).toEqual(['mcp__shop__refund'])
  await server.stop()
  server = new McpPoolServer(pool)
  expect(await server.start()).not.toContain(url.pathname)
})
