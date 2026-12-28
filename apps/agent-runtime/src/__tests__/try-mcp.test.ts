/** The command `try-read` with a server of the official MCP library: how a person finds a tool, its digest and what it answers. */
import { McpServer as OlderServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { handbookPackage } from '@nexgile/agent-runtime/testing'
import { startFakeOAuthMcp } from '../../../../infra/dev/fake-oauth-mcp.ts'
import { main } from '../main.ts'

const TOKEN = 'made-up-token-31Kd'
const folder = mkdtempSync(join(tmpdir(), 'try-mcp-'))
let server: Bun.Server<undefined>

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      if (request.headers.get('authorization') !== `Bearer ${TOKEN}`) return new Response(`Not you, ${request.headers.get('authorization')}`, { status: 401 })
      const mcp = new OlderServer({ name: 'orders', version: '1.0.0' })
      mcp.registerTool('get_order', { title: 'Order', description: 'Gives one order.\u001b[2J\u202e', inputSchema: { orderId: z.string() }, annotations: { readOnlyHint: true } }, ({ orderId }) => ({ content: [], structuredContent: { orderId, amount: 120.1, secret: 'not for others' } }))
      const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined })
      await mcp.connect(transport)
      return transport.handleRequest(request)
    },
  })
  connection()
})
afterAll(() => server.stop(true))

const write = (name: string, text: string): void => writeFileSync(join(folder, name), text)
const connection = ({ signIn = 'bearer', secret = 'secret: { env: TOOLS }' } = {}): void => write('tools.yaml', `kind: mcp\nsettings: { url: "http://127.0.0.1:${server.port}/mcp", sign_in: ${signIn} }\n${secret}\n`)
async function run(...args: string[]) {
  const out: string[] = []
  const err: string[] = []
  const code = await main(['try-read', '--connection', join(folder, 'tools.yaml'), ...args], { out: (text) => out.push(text), err: (text) => err.push(text) }, { TOOLS: TOKEN })
  expect([...out, ...err].join('\n')).not.toContain(TOKEN)
  return { code, out: out.join('\n'), err: err.join('\n') }
}

test('the tools with their digests, one tool as a package names it, and a read with it', async () => {
  const all = await run()
  expect(all).toEqual({ code: 0, out: expect.stringMatching(/^get_order {2}sha256:[0-9a-f]{64}$/), err: expect.stringContaining('1 tool, read at 20') })
  const one = await run('--tool', 'get_order')
  // nothing that a terminal obeys
  expect(one.out).not.toMatch(/[\u001b\u202e]/)
  const { call, input, hints } = parse(one.out)
  expect({ call, input, hints }).toMatchObject({ call: { tool: 'get_order', digest: all.out.split('  ')[1]! }, input: { properties: { orderId: { type: 'string' } } }, hints: { readOnlyHint: true } })
  expect(await run('--tool', 'get_ordr')).toEqual({ code: 1, out: '', err: 'The server has no tool with the name "get_ordr".' })

  const read = (digest: string): string => `id: order
title: One order
connection: tools
call: { tool: get_order, digest: ${digest} }
input: { type: object, properties: { orderId: { type: string } }, required: [orderId] }
output: { type: object, properties: { orderId: { type: string }, amount: { type: string, format: decimal, sent_as: number } } }
state: tested
source: { kind: code, ref: shop }
owner: role:shop-lead
valid: { from: 2027-01-01, until: 2027-12-31 }
`
  write('order.yaml', read(call.digest))
  const answer = await run('--read', join(folder, 'order.yaml'), '--input', '{"orderId":"A-1"}')
  expect(answer).toMatchObject({ code: 0, err: expect.stringContaining('1 row, read at 20') })
  expect(JSON.parse(answer.out)).toEqual({ orderId: 'A-1', amount: '120.1' })
  write('order.yaml', read(`sha256:${'0'.repeat(64)}`))
  expect(await run('--read', join(folder, 'order.yaml'), '--input', '{"orderId":"A-1"}')).toMatchObject({ code: 1, out: '', err: expect.stringContaining('(tool_changed)') })
})

test('two different tools with one name cannot be used, and the list says so', async () => {
  const tools = ['One', 'Another'].map((description) => ({ name: 'pay', description, inputSchema: { type: 'object' } }))
  const twice = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: async (request) => Response.json({ jsonrpc: '2.0', id: ((await request.json()) as { id: string }).id, result: { resultType: 'complete', tools: [...tools, { ...tools[0], name: 'look' }] } }) })
  try {
    write('tools.yaml', `kind: mcp\nsettings: { url: "http://127.0.0.1:${twice.port}/", sign_in: none, protocol: 2026-07-28 }\n`)
    const lines = (await run()).out.split('\n')
    expect(lines).toEqual([expect.stringMatching(/^pay .* cannot be used: There is another tool with this name\.$/), expect.stringMatching(/^pay .* cannot be used: /), expect.stringMatching(/^look {2}sha256:\w+$/)])
  } finally {
    await twice.stop(true)
    connection()
  }
})

test('a wrong secret ends with 1, and a wrong file or argument with 2', async () => {
  write('wrong', 'another-token\n')
  connection({ secret: `secret: { file: ${join(folder, 'wrong')} }` })
  const refused = await run()
  expect(refused).toMatchObject({ code: 1, out: '' })
  expect(refused.err).not.toContain('another-token')

  const wrong = async (...args: string[]) => {
    const { code, out, err } = await run(...args)
    expect({ code, out }).toEqual({ code: 2, out: '' })
    return err
  }
  connection({ secret: '' })
  expect(await wrong()).toContain('"sign_in" needs a secret')
  connection({ secret: `secret: ${TOKEN}` })
  expect(await wrong()).toContain('secret: { env: NAME }')
  connection({ signIn: 'Bearer' })
  expect(await wrong()).toContain('sign_in')
  connection()
  expect(await wrong('--tool', 'get_order', '--read', 'order.yaml')).toStartWith('Usage: try-read')
  write('order.yaml', 'id: order')
  expect(await wrong('--read', join(folder, 'order.yaml'))).toContain('is no read of a package')
  expect(await wrong('--read', join(folder, 'order.yaml'), '--for', 'mia@acme.test')).toContain('--for is for databases')
})

test('the texts and prompts of a server, and one prompt as a package names it, also with a fixed value', async () => {
  const { url, close } = await startFakeOAuthMcp({ port: 0 })
  try {
    write('tools.yaml', `kind: mcp\nsettings: { url: "${url}/servers/handbook/mcp", sign_in: none }\n`)
    const all = await run()
    expect(all.out.split('\n').map((line) => line.split('  ')[0])).toEqual(['search_pages', 'docs://handbook/returns', 'docs://handbook/holidays', 'docs://handbook/{topic}', 'answer_in_house_style'])
    expect(all.err).toContain('3 texts and 1 prompt. With --prompt <name> you see one prompt with its digest.')

    // the example package of the format names it like this
    const one = await run('--prompt', 'answer_in_house_style', '--input', '{"tone":"friendly"}')
    expect(parse(one.out)).toMatchObject({ call: { prompt: 'answer_in_house_style', digest: (handbookPackage().reads['house-style']!.call as { digest: string }).digest, values: { tone: 'friendly', language: '${input.language}' } }, text: [{ role: 'user', text: expect.stringContaining('Write in this language: {{language}}. The answer sounds friendly.') }] })
    expect(parse((await run('--prompt', 'answer_in_house_style')).out).call.values).toEqual({ language: '${input.language}', tone: '${input.tone}' })

    expect(await run('--prompt', 'another')).toEqual({ code: 1, out: '', err: 'The server has no prompt with the name "another".' })
    expect((await run('--prompt', 'x', '--input', '{"tone":1}')).err).toBe('The values of a prompt are texts: --input \'{"tone":"friendly"}\'')
    expect((await run('--prompt', 'x', '--tool', 'y')).code).toBe(2)
  } finally {
    await close()
    connection()
  }
})
