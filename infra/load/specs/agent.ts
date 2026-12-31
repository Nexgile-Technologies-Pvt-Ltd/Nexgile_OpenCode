#!/usr/bin/env bun
/**
 * Plays the agent of the walk (WLK-4) in a program of its own, so that its work is not counted as platform-api's: a runner that
 * answers at once, reads the product over our MCP server with the token of its turn as a real agent does, and says a made-up
 * answer in pieces. It asks no model and costs nothing.
 *
 *   bun infra/load/specs/agent.ts            prints `READY ws://127.0.0.1:<port>`, then one line of JSON for each turn that ended
 *
 * To a branch of a long run (WHL-3) it is the agent that writes the pages: one after the other, as its prompt asks for them. The same for the
 * answer that writes the designs of a branch's features after it (DGN-3).
 *
 * WALK_THINKING_MS: how long it "thinks" between two calls of a tool (800). WALK_PAGE_MS: how long it writes a page of a run (5000).
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { SpecAgentChatEvent, SpecAgentChatRequest } from '@nexgile/shared/specs/agent-chat-runner'
import type { SpecAgentJobRequest } from '@nexgile/spec-model'
import { saidIn } from '../../../apps/platform-api/test/helpers/branch-prompt.ts'
import { designsAsked, designText } from '../../../apps/platform-api/test/helpers/design-answers.ts'
import { startTestRunner } from '../../../apps/platform-api/test/helpers/test-runner.ts'

const THINKING_MS = Number(process.env.WALK_THINKING_MS ?? 800)
const PAGE_MS = Number(process.env.WALK_PAGE_MS ?? 5_000)
const WORKSPACE = 'engine-ws-walk'
const WORDS = 'The page says that an entry is kept for ninety days, and that only the customer and customer service see it. '

export interface TurnEnded {
  kind: 'chat' | 'job' | 'branch'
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

type Called = { isError?: boolean; structuredContent?: { code?: string; details?: { skills?: Array<{ name: string }> } } }

/**
 * Writes what the prompt of a branch says that is left. A call that did not come through is made again, as an agent does it: the server may have
 * kept the page before it was gone, and says so then. It ends when its time is over, with what it has; the run goes on in another answer.
 */
async function writePages(req: SpecAgentChatRequest, pages: ReturnType<typeof saidIn>['left'], links: readonly string[]): Promise<void> {
  const from = performance.now()
  const ended: TurnEnded = { kind: 'branch', id: req.messageId, tookMs: 0, toolsMs: [], problems: [] }
  let seq = 0
  const push = (event: Omit<SpecAgentChatEvent, 'chatId' | 'messageId' | 'seq'>) => runner.push('specs:agentChatEvent', WORKSPACE, { chatId: req.chatId, messageId: req.messageId, seq: ++seq, ...event })
  const usage = () => ({ inputTokens: 1_000, outputTokens: 200, costUsd: ended.toolsMs.length / 1_000, model: 'scripted', toolCalls: ended.toolsMs.length })
  const isOver = () => stopped.has(req.messageId) || performance.now() - from > req.timeoutMs
  const call = async (name: string, args: Record<string, unknown>): Promise<Called | null> => {
    for (let tries = 1; !isOver(); tries++) {
      const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
      const began = performance.now()
      try {
        await client.connect(new StreamableHTTPClientTransport(new URL(req.mcp!.url), { requestInit: { headers: { Authorization: `Bearer ${req.mcp!.token}` } } }))
        const answer = (await client.callTool({ name, arguments: args })) as Called
        ended.toolsMs.push(performance.now() - began)
        if (answer.structuredContent?.code !== 'unavailable' && answer.structuredContent?.code !== 'internal') return answer
      } catch (error) {
        if (tries === 40) ended.problems.push(`${name}: ${error instanceof Error ? error.message.slice(0, 200) : 'no answer'}`)
      } finally {
        await client.close().catch(() => {})
      }
      if (tries === 40) return null
      await Bun.sleep(1_000)
    }
    return null
  }
  push({ kind: 'delta', text: 'I read the code. ' })
  const designs = new Map(designsAsked(req.prompt).map((one) => [one.name, one]))
  for (const [n, { title, kind, name }] of pages.entries()) {
    const until = performance.now() + PAGE_MS * (0.7 + 0.6 * Math.random())
    while (performance.now() < until && !isOver()) await Bun.sleep(Math.min(500, Math.max(1, until - performance.now())))
    const isDesign = kind === 'system_design'
    const link = links[n % Math.max(1, links.length)]
    const text = `${WORDS.repeat(12)}${link ? `It works with [[${link}]].` : ''}`
    const open = designs.get(name ?? '')?.open ?? []
    const page = {
      type: kind,
      title: isDesign ? `${title} design` : title,
      summary: 'From the code',
      markdown: isDesign ? designText(text) : `## Overview\n\n${text}\n`,
      ...(isDesign ? { scope: 'service' } : {}),
      ...(name ? { name } : {}),
      ...(open.length > 0 ? { open } : {}),
    }
    let answer = await call('propose_document', page)
    if (answer?.structuredContent?.code === 'rules_not_read') {
      const project = /\b(?:WALK|MORE\d)\b/.exec(req.prompt)?.[0]
      for (const { name } of answer.structuredContent.details?.skills ?? []) await call('read_skill', { project, skill: name })
      answer = await call('propose_document', page)
    }
    if (isOver()) break
    if (answer?.isError) ended.problems.push(`propose_document: ${answer.structuredContent?.code ?? 'refused'}`)
    push({ kind: 'delta', text: `${page.title} is written. ` })
  }
  ended.tookMs = performance.now() - from
  told(ended)
  if (stopped.delete(req.messageId)) return
  const commits = { commits: { [req.repositories?.[0] ?? '']: 'c'.repeat(40) } }
  if (performance.now() - from > req.timeoutMs) push({ kind: 'error', error: 'timeout', usage: usage(), toolsUnreachable: false, ...commits } as never)
  else push({ kind: 'done', text: 'The pages are proposed.', usage: usage(), toolsUnreachable: false, ...commits } as never)
}

runner.handle('specs:agentChatSend', (...args) => {
  const req = args[1] as SpecAgentChatRequest
  const from = performance.now()
  const said = saidIn(req.prompt)
  if (said.left.length > 0 && req.mcp) {
    void writePages(req, said.left, [...said.features, ...said.others])
    return { sessionId: `walk-${req.messageId}`, continued: false, toolsReachable: true }
  }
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
