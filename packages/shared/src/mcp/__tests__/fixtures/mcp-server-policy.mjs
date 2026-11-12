#!/usr/bin/env node
// MCP stdio server for the mcp_tool hook tests (MSH-13, hooks finding 6): `allow` answers with no
// content at all, `deny` answers a refusal as text, `structured` answers a refusal only as
// structuredContent, `fails` answers an error, and `big` answers 80,000 characters (over the large-result limit).

import readline from 'node:readline'

const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')

const answers = {
  allow: () => ({ content: [] }),
  deny: (args) => ({ content: [{ type: 'text', text: JSON.stringify({ decision: 'deny', reason: `policy forbids ${args?.command ?? 'this'}` }) }] }),
  structured: () => ({ content: [], structuredContent: { decision: 'deny', reason: 'structured refusal' } }),
  fails: () => ({ content: [{ type: 'text', text: 'policy store unreachable' }], isError: true }),
  big: () => ({ content: [{ type: 'text', text: 'x'.repeat(80_000) }] }),
}

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let req
  try { req = JSON.parse(line) } catch { return }
  if (req.id === undefined) return
  if (req.method === 'initialize') {
    send({ jsonrpc: '2.0', id: req.id, result: { protocolVersion: req.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'policy', version: '1.0.0' } } })
  } else if (req.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: req.id, result: { tools: Object.keys(answers).map(name => ({ name, description: name, inputSchema: { type: 'object', properties: { command: { type: 'string' } } } })) } })
  } else if (req.method === 'tools/call') {
    const answer = answers[req.params?.name]
    send({ jsonrpc: '2.0', id: req.id, result: answer ? answer(req.params?.arguments) : { content: [{ type: 'text', text: 'unknown tool' }], isError: true } })
  } else {
    send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'Method not found' } })
  }
})
