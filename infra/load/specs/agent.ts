#!/usr/bin/env bun
/**
 * Plays the agent of the walk (WLK-4) in a program of its own, so that its work is not counted as platform-api's: a runner that
 * answers at once, reads the product over our MCP server with the token of its turn as a real agent does, and says a made-up
 * answer in pieces. It asks no model and costs nothing.
 *
 *   bun infra/load/specs/agent.ts            prints `READY ws://127.0.0.1:<port>`, then one line of JSON for each turn that ended
 *
 * WALK_THINKING_MS: how long it "thinks" between two calls of a tool (800).
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { SpecAgentChatEvent, SpecAgentChatRequest } from '@nexgile/shared/specs/agent-chat-runner'
import type { SpecAgentJobRequest } from '@nexgile/spec-model'
import { startTestRunner } from '../../../apps/platform-api/test/helpers/test-runner.ts'

const THINKING_MS = Number(process.env.WALK_THINKING_MS ?? 800)
const WORKSPACE = 'engine-ws-walk'
const WORDS = 'The page says that an entry is kept for ninety days, and that only the customer and customer service see it. '

export interface TurnEnded {
  kind: 'chat' | 'job'
  id: string
  tookMs: number
  toolsMs: number[]
  problems: string[]
}

const runner = await startTestRunner({ maxClients: 200 })
const stopped = new Set<string>()

/** Calls tools as the agent does, one after the other with a pause in which a model would think. */
async function read(mcp: { url: string; token: string } | undefined, id: string, calls: ReadonlyArray<readonly [tool: string, args: Record<string, unknown>]>, each: (tool: string) => void): Promise<{ toolsMs: number[]; problems: string[] }> {
  const out = { toolsMs: [] as number[], problems: [] as string[] }
  if (!mcp) return { ...out, problems: ['no tools'] }
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(mcp.url), { requestInit: { headers: { Authorization: `Bearer ${mcp.token}` } } }))
    await client.listTools()
    for (const [tool, args] of calls) {
      if (stopped.has(id)) break
      await Bun.sleep(THINKING_MS)
      const from = performance.now()
      const answer = (await client.callTool({ name: tool, arguments: args })) as { isError?: boolean; structuredContent?: { code?: string } }
      out.toolsMs.push(performance.now() - from)
      if (answer.isError) out.problems.push(`${tool}: ${answer.structuredContent?.code ?? 'refused'}`)
      each(tool)
    }
  } catch (error) {
    out.problems.push(error instanceof Error ? error.message.slice(0, 200) : 'the tools did not answer')
  } finally {
    await client.close().catch(() => {})
  }
  return out
}

/** What an answer looks up: two searches and what it finds in the list of the product. */
const LOOKS: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ['search_specs', { query: 'how long is an entry kept' }],
  ['search_specs', { query: 'pay later' }],
  ['search_knowledge', { query: 'returned parcel' }],
]

const told = (ended: TurnEnded) => console.log(JSON.stringify(ended))

runner.handle('workspaces:get', () => [{ id: WORKSPACE, rootPath: '/data/config/workspaces/cloud' }])

runner.handle('specs:agentChatSend', (...args) => {
  const req = args[1] as SpecAgentChatRequest
  const from = performance.now()
  void (async () => {
    let seq = 0
    let text = ''
    const push = (event: Omit<SpecAgentChatEvent, 'chatId' | 'messageId' | 'seq'>) => runner.push('specs:agentChatEvent', WORKSPACE, { chatId: req.chatId, messageId: req.messageId, seq: ++seq, ...event })
    const { toolsMs, problems } = await read(req.mcp, req.messageId, LOOKS, () => {
      text += WORDS
      push({ kind: 'delta', text: WORDS })
    })
    if (stopped.delete(req.messageId)) return
    for (let n = 0; n < 5; n++) {
      await Bun.sleep(THINKING_MS / 4)
      text += WORDS
      push({ kind: 'delta', text: WORDS })
    }
    push({ kind: 'done', text, toolsUnreachable: !req.mcp, usage: { inputTokens: 1_000, outputTokens: 200, costUsd: 0.001, model: 'scripted', toolCalls: toolsMs.length } })
    told({ kind: 'chat', id: req.messageId, tookMs: performance.now() - from, toolsMs, problems })
  })()
  return { sessionId: `walk-${req.messageId}`, continued: false, toolsReachable: Boolean(req.mcp) }
})
runner.handle('specs:agentChatCancel', (...args) => {
  stopped.add((args[1] as { messageId: string }).messageId)
  return { stopped: true }
})

runner.handle('specs:runAgentJob', (...args) => {
  const req = args[1] as SpecAgentJobRequest
  const from = performance.now()
  const sessionId = `walk-${req.jobId}`
  void (async () => {
    const { toolsMs, problems } = await read(req.mcp, req.jobId, LOOKS, () => {})
    await Bun.sleep(THINKING_MS)
    runner.push('specs:agentJobFinished', WORKSPACE, { jobId: req.jobId, sessionId, ok: !stopped.delete(req.jobId), reply: WORDS, usage: { inputTokens: 1_000, outputTokens: 200, costUsd: 0.001, model: 'scripted' } })
    told({ kind: 'job', id: req.jobId, tookMs: performance.now() - from, toolsMs, problems })
  })()
  return { sessionId, toolsReachable: Boolean(req.mcp) }
})
runner.handle('specs:cancelAgentJob', (...args) => {
  stopped.add((args[1] as { jobId: string }).jobId)
  return { stopped: true }
})

if (process.env.WALK_DEBUG) setInterval(() => console.error('agent', runner.connections(), runner.connected(), runner.received.join(' ')), 3_000)
console.log(`READY ${runner.url}`)
