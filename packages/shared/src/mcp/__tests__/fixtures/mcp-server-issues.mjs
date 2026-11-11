#!/usr/bin/env node
// MCP stdio server for the MCP tool settings tests (MCP-09): a small issue tracker. `list_issues`
// returns JSON, `get_issue` takes an id from it, `create_issue` is a write. A script calls the first
// two in one turn; Explore mode refuses the third.

import readline from 'node:readline'

const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')
const issues = [
  { id: 7, title: 'Login fails on Safari', state: 'open' },
  { id: 9, title: 'Export button does nothing', state: 'open' },
  { id: 12, title: 'Typo on the welcome page', state: 'closed' },
]
const text = (value) => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }] })

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let req
  try { req = JSON.parse(line) } catch { return }
  if (req.id === undefined) return
  if (req.method === 'initialize') {
    send({ jsonrpc: '2.0', id: req.id, result: { protocolVersion: req.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'issues', version: '1.0.0' } } })
  } else if (req.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: req.id, result: { tools: [
      { name: 'list_issues', description: 'List the issues with their id, title and state', inputSchema: { type: 'object', properties: { state: { type: 'string', enum: ['open', 'closed'] } } } },
      { name: 'get_issue', description: 'Read one issue by id', inputSchema: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'] } },
      { name: 'create_issue', description: 'Create an issue', inputSchema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } },
    ] } })
  } else if (req.method === 'tools/call') {
    const args = req.params?.arguments ?? {}
    const name = req.params?.name
    let result
    if (name === 'list_issues') {
      result = text(args.state ? issues.filter(issue => issue.state === args.state) : issues)
    } else if (name === 'get_issue') {
      const issue = issues.find(item => item.id === Number(args.id))
      result = issue ? text({ ...issue, body: `Details of issue ${issue.id}: ${issue.title}` }) : { ...text(`No issue ${args.id}`), isError: true }
    } else if (name === 'create_issue') {
      result = text({ id: 99, title: String(args.title ?? '') })
    } else {
      send({ jsonrpc: '2.0', id: req.id, error: { code: -32602, message: `Unknown tool ${name}` } })
      return
    }
    send({ jsonrpc: '2.0', id: req.id, result })
  } else {
    send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'Method not found' } })
  }
})
