import { describe, expect, it } from 'bun:test'
import { SPEC_COLLAB_FIELD, yjsAdapter } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { changedTexts, docHash, EditTracker, editorLine, LOCAL_EDIT, linesIn, peopleFor, personFor, rewriteLine, seedLines } from '../driver/coediting.ts'
import { answeredTurns, startForwarder } from '../driver/forwarder.ts'
import { argumentsFor, ITEMS_PER_CLIENT, MCP_MIX, toolAt } from '../driver/mcp.ts'
import { editorsPerDocument, planL6 } from '../scenarios/L6-coediting.ts'
import { mcpLimits, overLimits, planL7 } from '../scenarios/L7-mcp.ts'
import { coeditProcesses, coeditShares, mergeCoediting, mergeParts, planGA } from '../scenarios/GA.ts'
import { assignConnections, planL2 } from '../scenarios/L2-gateway.ts'
import type { ScenarioRun } from '../scenarios/types.ts'

describe('L6 co-editing', () => {
  it('plans 200 documents of 10 editors and 5 of 25 at full scale, at least one of each when scaled down', () => {
    expect(planL6(1)).toEqual({ documentsOf10: 200, documentsOf25: 5, documents: 205, editors: 2125, editsPerEditorPerSecond: 1 })
    expect(planL6(0.05)).toMatchObject({ documentsOf10: 10, documentsOf25: 1, editors: 125 })
    expect(editorsPerDocument(planL6(0.05))).toEqual([25, ...Array.from({ length: 10 }, () => 10)])
  })

  it('spreads people so a document never has one twice and nobody holds more than the sockets allowed', () => {
    const perDoc = editorsPerDocument(planL6(1))
    const people = peopleFor(perDoc, 10, 200)
    expect(people).toBe(200)
    const sockets = new Map<number, number>()
    let start = 0
    for (const n of perDoc) {
      const mine = Array.from({ length: n }, (_, i) => personFor(start, i, people))
      expect(new Set(mine).size).toBe(n)
      for (const p of mine) sockets.set(p, (sockets.get(p) ?? 0) + 1)
      start += n
    }
    // 2,125 sockets over 200 people: 11 at the most, under SPC-02's 20 per person
    expect(Math.max(...sockets.values())).toBeLessThanOrEqual(11)
    expect(peopleFor(editorsPerDocument(planL6(0.05)), 10, 200)).toBe(25)
  })

  it("rewrites an editor's own line with one small update, which another copy reads back", () => {
    const kind = 'requirements' as const
    const a = yjsAdapter.fromMarkdown('# Title\n\nIntro.\n', kind)
    const b = new Y.Doc()
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
    const sizes: number[] = []
    a.on('update', (u: Uint8Array) => {
      sizes.push(u.byteLength)
      Y.applyUpdate(b, u)
    })
    seedLines(a, kind, 3)
    seedLines(a, kind, 3)
    expect([...linesIn(b.getXmlFragment(SPEC_COLLAB_FIELD).toString())]).toEqual([
      [1, 0],
      [2, 0],
      [3, 0],
    ])
    sizes.length = 0
    expect(rewriteLine(a, kind, 2, 1)).toBe(true)
    expect(rewriteLine(a, kind, 2, 10)).toBe(true)
    expect(rewriteLine(a, kind, 4, 1)).toBe(false)
    expect(sizes.every((s) => s < 100)).toBe(true)
    expect(linesIn(b.getXmlFragment(SPEC_COLLAB_FIELD).toString()).get(2)).toBe(10)
    expect(yjsAdapter.toMarkdown(b, kind)).toContain(editorLine(2, 10))
    expect(docHash(a, kind)).toBe(docHash(b, kind))
    // a copy that missed the last edit hashes differently
    const c = new Y.Doc()
    Y.applyUpdate(c, Y.encodeStateAsUpdate(b))
    rewriteLine(a, kind, 1, 1)
    expect(docHash(c, kind)).not.toBe(docHash(a, kind))
  })

  it('times an edit to its last receiver, and a later edit seen first covers the earlier ones', () => {
    const done: number[] = []
    const t = new EditTracker((ms) => done.push(ms))
    t.sent(0, 1, 1, 1000, [2, 3])
    t.sent(0, 1, 2, 2000, [2, 3])
    t.sent(0, 2, 1, 1500, [])
    expect(t.outstanding).toBe(2)
    t.seen(0, 2, 1, 1, 1100)
    expect(done).toEqual([])
    // receiver 3 first sees edit 2 (edit 1 merged into it): both done for 3
    t.seen(0, 3, 1, 2, 2050)
    expect(done).toEqual([1050])
    t.seen(0, 2, 1, 2, 2200)
    t.seen(0, 2, 1, 1, 2300)
    expect(done).toEqual([1050, 200])
    expect(t.outstanding).toBe(0)
  })
})

describe("the co-editing driver's reading of updates", () => {
  it('reads only the paragraph an edit changed, and the whole document on the first sync', () => {
    const kind = 'requirements' as const
    const sender = new Y.Doc()
    seedLines(sender, kind, 30)
    const receiver = new Y.Doc()
    receiver.getXmlFragment(SPEC_COLLAB_FIELD)
    const seen: string[][] = []
    receiver.on('afterTransaction', (tr: Y.Transaction) => {
      if (tr.origin !== LOCAL_EDIT && tr.changed.size > 0) seen.push(changedTexts(tr))
    })
    Y.applyUpdate(receiver, Y.encodeStateAsUpdate(sender))
    expect(linesIn(seen[0]!.join('')).size).toBe(30)
    const before = Y.encodeStateVector(sender)
    expect(rewriteLine(sender, kind, 7, 3)).toBe(true)
    Y.applyUpdate(receiver, Y.encodeStateAsUpdate(sender, before))
    const edit = seen.at(-1)!
    expect([...linesIn(edit.join(''))]).toEqual([[7, 3]])
    expect(edit.join('').length).toBeLessThan(100)
  })
})

describe('L7 MCP', () => {
  it('plans 100 clients at 2 requests/s, and one call in five changes a status', () => {
    expect(planL7(1)).toEqual({ clients: 100, requestsPerClientPerSecond: 2 })
    expect(planL7(0.05).clients).toBe(5)
    expect(MCP_MIX.filter((t) => t === 'update_work_item_status')).toHaveLength(1)
    expect([0, 1, 2, 3, 4, 5].map(toolAt)).toEqual(['list_work_items', 'get_work_item', 'get_work_item', 'list_work_items', 'update_work_item_status', 'list_work_items'])
  })

  it("names HND-01's limits the planned load would hit, and none with the local rate factor", () => {
    const prod = mcpLimits({})
    expect(prod).toMatchObject({ callsPerHourPerGrant: 600, writesPerHourPerGrant: 60, callsPerHourPerUser: 1200, requestsPerMinutePerAddress: 600 })
    const why = overLimits(planL7(1), prod)
    expect(why).toContain('7200 tool calls an hour per client is over 600 per token')
    expect(why).toContain('1440 changes an hour per client is over 60 per token')
    expect(why).toContain('12000 requests a minute per address is over 600')
    expect(overLimits(planL7(0.05), mcpLimits({ PLATFORM_RATE_LIMIT_FACTOR: '100' }))).toBeNull()
    // staging: the run's MCP_* settings and generators on 20 addresses
    expect(overLimits(planL7(1), mcpLimits({ MCP_CALLS_PER_HOUR_PER_GRANT: '10000', MCP_WRITES_PER_HOUR_PER_GRANT: '2000', MCP_CALLS_PER_HOUR_PER_USER: '10000' }), 20)).toBeNull()
  })

  it("walks a client's items and flips a status between in progress and in review", () => {
    const client = { items: Array.from({ length: ITEMS_PER_CLIENT }, (_, i) => `LOADM-${i + 1}`), statuses: new Map<string, 'in_progress' | 'in_review'>() }
    expect(argumentsFor('list_work_items', client, 0)).toEqual({ project: 'LOADM', limit: 20 })
    expect(argumentsFor('get_work_item', client, 1)).toEqual({ item: 'LOADM-2' })
    const first = argumentsFor('update_work_item_status', client, 4)
    expect(first).toMatchObject({ item: 'LOADM-1', status: 'in_progress' })
    expect(String(first.requestId)).toMatch(/^[A-Za-z0-9_-]{8,64}$/)
    client.statuses.set('LOADM-1', 'in_progress')
    expect(argumentsFor('update_work_item_status', client, 8)).toMatchObject({ item: 'LOADM-1', status: 'in_review' })
  })
})

describe('GA', () => {
  it('is five times the beta load, with documents of 50 editors', () => {
    expect(planGA(1)).toEqual({ betaScale: 5, ratePerSecond: 1000, connections: 10_000, l2Connections: 9500, runners: 500, documents: 213, editorsPerDocument: 50 })
    // --scale 0.2: every beta scenario at its full beta load, together
    expect(planGA(0.2)).toMatchObject({ betaScale: 1, ratePerSecond: 200, connections: 2000, l2Connections: 1900, runners: 100 })
    expect(planGA(0.01)).toMatchObject({ ratePerSecond: 10, runners: 5, documents: 2 })
  })

  it("leaves each runner one gateway connection for L3's session, within PLT-08's 20 a workspace", () => {
    for (const scale of [0.01, 0.2, 1]) {
      const plan = planGA(scale)
      const a = assignConnections({ ...planL2(plan.betaScale), connections: plan.l2Connections }, { perUser: 10, perWorkspace: 20 })
      const perWorkspace = new Map<number, number>()
      for (const x of a) perWorkspace.set(x.workspace, (perWorkspace.get(x.workspace) ?? 0) + x.connections)
      expect(perWorkspace.size).toBe(plan.runners)
      expect(Math.max(...perWorkspace.values())).toBe(19)
      expect(a.every((x) => x.connections <= 10)).toBe(true)
      expect(a.reduce((sum, x) => sum + x.connections, 0)).toBe(plan.l2Connections)
    }
  })

  it('spreads the co-editing documents over processes, each knowing its first document and editor', () => {
    expect(coeditProcesses(2, {}, 4)).toBe(2)
    expect(coeditProcesses(213, {}, 16)).toBe(14)
    expect(coeditProcesses(5, {}, 2)).toBe(1)
    expect(coeditProcesses(213, { NEXGILE_LOAD_COEDIT_PROCESSES: '40' }, 4)).toBe(40)
    expect(coeditProcesses(2, { NEXGILE_LOAD_COEDIT_PROCESSES: '40' }, 4)).toBe(2)
    expect(coeditShares([50, 50, 50, 50, 50], 2, 50)).toEqual([
      { perDoc: [50, 50, 50], share: { firstDocument: 0, firstEditor: 0, people: 50 } },
      { perDoc: [50, 50], share: { firstDocument: 3, firstEditor: 150, people: 50 } },
    ])
    expect(coeditShares([50], 3, 50)).toEqual([{ perDoc: [50], share: { firstDocument: 0, firstEditor: 0, people: 50 } }])
  })

  it("takes the co-editing processes' percentiles over all their edits, adds their counts and keeps the largest of the rest", () => {
    const run = (values: number[], metrics: Record<string, number | null>, note: string): ScenarioRun => ({ load: { documents: 2 }, limits: { people: 50 }, environment: { web: 'w' }, metrics, notes: [note], samples: { 'coediting.propagation': values } })
    const a = run(Array.from({ length: 100 }, (_, i) => i + 1), { 'coediting.editors': 50, 'coediting.edits_lost': 0, 'coediting.propagation.p95_ms': 95, 'driver.loop_lag.p95_ms': 3, 'coediting.propagation_server.p95_ms': 9 }, 'one')
    const b = run(Array.from({ length: 100 }, (_, i) => 1001 + i), { 'coediting.editors': 50, 'coediting.edits_lost': 0, 'coediting.propagation.p95_ms': 1095, 'driver.loop_lag.p95_ms': 7, 'coediting.propagation_server.p95_ms': 8 }, 'two')
    const merged = mergeCoediting([a, b])
    expect(merged.metrics).toMatchObject({ 'coediting.editors': 100, 'coediting.edits_lost': 0, 'coediting.propagation.p50_ms': 100, 'coediting.propagation.p95_ms': 1090, 'coediting.propagation.max_ms': 1100, 'driver.loop_lag.p95_ms': 7, 'coediting.propagation_server.p95_ms': 9 })
    expect(merged.notes).toEqual(['process 1: one', 'process 2: two'])
    expect(merged.environment).toEqual({ web: 'w', processes: 2 })
    // an edit lost anywhere: the percentiles are not measured
    const lost = mergeCoediting([a, { ...b, metrics: { ...b.metrics, 'coediting.edits_lost': 3 } }])
    expect(lost.metrics['coediting.propagation.p95_ms']).toBeNull()
    expect(lost.metrics['coediting.edits_lost']).toBe(3)
    expect(mergeCoediting([a])).toBe(a)
  })

  it("merges the parts' metrics and names each part in the rest", () => {
    const run = (metrics: Record<string, number | null>, note: string) => ({ load: { rate: 1 }, limits: { x: 1 }, environment: { e: 1 }, metrics, notes: [note] })
    const merged = mergeParts([
      { name: 'L1', run: run({ 'api.latency.p95_ms': 10 }, 'one') },
      { name: 'L6', run: run({ 'coediting.propagation.p95_ms': 20, 'api.latency.p95_ms': 12 }, 'two') },
    ])
    expect(merged.metrics).toEqual({ 'api.latency.p95_ms': 12, 'coediting.propagation.p95_ms': 20 })
    expect(merged.load).toEqual({ 'L1.rate': 1, 'L6.rate': 1 })
    expect(merged.notes).toEqual(['L1: one', 'L6: api.latency.p95_ms also measured by an earlier part (10); kept 12', 'L6: two'])
  })
})

describe('the real-model forwarder', () => {
  it('sends a request on with the real model name and its own key, and counts it', async () => {
    const seen: Array<{ url: string; auth: string | null; body: unknown }> = []
    const f = startForwarder({
      upstream: 'https://provider.test',
      model: 'real-model',
      key: 'k-123',
      fetch: (async (url: string, init: RequestInit) => {
        seen.push({ url, auth: new Headers(init.headers).get('authorization'), body: JSON.parse(String(init.body)) })
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } })
      }) as unknown as typeof fetch,
    })
    try {
      const res = await fetch(`${f.baseUrl}/chat/completions`, { method: 'POST', headers: { authorization: 'Bearer placeholder', 'content-type': 'application/json' }, body: JSON.stringify({ model: 'scripted-0123abcd', messages: [] }) })
      expect(res.status).toBe(200)
      expect(seen).toEqual([{ url: 'https://provider.test/chat/completions', auth: 'Bearer k-123', body: { model: 'real-model', messages: [] } }])
      expect([...f.calls]).toEqual([[200, 1]])
      expect((await fetch(`${f.baseUrl.replace('/v1', '')}/other`)).status).toBe(404)
    } finally {
      f.close()
    }
  })

  it('counts a turn answered when an assistant message follows it', () => {
    const msgs = [
      { role: 'user', content: 'Load turn 1 on a: run git status' },
      { role: 'tool', content: 'clean' },
      { role: 'assistant', content: 'The tree is clean.' },
      { role: 'user', content: 'Load turn 2 on a: run git status' },
      { role: 'assistant', content: '' },
      { role: 'user', content: 'Load turn 3 on a: run git status' },
      { role: 'assistant', content: 'Clean again.' },
    ]
    expect(answeredTurns(msgs, 'Load turn ')).toEqual({ asked: 3, answered: 2 })
  })
})
