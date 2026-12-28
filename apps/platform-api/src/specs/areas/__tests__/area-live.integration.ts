/**
 * SGN-7 through a real Bun server and the co-editing service: open documents and open pages of somebody with a role on a part of a
 * project (docs/specs/areas.md).
 *
 * - they open a document of their part live, write in it as an Editor and read along as a Viewer; one of another part gets no ticket;
 * - taking the role away, making it smaller, moving the feature and changing what the spec changes each close it within seconds,
 *   and leave the documents of everybody else open;
 * - the stream of the project's events has their part only, and ends with the role;
 * - what a room keeps after a supplier opened it first is the whole document, with its links to outside their part.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createCollabProvider, yjsAdapter, type CollabProvider, type CollabSocket } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { BASE, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { startDesignDocs } from '../../design-docs/index.ts'
import { areaWorld, OURS, SECRET, traces, type AreaWorld } from './world.ts'

setDefaultTimeout(60_000)

const ORIGIN = new URL(BASE).origin
let s: AreaWorld
let app: WorldApp
let servers: RunningServers
let service: CollabService
let stopLinks: (() => void) | undefined
const providers: CollabProvider[] = []

beforeAll(async () => {
  s = await areaWorld()
  app = s.w.app({ config: { port: 0, internalPort: 0 } })
  const webSockets = new WebSocketRouteRegistry()
  service = await startCollab({
    db: s.w.t.db,
    config: { ...app.config.specsCollab, allowedOrigins: [ORIGIN], groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: app.deps.logger,
    authenticator: app.deps.authenticator,
    audit: app.deps.auditSink,
    now: () => s.w.clock.now,
    webSockets,
    flags: s.w.deps.flags,
  })
  stopLinks = startDesignDocs({ db: s.w.t.db, logger: app.deps.logger, now: () => s.w.clock.now })
  servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
}, 120_000)

afterAll(async () => {
  for (const p of providers) p.destroy()
  await service?.close()
  stopLinks?.()
  servers?.forceClose()
  const logs = [...(app?.lines ?? []), ...(s?.w.lines ?? [])].join('\n')
  for (const t of [SECRET, OURS]) expect({ t, inLogs: logs.includes(t) }).toEqual({ t, inLogs: false })
  await s?.w.close()
}, 60_000)

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(check: () => boolean | Promise<boolean>, what: string, ms = 8000): Promise<number> {
  const at = Date.now()
  while (!(await check())) {
    if (Date.now() - at > ms) throw new Error(`timed out waiting for ${what}`)
    await tick(10)
  }
  return Date.now() - at
}
const ticket = (who: Person, documentId: string) => s.w.call(who, 'POST', s.org(`/documents/${documentId}/collab-ticket`))
async function open(who: Person, documentId: string): Promise<CollabProvider> {
  const p = createCollabProvider({
    documentId,
    doc: new Y.Doc(),
    kind: 'requirements',
    getTicket: async () => {
      const res = await ticket(who, documentId)
      if (res.status !== 201) throw Object.assign(new Error(`ticket ${res.status}`), { status: res.status })
      return res.body
    },
    createSocket: (url) => new WebSocket(url.replace('ws://localhost:8080', `ws://127.0.0.1:${servers.public.port}`), { headers: { origin: ORIGIN, cookie: who.cookie } } as unknown as string[]) as unknown as CollabSocket,
    backoff: { minMs: 50, maxMs: 200 },
  })
  providers.push(p)
  await until(() => ['synced', 'read-only'].includes(p.status()) && textOf(p).trim() !== '', 'the live document')
  return p
}
const textOf = (p: CollabProvider) => yjsAdapter.toMarkdown(p.doc(), 'requirements')
const type = (p: CollabProvider, text: string) => yjsAdapter.edit(p.doc(), 'requirements', (tr) => tr.insertText(text, Math.max(1, tr.doc.content.size - 2)), 'typing')
const isOpen = (p: CollabProvider) => p.status() === 'connected' || p.status() === 'synced' || p.status() === 'read-only'
/** Ms until the page says that the person cannot open it any more. */
const closed = (p: CollabProvider) => until(() => p.status() === 'denied', 'the live document to close', 5000)

describe('the live document', () => {
  test('an Editor of the part writes, a Viewer reads along, and another part gives no ticket', async () => {
    const doc = s.shipping.docs.requirements!
    const [whole, sue, vic] = [await open(s.P.whole, doc), await open(s.P.sue, doc), await open(s.P.vic, doc)]
    expect([whole.status(), sue.status(), vic.status()]).toEqual(['synced', 'synced', 'read-only'])
    type(sue, ' and the supplier knows')
    await until(() => textOf(whole).includes('and the supplier knows') && textOf(vic).includes('and the supplier knows'), 'the text at the others')
    for (const who of [s.P.sue, s.P.vic, s.P.com]) expect((await ticket(who, s.pricing.docs.requirements!)).status).toBe(404)
    for (const p of [whole, sue, vic]) p.destroy()
  })

  test('taking the role away closes it within a few seconds, and nobody else', async () => {
    const doc = s.shipping.docs.requirements!
    const [whole, sue, com] = [await open(s.P.whole, doc), await open(s.P.sue, doc), await open(s.P.com, doc)]
    expect((await s.w.call(s.P.lead, 'DELETE', s.of(`/area-members/${s.P.sue.userId}`))).status).toBe(204)
    expect(await closed(sue)).toBeLessThan(5000)
    await tick(300)
    expect([isOpen(whole), isOpen(com)]).toEqual([true, true])
    expect((await ticket(s.P.sue, doc)).status).toBe(404)
    // what they had on the screen can no longer be changed
    type(sue, ' too late')
    await tick(300)
    expect(textOf(whole)).not.toContain('too late')
    await s.give(s.P.sue, 'editor', [s.features.shipping])
    for (const p of [whole, sue, com]) p.destroy()
  })

  test('an Editor who becomes a Viewer of the part reads along from then on', async () => {
    const sue = await open(s.P.sue, s.shipping.docs.requirements!)
    await s.give(s.P.sue, 'viewer', [s.features.shipping])
    await until(() => sue.status() === 'read-only', 'read-only', 5000)
    await s.give(s.P.sue, 'editor', [s.features.shipping])
    sue.destroy()
  })

  test('another part in the place of theirs, a feature that moves and a spec that changes another feature close it too', async () => {
    const doc = s.shipping.docs.requirements!
    const move = (parentId: string) => s.w.call(s.P.whole, 'PATCH', s.org(`/documents/${s.features.parcels}/position`), { parentId })
    const change = (documentIds: string[]) => s.w.call(s.P.whole, 'PUT', s.org(`/specs/${s.shipping.specId}/features`), { documentIds })
    const ways: Array<[string, () => Promise<unknown>, () => Promise<unknown>]> = [
      ['another part', () => s.give(s.P.sue, 'editor', [s.features.pricing]), () => s.give(s.P.sue, 'editor', [s.features.shipping])],
      ['a move', () => move(s.features.pricing), () => move(s.features.shipping)],
      ['another feature', () => change([s.features.pricing]), () => change([s.features.parcels])],
    ]
    for (const [what, run, back] of ways) {
      const [whole, sue] = [await open(s.P.whole, doc), await open(s.P.sue, doc)]
      await run()
      expect({ what, ms: (await closed(sue)) < 5000, whole: isOpen(whole) }).toEqual({ what, ms: true, whole: true })
      await back()
      expect((await ticket(s.P.sue, doc)).status).toBe(201)
      for (const p of [whole, sue]) p.destroy()
    }
  })

  test('what is kept of a document that a supplier opened first is all of it, and what is kept with it is worked out from the whole project', async () => {
    const doc = s.both.docs.requirements!
    const sue = await open(s.P.sue, doc)
    // a link to the spec of the other part, written by somebody who sees it
    await applyServerChange(s.A, doc, { kind: 'system' }, ({ doc: live, adapter, kind }) => adapter.applyMarkdown(live, `${adapter.toMarkdown(live, kind)}\nSee [the prices](../${s.pricing.slug}/requirements.md).\n`, kind, 'server'))
    type(sue, ' as agreed')
    const kept = async () => (await s.w.t.admin`select markdown, (select count(*)::int from spec_document_links l where l.document_id = d.id and l.target_document_id = ${s.pricing.docs.requirements}) as links from spec_documents d where id = ${doc}`) as Array<{ markdown: string; links: number }>
    await until(async () => (await kept())[0]!.markdown.includes('as agreed'), 'the stored text')
    await until(async () => (await kept())[0]!.links === 1, 'the stored link')
    sue.destroy()
  })
})

interface EventStream {
  status: number
  text: string
  done: boolean
  close(): Promise<void>
}
async function events(who: Person): Promise<EventStream> {
  const res = await s.w.fetch(`${BASE}${s.of('/events')}`, { headers: { cookie: who.cookie, accept: 'text/event-stream' } })
  const out: EventStream = { status: res.status, text: '', done: false, close: async () => undefined }
  if (res.status !== 200 || !res.body) return { ...out, done: true }
  const reader = (res.body as ReadableStream<Uint8Array | string>).getReader()
  const decoder = new TextDecoder()
  out.close = async () => void (await reader.cancel().catch(() => undefined))
  void (async () => {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      out.text += typeof value === 'string' ? value : decoder.decode(value, { stream: true })
    }
    out.done = true
  })().catch(() => {
    out.done = true
  })
  await until(() => out.text.includes(': connected'), 'the stream')
  return out
}

describe('live events', () => {
  const comment = (documentId: string) => s.w.call(s.P.whole, 'POST', s.org(`/documents/${documentId}/comment-threads`), { anchor: { type: 'document' }, body: 'Seen' })
  const item = (key: string) => s.w.call(s.P.whole, 'POST', s.org(`/work-items/${key}/comments`), { body: 'Seen' })

  test('of their part only, whatever happens in the rest of the project', async () => {
    const [sue, whole] = [await events(s.P.sue), await events(s.P.whole)]
    for (const p of [s.pricing, s.loose, s.shipping, s.both]) {
      expect([(await comment(p.docs.requirements!)).status, (await item(p.itemKey)).status]).toEqual([201, 201])
    }
    await until(() => sue.text.includes(s.both.itemId) && whole.text.includes(s.both.itemId), 'the last event')
    expect(sue.text).toContain(s.shipping.docs.requirements!)
    expect(traces(s, sue.text)).toEqual([])
    expect(traces(s, whole.text)).toContain(s.pricing.docs.requirements!)
    await Promise.all([sue.close(), whole.close()])
  })

  test('nor that some knowledge file changed: the hint names none, so only the whole project gets it', async () => {
    const [sue, whole] = [await events(s.P.sue), await events(s.P.whole)]
    const hint = '"verb":"specs.knowledge.changed"'
    for (const [i, p] of [s.pricing, s.shipping].entries()) {
      expect((await s.w.call(s.P.whole, 'PUT', s.org(`/knowledge/${p.fileId}/state`), { state: 'draft' })).status).toBe(200)
      await until(() => whole.text.split(hint).length - 1 === i + 1, 'the hint')
    }
    await comment(s.shipping.docs.requirements!)
    await until(() => sue.text.includes(s.shipping.docs.requirements!), 'an event of their part')
    expect(sue.text).not.toContain(hint)
    await Promise.all([sue.close(), whole.close()])
  })

  test('a feature or a spec that leaves the part is told to the open pages, without a word about where it went', async () => {
    const move = (parentId: string) => s.w.call(s.P.whole, 'PATCH', s.org(`/documents/${s.features.parcels}/position`), { parentId })
    const change = (documentIds: string[]) => s.w.call(s.P.whole, 'PUT', s.org(`/specs/${s.shipping.specId}/features`), { documentIds })
    const mine = '"verb":"specs.area_member.changed","objectType":"member"'
    const times = (e: EventStream) => e.text.split(mine).length - 1
    for (const [what, run, back] of [
      ['a move', () => move(s.features.pricing), () => move(s.features.shipping)],
      ['another feature', () => change([s.features.pricing]), () => change([s.features.parcels])],
    ] as Array<[string, () => Promise<unknown>, () => Promise<unknown>]>) {
      const [sue, whole] = [await events(s.P.sue), await events(s.P.whole)]
      await run()
      await until(() => times(sue) === 1, `the word of ${what}`)
      expect({ what, traces: traces(s, sue.text), whole: times(whole) }).toEqual({ what, traces: [], whole: 0 })
      await back()
      await until(() => times(sue) === 2, `the word of the way back of ${what}`)
      // nothing changed for them: nothing more is said
      await comment(s.shipping.docs.requirements!)
      await tick(500)
      expect(times(sue)).toBe(2)
      await Promise.all([sue.close(), whole.close()])
    }
  })

  test('the stream ends once the role is taken away; another part has no stream at all', async () => {
    const [sue, com] = [await events(s.P.sue), await events(s.P.com)]
    expect((await s.w.call(s.P.lead, 'DELETE', s.of(`/area-members/${s.P.sue.userId}`))).status).toBe(204)
    await comment(s.shipping.docs.requirements!)
    await until(() => sue.done, 'the stream to end', 7000)
    expect(com.done).toBe(false)
    expect((await events(s.P.sue)).status).toBe(404)
    expect((await events(s.P.nora)).status).toBe(404)
    await s.give(s.P.sue, 'editor', [s.features.shipping])
    await com.close()
  })
})
