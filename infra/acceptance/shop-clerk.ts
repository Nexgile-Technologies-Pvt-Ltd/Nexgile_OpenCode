#!/usr/bin/env bun
/**
 * An agent of another kit, for the acceptance (SHP-6): a program of its own, with the official client of the Model Context Protocol and
 * nothing of Nexgile. It takes goods back in the shop. What it reads and books goes through the open door of the Runtime
 * (docs/agents/open-door.md).
 *
 *   DOOR=http://127.0.0.1:4150/api/v1/door/mcp DOOR_KEY_FILE=clerk.key bun infra/acceptance/shop-clerk.ts <return> [<approval>]
 *
 * It prints one line of JSON for each call: the tool and its answer. With the id of an approval it only asks how that stands.
 */
import { readFileSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

interface Answer {
  state: string
  output?: any
  approvalId?: string
}

const [given, approvalId] = process.argv.slice(2)
const returnId = Number(given)
const headers = { authorization: `Bearer ${readFileSync(process.env.DOOR_KEY_FILE!, 'utf8').trim()}`, 'nexgile-case': `shop-${returnId}` }
const client = new Client({ name: 'the-shop', version: '3.1.0' })
await client.connect(new StreamableHTTPClientTransport(new URL(process.env.DOOR!), { requestInit: { headers } }))

const said = (tool: string, answer: unknown) => console.log(JSON.stringify({ tool, answer }))
async function call(tool: string, input: Record<string, unknown>): Promise<Answer> {
  const { structuredContent } = await client.callTool({ name: tool, arguments: input })
  said(tool, structuredContent)
  return structuredContent as unknown as Answer
}

said('tools', (await client.listTools()).tools.map(({ name }) => name).sort())
if (approvalId) await call('state_of_approval', { approvalId })
else {
  const { output: goods } = await call('get-return', { returnId })
  const { output: invoice } = await call('get-invoice', { invoiceId: goods.invoice_no })
  // its own idea of the amount: what the goods had cost
  const cents = Math.round(Number(goods.list_price) * 100) * goods.quantity
  await call('book-refund', { returnId, invoiceId: goods.invoice_no, amount: (cents / 100).toFixed(2), refundedBefore: invoice.refunded })
}
await client.close()
