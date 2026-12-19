#!/usr/bin/env node
// MCP stdio server whose tools declare an output schema (KB-1.2): `found` answers a result that fits it, `refused` a
// refusal as the Specs MCP server answers one (isError, its words as text, { code, message } as structured content),
// `refusedQuietly` a refusal with structured content only, and `wrong` a result that is not an error and does not
// fit the schema.

import readline from 'node:readline'

const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')
const outputSchema = { type: 'object', properties: { fileId: { type: 'string' }, text: { type: 'string' } }, required: ['fileId', 'text'], additionalProperties: false }

const RESULTS = {
  found: { content: [{ type: 'text', text: 'Section 72: Lockout' }], structuredContent: { fileId: 'f1', text: 'Section 72: Lockout' } },
  refused: { isError: true, content: [{ type: 'text', text: 'not_found: Not found, or you cannot open it.' }], structuredContent: { code: 'not_found', message: 'Not found, or you cannot open it.' } },
  refusedQuietly: { isError: true, content: [], structuredContent: { code: 'rate_limited', message: 'Too many calls.' } },
  wrong: { content: [{ type: 'text', text: 'something else' }], structuredContent: { other: true } },
}

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let req
  try { req = JSON.parse(line) } catch { return }
  if (req.id === undefined) return
  if (req.method === 'initialize') {
    send({ jsonrpc: '2.0', id: req.id, result: { protocolVersion: req.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'structured', version: '1.0.0' } } })
  } else if (req.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: req.id, result: { tools: Object.keys(RESULTS).map((name) => ({ name, description: name, inputSchema: { type: 'object', properties: {} }, outputSchema })) } })
  } else if (req.method === 'tools/call') {
    send({ jsonrpc: '2.0', id: req.id, result: RESULTS[req.params?.name] ?? { isError: true, content: [{ type: 'text', text: 'unknown tool' }] } })
  } else {
    send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'Method not found' } })
  }
})
