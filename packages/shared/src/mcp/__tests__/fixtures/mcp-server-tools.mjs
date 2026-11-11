#!/usr/bin/env node
// MCP stdio server for the MCP Servers page tests (MCP-05): two tools, `fast` answers at once and
// `sleep` answers after `ms` milliseconds; it writes one stderr line when it starts.

import readline from 'node:readline'

const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')
process.stderr.write('tools server ready\n')

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let req
  try { req = JSON.parse(line) } catch { return }
  if (req.id === undefined) return
  if (req.method === 'initialize') {
    send({ jsonrpc: '2.0', id: req.id, result: { protocolVersion: req.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'tools', version: '1.0.0' } } })
  } else if (req.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: req.id, result: { tools: [
      { name: 'fast', description: 'Answers at once', inputSchema: { type: 'object', properties: { q: { type: 'string', description: 'The query' } }, required: ['q'] } },
      { name: 'sleep', description: 'Answers after ms', inputSchema: { type: 'object', properties: { ms: { type: 'number' } } } },
    ] } })
  } else if (req.method === 'tools/call') {
    const delay = req.params?.name === 'sleep' ? Number(req.params?.arguments?.ms ?? 0) : 0
    setTimeout(() => send({ jsonrpc: '2.0', id: req.id, result: { content: [{ type: 'text', text: `${req.params?.name} done` }] } }), delay)
  } else {
    send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'Method not found' } })
  }
})
