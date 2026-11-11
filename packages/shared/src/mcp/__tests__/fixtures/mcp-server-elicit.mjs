#!/usr/bin/env node
// A stdio MCP server that asks its client for input (`elicitation/create`) in
// the middle of a tool call, for the MCP-07 tests. Newline-delimited JSON-RPC,
// written by hand so it runs from anywhere (the e2e copies it to a temp folder).
//
// Tools:
// - capabilities: what the client declared at initialize
// - ask: sends `elicitation/create` with `params` (default: a name and a
//   subscribe flag) and returns what came back: { result } or { error }
// - ask_withdrawn: asks, then withdraws the request after `ms` and returns { withdrawn: true }
// - sleep: answers after `ms`

import readline from 'node:readline'

const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')
const text = (value) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] })

const DEFAULT_PARAMS = {
  message: 'Who is subscribing?',
  requestedSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', title: 'Your name', minLength: 2 },
      subscribe: { type: 'boolean', title: 'Subscribe to updates' },
    },
    required: ['name', 'subscribe'],
  },
}

let clientCapabilities = null
let nextId = 1
const waiting = new Map()

const tools = [
  { name: 'capabilities', description: 'What the client declared', inputSchema: { type: 'object', properties: {} } },
  { name: 'ask', description: 'Asks the client for input', inputSchema: { type: 'object', properties: { params: { type: 'object' } } } },
  { name: 'sleep', description: 'Answers after ms', inputSchema: { type: 'object', properties: { ms: { type: 'number' } } } },
  { name: 'ask_withdrawn', description: 'Asks, then withdraws the request', inputSchema: { type: 'object', properties: { ms: { type: 'number' } } } },
]

function elicit(params) {
  const id = `elicit-${nextId++}`
  send({ jsonrpc: '2.0', id, method: 'elicitation/create', params })
  return { id, answer: new Promise((resolve) => waiting.set(id, resolve)) }
}

async function callTool(name, args) {
  if (name === 'capabilities') return text(clientCapabilities)
  if (name === 'ask') {
    const response = await elicit(args?.params ?? DEFAULT_PARAMS).answer
    return text(response.error ? { error: response.error } : { result: response.result })
  }
  if (name === 'sleep') {
    await new Promise((resolve) => setTimeout(resolve, Number(args?.ms ?? 0)))
    return text('slept')
  }
  if (name === 'ask_withdrawn') {
    const { id } = elicit(DEFAULT_PARAMS)
    await new Promise((resolve) => setTimeout(resolve, Number(args?.ms ?? 200)))
    waiting.delete(id)
    send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason: 'withdrawn by the server' } })
    return text({ withdrawn: true })
  }
  throw new Error(`unknown tool ${name}`)
}

readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  let msg
  try { msg = JSON.parse(line) } catch { return }
  // A response to one of our requests
  if (msg.id !== undefined && msg.method === undefined) {
    const resolve = waiting.get(msg.id)
    if (resolve) {
      waiting.delete(msg.id)
      resolve(msg)
    }
    return
  }
  if (msg.id === undefined) return
  if (msg.method === 'initialize') {
    clientCapabilities = msg.params?.capabilities ?? null
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: msg.params?.protocolVersion ?? '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'elicit-fixture', version: '1.0.0' } } })
  } else if (msg.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: msg.id, result: { tools } })
  } else if (msg.method === 'tools/call') {
    try {
      send({ jsonrpc: '2.0', id: msg.id, result: await callTool(msg.params?.name, msg.params?.arguments) })
    } catch (error) {
      send({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: String(error?.message ?? error) } })
    }
  } else {
    send({ jsonrpc: '2.0', id: msg.id, result: {} })
  }
})
