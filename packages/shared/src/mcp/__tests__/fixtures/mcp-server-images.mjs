#!/usr/bin/env node
// MCP stdio server for the image results of the pool (KB-1): `picture` answers a line and a PNG, `many` six images
// of which some are not passed on, `broken` an error that carries an image, `audio` a sound only.

import readline from 'node:readline'

const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')
// a 1 × 1 PNG
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

const RESULTS = {
  picture: { content: [{ type: 'text', text: 'checkout.png (image/png, 1 × 1 pixels).' }, { type: 'image', data: PNG, mimeType: 'image/png' }] },
  many: {
    content: [
      { type: 'text', text: 'six images' },
      { type: 'image', data: PNG, mimeType: 'image/png' },
      { type: 'image', data: PNG, mimeType: 'image/svg+xml' },
      { type: 'image', data: 'A'.repeat(5_000_004), mimeType: 'image/png' },
      { type: 'image', data: PNG, mimeType: 'image/jpeg' },
      { type: 'image', data: PNG, mimeType: 'image/gif' },
      { type: 'image', data: PNG, mimeType: 'image/webp' },
      { type: 'image', data: PNG, mimeType: 'image/png' },
    ],
  },
  broken: { isError: true, content: [{ type: 'text', text: 'not_found: Not found.' }, { type: 'image', data: PNG, mimeType: 'image/png' }] },
  audio: { content: [{ type: 'text', text: 'a sound' }, { type: 'audio', data: 'UklGRg==', mimeType: 'audio/wav' }] },
}

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let req
  try { req = JSON.parse(line) } catch { return }
  if (req.id === undefined) return
  if (req.method === 'initialize') {
    send({ jsonrpc: '2.0', id: req.id, result: { protocolVersion: req.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'images', version: '1.0.0' } } })
  } else if (req.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: req.id, result: { tools: Object.keys(RESULTS).map((name) => ({ name, description: name, inputSchema: { type: 'object', properties: {} } })) } })
  } else if (req.method === 'tools/call') {
    send({ jsonrpc: '2.0', id: req.id, result: RESULTS[req.params?.name] ?? { isError: true, content: [{ type: 'text', text: 'unknown tool' }] } })
  } else {
    send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'Method not found' } })
  }
})
