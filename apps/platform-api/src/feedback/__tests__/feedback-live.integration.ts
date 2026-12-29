/**
 * QAL (#1865) against PostgreSQL: feedback that somebody sorts is told to the open pages of the others at once, so that the menu's
 * "2 not sorted yet", the home and a colleague's desk follow.
 *
 * - A message that is sorted, one that changes its theme, a theme that is made, changed or archived (a merge archives what it takes in): one
 *   `feedback_item.changed` about the project. It names no message and no theme.
 * - A change that changes nothing says nothing, and neither does one that is refused.
 * - Another project hears nothing of it.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { SpecsProjectEvent } from '@nexgile/platform-client'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let projectA = ''
let projectB = ''
const P = {} as Record<'owner' | 'editor' | 'viewer', Person>
const org = (path = '') => `/api/v1/orgs/${A}${path}`

beforeAll(async () => {
  w = await orgsWorld({ config: { rateLimitFactor: 1000 } })
  c = await twoOrgs(w, 'flive')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  ;[projectA, projectB] = await w.t.db.withOrg(
    A,
    async (tx) => {
      const made: string[] = []
      for (const key of ['FLA', 'FLB']) {
        const project = await createProject(tx, sctx, owner, { name: `Live ${key}`, key, visibility: 'private' })
        await putMember(tx, sctx, owner, project.id, P.editor.userId, 'editor')
        await putMember(tx, sctx, owner, project.id, P.viewer.userId, 'viewer')
        made.push(project.id)
      }
      return made as [string, string]
    },
    { userId: P.owner.userId },
  )
}, 120_000)

afterAll(async () => {
  await w?.close()
})

// ---- streams ----

interface Stream {
  status: number
  text: string
  events: SpecsProjectEvent[]
  /** How many of them `told` gave already. */
  taken: number
  close(): Promise<void>
}
const open: Stream[] = []
afterEach(async () => {
  for (const s of open.splice(0)) await s.close()
})

async function until(is: () => boolean, what: string, ms = 10_000): Promise<void> {
  for (const end = Date.now() + ms; !is(); await Bun.sleep(10)) if (Date.now() > end) throw new Error(`waited for ${what}`)
}

async function watch(who: Person, projectId: string, lastEventId?: string): Promise<Stream> {
  const res = await w.fetch(`${BASE}${org(`/spec-projects/${projectId}/events`)}`, { headers: { cookie: who.cookie, accept: 'text/event-stream', ...(lastEventId ? { 'last-event-id': lastEventId } : {}) } })
  expect(res.status).toBe(200)
  const reader = (res.body as ReadableStream<Uint8Array | string>).getReader()
  const decoder = new TextDecoder()
  const stream: Stream = { status: res.status, text: '', events: [], taken: 0, close: async () => void (await reader.cancel().catch(() => undefined)) }
  void (async () => {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      stream.text += typeof value === 'string' ? value : decoder.decode(value, { stream: true })
      const messages = stream.text.split('\n\n').slice(0, -1)
      stream.events = messages.flatMap((m) => m.split('\n').filter((line) => line.startsWith('data: '))).map((line) => SpecsProjectEvent.parse(JSON.parse(line.slice(6))))
    }
  })().catch(() => undefined)
  open.push(stream)
  await until(() => stream.text.includes(': connected'), 'the stream')
  return stream
}

const hint = (projectId: string) => ({ type: 'feedback_item.changed', verb: 'specs.feedback.changed', objectType: 'feedback_item', objectId: projectId })

/** What the stream told before a folder that is made now: a change of its own, which every stream of the project hears. */
let markers = 0
async function told(stream: Stream, projectId: string): Promise<unknown[]> {
  const made = await w.call(P.editor, 'POST', org(`/spec-projects/${projectId}/knowledge-folders`), { name: `Marker ${++markers}` })
  expect(made.status).toBe(201)
  const id = made.body.folder.id as string
  await until(() => stream.events.some((e) => e.objectId === id), 'the marker')
  await Bun.sleep(50)
  const all = stream.events.slice(stream.taken)
  stream.taken = stream.events.length
  return all.filter((e) => e.objectId !== id).map(({ at: _at, id: _id, ...event }) => event)
}

const send = async (projectId: string, title: string) => {
  const sent = await w.call(P.editor, 'POST', org(`/spec-projects/${projectId}/feedback`), { title, body: `${title}, every day.` })
  expect(sent.status).toBe(201)
  return (await w.call(P.editor, 'GET', org(`/feedback/${sent.body.item.id}`))).body.item as { id: string; updatedAt: string }
}
const sort = (itemId: string, body: Record<string, unknown>, who = P.editor) => w.call(who, 'PATCH', org(`/feedback/${itemId}`), body)

test('sorting a message, a theme that is made, changed or archived: each is one hint to the open pages of the project, and names nothing', async () => {
  const first = await send(projectA, 'The basket is empty')
  const elsewhere = await send(projectB, 'Nothing to do with it')
  const [here, there] = [await watch(P.viewer, projectA), await watch(P.viewer, projectB)]

  const sorted = await sort(first.id, { status: 'triaged', updatedAt: first.updatedAt })
  expect(sorted.status).toBe(200)
  expect(await told(here, projectA)).toEqual([hint(projectA)])
  expect(here.text).not.toContain(first.id)

  // nothing changes, and a refused change: nothing is said
  const { updatedAt } = sorted.body.item as { updatedAt: string }
  expect((await sort(first.id, { status: 'triaged', updatedAt })).status).toBe(200)
  expect((await sort(first.id, { status: 'declined', updatedAt: first.updatedAt })).status).toBe(409)
  expect((await sort(first.id, { status: 'declined', updatedAt }, P.viewer)).status).toBe(403)
  expect(await told(here, projectA)).toEqual([])

  const themes = org(`/spec-projects/${projectA}/themes`)
  const made = await w.call(P.editor, 'POST', themes, { title: 'Lost baskets' })
  expect(made.status).toBe(201)
  expect(await told(here, projectA)).toContainEqual(hint(projectA))
  const theme = made.body.theme as { id: string }
  expect((await w.call(P.editor, 'PATCH', org(`/themes/${theme.id}`), { priority: 'high' })).status).toBe(200)
  expect(await told(here, projectA)).toContainEqual(hint(projectA))
  expect((await sort(first.id, { themeId: theme.id, updatedAt })).status).toBe(200)
  expect(await told(here, projectA)).toContainEqual(hint(projectA))
  expect((await w.call(P.editor, 'PATCH', org(`/themes/${theme.id}`), { status: 'archived' })).status).toBe(200)
  expect(await told(here, projectA)).toContainEqual(hint(projectA))
  expect(here.text).not.toContain(theme.id)

  // the other project heard of none of it, and hears of its own
  expect(await told(there, projectB)).toEqual([])
  expect((await sort(elsewhere.id, { status: 'triaged', updatedAt: elsewhere.updatedAt })).status).toBe(200)
  expect(await told(there, projectB)).toEqual([hint(projectB)])
  expect(await told(here, projectA)).toEqual([])
})
