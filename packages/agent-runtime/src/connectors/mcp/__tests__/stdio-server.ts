/**
 * A finance desk as an MCP server over its standard input and output, with the official library of the version that its first argument names:
 * "newer" (2026-07-28 alone) or "older" (2025-11-25). It is a program of its own, which the tests of `nexgile-agents dev` start.
 */
import { McpServer as OlderServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { McpServer } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { z } from 'zod'

const [version] = process.argv.slice(2)
const booked = new Map<string, { refundId: string; invoiceId: string; amount: string }>()
console.error(`began ${process.pid}, with a key of the shell: ${process.env.DESK_KEY ?? 'none'}, with a key of a model: ${process.env.ANTHROPIC_API_KEY ?? 'none'}`)

const answer = (structuredContent: Record<string, unknown>) => ({ content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }], structuredContent })
/** Both libraries take the same words. */
function offer(server: Pick<McpServer, 'registerTool'>): void {
  server.registerTool('get_invoice', { description: 'Gives one invoice.', inputSchema: z.object({ invoiceId: z.string() }), annotations: { readOnlyHint: true } }, async ({ invoiceId }) => answer({ invoiceId, customerId: 'C-1', amount: '900.00', status: 'paid' }))
  server.registerTool('get_refund', { description: 'Says whether an invoice has a refund.', inputSchema: z.object({ invoiceId: z.string() }), annotations: { readOnlyHint: true } }, async ({ invoiceId }) => {
    const refund = [...booked.values()].find((one) => one.invoiceId === invoiceId)
    return answer(refund ? { refundId: refund.refundId, status: 'booked' } : { status: 'none' })
  })
  server.registerTool('book_refund', { description: 'Pays an amount back.', inputSchema: z.object({ invoiceId: z.string(), amount: z.string(), key: z.string() }) }, async ({ invoiceId, amount, key }) => {
    if (!booked.has(key)) {
      booked.set(key, { refundId: `R-${booked.size + 1}`, invoiceId, amount })
      console.error(`booked ${amount} for ${invoiceId}`)
    }
    return answer({ refundId: booked.get(key)!.refundId })
  })
}

if (version === 'older') {
  const server = new OlderServer({ name: 'desk', version: '1.0.0' })
  offer(server as unknown as McpServer)
  await server.connect(new StdioServerTransport())
} else {
  serveStdio(() => {
    const server = new McpServer({ name: 'books', version: '1.0.0' })
    offer(server)
    return server
  }, { legacy: 'reject' })
}
