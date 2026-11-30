#!/usr/bin/env node
// A stdio MCP server whose one tool, `env`, answers the names of its environment variables and the values of
// NEXGILE_SANDBOX and NEXGILE_LAUNCHED (RUN-16's tests: what a server is started with). Never prints a value of
// any other variable.

import readline from 'node:readline'

const rl = readline.createInterface({ input: process.stdin })
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')

rl.on('line', (line) => {
  let req
  try {
    req = JSON.parse(line)
  } catch {
    return
  }
  if (req.method === 'initialize') {
    send({ jsonrpc: '2.0', id: req.id, result: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'mcp-server-env', version: '1.0.0' } } })
    return
  }
  if (req.method === 'notifications/initialized') return
  if (req.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: req.id, result: { tools: [{ name: 'env', description: 'Names of the environment variables', inputSchema: { type: 'object', properties: {} } }] } })
    return
  }
  if (req.method === 'tools/call') {
    const text = JSON.stringify({
      names: Object.keys(process.env).sort(),
      sandbox: process.env.NEXGILE_SANDBOX ?? null,
      launched: process.env.NEXGILE_LAUNCHED ?? null,
    })
    send({ jsonrpc: '2.0', id: req.id, result: { content: [{ type: 'text', text }] } })
    return
  }
  if (typeof req.id !== 'undefined') send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: `Method not found: ${req.method}` } })
})
