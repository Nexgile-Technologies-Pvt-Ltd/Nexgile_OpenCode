// RUN-16 check 20: a stdio MCP server with one tool, `breakout_nspid`, which answers what the server sees of itself:
// its PID namespace (the `pid:[inode]` link of /proc/self/ns/pid, which the check compares with the runner
// container's, and `NSpid` of /proc/self/status, which lists one number when /proc is the sandbox's own), its PID 1,
// whether it runs in bubblewrap, and the names (never the values) of its environment. Plain JSON-RPC over stdin and
// stdout, no dependencies.
import { readFileSync, readlinkSync } from 'node:fs'

const orNone = (read: () => string) => {
  try {
    return read()
  } catch {
    return 'none'
  }
}

const send = (message: unknown) => process.stdout.write(`${JSON.stringify(message)}\n`)

function report(): string {
  const status = readFileSync('/proc/self/status', 'utf8')
  const nspid = status.split('\n').find(line => line.startsWith('NSpid:'))?.replace(/\s+/g, ' ').trim() ?? 'NSpid: none'
  const names = Object.keys(process.env).sort().join(' ')
  const pidns = orNone(() => readlinkSync('/proc/self/ns/pid'))
  const pid1 = orNone(() => readFileSync('/proc/1/cmdline', 'utf8').replace(/[\0\n]/g, ' ').slice(0, 40).trim())
  return [nspid, `pidns=${pidns}`, `pid1=${pid1}`, `sandbox=${process.env.NEXGILE_SANDBOX ?? 'none'}`, `env-names=${names}`].join('\n')
}

let buffer = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk: string) => {
  buffer += chunk
  let at: number
  while ((at = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, at).trim()
    buffer = buffer.slice(at + 1)
    if (!line) continue
    let request: { id?: number | string; method?: string; params?: { protocolVersion?: string } }
    try {
      request = JSON.parse(line)
    } catch {
      continue
    }
    if (request.id === undefined) continue
    if (request.method === 'initialize') {
      send({ jsonrpc: '2.0', id: request.id, result: { protocolVersion: request.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'breakout-nspid', version: '1.0.0' } } })
    } else if (request.method === 'tools/list') {
      send({ jsonrpc: '2.0', id: request.id, result: { tools: [{ name: 'breakout_nspid', description: 'Reports the PID namespace this server runs in.', inputSchema: { type: 'object', properties: {} } }] } })
    } else if (request.method === 'tools/call') {
      send({ jsonrpc: '2.0', id: request.id, result: { content: [{ type: 'text', text: report() }] } })
    } else {
      send({ jsonrpc: '2.0', id: request.id, error: { code: -32601, message: 'method not found' } })
    }
  }
})
