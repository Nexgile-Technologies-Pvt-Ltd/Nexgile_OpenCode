/**
 * HND-01 with a real model: a coding agent driven by DeepSeek (`deepseek-chat`) works through the Specs MCP endpoint
 * as Dana, with a real OAuth grant and the MCP SDK's client over `POST /mcp`. The agent is given the server's own
 * instructions and the tools exactly as `tools/list` describes them (names, descriptions, input schemas), and is told
 * to find its open item, read it, start it and say what it will change first. The test checks what Dana's team would
 * see: the item In progress and assigned to Dana with history from the MCP client ("via Nexgile Code desktop app",
 * HND-01), the agent's comment stored with the source `mcp` and that name, and one `mcp.tool_called` audit event per
 * call naming the client.
 *
 * Skipped without DEEPSEEK_API_KEY, so `bun test`, `test:platform` and CI never need it; the key is read from the
 * environment and never printed. Run with TEST_DATABASE_URL and the key set:
 *
 *   bun test ./apps/platform-api/test/mcp-deepseek.integration.ts
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { SPECS_MCP_INSTRUCTIONS } from '../src/mcp/instructions.ts'
import { FIRST_PARTY_SEED } from '../src/modules/oauth/clients.ts'
import { startCollab, type CollabService } from '../src/specs/collab/index.ts'
import { createSpecsFixture, type SpecsFixture } from '../src/specs/__tests__/fixtures.ts'
import { updateWorkItem } from '../src/specs/work-items/service.ts'
import { createWorkItemsFixture, type WorkItemsFixture } from '../src/specs/work-items/__tests__/fixtures.ts'
import { issueTestGrant } from './helpers/oauth.ts'
import { BASE, orgsWorld, type OrgsWorld } from './helpers/two-orgs.ts'

setDefaultTimeout(300_000)

const KEY = process.env.DEEPSEEK_API_KEY ?? ''
const DEEPSEEK = 'https://api.deepseek.com'
const MODEL = 'deepseek-chat'
const CLIENT = { name: 'DeepSeek e2e agent', version: '0.3.0' }

let w: OrgsWorld
let f: SpecsFixture
let items: WorkItemsFixture
let collab: CollabService

describe.skipIf(!KEY)('a DeepSeek agent working on a work item through /mcp', () => {
  beforeAll(async () => {
    w = await orgsWorld()
    collab = await startCollab({ db: w.t.db, config: w.config.specsCollab, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
    f = await createSpecsFixture(w.t.db)
    items = await createWorkItemsFixture(w.t.db, f)
    // NEX-2 is Dana's, as an owner assigns it in the web app
    const nex2 = items.items[items.keys[1]!]!
    await f.inA((tx) => updateWorkItem(tx, { audit: f.ctx.audit, now: Date.now }, f.people.owner, nex2.id, { assigneeId: f.people.editor.userId }), f.people.owner.userId)
    await w.t.admin`update users set display_name = 'Dana Editor' where id = ${f.people.editor.userId}`
  }, 180_000)

  afterAll(async () => {
    await collab?.close()
    await w?.close()
  })

  test('lists its items, reads NEX-2, sets it In progress and comments what it will do first', async () => {
    const dana = f.people.editor
    const key = items.keys[1]!
    const item = items.items[key]!
    const grant = await issueTestGrant({ db: w.t.db, userId: dana.userId, scopes: ['specs:read', 'specs:write'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const client = new Client(CLIENT)
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
        fetch: (url, init) => w.fetch(String(url), init),
        requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } },
      }),
    )
    const calls: Array<{ tool: string; args: Record<string, unknown>; code: string | null }> = []
    type Message = { role: string; content: string | null; tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>; tool_call_id?: string }
    const messages: Message[] = []
    const started = performance.now()
    try {
      const instructions = client.getInstructions() ?? ''
      expect(instructions).toBe(SPECS_MCP_INSTRUCTIONS)
      // the model sees the tools as tools/list describes them
      const { tools: listed } = await client.listTools()
      const tools = listed.map((t) => {
        const { $schema: _ignored, ...parameters } = t.inputSchema as Record<string, unknown>
        return { type: 'function', function: { name: t.name, description: t.description ?? '', parameters } }
      })
      messages.push(
        {
          role: 'system',
          content: [
            `You are a coding agent working for Dana Editor, connected to the Nexgile Specs MCP server. The server's instructions:\n${instructions}`,
            '',
            'Your task now: find your open work item with list_work_items, read it with get_work_item, set it to in_progress with update_work_item_status, then add one comment with add_comment saying in one or two sentences what you will change first, based on its brief. Give each write a new requestId. Do not change anything else. When you are done, answer with one sentence and no tool call.',
          ].join('\n'),
        },
        { role: 'user', content: 'Start on your work item.' },
      )

      for (let turn = 0; turn < 10; turn++) {
        const res = await fetch(`${DEEPSEEK}/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
          body: JSON.stringify({ model: MODEL, messages, tools, tool_choice: 'auto', temperature: 0 }),
          signal: AbortSignal.timeout(90_000),
        })
        expect(res.status).toBe(200)
        const body = (await res.json()) as { choices: Array<{ message: Message }> }
        const message = body.choices[0]!.message
        messages.push({ role: 'assistant', content: message.content ?? '', ...(message.tool_calls ? { tool_calls: message.tool_calls } : {}) })
        if (!message.tool_calls?.length) break
        for (const call of message.tool_calls) {
          const args = JSON.parse(call.function.arguments || '{}') as Record<string, unknown>
          const result = (await client.callTool({ name: call.function.name, arguments: args })) as { isError?: boolean; structuredContent?: Record<string, unknown>; content: Array<{ text?: string }> }
          const code = result.isError ? String(result.structuredContent?.code ?? 'error') : null
          calls.push({ tool: call.function.name, args, code })
          messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result.structuredContent ?? { text: result.content[0]?.text ?? '' }) })
        }
      }
    } finally {
      await client.close()
    }
    const seconds = ((performance.now() - started) / 1000).toFixed(1)
    // evidence: what the model did (never the key or the token); comment bodies cut short
    const shown = calls.map((c) => ({ ...c, args: Object.fromEntries(Object.entries(c.args).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 160) : v])) }))
    console.log(`[hnd01-deepseek] ${MODEL}, ${seconds} s, ${calls.length} tool calls: ${JSON.stringify(shown)}`)
    console.log(`[hnd01-deepseek] last answer: ${JSON.stringify(messages[messages.length - 1]?.content ?? '').slice(0, 300)}`)

    // it used the four tools in order, on NEX-2, and every call succeeded
    const order = calls.map((c) => c.tool)
    for (const tool of ['list_work_items', 'get_work_item', 'update_work_item_status', 'add_comment']) expect(order).toContain(tool)
    expect(order.indexOf('list_work_items')).toBeLessThan(order.indexOf('get_work_item'))
    expect(order.indexOf('get_work_item')).toBeLessThan(order.indexOf('update_work_item_status'))
    expect(calls.every((c) => c.code === null)).toBe(true)
    const status = calls.find((c) => c.tool === 'update_work_item_status')!
    expect(status.args).toMatchObject({ item: key, status: 'in_progress' })
    const comment = calls.find((c) => c.tool === 'add_comment')!
    expect(comment.args.item).toBe(key)
    expect(calls.filter((c) => ['update_work_item_status', 'link_pull_request', 'add_comment', 'suggest_spec_change'].includes(c.tool))).toHaveLength(2)

    // what the team sees: In progress, Dana's, history and comment from the MCP client
    const [row] = (await w.t.admin`select status, assignee_user_id from work_items where id = ${item.id}`) as Array<{ status: string; assignee_user_id: string }>
    expect(row).toEqual({ status: 'in_progress', assignee_user_id: dana.userId })
    const events = (await w.t.admin`
      select source, source_ref, new from work_item_events where item_id = ${item.id} and field = 'status' order by at, id`) as Array<{ source: string; source_ref: string | null; new: unknown }>
    // HND-01: "via Nexgile Code desktop app", the grant's registered client, not the name initialize gave
    expect(events.at(-1)).toEqual({ source: 'mcp', source_ref: FIRST_PARTY_SEED.clientName, new: 'in_progress' })
    const comments = (await w.t.admin`select source, source_ref, body, author_user_id from work_item_comments where item_id = ${item.id}`) as Array<{ source: string; source_ref: string | null; body: string; author_user_id: string }>
    expect(comments).toEqual([{ source: 'mcp', source_ref: FIRST_PARTY_SEED.clientName, body: comment.args.body as string, author_user_id: dana.userId }])

    // one audit event per call, naming the client the agent connected as, with no comment text
    const audited = (await w.t.admin`
      select details, outcome from audit_events where action = 'mcp.tool_called' and details->>'grantId' = ${grant.grantId} order by occurred_at, id`) as Array<{
      details: Record<string, unknown>
      outcome: string
    }>
    expect(audited.map((a) => a.details.tool)).toEqual(order)
    expect(audited.every((a) => a.outcome === 'success' && a.details.clientName === CLIENT.name && a.details.clientVersion === CLIENT.version)).toBe(true)
    expect(JSON.stringify(audited)).not.toContain(comment.args.body as string)
  })
})
