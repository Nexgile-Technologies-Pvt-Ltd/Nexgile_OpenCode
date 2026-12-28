/** An MCP server over its standard input and output, as small as a test needs it. Its first argument says which one it is. */
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const [kind = 'newer', starts] = process.argv.slice(2)
if (starts) appendFileSync(starts, `${process.pid}\n`)
if (kind === 'broken') {
  console.error('There is no such folder: /nowhere')
  process.exit(3)
}

const say = (message: Record<string, unknown>) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
const isOlder = kind !== 'newer'
let isGreeted = false
let answers = 0
/** The call that waits for the answer of a person. */
let asking: unknown = null
/** Calls that nobody waits for any more. */
const calledOff: unknown[] = []
console.log('Welcome to the made-up server.')
console.error('It writes here what it does.')

createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params, result } = JSON.parse(line)
  if (method === undefined) return say({ id: asking, result: { content: [], structuredContent: { said: result } } })
  if (method === 'notifications/cancelled') return void calledOff.push(params.requestId)
  if (id === undefined) return
  if (!isOlder) {
    if (method === 'server/discover') return say({ id, result: { resultType: 'complete', supportedVersions: ['2026-07-28'], capabilities: { tools: {} } } })
  } else if (method === 'initialize') {
    isGreeted = true
    return void setTimeout(say, kind === 'slow' ? 200 : 0, { id, result: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: kind, version: '1' } } })
  } else if (!isGreeted) {
    if (kind === 'fragile') process.exit(1)
    return kind === 'silent' ? undefined : say({ id, error: { code: -32602, message: 'Say hello first.' } })
  }
  const { name, arguments: input } = params ?? {}
  const done = (structuredContent: unknown) => say({ id, result: { ...(!isOlder && { resultType: 'complete' }), content: [], structuredContent } })
  if (name === 'env') return done(Object.keys(process.env).sort())
  if (name === 'count') return done({ pid: process.pid, answers: ++answers, calledOff })
  if (name === 'later') return void setTimeout(done, input.ms, { value: input.value })
  if (name === 'end') {
    console.error('The disk is full.')
    process.exit(7)
  }
  if (name === 'ask') {
    asking = id
    return say({ id: 'q-1', method: 'elicitation/create', params: { message: 'Which floor?' } })
  }
  if (name !== 'never') say({ id, error: { code: -32601, message: 'There is no such thing.' } })
})
