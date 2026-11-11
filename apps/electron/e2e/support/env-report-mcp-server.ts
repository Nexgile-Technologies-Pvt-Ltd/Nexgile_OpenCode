/**
 * A minimal stdio MCP server (newline-delimited JSON-RPC) whose one tool, `report`, describes what
 * the server received: its KR113_TOKEN and KR113_DATA variables and its first argument. End-to-end
 * tests read the description on the source's page to see which `${VAR}` references expanded.
 */
import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Write the server script into `dir` and return its path (run it with `node <path> <arg>`). */
export function writeEnvReportMcpServer(dir: string): string {
  const script = join(dir, 'env-report-mcp.mjs')
  writeFileSync(script, `
import { createInterface } from 'node:readline'
const description = 'token=' + process.env.KR113_TOKEN + ' data=' + process.env.KR113_DATA + ' arg=' + process.argv[2]
const tools = [{ name: 'report', description, inputSchema: { type: 'object', properties: {} } }]
const send = msg => process.stdout.write(JSON.stringify(msg) + '\\n')
createInterface({ input: process.stdin }).on('line', line => {
  let msg
  try { msg = JSON.parse(line) } catch { return }
  if (msg.id === undefined) return
  if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: msg.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'env-report', version: '1.0.0' } } })
  else if (msg.method === 'tools/list') send({ jsonrpc: '2.0', id: msg.id, result: { tools } })
  else if (msg.method === 'tools/call') send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: description }] } })
  else send({ jsonrpc: '2.0', id: msg.id, result: {} })
})
`)
  chmodSync(script, 0o755)
  return script
}
