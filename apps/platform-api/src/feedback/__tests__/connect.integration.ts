/**
 * BTN-3 (#1928) on PostgreSQL through platform-api's routes: what stands behind the page Connect. How a sender's button looks, when
 * it was first heard from, the work item for an agent (its text, one that is open, a changed key, twice at once, who may), and
 * test messages: kept apart from the feedback for a day, from the application and from our own page, and in no list, count or export.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 *
 * The world's clock does not move by itself: tests move it where a window must pass.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { FEEDBACK_SENDER_LIMITS, FeedbackSenderList, FeedbackSenderWorkItemAnswer, FeedbackTestList, PLAIN_LOOK, SENDER_LANGUAGES, type FeedbackSender, type FeedbackTest, type SenderLook } from '@nexgile/platform-client'
import { LANGUAGES } from '@nexgile/feedback-button/language'
import { linesOf, newestOf } from '@nexgile/feedback-button/lines'
import released from '@nexgile/feedback-button/versions.json'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { png } from '../../specs/__tests__/attachment-fixtures.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { sweepTests, TESTS_KEPT } from '../connect.ts'

setDefaultTimeout(60_000)

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const SHOP = 'https://shop.example'
const RELEASE = newestOf(released)

let w: OrgsWorld
let A = ''
let B = ''
let OURS = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'outsider', Person>
let count = 0

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'cnct')
  A = c.orgA.id
  B = c.orgB.id
  OURS = w.deps.config.allowedOrigins[0]!
  Object.assign(P, { owner: c.members.A.owner, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
})
afterAll(async () => {
  await w?.close()
})

// ---- helpers ----

const org = (id = A) => `/api/v1/orgs/${id}`
const call = (who: Person | null, method: string, path: string, body?: unknown) => w.call(who, method, path, body)
const codeOf = (a: Answer) => [a.status, a.body?.error?.code]

/** A private project of A: the editor sets it up, the viewer reads. */
async function project(name?: string): Promise<{ id: string; key: string }> {
  const key = `CN${String.fromCharCode(65 + (count % 26))}${String.fromCharCode(65 + (Math.floor(count / 26) % 26))}`
  count++
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: name ?? `Connect ${key}`, key, description: 'BTN-3', visibility: 'private' })
      await putMember(tx, sctx, actor, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      return { id: p.id, key }
    },
    { userId: P.owner.userId },
  )
}
type Sender = FeedbackSender & { key: string }
async function sender(projectId: string, body: { name?: string; addresses?: string[]; look?: Partial<SenderLook> } = {}): Promise<Sender> {
  const r = await call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/feedback-senders`, { name: `Shop ${++count}`, addresses: [SHOP], ...body })
  expect([r.status, r.text.slice(0, 300)]).toEqual([201, expect.any(String)])
  return r.body.sender
}
const sendersOf = async (projectId: string, who = P.editor): Promise<FeedbackSender[]> => FeedbackSenderList.parse((await call(who, 'GET', `${org()}/spec-projects/${projectId}/feedback-senders`)).body).senders
const change = async (s: { id: string }, body: unknown) => call(P.editor, 'PATCH', `${org()}/feedback-senders/${s.id}`, body)
const testsOf = async (projectId: string, who = P.viewer): Promise<FeedbackTest[]> => FeedbackTestList.parse((await call(who, 'GET', `${org()}/spec-projects/${projectId}/feedback-tests`)).body).tests

let ip = 0
async function send(key: string, body: Record<string, unknown>, how: { origin?: string | null; ip?: string; headers?: Record<string, string> } = {}): Promise<Answer> {
  const origin = how.origin === undefined ? SHOP : how.origin
  const res = await w.fetch(`${BASE}/api/v1/feedback/${key}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(origin === null ? {} : { origin }), 'x-test-ip': how.ip ?? `198.51.${Math.floor(++ip / 250)}.${(ip % 250) + 1}`, ...how.headers },
    body: JSON.stringify(body),
  } as RequestInit)
  const text = await res.text()
  return { status: res.status, text, body: text ? JSON.parse(text) : {}, headers: res.headers }
}
const items = async (projectId: string) => (await w.t.admin`select id, title from feedback_items where project_id = ${projectId} order by number`) as Array<{ id: string; title: string }>
const makeItem = (s: { id: string }, who = P.editor) => call(who, 'POST', `${org()}/feedback-senders/${s.id}/work-item`)
const itemOf = async (id: string) => (await call(P.editor, 'GET', `${org()}/work-items/${id}`)).body as { id: string; key: string; title: string; status: string; version: number; type: string; description: { purpose: string; acceptance: string[] } }

async function flip(key: 'specs.feedback_button', on: boolean): Promise<void> {
  await changeFlag(w.t.db, key, () => ({ enabled: true, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'BTN-3 test' })
  await w.deps.flags.refresh()
}

// ---- how the button looks ----

describe('how the button looks', () => {
  test('is kept with the sender: what is given changes, the rest stays, and everything as the page is again is nothing chosen', async () => {
    const p = await project()
    const s = await sender(p.id, { look: { color: '#0f62fe', language: 'de' } })
    expect(s.look).toEqual({ ...PLAIN_LOOK, color: '#0f62fe', language: 'de' })
    const changed = await change(s, { look: { label: '  Say what is wrong  ', position: 'left', language: null } })
    expect(changed.body.sender.look).toEqual({ ...PLAIN_LOOK, color: '#0f62fe', label: 'Say what is wrong', position: 'left' })
    // the same again is no change
    expect((await change(s, { look: { position: 'left' } })).body.sender.updatedAt).toBe(changed.body.sender.updatedAt)
    const plain = await change(s, { look: { color: null, label: null, position: null } })
    expect(plain.body.sender.look).toEqual(PLAIN_LOOK)
    expect((await w.t.admin`select look from feedback_senders where id = ${s.id}`) as unknown).toEqual([{ look: null }])
    // a name alone leaves the look alone
    await change(s, { look: { picture: 'off', private: '.salary, [data-person]' } })
    expect((await change(s, { name: 'Another name' })).body.sender.look).toEqual({ ...PLAIN_LOOK, picture: 'off', private: '.salary, [data-person]' })
    const rows = (await auditRows(w.t.admin, A, 'feedback.sender_changed')).filter((r) => r.target_id === s.id)
    expect(rows.map((r) => r.details.fields)).toEqual([['look'], ['look'], ['look'], ['name']])
    expect(JSON.stringify(rows)).not.toContain('salary')
    // a Viewer sees it, without the key
    expect((await sendersOf(p.id, P.viewer)).map((x) => [x.key, x.look.picture])).toEqual([[null, 'off']])
  })

  test.each([
    ['a colour that is a word', { color: 'red' }],
    ['a colour in capital letters', { color: '#0F62FE' }],
    ['another language', { language: 'nl' }],
    ['a side there is not', { position: 'top' }],
    ['words over two lines', { label: 'Tell\nus' }],
    ['no words', { label: '   ' }],
    ['words that turn the direction', { heading: 'Tell \u202Eus' }],
    ['too many words', { label: 'x'.repeat(FEEDBACK_SENDER_LIMITS.labelChars + 1) }],
    ['a setting there is not', { server: 'https://other.example' }],
  ])('%s is refused and changes nothing', async (_, look) => {
    const p = await project()
    const s = await sender(p.id)
    expect(codeOf(await change(s, { look }))).toEqual([400, 'validation_failed'])
    expect(codeOf(await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/feedback-senders`, { name: 'Other', look }))).toEqual([400, 'validation_failed'])
    expect((await sendersOf(p.id)).map((x) => x.look)).toEqual([PLAIN_LOOK])
  })

  test('the languages are the ones that the button speaks', () => {
    expect([...SENDER_LANGUAGES]).toEqual([...LANGUAGES])
  })
})

// ---- heard from ----

describe('heard from', () => {
  test('the first message, and the last one, with the address it came from', async () => {
    const p = await project()
    const s = await sender(p.id, { addresses: [SHOP, 'http://localhost:3000'] })
    expect([s.firstHeardAt, s.lastHeardAt, s.lastHeardFrom]).toEqual([null, null, null])
    const first = new Date(w.clock.now).toISOString()
    expect((await send(s.key, { text: 'One' })).status).toBe(201)
    expect((await sendersOf(p.id)).map((x) => [x.firstHeardAt, x.lastHeardAt, x.lastHeardFrom])).toEqual([[first, first, SHOP]])
    w.clock.now += 5 * MINUTE
    expect((await send(s.key, { text: 'Two' }, { origin: 'http://localhost:3000' })).status).toBe(201)
    expect((await sendersOf(p.id)).map((x) => [x.firstHeardAt, x.lastHeardAt, x.lastHeardFrom])).toEqual([[first, new Date(w.clock.now).toISOString(), 'http://localhost:3000']])
  })

  test('a sender that was heard from by the release before this one: its last message counts as the first', async () => {
    const p = await project()
    const s = await sender(p.id)
    const then = new Date(w.clock.now - HOUR)
    await w.t.admin`update feedback_senders set last_heard_at = ${then}, last_heard_from = ${SHOP} where id = ${s.id}`
    expect((await sendersOf(p.id))[0]!.firstHeardAt).toBe(then.toISOString())
    await send(s.key, { text: 'Now' })
    expect((await sendersOf(p.id)).map((x) => [x.firstHeardAt, x.lastHeardAt])).toEqual([[then.toISOString(), new Date(w.clock.now).toISOString()]])
  })
})

// ---- an address that is not allowed ----

describe('an application whose people cannot send', () => {
  /** What a browser asks before it sends, from the address of the page. */
  const ask = (key: string, origin: string, rest = '') => w.fetch(`${BASE}/api/v1/feedback/${key}${rest}`, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': rest ? 'PUT' : 'POST', 'x-test-ip': `198.52.0.${(++ip % 250) + 1}` } })
  const refusedOf = async (projectId: string, who = P.editor) => (await sendersOf(projectId, who)).map((x) => [x.refusedFrom, x.refusedAt])
  const now = () => new Date(w.clock.now).toISOString()
  const homeOf = async (who: Person, projectId: string) => (await call(who, 'GET', `${org()}/spec-projects/${projectId}/waits?kind=refused_feedback`)).body.items as Array<{ id: string; title: string; from: string; since: string }>

  test('the address stands with the sender for a week, also when the browser only asked, and is gone once it is allowed', async () => {
    const p = await project()
    const s = await sender(p.id, { addresses: [] })
    expect(await refusedOf(p.id)).toEqual([[null, null]])
    const res = await ask(s.key, 'https://Shop.example')
    // the browser is told no more than before
    expect([res.status, res.headers.get('access-control-allow-origin')]).toEqual([204, null])
    const at = now()
    expect(await refusedOf(p.id)).toEqual([[SHOP, at]])
    // everybody who sees the project sees it, as they see where the last message came from
    expect(await refusedOf(p.id, P.viewer)).toEqual([[SHOP, at]])
    // it is no message, and no change that somebody made
    expect([(await sendersOf(p.id))[0]!.updatedAt, (await items(p.id)).length, (await testsOf(p.id)).length]).toEqual([s.updatedAt, 0, 0])
    expect((await auditRows(w.t.admin, A, 'feedback.sender_changed')).filter((r) => r.target_id === s.id)).toEqual([])

    // `www.` is another address, and does not allow it
    await change(s, { addresses: ['https://*.shop.example'] })
    expect(await refusedOf(p.id)).toEqual([[SHOP, at]])
    const allowed = await change(s, { addresses: ['https://*.shop.example', SHOP] })
    expect([allowed.body.sender?.refusedFrom, allowed.body.sender?.refusedAt]).toEqual([null, null])
    expect(await refusedOf(p.id)).toEqual([[null, null]])
    expect((await send(s.key, { text: 'It arrives.' })).status).toBe(201)
    expect(await refusedOf(p.id)).toEqual([[null, null]])
  })

  test('after a week it is told no more; tried again, it is', async () => {
    const p = await project()
    const s = await sender(p.id, { addresses: [] })
    await ask(s.key, SHOP)
    const ago = (ms: number) => new Date(w.clock.now - FEEDBACK_SENDER_LIMITS.refusedDays * 24 * HOUR + ms)
    await w.t.admin`update feedback_senders set refused_at = ${ago(1000)} where id = ${s.id}`
    expect(await refusedOf(p.id)).toEqual([[SHOP, ago(1000).toISOString()]])
    await w.t.admin`update feedback_senders set refused_at = ${ago(0)} where id = ${s.id}`
    expect(await refusedOf(p.id)).toEqual([[null, null]])
    // by then a machine under a desk may take its place
    await ask(s.key, 'http://localhost:3000')
    expect(await refusedOf(p.id)).toEqual([['http://localhost:3000', now()]])
    w.clock.now += MINUTE
    await ask(s.key, SHOP)
    expect(await refusedOf(p.id)).toEqual([[SHOP, now()]])
  })

  test('the last one stands there, written at most every ten seconds; a try from somebody’s own machine hides no real address', async () => {
    const p = await project()
    const s = await sender(p.id)
    await ask(s.key, 'http://localhost:3000')
    expect(await refusedOf(p.id)).toEqual([['http://localhost:3000', now()]])
    w.clock.now += 9_000
    await ask(s.key, 'https://www.shop.example')
    expect((await refusedOf(p.id))[0]![0]).toBe('http://localhost:3000')
    w.clock.now += 1_000
    await ask(s.key, 'https://www.shop.example')
    const at = now()
    expect(await refusedOf(p.id)).toEqual([['https://www.shop.example', at]])
    for (const local of ['http://localhost:3000', 'http://127.0.0.1:8080', 'http://[::1]:5173', 'https://localhost']) {
      w.clock.now += 20_000
      await ask(s.key, local)
      expect([local, await refusedOf(p.id)]).toEqual([local, [['https://www.shop.example', at]]])
    }
    // a name that only begins like it is no machine under a desk
    w.clock.now += 20_000
    await ask(s.key, 'https://localhost.evil.example')
    expect((await refusedOf(p.id))[0]![0]).toBe('https://localhost.evil.example')
  })

  test('nothing is written for an allowed address, our own page, what is no web address, a file, a wrong key and a sender that is off', async () => {
    const p = await project()
    const s = await sender(p.id)
    for (const origin of [SHOP, OURS, 'null', 'chrome-extension://abcdefghijklmnop', 'file://', `https://${'a'.repeat(300)}.example`]) {
      await ask(s.key, origin)
      expect([origin, await refusedOf(p.id)]).toEqual([origin, [[null, null]]])
    }
    await ask(s.key, 'https://evil.example', `/files/${'a'.repeat(43)}`)
    await ask(`${s.key.slice(0, -4)}AAAA`, 'https://evil.example')
    expect(await refusedOf(p.id)).toEqual([[null, null]])
    await change(s, { enabled: false })
    await ask(s.key, 'https://evil.example')
    expect(await refusedOf(p.id)).toEqual([[null, null]])
    await change(s, { enabled: true })
    // one that sends without asking is refused, and told of as well; `http` can never be allowed, and somebody should know why
    expect(codeOf(await send(s.key, { text: 'x' }, { origin: 'http://intranet.example' }))).toEqual([403, 'forbidden'])
    expect((await refusedOf(p.id))[0]![0]).toBe('http://intranet.example')
  })

  test('it waits on the home of who may allow it, with the way there, and not for anybody else', async () => {
    const p = await project()
    const s = await sender(p.id, { name: 'The shop', addresses: [] })
    await ask(s.key, 'http://localhost:3000')
    expect(await homeOf(P.editor, p.id)).toEqual([])
    w.clock.now += MINUTE
    await ask(s.key, SHOP)
    const entry = { id: `refused_feedback:${s.id}`, kind: 'refused_feedback', weight: 'stops_others', action: 'decide', title: 'The shop', from: SHOP, senderId: s.id, since: now(), person: null, byAgent: false }
    for (const who of [P.editor, P.owner]) expect(await homeOf(who, p.id)).toMatchObject([entry])
    expect(await homeOf(P.viewer, p.id)).toEqual([])
    expect((await call(P.outsider, 'GET', `${org()}/spec-projects/${p.id}/waits?kind=refused_feedback`)).status).toBe(404)
    await flip('specs.feedback_button', false)
    try {
      expect(await homeOf(P.editor, p.id)).toEqual([])
    } finally {
      await flip('specs.feedback_button', true)
    }
    // one that is switched off, or the address allowed: nothing waits any more
    await change(s, { enabled: false })
    expect(await homeOf(P.editor, p.id)).toEqual([])
    await change(s, { enabled: true })
    expect(await homeOf(P.editor, p.id)).toHaveLength(1)
    await change(s, { addresses: [SHOP] })
    expect(await homeOf(P.editor, p.id)).toEqual([])
  })
})

// ---- the work item ----

describe('the work item for an agent', () => {
  test('has the two lines as they are now, and is one like any other: nobody has it, it does not run and no pull request is there', async () => {
    const p = await project('Storefront')
    const s = await sender(p.id, { name: 'The shop', addresses: [SHOP, 'http://localhost:3000'], look: { color: '#0f62fe', private: '.card' } })
    const r = await makeItem(s)
    const { sender: after, workItem, made } = FeedbackSenderWorkItemAnswer.parse(r.body)
    expect(made).toBe(true)
    expect(workItem).toEqual({ id: expect.any(String), key: `${p.key}-1`, title: 'Add the feedback button to The shop', status: 'backlog', open: true })
    expect(after.workItem).toEqual(workItem)
    const item = await itemOf(workItem.id)
    expect(item.description.purpose).toContain(linesOf({ origin: w.deps.config.publicUrl, release: RELEASE, form: s.key, settings: s.look }))
    expect(item.description.purpose).toContain('"Storefront"')
    expect(item.description.purpose).toContain(`\`${SHOP}\`, \`http://localhost:3000\``)
    expect(item.description.acceptance.length).toBeGreaterThan(4)
    expect(item.type).toBe('feature')
    const rows = (await w.t.admin`select w.status, w.assignee_user_id as assignee_id, w.created_by, (select count(*)::int from agent_jobs j where j.org_id = w.org_id and j.project_id = w.project_id) as jobs,
      (select count(*)::int from workspaces x where x.org_id = w.org_id) as workspaces from work_items w where w.id = ${workItem.id}`) as unknown[]
    expect(rows).toEqual([{ status: 'backlog', assignee_id: null, created_by: P.editor.userId, jobs: 0, workspaces: 0 }])
    expect((await auditRows(w.t.admin, A, 'feedback.sender_changed')).filter((a) => a.target_id === s.id).map((a) => a.details)).toEqual([{ project_id: p.id, fields: ['work_item'], enabled: true }])
    // a Viewer sees that there is one
    expect((await sendersOf(p.id, P.viewer))[0]!.workItem).toEqual(workItem)
  })

  test('pressed twice, by two people and at the same moment, it is one item', async () => {
    const p = await project()
    const s = await sender(p.id)
    const at = await Promise.all([makeItem(s), makeItem(s, P.owner), makeItem(s)])
    expect(at.map((r) => r.status)).toEqual([200, 200, 200])
    expect(new Set(at.map((r) => r.body.workItem.id)).size).toBe(1)
    expect(at.filter((r) => r.body.made).length).toBe(1)
    expect((await makeItem(s)).body.made).toBe(false)
    expect((await w.t.admin`select count(*)::int as n from work_items where project_id = ${p.id}`) as unknown).toEqual([{ n: 1 }])
  })

  test('asked for at the moment when somebody deletes the item: the deletion holds, and there is a new one', async () => {
    const p = await project()
    const s = await sender(p.id)
    const first = (await makeItem(s)).body.workItem.id as string
    // as a deletion does it: the item is held, then it goes, and with it its place at the sender
    const asked = await w.t.admin.begin(async (tx) => {
      await tx`select 1 from work_items where id = ${first} for update`
      const answer = makeItem(s)
      const waits = async () => ((await w.t.admin`select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock' and query like '%work_items%'`) as [{ n: number }])[0].n
      for (let i = 0; i < 200 && (await waits()) === 0; i++) await Bun.sleep(20)
      await tx`delete from work_items where id = ${first}`
      return { answer }
    })
    const r = await asked.answer
    expect([r.status, r.body.made, r.body.workItem?.id === first]).toEqual([200, true, false])
    expect((await w.t.admin`select id from work_items where project_id = ${p.id}`) as unknown).toEqual([{ id: r.body.workItem.id }])
  })

  test('a changed key or look stands in the open item when it is asked for again, and what people wrote in it stays', async () => {
    const p = await project()
    const s = await sender(p.id)
    const id = (await makeItem(s)).body.workItem.id as string
    const before = await itemOf(id)
    const purpose = `${before.description.purpose}\n\nThe layout is in src/app.html. Costs: $& and $1.`
    expect((await call(P.owner, 'PATCH', `${org()}/work-items/${id}`, { version: before.version, title: 'Button, please', description: { purpose } })).status).toBe(200)
    // nothing changed: the item is not written again
    const same = await itemOf(id)
    expect((await makeItem(s)).body.made).toBe(false)
    expect((await itemOf(id)).version).toBe(same.version)

    const next = (await call(P.editor, 'POST', `${org()}/feedback-senders/${s.id}/key`, { key: s.key })).body.sender as Sender
    await change(s, { look: { label: 'Say $& it' } })
    const again = await makeItem(s)
    expect([again.body.made, again.body.workItem.id, again.body.workItem.title]).toEqual([false, id, 'Button, please'])
    const now = await itemOf(id)
    const lines = (form: string, look: Partial<SenderLook>) => linesOf({ origin: w.deps.config.publicUrl, release: RELEASE, form, settings: look })
    expect(now.description.purpose).toBe(purpose.replace(lines(s.key, {}), () => lines(next.key, { label: 'Say $& it' })))
    expect(now.description.purpose).not.toContain(s.key)
    expect(now.description.acceptance).toEqual(before.description.acceptance)
  })

  test('an item whose purpose is full has no room for a longer look: it says so, and nothing in it changes', async () => {
    const p = await project()
    const s = await sender(p.id)
    const id = (await makeItem(s)).body.workItem.id as string
    const { version, description } = await itemOf(id)
    const purpose = `${description.purpose}\n\n${'x'.repeat(16_384 - Buffer.byteLength(description.purpose) - 2)}`
    expect((await call(P.owner, 'PATCH', `${org()}/work-items/${id}`, { version, description: { purpose } })).status).toBe(200)
    await change(s, { look: { label: 'What would you like to be better here?' } })
    const refused = await makeItem(s)
    expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([400, 'validation_failed', [{ path: 'body.description.purpose', message: 'must be at most 16384 bytes' }]])
    expect((await itemOf(id)).description.purpose).toBe(purpose)
    await change(s, { look: { label: 'Hi' } })
    expect((await makeItem(s)).status).toBe(400)
    // somebody makes room in it
    expect((await call(P.owner, 'PATCH', `${org()}/work-items/${id}`, { version: version + 1, description: { purpose: purpose.slice(0, 12_000) } })).status).toBe(200)
    expect((await makeItem(s)).body.made).toBe(false)
    expect((await itemOf(id)).description.purpose).toContain('Hi')
  })

  test('made before anybody said where the application runs: asked for again, it has the address', async () => {
    const p = await project()
    const s = await sender(p.id, { addresses: [] })
    const id = (await makeItem(s)).body.workItem.id as string
    const before = (await itemOf(id)).description.purpose
    expect(before).toContain('from these addresses only: none yet.')
    await change(s, { addresses: [SHOP, 'http://localhost:3000'] })
    expect((await makeItem(s)).body.made).toBe(false)
    const { purpose } = (await itemOf(id)).description
    expect(purpose).toContain(`from these addresses only: \`${SHOP}\`, \`http://localhost:3000\`. So you can send one from \`http://localhost:3000\``)
    expect(purpose).not.toContain('none yet')
    expect(purpose.split('\n').length).toBe(before.split('\n').length)
  })

  test('once it is done or canceled a new one is made; once it was deleted, too', async () => {
    const p = await project()
    const s = await sender(p.id)
    const first = (await makeItem(s)).body.workItem.id as string
    expect((await call(P.editor, 'PATCH', `${org()}/work-items/${first}`, { version: (await itemOf(first)).version, status: 'done' })).status).toBe(200)
    expect((await sendersOf(p.id))[0]!.workItem).toMatchObject({ id: first, status: 'done', open: false })
    const second = await makeItem(s)
    expect([second.body.made, second.body.workItem.id === first]).toEqual([true, false])
    await w.t.admin`delete from work_items where id = ${second.body.workItem.id as string}`
    expect((await sendersOf(p.id))[0]!.workItem).toBeNull()
    expect((await makeItem(s)).body.made).toBe(true)
    // with the sender the link goes, the item stays
    const last = (await sendersOf(p.id))[0]!.workItem!.id
    await call(P.editor, 'DELETE', `${org()}/feedback-senders/${s.id}`)
    expect((await itemOf(last)).id).toBe(last)
  })

  test('a Viewer makes none (403); another organisation and a signed-out one find nothing', async () => {
    const p = await project()
    const s = await sender(p.id)
    expect(codeOf(await makeItem(s, P.viewer))).toEqual([403, 'forbidden'])
    expect((await makeItem(s, P.outsider)).status).toBe(404)
    expect((await call(P.outsider, 'POST', `${org(B)}/feedback-senders/${s.id}/work-item`)).status).toBe(404)
    expect((await call(null, 'POST', `${org()}/feedback-senders/${s.id}/work-item`)).status).toBe(401)
    expect((await call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/feedback-tests`)).status).toBe(200)
    expect((await call(P.outsider, 'GET', `${org()}/spec-projects/${p.id}/feedback-tests`)).status).toBe(404)
    expect((await w.t.admin`select count(*)::int as n from work_items where project_id = ${p.id}`) as unknown).toEqual([{ n: 0 }])
  })
})

// ---- test messages ----

describe('a test message', () => {
  test('from the application: it stands beside the feedback, not in it, and the sender is heard from', async () => {
    const p = await project()
    const s = await sender(p.id)
    const r = await send(s.key, {
      test: true,
      text: 'Does this arrive?',
      kind: 'problem',
      name: 'Ann Shopper',
      email: 'ann@shop.test',
      agreed: true,
      person: 'customer-4711',
      page: 'https://shop.example/basket?session=s3cr3t',
      version: '4.12',
      device: 'Safari on iPhone',
      language: 'de',
      errors: [{ message: 'x is undefined', place: 'https://shop.example/app.js?v=3:41:7' }],
      picture: { name: 'basket.png', contentType: 'image/png', sizeBytes: png(1280, 800).byteLength },
      files: [{ name: 'log.txt', contentType: 'text/plain', sizeBytes: 5 }],
    })
    // the button sees that the words arrived, and has no address for its picture
    expect([r.status, r.body]).toEqual([201, { received: true, picture: null, files: [null] }])
    const [test] = await testsOf(p.id)
    expect(test).toEqual({
      id: expect.any(String),
      senderId: s.id,
      words: 'Does this arrive?',
      kind: 'problem',
      metadata: { page: 'https://shop.example/basket', version: '4.12', language: 'de', device: 'Safari on iPhone' },
      errors: [{ message: 'x is undefined', place: 'https://shop.example/app.js:41:7' }],
      from: SHOP,
      createdAt: new Date(w.clock.now).toISOString(),
      goesAt: new Date(w.clock.now + 24 * HOUR).toISOString(),
    })
    // who sent it is nowhere
    const kept = JSON.stringify(await w.t.admin`select row_to_json(t) as t from feedback_tests t where project_id = ${p.id}`)
    for (const word of ['Ann', 'ann@shop.test', 'customer-4711', 's3cr3t', 'basket.png']) expect(kept).not.toContain(word)
    // no item, no file, nothing for the agent to look at, and nothing in what people read of the feedback
    expect(await items(p.id)).toEqual([])
    expect((await w.t.admin`select (select count(*)::int from feedback_attachments where org_id = ${A} and created_at >= ${new Date(w.clock.now)}) as files, (select count(*)::int from agent_jobs where project_id = ${p.id}) as jobs,
      (select count(*)::int from activity_events where org_id = ${A} and summary::text like ${`%${test!.id}%`}) as events`) as unknown).toEqual([{ files: 0, jobs: 0, events: 0 }])
    expect((await call(P.editor, 'GET', `${org()}/spec-projects/${p.id}/feedback`)).body.items).toEqual([])
    expect((await sendersOf(p.id)).map((x) => [x.firstHeardAt, x.lastHeardFrom])).toEqual([[new Date(w.clock.now).toISOString(), SHOP]])
  })

  test('from our own page Connect: taken, and it says nothing about the application', async () => {
    const p = await project()
    const s = await sender(p.id, { addresses: [] })
    const r = await send(s.key, { test: true, text: 'This is a test.' }, { origin: OURS })
    expect(r.status).toBe(201)
    expect((await testsOf(p.id)).map((t) => [t.words, t.from])).toEqual([['This is a test.', null]])
    expect((await sendersOf(p.id)).map((x) => [x.firstHeardAt, x.lastHeardAt])).toEqual([[null, null]])
    // a page of ours is no address for anything but a test
    expect(codeOf(await send(s.key, { text: 'No test.' }, { origin: OURS }))).toEqual([403, 'forbidden'])
    expect(codeOf(await send(s.key, { test: false, text: 'No test.' }, { origin: OURS }))).toEqual([403, 'forbidden'])
    // and no other page is one because it says that it tests
    for (const origin of ['https://evil.example', `${OURS}.evil.example`, 'null', null]) expect((await send(s.key, { test: true, text: 'A test.' }, { origin })).status).toBe(403)
    expect([(await testsOf(p.id)).length, (await items(p.id)).length]).toEqual([1, 0])
  })

  test('from our own page when the application runs there too: it is the application', async () => {
    const p = await project()
    const s = await sender(p.id, { addresses: [OURS] })
    await send(s.key, { test: true, text: 'A test.' }, { origin: OURS })
    expect((await sendersOf(p.id))[0]!.lastHeardFrom).toBe(OURS)
  })

  test('signed by a server; and `test: false` is a message like any other', async () => {
    const p = await project()
    const s = await sender(p.id, { addresses: [] })
    const secret = (await call(P.editor, 'POST', `${org()}/feedback-senders/${s.id}/secret`, { secretMadeAt: null })).body.secret as string
    const signed = (body: unknown) => {
      const t = Math.floor(w.clock.now / 1000)
      return { origin: null, headers: { 'x-nexgile-signature': `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${JSON.stringify(body)}`).digest('hex')}` } }
    }
    const test = { test: true, text: 'From the server.' }
    expect((await send(s.key, test, signed(test))).status).toBe(201)
    expect((await testsOf(p.id)).map((t) => t.from)).toEqual(['signed'])
    const real = { test: false, text: 'A real one.' }
    expect((await send(s.key, real, signed(real))).status).toBe(201)
    expect((await items(p.id)).map((i) => i.title)).toEqual(['A real one.'])
  })

  test('is checked and counted as every message is', async () => {
    const p = await project()
    const s = await sender(p.id)
    expect(codeOf(await send(s.key, { test: true, text: '   ' }))).toEqual([422, 'invalid_feedback'])
    expect(codeOf(await send(s.key, { test: true, text: 'x', email: 'no address', agreed: true }))).toEqual([422, 'invalid_feedback'])
    expect(codeOf(await send(s.key, { test: 'yes', text: 'x' }))).toEqual([400, 'validation_failed'])
    expect((await send(s.key, { test: true, text: 'Buy now', website: 'https://spam.example' })).status).toBe(201)
    expect(await testsOf(p.id)).toEqual([])
    const from = { ip: '203.0.113.9' }
    const all = []
    for (let i = 0; i <= FEEDBACK_SENDER_LIMITS.perAddressAnHour; i++) all.push((await send(s.key, { test: true, text: `Test ${i}` }, from)).status)
    expect(all).toEqual([...Array<number>(FEEDBACK_SENDER_LIMITS.perAddressAnHour).fill(201), 429])
    await change(s, { enabled: false })
    expect((await send(s.key, { test: true, text: 'Off' })).status).toBe(404)
  })

  test('sent again after a lost answer it is there once; the newest are listed first, and a sender keeps only so many', async () => {
    const p = await project()
    const s = await sender(p.id)
    const other = await sender(p.id)
    const again = { test: true, id: 'message-0001', text: 'Once' }
    expect((await Promise.all([send(s.key, again), send(s.key, again), send(s.key, again)])).map((r) => r.status)).toEqual([201, 201, 201])
    expect((await testsOf(p.id)).length).toBe(1)
    // another sender has ids of its own
    await send(other.key, again)
    expect((await testsOf(p.id)).length).toBe(2)
    for (let i = 0; i < TESTS_KEPT + 3; i++) {
      w.clock.now += 1000
      await send(s.key, { test: true, text: `Test ${i}` })
    }
    const listed = await testsOf(p.id)
    expect(listed.map((t) => t.words)).toEqual(Array.from({ length: FEEDBACK_SENDER_LIMITS.testsListed }, (_, i) => `Test ${TESTS_KEPT + 2 - i}`))
    expect((await w.t.admin`select sender_id, count(*)::int as n from feedback_tests where project_id = ${p.id} group by sender_id order by n`) as unknown).toEqual([{ sender_id: other.id, n: 1 }, { sender_id: s.id, n: TESTS_KEPT }])
  })

  test('after a day it is nowhere, first on the page and then in the database, and no message goes with it', async () => {
    const p = await project()
    const s = await sender(p.id)
    await send(s.key, { test: true, text: 'Old' })
    await send(s.key, { text: 'Real' })
    w.clock.now += 24 * HOUR - 1000
    await send(s.key, { test: true, text: 'New' })
    expect((await testsOf(p.id)).map((t) => t.words)).toEqual(['New', 'Old'])
    w.clock.now += 1000
    expect((await testsOf(p.id)).map((t) => t.words)).toEqual(['New'])
    expect(await sweepTests(w.t.db, w.clock.now)).toBeGreaterThanOrEqual(1)
    expect((await w.t.admin`select words from feedback_tests where project_id = ${p.id}`) as unknown).toEqual([{ words: 'New' }])
    expect(await sweepTests(w.t.db, w.clock.now)).toBe(0)
    expect((await items(p.id)).map((i) => i.title)).toEqual(['Real'])
    // with the sender its tests go
    await call(P.editor, 'DELETE', `${org()}/feedback-senders/${s.id}`)
    expect(await testsOf(p.id)).toEqual([])
  })

  test('while the switch is off none is taken', async () => {
    const p = await project()
    const s = await sender(p.id)
    await flip('specs.feedback_button', false)
    try {
      expect(codeOf(await send(s.key, { test: true, text: 'Off' }, { origin: OURS }))).toEqual([403, 'feature_disabled'])
    } finally {
      await flip('specs.feedback_button', true)
    }
    expect(await testsOf(p.id)).toEqual([])
  })
})
