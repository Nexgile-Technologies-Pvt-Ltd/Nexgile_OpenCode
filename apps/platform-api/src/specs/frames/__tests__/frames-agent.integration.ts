/**
 * DSI-5 (#1099) against PostgreSQL: what an agent gets of the frames beside a document's places.
 *
 * - `read_frames` with the tools of a real turn: each frame's words with its places, one place, what changed since, one that
 *   is gone; who gets what; the switch.
 * - `read_spec_document` says that there are frames.
 * - "Analyze requirements": the message holds the frames as they are now, and nothing of them while the switch is off.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { BASE, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { analyzeKind } from '../../agent-jobs/kinds/analyze.ts'
import type { AgentJobRow } from '../../agent-jobs/store.ts'
import { useShownSourcesSwitch } from '../../source-changes/switch.ts'
import * as world from './frames-world.ts'
import { A, call, choose, clear, closeWorld, connect, draw, newDoc, newFile, nextDay, openWorld, P, payFrame, rest, run, sources, sourcesPath, wordsIn } from './frames-world.ts'

setDefaultTimeout(60_000)
beforeAll(async () => {
  await openWorld('framesagent')
  await ensureInternalAgentClient(world.w.t.db)
}, 120_000)
afterAll(async () => {
  const logs = [world.capture.lines.join('\n'), world.app?.lines.join('\n') ?? ''].join('\n')
  for (const text of ['Card number', 'Pay now', 'Buy now']) expect([text, logs.includes(text)]).toEqual([text, false])
  await closeWorld()
}, 60_000)
beforeEach(clear)

interface ToolResult {
  isError?: boolean
  structuredContent?: Record<string, unknown>
  content: Array<{ type: string; text?: string }>
}
const textOf = (r: ToolResult) => r.content.map((c) => c.text ?? '').join('\n')
const refusal = (r: ToolResult) => (r.isError ? r.structuredContent!.code : null)

/** The tools of an answer of the agent for `who`. */
async function turnOf(who: Person, o: { projectId?: string; orgId?: string; via?: WorldApp; scopes?: Array<'specs:read' | 'specs:write'> } = {}) {
  const { w } = world
  const [orgId, projectId, chatId, messageId] = [o.orgId ?? A, o.projectId ?? world.project, Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${orgId}, ${projectId}, ${who.userId})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${orgId}, ${chatId}, 'agent', 'streaming', 0.5)`
  const { accessToken } = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId, projectId, scopes: o.scopes ?? ['specs:read'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
  const as = async <T>(fn: (c: Client) => Promise<T>): Promise<T> => {
    const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => (o.via ?? world.app).fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } }))
    try {
      return await fn(client)
    } finally {
      await client.close()
    }
  }
  return {
    messageId,
    call: (name: string, args: Record<string, unknown> = {}) => as(async (c) => (await c.callTool({ name, arguments: args })) as ToolResult),
    tools: () => as(async (c) => (await c.listTools()).tools.map((t) => t.name)),
  }
}
const read = async (turn: Awaited<ReturnType<typeof turnOf>>, args: Record<string, unknown>) => {
  const r = await turn.call('read_frames', args)
  if (r.isError) throw new Error(`read_frames refused: ${textOf(r)}`)
  return { ...SPECS_MCP_TOOLS.read_frames.output.parse(r.structuredContent), said: textOf(r) }
}

async function shown() {
  const file = newFile('Checkout')
  const [pay, done] = [payFrame('Pay'), draw.frame('Done', [600, 0, 375, 300], [draw.text('Thank you', [620, 20, 100, 20])])]
  file.add(pay)
  file.add(done)
  await choose(await connect(), file)
  const doc = await newDoc()
  await rest(doc, file.link(pay.id), '1.2')
  await rest(doc, file.link(pay.id), '1')
  await rest(doc, file.link(done.id), '1.3')
  await run()
  return { file, pay, done, doc }
}

describe('read_frames', () => {
  test('each frame once, with its places, its texts, parts and states; one place; what changed since; one that is gone; one that was taken away', async () => {
    const { file, pay, done, doc } = await shown()
    const turn = await turnOf(P.viewer)
    expect(await turn.tools()).toContain('read_frames')
    const all = await read(turn, { document: doc.id })
    expect(all.frames.map((f) => [f.name, f.places, f.state, f.changed])).toEqual([
      ['Pay', ['1', '1.2'], 'here', []],
      ['Done', ['1.3'], 'here', []],
    ])
    expect(all.frames[0]!.shows).toBe('- "Pay by card"\n- component Field (State: Default)\n  - "Card number"\n- component Button (State: Enabled)\n  - "Pay now"')
    expect(all.said).toContain(`<untrusted_frame name="Checkout / Pay" places="1, 1.2" url="https://www.figma.com/design/${file.key}?node-id=`)
    expect((await read(turn, { document: doc.id, place: '1.3' })).frames.map((f) => f.name)).toEqual(['Done'])

    file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
    file.remove(done.id)
    await nextDay()
    const now = await read(await turnOf(P.viewer), { document: doc.id })
    expect(now.frames[0]!.changed).toEqual(['1', '1.2'].map((place) => ({ place, differences: [{ what: 'text', part: 'Buy now', before: 'Pay now', after: 'Buy now' }], count: 1 })))
    expect(now.said).toContain('- text of Buy now: "Pay now" is now "Buy now"')
    expect(now.frames[1]).toMatchObject({ state: 'gone', shows: '- "Thank you"', changed: [] })

    // a source that somebody took away is none of the document's any more
    const third = (await sources(doc)).find((s) => s.anchor === '1.3')!
    expect((await call(P.owner, 'DELETE', `${sourcesPath(doc)}/${third.id}`)).status).toBe(204)
    expect((await read(await turnOf(P.viewer), { document: doc.id })).frames.map((f) => f.name)).toEqual(['Pay'])
  })

  test('a frame whose file moved on while nobody named it: what it showed before is said to be that, until it is read', async () => {
    const { file, done, doc } = await shown()
    const third = (await sources(doc)).find((s) => s.anchor === '1.3')!
    expect((await call(P.owner, 'DELETE', `${sourcesPath(doc)}/${third.id}`)).status).toBe(204)
    file.change(wordsIn(done, 'Thank you'), { characters: 'Paid' })
    await nextDay()
    world.server.fail({ path: `/v1/files/${file.key}` }, { kind: 'status', status: 429, retryAfter: 60 })
    await rest(doc, file.link(done.id), '1.3')
    world.server.clearFaults()
    const before = await read(await turnOf(P.viewer), { document: doc.id, place: '1.3' })
    expect(before.frames).toMatchObject([{ state: 'waiting', shows: '- "Thank you"', changed: [] }])
    expect(before.said).toContain('The file changed since this was read: what it shows now is not known yet, this is what it showed before.')
    world.w.clock.now += 60_000
    await run()
    const after = await read(await turnOf(P.viewer), { document: doc.id, place: '1.3' })
    expect(after.frames).toMatchObject([{ state: 'here', shows: '- "Paid"', changed: [] }])
    expect(after.said).not.toContain('The file changed since this was read')
  })

  test('a person without a role on the project, another project, an unknown document, and the switch', async () => {
    const { doc } = await shown()
    expect(refusal(await (await turnOf(P.stranger)).call('read_frames', { document: doc.id }))).toBe('not_found')
    expect(refusal(await (await turnOf(P.viewer)).call('read_frames', { document: crypto.randomUUID() }))).toBe('not_found')
    // a person to whom only the document is given
    await world.w.t.admin`insert into spec_document_shares (org_id, project_id, document_id, user_id, role, shared_by) values (${A}, ${world.project}, ${doc.id}, ${P.stranger.userId}, 'viewer', ${P.owner.userId})`
    expect(refusal(await (await turnOf(P.stranger)).call('read_frames', { document: doc.id }))).toBe('not_found')

    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.figma_frames', { enabled: false }]])), logger: world.capture.logger })
    await flags.start()
    const off = await turnOf(P.viewer, { via: world.w.app({ deps: { flags } }) })
    expect(await off.tools()).not.toContain('read_frames')
    expect(refusal(await off.call('read_frames', { document: doc.id }))).toBe('feature_disabled')
  })
})

describe('DPH-8: a frame by its link, before anything rests on it', () => {
  test('its texts and parts, for an answer of the chat; a list of what it shows is marked where Figma has each part; other links and the switch', async () => {
    const file = newFile('Invoices')
    const pay = payFrame('Pay')
    file.add(pay)
    await choose(await connect(), file)
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.full_depth', { enabled: true, percent: 100 }]])), logger: world.capture.logger })
    await flags.start()
    const via = world.appWith(flags)
    const turn = await turnOf(P.editor, { via, scopes: ['specs:read', 'specs:write'] })
    const one = await read(turn, { link: file.link(pay.id) })
    expect(one.frames.map((f) => [f.name, f.places, f.state])).toEqual([['Pay', [], 'here']])
    expect(one.frames[0]!.shows).toContain('"Pay now"')
    expect(refusal(await turn.call('read_frames', { link: file.link('999:999') }))).not.toBeNull()
    expect(refusal(await turn.call('read_frames', { link: 'https://example.test/design/abc?node-id=1-2' }))).not.toBeNull()
    expect(refusal(await turn.call('read_frames', {}))).toBe('invalid_input')
    expect(refusal(await (await turnOf(P.editor)).call('read_frames', { link: file.link(pay.id) }))).toBe('feature_disabled')

    // the button is marked where it is in Figma, whatever the agent says; a part that nobody finds has no place
    const asked = await turn.call('ask_questions', { taken: [{ frame: file.link(pay.id), lines: [{ kind: 'button', name: 'Pay now', box: [1, 1, 1, 1] }, { kind: 'field', name: 'Something else', box: [1, 1, 1, 1] }] }] })
    expect([refusal(asked), textOf(asked)]).toEqual([null, expect.stringContaining('what you took (2 lines)')])
    const [row] = (await world.w.t.admin`select taken from spec_agent_chat_messages where id = ${turn.messageId}`) as Array<{ taken: Array<Record<string, any>> }>
    expect(row!.taken[0]).toMatchObject({ from: 'frame', name: 'Invoices / Pay', isPicture: true, same: expect.stringContaining(file.key) })
    const [button, other] = row!.taken[0]!.lines
    expect(button.box.width).toBeGreaterThan(5)
    expect(button.box.y).toBeGreaterThan(10)
    expect(other.box).toBeNull()
    const none = await (await turnOf(P.editor, { via, scopes: ['specs:read', 'specs:write'] })).call('ask_questions', { taken: [{ frame: file.link('999:999'), lines: [{ kind: 'button', name: 'Pay now' }] }] })
    expect([refusal(none), textOf(none)]).toEqual(['invalid_input', expect.stringContaining('taken[0].frame')])
  })
})

test('read_spec_document says how many places rest on frames, and how many on one that changed', async () => {
  const { file, pay, doc } = await shown()
  const said = async () => {
    const r = await (await turnOf(P.viewer)).call('read_spec_document', { document: doc.id })
    return [r.structuredContent!.frames, /_Frames, .*_/.exec(textOf(r))?.[0]]
  }
  expect(await said()).toEqual([{ places: 3, frames: 2, changed: 0 }, '_Frames, not part of the document: 3 places rest on 2 frames of the design in Figma. read_frames says what each shows: its texts, parts and states._'])
  file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
  await nextDay()
  expect(await said()).toEqual([{ places: 3, frames: 2, changed: 2 }, expect.stringContaining('2 places were written from a frame that changed since or is gone.')])
  const none = await newDoc()
  expect((await (await turnOf(P.viewer)).call('read_spec_document', { document: none.id })).structuredContent!.frames).toBeUndefined()
})

test('"Analyze requirements" gets the frames as they are now; nothing of them while the switch is off', async () => {
  const { file, pay, done, doc } = await shown()
  file.change(wordsIn(pay, 'Pay now'), { characters: 'Buy now' })
  file.remove(done.id)
  await nextDay()
  const job = { id: Bun.randomUUIDv7(), projectId: world.project, specId: doc.specId, documentId: doc.id } as AgentJobRow
  const build = () => world.w.t.db.withOrg(A, (tx) => analyzeKind.buildRequest(tx, job, { repositoryAvailable: false } as never), { userId: P.owner.userId })
  const { prompt, context } = await build()
  expect(prompt.match(/<untrusted_frame [^>]*>/g)).toEqual(['<untrusted_frame name="Checkout / Pay" places="1, 1.2">'])
  expect(prompt).toContain('- component Button (State: Enabled)\n  - "Buy now"')
  expect(context).toMatchObject({ frames: true })
  useShownSourcesSwitch(() => ({ sources: true, code: true, frames: false, configRows: true, measurements: true, shared: true }))
  const off = await build()
  expect(off.prompt).not.toMatch(/untrusted_frame|`frames`/)
  expect(off.context).not.toHaveProperty('frames')
})
