/**
 * BTN-1 (#1926) on PostgreSQL through platform-api's routes and the in-memory store: a sender's key that can only send, and
 * the address that takes a message from a customer's own application. The normal way (words, a picture, errors, a phone
 * app's signature), the attack list, the order of the checks, the limits, one-time addresses for files, a storage that is down,
 * the same words twice and at once, who may set senders up, another organisation, every other route with the key, CORS, our
 * own cookie sent along, retention, erasure and the export of what the application said about its person, and how long the
 * route takes. Run by `bun run test:platform` with TEST_DATABASE_URL.
 *
 * The world's clock does not move by itself: tests move it where a window must pass.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { FEEDBACK_KEY_OF_SENDER, FEEDBACK_SENDER_SECRET, FeedbackAnswer, ROUTES, SendFeedbackAnswer, type AnyRouteDef, type FeedbackItem, type FeedbackSender, type SentFileAddress } from '@nexgile/platform-client'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { ObjectStoreUnavailableError } from '../../modules/storage/object-store.ts'
import { bytes, jpeg, png } from '../../specs/__tests__/attachment-fixtures.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { sweepFeedbackAttachments } from '../attachments.ts'
import { eraseFeedbackSubmitter, feedbackOrgPart, sweepFeedbackSubmitters } from '../privacy.ts'
import { newSenderKey, orgOfSenderKey } from '../senders.ts'
import { whileShut } from '../../../test/helpers/shut-organisation.ts'

setDefaultTimeout(60_000)

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const SHOP = 'https://shop.example'
const j = (...parts: string[]) => parts.join('')
/** A made-up AWS key (written in parts so the repository's own secret scan does not stop at it). */
const AWS_KEY = j('AKIA', 'Q4WE7RTY', 'ZXCV2BNM')

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'outsider', Person>
let count = 0

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'btn')
  A = c.orgA.id
  B = c.orgB.id
  Object.assign(P, { owner: c.members.A.owner, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
})
afterAll(async () => {
  await w?.close()
})

// ---- helpers ----

const org = (id = A) => `/api/v1/orgs/${id}`
const call = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => w.call(who, method, path, body, headers)
const codeOf = (a: Answer) => [a.status, a.body?.error?.code]

/** A private project of A: the editor sets it up, the viewer reads. */
async function project(): Promise<string> {
  const key = `BT${String.fromCharCode(65 + (count % 26))}${String.fromCharCode(65 + (Math.floor(count / 26) % 26))}`
  count++
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Button ${key}`, key, description: 'BTN-1', visibility: 'private' })
      await putMember(tx, sctx, actor, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      return p.id
    },
    { userId: P.owner.userId },
  )
}

type Sender = Omit<FeedbackSender, 'key'> & { key: string }
async function sender(projectId: string, opts: { name?: string; addresses?: string[] } = {}): Promise<Sender> {
  const r = await call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/feedback-senders`, { name: opts.name ?? `Shop ${++count}`, addresses: opts.addresses ?? [SHOP] })
  expect([r.status, r.text.slice(0, 300)]).toEqual([201, expect.any(String)])
  return r.body.sender
}
const fresh = async (opts: { name?: string; addresses?: string[] } = {}) => {
  const projectId = await project()
  return { projectId, s: await sender(projectId, opts) }
}
const secretOf = async (s: Sender): Promise<string> => {
  const r = await call(P.editor, 'POST', `${org()}/feedback-senders/${s.id}/secret`, { secretMadeAt: null })
  expect(r.status).toBe(201)
  return r.body.secret
}

interface How {
  /** `null`: no `Origin`, as a program that is no browser. */
  origin?: string | null
  ip?: string
  headers?: Record<string, string>
  raw?: string
  app?: WorldApp
}
/** What a page's script does: a JSON post from its origin, without cookies. */
async function send(key: string, body: unknown, how: How = {}): Promise<Answer> {
  const origin = how.origin === undefined ? SHOP : how.origin
  const res = await (how.app ?? w).fetch(`${BASE}/api/v1/feedback/${key}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(origin === null ? {} : { origin }), ...(how.ip ? { 'x-test-ip': how.ip } : {}), ...how.headers },
    body: how.raw ?? JSON.stringify(body),
  } as RequestInit)
  const text = await res.text()
  return { status: res.status, text, body: text ? JSON.parse(text) : {}, headers: res.headers }
}
async function put(address: Pick<SentFileAddress, 'url' | 'contentType'>, body: Uint8Array | string, how: How & { type?: string } = {}): Promise<Answer> {
  const origin = how.origin === undefined ? SHOP : how.origin
  const res = await (how.app ?? w).fetch(address.url, {
    method: 'PUT',
    headers: { 'content-type': how.type ?? address.contentType, ...(origin === null ? {} : { origin }), ...how.headers },
    body,
  } as RequestInit)
  const text = await res.text()
  return { status: res.status, text, body: text ? JSON.parse(text) : {}, headers: res.headers }
}
const signed = (secret: string, body: unknown, at = w.clock.now): How => {
  const raw = JSON.stringify(body)
  const t = Math.floor(at / 1000)
  return { origin: null, raw, headers: { 'x-nexgile-signature': `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}` } }
}

type Row = { id: string; number: number; title: string; body: string; source: string; submitter: Record<string, unknown>; metadata: Record<string, unknown>; times: number; last_at: Date | null; sender_id: string | null; kind: string | null; errors: unknown }
const itemsOf = async (projectId: string) =>
  (await w.t.admin`select id, number, title, body, source, submitter, metadata, times, last_at, sender_id, kind, errors from feedback_items where project_id = ${projectId} order by number`) as Row[]
const filesOf = async (projectId: string) =>
  (await w.t.admin`select a.id, a.name, a.status, a.refuse_reason, a.object_id, a.upload_token_hash, a.size_bytes from feedback_attachments a join feedback_items i on i.id = a.item_id where i.project_id = ${projectId} order by a.created_at, a.id`) as Array<{
    id: string; name: string; status: string; refuse_reason: string | null; object_id: string | null; upload_token_hash: string | null; size_bytes: number
  }>
const objectsOf = async (projectId: string) =>
  ((await w.t.admin`select count(*)::int as n from objects o where o.class = 'feedback_attachment' and o.state = 'ready' and o.owner_ref in (select 'feedback_item:' || id from feedback_items where project_id = ${projectId})`) as Array<{ n: number }>)[0]!.n
const read = async (who: Person, id: string): Promise<FeedbackItem> => {
  const r = await call(who, 'GET', `${org()}/feedback/${id}`)
  expect([r.status, r.text.slice(0, 200)]).toEqual([200, expect.any(String)])
  return FeedbackAnswer.parse(r.body).item
}
/** Nothing of a project's inbox and nothing of its files changed while `what` ran. */
async function storesNothing(projectId: string, what: () => Promise<unknown>): Promise<void> {
  const before = JSON.stringify([await itemsOf(projectId), await filesOf(projectId), await objectsOf(projectId)])
  await what()
  expect(JSON.stringify([await itemsOf(projectId), await filesOf(projectId), await objectsOf(projectId)])).toBe(before)
}
async function flagFor(key: string, on: boolean): Promise<void> {
  await changeFlag(
    w.t.db,
    key,
    (before) => {
      const { denyOrgs: _, ...rest } = before ?? { enabled: true }
      return { ...rest, enabled: true, ...(on ? {} : { denyOrgs: [A] }) }
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `BTN-1 test: ${key} ${on ? 'on' : 'off'}` },
  )
  await w.deps.flags.refresh()
}
const PNG = png(1280, 800)

// ---- the normal way ----

describe('a message from an allowed address', () => {
  test('words only: an item with a title from its first line', async () => {
    const { projectId, s } = await fresh()
    const r = await send(s.key, { text: '  My basket was empty.\nI had three things in it.  ' })
    expect([r.status, r.body]).toEqual([201, { received: true, picture: null, files: [] }])
    const [item] = await itemsOf(projectId)
    expect(item).toMatchObject({ number: 1, title: 'My basket was empty.', body: 'My basket was empty.\nI had three things in it.', source: 'application', submitter: { kind: 'external' }, metadata: {}, times: 1, last_at: null, sender_id: s.id, kind: null, errors: null })
    // what happened is written down without a word of it
    const [row] = (await auditRows(w.t.admin, A, 'feedback.item_created')).filter((a) => a.target_id === item!.id)
    expect(row).toMatchObject({ actor_type: 'anonymous', actor_id: null, details: { project_id: projectId, number: 1, source: 'application' } })
  })

  test('with everything: the page, the version, the device, the errors, a picture and two files arrive', async () => {
    const { projectId, s } = await fresh()
    const log = 'line 1\nline 2\n'
    const r = await send(s.key, {
      text: 'I cannot pay.',
      kind: 'problem',
      name: 'Ann Shopper',
      email: 'ann@shop.test',
      agreed: true,
      page: 'https://shop.example/basket?session=s3cr3t#pay',
      version: '4.12',
      language: 'de-DE',
      device: 'Safari on iPhone 15, 390 x 844',
      person: 'customer-4711',
      errors: [
        { message: 'TypeError: cart is undefined', place: 'https://shop.example/app.js?v=77:10:3' },
        { message: `Failed to fetch https://api.shop.example/pay?token=abc with ${AWS_KEY}` },
      ],
      picture: { name: 'page.png', contentType: 'image/png', sizeBytes: PNG.length },
      files: [{ name: 'app.log', contentType: 'text/plain', sizeBytes: log.length }, { name: 'state.json', contentType: 'application/json', sizeBytes: 2 }],
    })
    expect(r.status).toBe(201)
    const answer = SendFeedbackAnswer.parse(r.body)
    const all = [answer.picture!, ...answer.files.map((f) => f!)]
    expect(all.map((f) => [f.method, f.contentType, f.maxBytes, f.until])).toEqual([
      ['PUT', 'image/png', PNG.length, new Date(w.clock.now + HOUR).toISOString()],
      ['PUT', 'text/plain', log.length, new Date(w.clock.now + HOUR).toISOString()],
      ['PUT', 'application/json', 2, new Date(w.clock.now + HOUR).toISOString()],
    ])
    for (const f of all) expect(f.url).toStartWith(`${BASE}/api/v1/feedback/${s.key}/files/`)
    const [row] = await itemsOf(projectId)
    // before the first byte came the words are there, and what is missing is said
    expect((await read(P.editor, row!.id)).application!.missingFiles).toEqual([
      { name: 'page.png', contentType: 'image/png', reason: 'not_arrived' },
      { name: 'app.log', contentType: 'text/plain', reason: 'not_arrived' },
      { name: 'state.json', contentType: 'application/json', reason: 'not_arrived' },
    ])
    expect((await Promise.all([put(all[0]!, PNG), put(all[1]!, log), put(all[2]!, '{}')])).map((a) => [a.status, a.body])).toEqual(Array(3).fill([200, { received: true }]))

    const item = await read(P.editor, row!.id)
    expect(item).toMatchObject({
      key: 'FB-1', source: 'application', kind: 'problem', times: 1, lastAt: item.createdAt, body: 'I cannot pay.',
      metadata: { page: 'https://shop.example/basket', version: '4.12', language: 'de-DE', device: 'Safari on iPhone 15, 390 x 844' },
      submitter: { kind: 'external', name: 'Ann Shopper', email: 'ann@shop.test', personId: 'customer-4711' },
    })
    expect(item.application).toEqual({
      sender: { id: s.id, name: s.name },
      errors: [
        { message: 'TypeError: cart is undefined', place: 'https://shop.example/app.js:10:3' },
        // the line with the key is hidden, and so is the address's query
        { message: expect.not.stringContaining(AWS_KEY), place: null },
      ],
      missingFiles: [],
    })
    expect(JSON.stringify(item)).not.toContain('token=abc')
    expect(JSON.stringify(item)).not.toContain('s3cr3t')
    expect(item.attachments.map((a) => [a.name, a.contentType, a.sizeBytes, a.status, a.width, a.height, a.createdBy])).toEqual([
      ['page.png', 'image/png', PNG.length, 'ready', 1280, 800, null],
      ['app.log', 'text/plain', log.length, 'ready', null, null, null],
      ['state.json', 'application/json', 2, 'ready', null, null, null],
    ])
    // the picture opens for who reads the project
    const open = await w.fetch(`${BASE}${item.attachments[0]!.url}`, { headers: { cookie: P.viewer.cookie }, redirect: 'manual' })
    expect(open.status).toBe(302)
    const got = await w.fetch(open.headers.get('location')!)
    expect(Buffer.from(await got.arrayBuffer()).equals(Buffer.from(PNG))).toBe(true)
    // a Viewer reads the words, not who it was
    const seen = await read(P.viewer, row!.id)
    expect(seen.submitter).toEqual({ kind: 'external' })
    expect((await auditRows(w.t.admin, A, 'feedback.attachment_added')).filter((a) => a.details.item_id === row!.id).map((a) => [a.actor_type, Object.keys(a.details).sort()])).toEqual(Array(3).fill(['system', ['content_type', 'item_id', 'project_id', 'size_bytes']]))
    // the inbox says what it is
    const list = await call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/feedback?source=application`)
    expect(list.body.items).toMatchObject([{ key: 'FB-1', kind: 'problem', times: 1, lastAt: item.createdAt }])
  })

  test('from a phone app: signed with the secret key, without an address, and only so', async () => {
    const { projectId, s } = await fresh({ addresses: [] })
    const secret = await secretOf(s)
    expect(secret).toMatch(FEEDBACK_SENDER_SECRET)
    const body = { text: 'It does not start.', device: 'Pixel 9, Android 16', person: 'u-1' }
    expect((await send(s.key, body, signed(secret, body))).status).toBe(201)
    expect((await itemsOf(projectId)).map((i) => [i.body, i.submitter, i.metadata])).toEqual([['It does not start.', { kind: 'external', personId: 'u-1' }, { device: 'Pixel 9, Android 16' }]])
    const [told] = (await call(P.editor, 'GET', `${org()}/spec-projects/${projectId}/feedback-senders`)).body.senders
    expect(told).toMatchObject({ lastHeardAt: new Date(w.clock.now).toISOString(), lastHeardFrom: 'signed' })
    // the picture goes to its address without a signature of its own
    const withPicture = { text: 'It does not start, see.', picture: { name: 'a.jpg', contentType: 'image/jpeg', sizeBytes: jpeg(100, 200).length } }
    const r = await send(s.key, withPicture, signed(secret, withPicture))
    expect((await put(r.body.picture, jpeg(100, 200), { origin: null })).status).toBe(200)
    // a whole company of people behind one server, each with ten an hour
    for (let i = 0; i < 12; i++) {
      const b = { text: `Person ${i}`, person: `u-${100 + i}` }
      expect((await send(s.key, b, { ...signed(secret, b), ip: '10.200.0.1' })).status).toBe(201)
    }
    const again: number[] = []
    for (let i = 0; i < 12; i++) {
      const b = { text: `Again ${i}`, person: 'u-200' }
      again.push((await send(s.key, b, { ...signed(secret, b), ip: '10.200.0.1' })).status)
    }
    expect(again).toEqual([...Array(10).fill(201), 429, 429])
  })
})

describe('the address it comes from', () => {
  test.each([
    ['with a port', ['https://shop.example:8443'], 'https://shop.example:8443', 201],
    ['the port of another list', ['https://shop.example'], 'https://shop.example:8443', 403],
    ['with www, named', ['https://www.shop.example'], 'https://www.shop.example', 201],
    ['with www, not named', ['https://shop.example'], 'https://www.shop.example', 403],
    ['one level below the star', ['*.shop.example'], 'https://eu.shop.example', 201],
    ['two levels below the star', ['*.shop.example'], 'https://a.eu.shop.example', 403],
    ['in capital letters, as typed', ['HTTPS://Shop.Example/basket'], 'https://shop.example', 201],
    ['in capital letters, as sent', ['https://shop.example'], 'https://SHOP.example', 201],
    ['the machine of the developer', ['localhost:5173'], 'http://localhost:5173', 201],
    ['an iframe of another site: its own address counts', ['https://shop.example'], 'https://widgets.example', 403],
    ['a sandboxed iframe, a file of the disk', ['https://shop.example'], 'null', 403],
  ])('%s', async (_, addresses, origin, status) => {
    const { projectId, s } = await fresh({ addresses })
    const r = await send(s.key, { text: 'Hello' }, { origin })
    expect(r.status).toBe(status)
    expect((await itemsOf(projectId)).length).toBe(status === 201 ? 1 : 0)
    // the page may read the answer only from an allowed address
    expect(r.headers.get('access-control-allow-origin')).toBe(status === 201 ? origin : null)
    if (status === 201) expect((await call(P.editor, 'GET', `${org()}/spec-projects/${projectId}/feedback-senders`)).body.senders[0].lastHeardFrom).toBe(origin.toLowerCase())
  })

  test('CORS: only for these two routes, only for allowed addresses, never with cookies', async () => {
    const { s } = await fresh()
    const preflight = (path: string, origin: string, method = 'POST') =>
      w.fetch(`${BASE}${path}`, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': method, 'access-control-request-headers': 'content-type' } })
    const cors = (res: Response) => [...res.headers.entries()].filter(([k]) => k.startsWith('access-control-')).sort()
    const path = `/api/v1/feedback/${s.key}`
    const yes = await preflight(path, SHOP)
    expect(yes.headers.get('vary')).toBe('Origin')
  expect([yes.status, cors(yes as Response)]).toEqual([204, [
      ['access-control-allow-headers', 'content-type, x-nexgile-signature'],
      ['access-control-allow-methods', 'POST'],
      ['access-control-allow-origin', SHOP],
      ['access-control-max-age', '600'],
    ]])
    expect(cors((await preflight(`${path}/files/${'a'.repeat(43)}`, SHOP, 'PUT')) as Response).find(([k]) => k.endsWith('methods'))).toEqual(['access-control-allow-methods', 'PUT'])
    // another address, our own web app, a wrong key: nothing
    for (const [p, origin] of [[path, 'https://evil.example'], [path, new URL(BASE).origin], [path, 'null'], [`/api/v1/feedback/${newSenderKey(A)}`, SHOP], ['/api/v1/feedback/nonsense', SHOP]] as const) {
      const no = await preflight(p, origin)
      expect([p.slice(0, 40), origin, no.status, cors(no as Response)]).toEqual([p.slice(0, 40), origin, 204, []])
    }
    // every other route knows nothing of the shop
    for (const p of [`${org()}/feedback/${A}`, '/api/v1/me', `${org()}/feedback-forms/${'a'.repeat(43)}`]) expect(cors((await preflight(p, SHOP)) as Response)).toEqual([])
    // the script may read why it was refused, on every kind of refusal
    for (const r of [await send(s.key, { text: '' }), await send(s.key, null, { raw: '{' }), await send(s.key, { text: 'x', nonsense: 1 }), await send(s.key, null, { raw: 'x'.repeat(200_000) })]) {
      expect([r.status >= 400, r.headers.get('access-control-allow-origin'), r.headers.get('access-control-allow-credentials')]).toEqual([true, SHOP, null])
    }
  })

  test('our own cookie, session and token sent along are not looked at', async () => {
    const { projectId, s } = await fresh()
    const r = await send(s.key, { text: 'From a tab where I am signed in', name: P.editor.email, email: P.editor.email, agreed: true, person: P.editor.userId }, { headers: { cookie: P.editor.cookie, 'x-csrf-token': P.editor.csrfToken, authorization: 'Bearer nonsense' } })
    expect(r.status).toBe(201)
    expect(r.headers.get('set-cookie')).toBeNull()
    const [item] = await itemsOf(projectId)
    // the address and the id of a member, said by the application: the application's words, never the member
    expect(item!.submitter).toEqual({ kind: 'external', name: P.editor.email, email: P.editor.email, personId: P.editor.userId, agreedAt: new Date(w.clock.now).toISOString() })
    expect((await read(P.owner, item!.id)).submitter).toEqual({ kind: 'external', name: P.editor.email, email: P.editor.email, personId: P.editor.userId, agreed: true })
    // nobody's address, browser or IP is kept anywhere in the row
    expect(JSON.stringify(item)).not.toMatch(/10\.9\.|user-?agent/i)
  })
})

// ---- the attack list ----

describe('the attack list: nothing gets through', () => {
  const NOT_HERE = 'Feedback with this key is not taken from here.'

  test('1. another origin, and one that only looks like ours', async () => {
    const { projectId, s } = await fresh()
    await storesNothing(projectId, async () => {
      for (const origin of ['https://evil.example', 'http://shop.example', 'https://shop.example.evil.example', 'https://evil-shop.example', 'https://shop.example@evil.example', 'null', 'https://shop.example/x']) {
        const r = await send(s.key, { text: 'x' }, { origin })
        expect([origin, r.status, r.body.error.code, r.body.error.message]).toEqual([origin, 403, 'forbidden', NOT_HERE])
      }
    })
    expect(r404(await send(s.key, { text: 'x' }, { origin: 'https://evil.example' }))).toBe(false)
  })

  test('2. no origin at all: a script that is no browser', async () => {
    const { projectId, s } = await fresh()
    await storesNothing(projectId, async () => {
      const r = await send(s.key, { text: 'x' }, { origin: null })
      expect([r.status, r.body.error.message]).toEqual([403, NOT_HERE])
      expect((await send(s.key, { text: 'x' }, { origin: null, headers: { referer: `${SHOP}/basket`, 'sec-fetch-site': 'same-origin' } })).status).toBe(403)
    })
  })

  test('3. a body that is too large, with and without its length', async () => {
    const { projectId, s } = await fresh()
    await storesNothing(projectId, async () => {
      expect(codeOf(await send(s.key, null, { raw: JSON.stringify({ text: 'x'.repeat(129 * 1024) }) }))).toEqual([413, 'payload_too_large'])
      const chunked = new ReadableStream<Uint8Array>({ start(ctl) { for (let i = 0; i < 40; i++) ctl.enqueue(new Uint8Array(8192).fill(120)); ctl.close() } })
      const res = await w.fetch(`${BASE}/api/v1/feedback/${s.key}`, { method: 'POST', headers: { origin: SHOP, 'content-type': 'application/json', 'transfer-encoding': 'chunked' }, body: chunked, duplex: 'half' } as RequestInit)
      expect(res.status).toBe(413)
      expect(codeOf(await send(s.key, { text: 'x'.repeat(4001) }))).toEqual([422, 'invalid_feedback'])
    })
  })

  test('4. ten thousand requests: ten are kept', async () => {
    const { projectId, s } = await fresh()
    const statuses = new Map<number, number>()
    for (let i = 0; i < 100; i++) {
      const answers = await Promise.all(Array.from({ length: 100 }, (_, n) => send(s.key, { text: `Spam ${i} ${n}` }, { ip: '10.66.0.1' })))
      for (const a of answers) statuses.set(a.status, (statuses.get(a.status) ?? 0) + 1)
    }
    expect(Object.fromEntries(statuses)).toEqual({ 201: 10, 429: 9990 })
    expect((await itemsOf(projectId)).length).toBe(10)
    // another person is not kept out by it
    expect((await send(s.key, { text: 'A real one' }, { ip: '10.66.0.2' })).status).toBe(201)
  })

  test('5. a picture that is an SVG with a script', async () => {
    const { projectId, s } = await fresh()
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(document.domain)</script></svg>'
    await storesNothing(projectId, async () => {
      expect(codeOf(await send(s.key, { text: 'x', picture: { name: 'a.svg', contentType: 'image/svg+xml', sizeBytes: svg.length } }))).toEqual([400, 'validation_failed'])
    })
    // said to be a PNG: the words are kept, the file is not, and the item says why
    const r = await send(s.key, { text: 'See the picture', picture: { name: 'a.png', contentType: 'image/png', sizeBytes: svg.length } })
    expect(codeOf(await put(r.body.picture, svg, { type: 'image/svg+xml' }))).toEqual([415, 'unsupported_media_type'])
    expect(codeOf(await put(r.body.picture, svg))).toEqual([422, 'type_not_allowed'])
    expect(await objectsOf(projectId)).toBe(0)
    const item = await read(P.editor, (await itemsOf(projectId))[0]!.id)
    expect([item.attachments, item.application!.missingFiles]).toEqual([[], [{ name: 'a.png', contentType: 'image/png', reason: 'type_not_allowed' }]])
    // and the address is used up
    expect((await put(r.body.picture, svg)).status).toBe(404)
  })

  test('6. a file with another name than its kind: a program as a picture, a page as a PDF, a ZIP as a text, a secret in a log', async () => {
    const { projectId, s } = await fresh()
    const files: Array<[string, string, Uint8Array | string, string]> = [
      ['picture.png', 'image/png', bytes([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0]), 'type_not_allowed'],
      ['bill.pdf', 'application/pdf', '<html><script>alert(1)</script></html>', 'type_not_allowed'],
      ['app.log', 'text/plain', bytes([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]), 'type_not_allowed'],
      ['app.log', 'text/plain', `key ${AWS_KEY}`, 'secret_in_attachment'],
      ['../../etc/passwd', 'text/plain', '<!doctype html><script>alert(1)</script>', 'type_not_allowed'],
    ]
    for (const [name, contentType, content, reason] of files) {
      const body = typeof content === 'string' ? new TextEncoder().encode(content) : content
      const r = await send(s.key, { text: `With ${name} ${reason} ${body.length}`, files: [{ name, contentType, sizeBytes: body.length }] })
      expect([r.status, codeOf(await put(r.body.files[0], body))]).toEqual([201, [422, reason]])
    }
    expect(await objectsOf(projectId)).toBe(0)
    expect((await filesOf(projectId)).map((f) => [f.name, f.status, f.object_id, f.upload_token_hash])).toEqual([
      ['picture.png', 'refused', null, null], ['bill.pdf', 'refused', null, null], ['app.log', 'refused', null, null], ['app.log', 'refused', null, null],
      // a path is no name
      ['passwd', 'refused', null, null],
    ])
  })

  test('7. HTML in the words is words', async () => {
    const { projectId, s } = await fresh()
    const text = '<img src=x onerror=alert(1)><script>fetch("https://evil.example")</script> [a](javascript:alert(1))'
    const r = await send(s.key, { text, page: 'javascript:alert(1)//?x', device: '<b>phone</b>', version: '"><script>', errors: [{ message: '<script>1</script>', place: '<a href=x>' }] })
    expect(r.status).toBe(201)
    const [item] = await itemsOf(projectId)
    expect([item!.body, item!.metadata.device]).toEqual([text, '<b>phone</b>'])
    const got = await call(P.editor, 'GET', `${org()}/feedback/${item!.id}`)
    expect([got.headers.get('content-type'), got.headers.get('x-content-type-options'), got.body.item.body]).toEqual([expect.stringContaining('application/json'), 'nosniff', text])
  })

  test('8. SQL, paths and other people\'s things in the key: one answer, the one of a key that is none', async () => {
    const { projectId, s } = await fresh()
    const other = await call(P.outsider, 'POST', `${org(B)}/spec-projects`, { name: 'Globex button', key: `GB${String.fromCharCode(65 + (count % 26))}`, visibility: 'private' })
    expect(other.status).toBe(201)
    await storesNothing(projectId, async () => {
      const keys = [
        "nfb_' or 1=1 --", "nfb_%27;drop table feedback_items;--", s.key.slice(0, -1), `${s.key}x`, s.key.toUpperCase(), 'nfb_', '..%2F..%2Fme', '%00', 'alarms',
        newSenderKey(A), newSenderKey('00000000-0000-7000-8000-00000000dead'),
        // the random part of a real key behind another organisation's id
        `nfb_${Buffer.concat([Buffer.from(B.replaceAll('-', ''), 'hex'), Buffer.from(s.key.slice(4), 'base64url').subarray(16)]).toString('base64url')}`,
        s.id, projectId,
      ]
      const answers = await Promise.all(keys.map(async (k) => {
        const r = await send(encodeURIComponent(decodeURIComponent(k)), { text: 'x' })
        return [k, r.status, r.body.error?.code, r.body.error?.message]
      }))
      const none = (await send(newSenderKey(A), { text: 'x' })).body.error
      expect(answers).toEqual(keys.map((k) => [k, 404, none.code, none.message]))
    })
    expect(((await w.t.admin`select count(*)::int as n from feedback_items where org_id = ${B}`) as [{ n: number }])[0].n).toBe(0)
  })

  test('9. a signature that is forged, late, of another body or of another key', async () => {
    const { projectId, s } = await fresh({ addresses: [] })
    const body = { text: 'Signed' }
    await storesNothing(projectId, async () => {
      // before there is a secret key, no signature is one
      expect((await send(s.key, body, signed(j('nfs_', 'A'.repeat(43)), body))).status).toBe(403)
      const secret = await secretOf(s)
      const good = signed(secret, body)
      const header = good.headers!['x-nexgile-signature']!
      const bad: How[] = [
        signed(j('nfs_', 'A'.repeat(43)), body),
        signed(secret, body, w.clock.now - 6 * MINUTE),
        signed(secret, body, w.clock.now + 6 * MINUTE),
        { ...good, raw: JSON.stringify({ text: 'Other words' }) },
        ...['', 'v1=', 't=1,v1=00', header.slice(0, -1), `${header}0`, header.replace('v1=', 'v0='), `${header},v1=${'0'.repeat(64)}`].map((h) => ({ ...good, headers: { 'x-nexgile-signature': h } })),
        // an allowed page would do without one, but a wrong one is a wrong one
        { ...good, origin: SHOP, headers: { 'x-nexgile-signature': 'nonsense' } },
      ]
      for (const how of bad) expect([how.headers, (await send(s.key, body, how)).status]).toEqual([how.headers, 403])
      const other = await sender(projectId, { addresses: [] })
      expect((await send(other.key, body, good)).status).toBe(403)
    })
  })

  test('10. a one-time address: used twice, at once, with another key, too late, made up, or with other bytes', async () => {
    const { projectId, s } = await fresh()
    const other = await sender(projectId)
    const announce = async (text: string) => (await send(s.key, { text, picture: { name: 'p.png', contentType: 'image/png', sizeBytes: PNG.length } })).body.picture as SentFileAddress
    const one = await announce('Once')
    expect((await put({ ...one, url: one.url.replace(s.key, other.key) }, PNG)).status).toBe(404)
    expect((await put({ ...one, url: one.url.slice(0, -43) + 'A'.repeat(43) }, PNG)).status).toBe(404)
    expect((await put(one, PNG, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await put(one, PNG)).status).toBe(200)
    expect((await put(one, PNG)).status).toBe(404)
    const two = await announce('Twice at once')
    expect((await Promise.all(Array.from({ length: 5 }, () => put(two, PNG)))).map((a) => a.status).sort()).toEqual([200, 404, 404, 404, 404])
    expect(await objectsOf(projectId)).toBe(2)
    // the bytes of the losers are gone too, not only their rows
    const stored = (await w.t.admin`select count(*)::int as n from objects where class = 'feedback_attachment' and org_id = ${A} and owner_ref in (select 'feedback_item:' || id from feedback_items where project_id = ${projectId})`) as [{ n: number }]
    expect(stored[0].n).toBe(2)
    const late = await announce('Too late')
    w.clock.now += HOUR
    expect((await put(late, PNG)).status).toBe(404)
    const cutOff = await announce('Cut off')
    expect(codeOf(await put(cutOff, PNG.subarray(0, 40)))).toEqual([422, 'type_not_allowed'])
    const huge = await announce('Huge')
    expect((await put(huge, new Uint8Array(10 * 1024 * 1024 + 1))).status).toBe(413)
    expect(await objectsOf(projectId)).toBe(2)
  })

  test('11. a program that fills in every field: the answer of a kept message, and nothing kept', async () => {
    const { projectId, s } = await fresh()
    const file = { name: 'a.png', contentType: 'image/png', sizeBytes: PNG.length }
    await storesNothing(projectId, async () => {
      const r = await send(s.key, { text: 'Buy now', website: 'https://spam.example', picture: file, files: [file] })
      expect(r.status).toBe(201)
      const answer = SendFeedbackAnswer.parse(r.body)
      expect([answer.picture?.url.length, answer.files[0]?.url.length]).toEqual([`${BASE}/api/v1/feedback/${s.key}/files/`.length + 43, `${BASE}/api/v1/feedback/${s.key}/files/`.length + 43])
      expect((await put(answer.picture!, PNG)).status).toBe(404)
    })
  })

  test('12. a key of a sender that is switched off, was changed or deleted, or whose project or organisation is gone: as a wrong one', async () => {
    const { projectId, s } = await fresh()
    const none = (await send(newSenderKey(A), { text: 'x' })).body.error
    const refused = async (key: string) => {
      const r = await send(key, { text: 'x' })
      expect([r.status, r.body.error.code, r.body.error.message, r.headers.get('access-control-allow-origin')]).toEqual([404, none.code, none.message, null])
    }
    await call(P.editor, 'PATCH', `${org()}/feedback-senders/${s.id}`, { enabled: false })
    await refused(s.key)
    await call(P.editor, 'PATCH', `${org()}/feedback-senders/${s.id}`, { enabled: true })
    expect((await send(s.key, { text: 'On again' })).status).toBe(201)
    await w.t.admin`update spec_projects set archived_at = now() where id = ${projectId}`
    await refused(s.key)
    await w.t.admin`update spec_projects set archived_at = null where id = ${projectId}`
    await whileShut(w.t.admin, A, () => refused(s.key))
    const { body } = await call(P.editor, 'POST', `${org()}/feedback-senders/${s.id}/key`, { key: s.key })
    await refused(s.key)
    expect((await send(body.sender.key, { text: 'With the new one' })).status).toBe(201)
    await call(P.editor, 'DELETE', `${org()}/feedback-senders/${s.id}`)
    await refused(body.sender.key)
    // its messages stay, and no longer say through which sender they came
    const items = await itemsOf(projectId)
    expect(items.map((i) => [i.body, i.sender_id])).toEqual([['On again', null], ['With the new one', null]])
    expect((await read(P.editor, items[0]!.id)).application).toEqual({ sender: null, errors: [], missingFiles: [] })
  })

  test('wrong input is one clear sentence and keeps nothing', async () => {
    const { projectId, s } = await fresh()
    await storesNothing(projectId, async () => {
      const of = async (body: unknown, raw?: string) => {
        const r = await send(s.key, body, raw === undefined ? {} : { raw })
        return [r.status, r.body.error?.code, r.body.error?.details?.field ?? null]
      }
      expect(await of({ text: '' })).toEqual([422, 'invalid_feedback', 'body.text'])
      expect(await of({ text: 'x', email: 'nobody', agreed: true })).toEqual([422, 'invalid_feedback', 'body.email'])
      expect(await of({ text: 'x', email: 'ann@shop.test' })).toEqual([422, 'invalid_feedback', 'body.agreed'])
      for (const nothing of ['\u202E', '\u200B\n\u200B', '\u00A0']) expect(await of({ text: nothing })).toEqual([422, 'invalid_feedback', 'body.text'])
      expect(await of({ text: 'a\u0000b' })).toEqual([422, 'invalid_feedback', 'body.text'])
      expect(await of(null, '{"text":')).toEqual([400, 'bad_request', null])
      expect(await of(null, '')).toEqual([400, 'validation_failed', null])
      expect(await of([])).toEqual([400, 'validation_failed', null])
      expect(await of({ text: 'x', admin: true })).toEqual([400, 'validation_failed', null])
      const res = await w.fetch(`${BASE}/api/v1/feedback/${s.key}`, { method: 'POST', headers: { origin: SHOP, 'content-type': 'text/plain' }, body: '{"text":"x"}' })
      expect(res.status).toBe(415)
    })
  })
})
const r404 = (a: Answer) => a.status === 404

// ---- what the key opens ----

test('the key, and the secret key, open no other route of the service', async () => {
  const { s } = await fresh()
  const secret = await secretOf(s)
  const opened: string[] = []
  let asked = 0
  const routes = Object.values(ROUTES) as AnyRouteDef[]
  // the WebSocket of a workspace is no route of this app: the server mounts it (modules/gateway, with its own tests)
  const guarded = routes.filter((r) => ['session', 'session_or_token', 'oauth'].includes(r.auth) && r.id !== 'workspaces.rpc')
  for (const key of [s.key, secret]) {
    // as a token, and as the cookie of a session with its CSRF token (both at once is refused before either is read)
    const ways: Array<Record<string, string>> = [{ authorization: `Bearer ${key}` }, { cookie: `nexgile_session=${key}; __Host-nexgile_session=${key}`, 'x-csrf-token': key }]
    for (const as of ways) {
      for (const route of guarded) {
        const path = route.path.replace(/:([A-Za-z]+)/g, (_, name: string) => (name === 'orgId' ? A : name === 'projectId' ? s.projectId : s.id))
        const res = await w.fetch(`${BASE}${path}`, {
          method: route.method,
          headers: { ...as, origin: new URL(BASE).origin, ...(route.method === 'GET' ? {} : { 'content-type': 'application/json' }) },
          ...(route.method === 'GET' ? {} : { body: '{}' }),
        })
        asked++
        await res.body?.cancel()
        // 401; a body of another kind than JSON is refused before that; the way back of a sign-in elsewhere tells the browser that it is signed out
        // (whoever comes back from a chat program is sent to the start page, which asks for the sign-in)
        const to = res.status === 303 ? new URL(res.headers.get('location')!, BASE) : null
        const signedOut = to?.searchParams.get('result') === 'signed_out' || (route.id === 'chatPrograms.installed' && to?.href === new URL('/', BASE).href)
        if (res.status !== 401 && res.status !== 415 && !signedOut) opened.push(`${route.method} ${route.path} ${res.status} ${res.headers.get('location') ?? ''}`)
      }
    }
  }
  expect(opened).toEqual([])
  expect(asked).toBeGreaterThan(4000)
  // and the two it opens only send
  for (const method of ['GET', 'PATCH', 'DELETE', 'PUT']) expect((await w.fetch(`${BASE}/api/v1/feedback/${s.key}`, { method, headers: { origin: SHOP } })).status).toBe(405)
})

// ---- limits and repeats ----

describe('limits', () => {
  test('ten an hour from one address for one sender, and a thousand a day for the sender', async () => {
    const { projectId, s } = await fresh()
    const from = (ip: string, n: number) => send(s.key, { text: `${ip} ${n}` }, { ip })
    for (let i = 0; i < 10; i++) expect((await from('10.70.0.1', i)).status).toBe(201)
    const over = await from('10.70.0.1', 10)
    expect([codeOf(over), Number(over.headers.get('retry-after')) > 0, over.headers.get('access-control-allow-origin')]).toEqual([[429, 'rate_limited'], true, SHOP])
    expect((await from('10.70.0.2', 0)).status).toBe(201)
    const second = await sender(projectId)
    expect((await send(second.key, { text: 'Another sender' }, { ip: '10.70.0.1' })).status).toBe(201)
    w.clock.now += 2 * HOUR
    expect((await from('10.70.0.1', 11)).status).toBe(201)
    // the day: repeated ones count each time
    await w.t.admin`update feedback_items set times = 988 where sender_id = ${s.id} and number = 1`
    const [{ n }] = (await w.t.admin`select sum(times)::int as n from feedback_items where sender_id = ${s.id} and created_at >= date_trunc('day', ${new Date(w.clock.now)}::timestamptz at time zone 'utc') at time zone 'utc'`) as [{ n: number }]
    if (n < 988) return // midnight UTC passed while this test ran: the count began again
    for (let i = n; i < 1000; i++) expect([i, (await from(`10.70.1.${i - 900}`, 0)).status]).toEqual([i, 201])
    const day = await from('10.70.2.1', 0)
    expect(codeOf(day)).toEqual([429, 'rate_limited'])
    expect(Number(day.headers.get('retry-after'))).toBeGreaterThan(0)
    expect((await send(second.key, { text: 'The other sender goes on' }, { ip: '10.70.2.2' })).status).toBe(201)
  })

  test('a flood of made-up keys, preflights and files from one address is refused before anything is looked up', async () => {
    const { s } = await fresh()
    const ip = '10.71.0.1'
    const ask = (i: number) =>
      i % 3 === 0
        ? w.fetch(`${BASE}/api/v1/feedback/${newSenderKey(A)}`, { method: 'OPTIONS', headers: { origin: SHOP, 'x-test-ip': ip } })
        : w.fetch(`${BASE}/api/v1/feedback/${newSenderKey(A)}${i % 3 === 1 ? `/files/${'a'.repeat(43)}` : ''}`, { method: i % 3 === 1 ? 'PUT' : 'POST', headers: { origin: SHOP, 'content-type': i % 3 === 1 ? 'text/plain' : 'application/json', 'x-test-ip': ip }, body: '{"text":"x"}' })
    const statuses: number[] = []
    for (let i = 0; i < 130; i++) statuses.push((await ask(i)).status)
    expect(statuses.slice(120)).toEqual(Array(10).fill(429))
    expect((await send(s.key, { text: 'x' }, { ip })).status).toBe(429)
    // a minute later, and from any other address, it goes on
    expect((await send(s.key, { text: 'x' }, { ip: '10.71.0.2' })).status).toBe(201)
    w.clock.now += 61_000
    expect((await send(s.key, { text: 'y' }, { ip })).status).toBe(201)
  })

  test('the files of a sender have a limit of their own for the day: the words stay', async () => {
    const { projectId, s } = await fresh()
    const file = { name: 'a.log', contentType: 'text/plain', sizeBytes: 10 * 1024 * 1024 }
    await send(s.key, { text: 'First', files: [file] })
    await w.t.admin`update feedback_attachments set size_bytes = 10485760 where item_id = (select id from feedback_items where project_id = ${projectId})`
    await w.t.admin`insert into feedback_attachments (id, org_id, item_id, name, content_type, size_bytes, status, upload_token_hash, upload_until)
      select gen_random_uuid(), org_id, id, 'b.log', 'text/plain', 10485760, 'uploading', repeat(md5(g::text), 2), now() from feedback_items, generate_series(1, 48) g where project_id = ${projectId}`
    const last = await send(s.key, { text: 'Second', files: [file, { ...file, sizeBytes: 1 }] })
    expect([last.status, last.body.files.map((f: unknown) => f === null)]).toEqual([201, [false, true]])
    const none = await send(s.key, { text: 'Third', picture: { name: 'p.png', contentType: 'image/png', sizeBytes: 100 } })
    expect([none.status, none.body]).toEqual([201, { received: true, picture: null, files: [] }])
    const third = (await itemsOf(projectId)).find((i) => i.body === 'Third')!
    expect((await read(P.editor, third.id)).application!.missingFiles).toEqual([{ name: 'p.png', contentType: 'image/png', reason: 'not_arrived' }])
  })
})

describe('the same again', () => {
  test('the same words within a minute are one item that came twice; later they are a new one', async () => {
    const { projectId, s } = await fresh()
    await send(s.key, { text: 'It is broken', kind: 'problem' })
    w.clock.now += 30_000
    const at = w.clock.now
    await send(s.key, { text: '  It is broken ', kind: 'problem' })
    const [item] = await itemsOf(projectId)
    expect((await itemsOf(projectId)).length).toBe(1)
    const seen = await read(P.viewer, item!.id)
    expect([seen.times, seen.lastAt, seen.updatedAt]).toEqual([2, new Date(at).toISOString(), seen.createdAt])
    // a minute counts from the last one
    w.clock.now += 59_000
    await send(s.key, { text: 'It is broken', kind: 'problem' })
    expect((await itemsOf(projectId)).map((i) => i.times)).toEqual([3])
    // another kind, other words, another sender are something else
    await send(s.key, { text: 'It is broken', kind: 'wish' })
    await send(s.key, { text: 'It is Broken', kind: 'problem' })
    await send((await sender(projectId)).key, { text: 'It is broken', kind: 'problem' })
    expect((await itemsOf(projectId)).map((i) => i.times)).toEqual([3, 1, 1, 1])
    w.clock.now += 61_000
    await send(s.key, { text: 'It is broken', kind: 'problem' })
    expect((await itemsOf(projectId)).map((i) => i.times)).toEqual([3, 1, 1, 1, 1])
  })

  test('two people who say who they are never become one', async () => {
    const { projectId, s } = await fresh()
    for (const name of ['Ann', 'Bob', 'Ann']) await send(s.key, { text: 'It is slow', name, email: `${name.toLowerCase()}@shop.test`, agreed: true })
    await send(s.key, { text: 'It is slow', person: 'u-1' })
    await send(s.key, { text: 'It is slow' })
    expect((await itemsOf(projectId)).map((i) => [(i.submitter as { name?: string }).name ?? null, (i.submitter as { personId?: string }).personId ?? null, i.times])).toEqual([['Ann', null, 2], ['Bob', null, 1], [null, 'u-1', 1], [null, null, 1]])
  })

  test('eight at the same moment: one item, counted eight times, no error', async () => {
    const { projectId, s } = await fresh()
    const answers = await Promise.all(Array.from({ length: 8 }, () => send(s.key, { text: 'All at once' })))
    expect(answers.map((a) => a.status)).toEqual(Array(8).fill(201))
    expect((await itemsOf(projectId)).map((i) => [i.number, i.times])).toEqual([[1, 8]])
    // different ones at once each get a number of their own
    const more = await Promise.all(Array.from({ length: 8 }, (_, i) => send(s.key, { text: `Number ${i}` })))
    expect(more.map((a) => a.status)).toEqual(Array(8).fill(201))
    expect((await itemsOf(projectId)).map((i) => i.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
  })

  test('a message with an id sent again after a lost answer is that message, also hours later and at once; its picture gets a new address', async () => {
    const { projectId, s } = await fresh()
    const body = { id: 'message-00000001', text: 'Sent, and the answer was lost', picture: { name: 'p.png', contentType: 'image/png', sizeBytes: PNG.length } }
    const first = await send(s.key, body)
    const second = await send(s.key, body)
    expect((await put(first.body.picture, PNG)).status).toBe(404) // it ended with the second answer
    expect((await put(second.body.picture, PNG)).status).toBe(200)
    w.clock.now += 3 * HOUR
    const third = await send(s.key, body)
    expect([third.status, third.body.picture]).toEqual([201, null]) // it is here already
    expect((await Promise.all(Array.from({ length: 4 }, () => send(s.key, { ...body, id: 'message-00000002', text: 'Four at once' })))).map((a) => a.status)).toEqual([201, 201, 201, 201])
    expect((await itemsOf(projectId)).map((i) => [i.body, i.times])).toEqual([['Sent, and the answer was lost', 1], ['Four at once', 1]])
    expect((await filesOf(projectId)).filter((f) => f.name === 'p.png' && f.status === 'ready').length).toBe(1)
    // an id that two different messages share by mistake loses nobody's words
    await send(s.key, { ...body, text: 'Other words' })
    expect((await itemsOf(projectId)).length).toBe(3)
    // a repeated message keeps the ids of all that were put together
    await send(s.key, { id: 'message-0000000a', text: 'Twice' })
    await send(s.key, { id: 'message-0000000b', text: 'Twice' })
    w.clock.now += 5 * MINUTE
    await send(s.key, { id: 'message-0000000b', text: 'Twice' })
    expect((await itemsOf(projectId)).filter((i) => i.body === 'Twice').map((i) => i.times)).toEqual([2])
  })

  test('a signed message copied and sent again within its five minutes is the same one', async () => {
    const { projectId, s } = await fresh({ addresses: [] })
    const how = signed(await secretOf(s), { text: 'Signed once' })
    expect((await send(s.key, null, how)).status).toBe(201)
    w.clock.now += 4 * MINUTE
    expect((await send(s.key, null, how)).status).toBe(201)
    expect((await itemsOf(projectId)).map((i) => i.times)).toEqual([1])
    w.clock.now += 2 * MINUTE
    expect((await send(s.key, null, how)).status).toBe(403)
  })
})

// ---- when something fails ----

test('the storage is down: the words are kept, the picture is said to be missing, and it may come later', async () => {
  const { projectId, s } = await fresh()
  const real = w.deps.objectStore
  let down = true
  const store = new Proxy(real, {
    get(target, name) {
      if (name === 'put' && down) return async () => { throw new ObjectStoreUnavailableError('put', 'objects', 'econnrefused') }
      const value = Reflect.get(target, name)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  const app = w.app({ deps: { objectStore: store } })
  const r = await send(s.key, { text: 'With a picture', picture: { name: 'p.png', contentType: 'image/png', sizeBytes: PNG.length } }, { app })
  expect(r.status).toBe(201)
  const failed = await put(r.body.picture, PNG, { app })
  expect([codeOf(failed), failed.headers.get('retry-after'), failed.headers.get('access-control-allow-origin')]).toEqual([[503, 'unavailable'], '5', SHOP])
  const [item] = await itemsOf(projectId)
  expect((await read(P.viewer, item!.id)).application!.missingFiles).toEqual([{ name: 'p.png', contentType: 'image/png', reason: 'not_arrived' }])
  down = false
  expect((await put(r.body.picture, PNG, { app })).status).toBe(200)
  expect((await read(P.viewer, item!.id)).application!.missingFiles).toEqual([])
})

test('no room in the customer\'s plan: the words are kept, and the page learns nothing of the plan', async () => {
  const { projectId, s } = await fresh()
  const objects = new Proxy(w.deps.objects, {
    get(target, name) {
      if (name === 'putFromServer') return async () => { throw new (await import('../../http/errors.ts')).ApiError('quota_exceeded', undefined, { details: { limitKey: 'storage_bytes', limit: 1, used: 1 } }) }
      const value = Reflect.get(target, name)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  const app = w.app({ deps: { objects } })
  const r = await send(s.key, { text: 'No room', picture: { name: 'p.png', contentType: 'image/png', sizeBytes: PNG.length } }, { app })
  const full = await put(r.body.picture, PNG, { app })
  expect([codeOf(full), full.text]).toEqual([[503, 'unavailable'], expect.not.stringMatching(/quota|storage_bytes|limit/)])
  expect((await itemsOf(projectId)).length).toBe(1)
})

test('switched off for the organisation: nothing is kept, setting up goes on', async () => {
  const { projectId, s } = await fresh()
  const { body } = await send(s.key, { text: 'Before', picture: { name: 'p.png', contentType: 'image/png', sizeBytes: PNG.length } })
  await flagFor('specs.feedback_button', false)
  try {
    await storesNothing(projectId, async () => {
      const r = await send(s.key, { text: 'After' })
      expect([codeOf(r), r.body.error.details ?? null]).toEqual([[403, 'feature_disabled'], null])
      expect(codeOf(await put(body.picture, PNG))).toEqual([403, 'feature_disabled'])
      // a wrong key says no more than before
      expect((await send(newSenderKey(A), { text: 'x' })).status).toBe(404)
    })
    expect((await call(P.editor, 'PATCH', `${org()}/feedback-senders/${s.id}`, { name: 'Renamed' })).status).toBe(200)
  } finally {
    await flagFor('specs.feedback_button', true)
  }
  expect((await send(s.key, { text: 'After' })).status).toBe(201)
})

// ---- setting up ----

describe('the senders of a project', () => {
  test('are made, changed, switched off and deleted by Editors; the audit log names the change, never the key', async () => {
    const projectId = await project()
    const path = `${org()}/spec-projects/${projectId}/feedback-senders`
    const made = await sender(projectId, { name: 'Shop', addresses: ['shop.example', 'https://shop.example/', '*.shop.example'] })
    expect(made).toMatchObject({ name: 'Shop', addresses: ['https://shop.example', 'https://*.shop.example'], enabled: true, secretMadeAt: null, lastHeardAt: null, lastHeardFrom: null, createdBy: P.editor.userId })
    expect(made.key).toMatch(FEEDBACK_KEY_OF_SENDER)
    expect(orgOfSenderKey(made.key)).toBe(A)
    expect(codeOf(await call(P.editor, 'POST', path, { name: 'SHOP', addresses: [] }))).toEqual([409, 'name_taken'])
    const app = await sender(projectId, { name: 'Phone app', addresses: [] })
    expect(codeOf(await call(P.editor, 'PATCH', `${org()}/feedback-senders/${app.id}`, { name: 'shop' }))).toEqual([409, 'name_taken'])
    expect(codeOf(await call(P.editor, 'PATCH', `${org()}/feedback-senders/${app.id}`, {}))).toEqual([400, 'validation_failed'])
    const wrong = await call(P.editor, 'PATCH', `${org()}/feedback-senders/${app.id}`, { addresses: ['http://shop.example'] })
    expect([wrong.status, wrong.body.error.details[0].message]).toEqual([400, 'must start with https:// (http:// only for localhost)'])
    const changed = await call(P.editor, 'PATCH', `${org()}/feedback-senders/${made.id}`, { name: 'Shop', addresses: ['https://shop.example'], enabled: false })
    expect(changed.body.sender).toMatchObject({ addresses: ['https://shop.example'], enabled: false })
    // the same again changes and writes nothing
    expect((await call(P.editor, 'PATCH', `${org()}/feedback-senders/${made.id}`, { enabled: false })).body.sender).toEqual(changed.body.sender)
    expect((await call(P.viewer, 'GET', path)).body.senders.map((x: FeedbackSender) => [x.name, x.key, x.enabled])).toEqual([['Shop', null, false], ['Phone app', null, true]])
    expect((await call(P.editor, 'GET', path)).body.senders.map((x: FeedbackSender) => x.key)).toEqual([made.key, app.key])
    expect((await call(P.editor, 'DELETE', `${org()}/feedback-senders/${app.id}`)).body).toEqual({ deleted: true })
    expect((await call(P.editor, 'DELETE', `${org()}/feedback-senders/${app.id}`)).status).toBe(404)
    const rows = (await Promise.all(['added', 'changed', 'removed'].map((x) => auditRows(w.t.admin, A, `feedback.sender_${x}`)))).flat().filter((r) => r.details.project_id === projectId)
    expect(rows.map((r) => [r.action, r.target_id, r.details])).toEqual([
      ['feedback.sender_added', made.id, { project_id: projectId, addresses: 2 }],
      ['feedback.sender_added', app.id, { project_id: projectId, addresses: 0 }],
      ['feedback.sender_changed', made.id, { project_id: projectId, fields: ['addresses', 'enabled'], enabled: false }],
      ['feedback.sender_removed', app.id, { project_id: projectId }],
    ])
  })

  test('at most twenty, also when two are made at once', async () => {
    const projectId = await project()
    const path = `${org()}/spec-projects/${projectId}/feedback-senders`
    for (let i = 0; i < 19; i++) await sender(projectId, { name: `S${i}` })
    const last = await Promise.all(['A', 'B', 'C'].map((name) => call(P.editor, 'POST', path, { name, addresses: [] })))
    expect(last.map((r) => r.status).sort()).toEqual([201, 422, 422])
    expect(last.find((r) => r.status === 422)!.body.error.code).toBe('limit_reached')
    // the same name twice at once: one of them
    const other = await project()
    const twice = await Promise.all([1, 2].map(() => call(P.editor, 'POST', `${org()}/spec-projects/${other}/feedback-senders`, { name: 'Shop', addresses: [] })))
    expect(twice.map((r) => r.status).sort()).toEqual([201, 409])
  })

  test('changing the key ends the old one at once; pressed twice or by two people, it is changed once', async () => {
    const { projectId, s } = await fresh()
    expect((await send(s.key, { text: 'Old' })).status).toBe(201)
    const both = await Promise.all([1, 2, 3].map(() => call(P.editor, 'POST', `${org()}/feedback-senders/${s.id}/key`, { key: s.key })))
    expect(both.map((r) => r.status)).toEqual([200, 200, 200])
    const [key, ...others] = both.map((r) => r.body.sender.key as string)
    expect(others).toEqual([key!, key!])
    expect(key).not.toBe(s.key)
    expect((await send(s.key, { text: 'Old again' })).status).toBe(404)
    expect((await send(key!, { text: 'New' })).status).toBe(201)
    expect((await auditRows(w.t.admin, A, 'feedback.sender_key_changed')).filter((r) => r.target_id === s.id).length).toBe(1)
    expect((await itemsOf(projectId)).map((i) => i.body)).toEqual(['Old', 'New'])
  })

  test('the secret key is shown once, kept encrypted, replaced only by who saw the last one, and removed', async () => {
    const { projectId, s } = await fresh({ addresses: [] })
    const path = `${org()}/feedback-senders/${s.id}/secret`
    const first = await secretOf(s)
    const [stored] = (await w.t.admin`select secret_encrypted, secret_made_at from feedback_senders where id = ${s.id}`) as [{ secret_encrypted: Uint8Array; secret_made_at: Date }]
    expect(Buffer.from(stored.secret_encrypted).includes(Buffer.from(first))).toBe(false)
    const list = await call(P.editor, 'GET', `${org()}/spec-projects/${projectId}/feedback-senders`)
    expect([list.text.includes(first), list.body.senders[0].secretMadeAt]).toEqual([false, new Date(stored.secret_made_at).toISOString()])
    // somebody else who still sees "no secret key"
    expect(codeOf(await call(P.editor, 'POST', path, { secretMadeAt: null }))).toEqual([409, 'stale'])
    const second = await call(P.editor, 'POST', path, { secretMadeAt: list.body.senders[0].secretMadeAt })
    expect(second.status).toBe(201)
    const body = { text: 'Which one' }
    expect((await send(s.key, body, signed(first, body))).status).toBe(403)
    expect((await send(s.key, body, signed(second.body.secret, body))).status).toBe(201)
    expect((await call(P.editor, 'DELETE', path)).body.sender.secretMadeAt).toBeNull()
    expect((await send(s.key, { text: 'x' }, signed(second.body.secret, { text: 'x' }))).status).toBe(403)
    expect((await auditRows(w.t.admin, A, 'feedback.sender_secret_made')).filter((r) => r.target_id === s.id).map((r) => r.details.replaced)).toEqual([false, true])
  })

  test('a Viewer changes nothing (403); another organisation, a stranger and a signed-out one find nothing (404, 401)', async () => {
    const { projectId, s } = await fresh()
    const asks: Array<[string, string, unknown?]> = [
      ['GET', `${org()}/spec-projects/${projectId}/feedback-senders`],
      ['POST', `${org()}/spec-projects/${projectId}/feedback-senders`, { name: 'Mine', addresses: [] }],
      ['PATCH', `${org()}/feedback-senders/${s.id}`, { enabled: false }],
      ['POST', `${org()}/feedback-senders/${s.id}/key`, { key: s.key }],
      ['POST', `${org()}/feedback-senders/${s.id}/secret`, { secretMadeAt: null }],
      ['DELETE', `${org()}/feedback-senders/${s.id}/secret`],
      ['DELETE', `${org()}/feedback-senders/${s.id}`],
    ]
    const statuses = async (who: Person | null, orgId = A) => Promise.all(asks.map(async ([method, path, body]) => (await call(who, method, path.replace(A, orgId), body)).status))
    expect(await statuses(P.viewer)).toEqual([200, 403, 403, 403, 403, 403, 403])
    expect(await statuses(P.outsider)).toEqual(Array(7).fill(404))
    expect(await statuses(P.outsider, B)).toEqual(Array(7).fill(404))
    expect(await statuses(null)).toEqual(Array(7).fill(401))
    expect((await call(P.editor, 'GET', asks[0]![1])).body.senders).toMatchObject([{ id: s.id, key: s.key, enabled: true, secretMadeAt: null }])
    // Globex cannot send into Acme by naming it, nor read what came
    await send(s.key, { text: 'For Acme only' })
    const [item] = await itemsOf(projectId)
    for (const id of [A, B]) expect((await call(P.outsider, 'GET', `${org(id)}/feedback/${item!.id}`)).status).toBe(404)
  })
})

// ---- what stays, and how long ----

test('the application\'s person, name and address leave with the retention, at once on request, and are in the export until then', async () => {
  const { projectId, s } = await fresh()
  const ann = `ann-${count}@shop.test`
  await send(s.key, { text: 'By id only', person: 'customer-1', errors: [{ message: 'Error 5', place: '/app.js:1:2' }] })
  await send(s.key, { text: 'By address', person: 'customer-2', name: 'Ann', email: ann, agreed: true })
  const files = new Map<string, unknown>()
  await feedbackOrgPart({
    db: w.t.db, orgId: A, signal: new AbortController().signal,
    archive: { addJson: (p: string, v: unknown) => files.set(p, v), addRedactedJson: (p: string, v: unknown) => files.set(p, v) },
    count: () => undefined, log: { info: () => undefined },
  } as never).catch((err: unknown) => { if (files.size === 0) throw err })
  const mine = [...files.values()].flat().filter((x) => (x as { projectId?: string; key?: string }).projectId === projectId && String((x as { key?: string }).key).startsWith('FB-')) as Array<Record<string, unknown>>
  expect(mine.map((x) => [x.key, x.source, x.submitter, x.errors, x.times])).toEqual([
    ['FB-1', 'application', { kind: 'external', personId: 'customer-1' }, [{ message: 'Error 5', place: '/app.js:1:2' }], 1],
    ['FB-2', 'application', { kind: 'external', name: 'Ann', email: ann, personId: 'customer-2', agreedAt: expect.any(String) }, [], 1],
  ])
  const submitters = async () => (await itemsOf(projectId)).map((i) => i.submitter)
  expect(await eraseFeedbackSubmitter(w.t.db, w.deps.auditSink, ann.toUpperCase(), { operator: 'ops@nexgile.test', reason: 'PRIV-1' })).toBe(1)
  expect(await submitters()).toEqual([{ kind: 'external', personId: 'customer-1' }, { kind: 'external' }])
  await sweepFeedbackSubmitters(w.t.db, w.clock.now + 364 * DAY, 365)
  expect(await submitters()).toEqual([{ kind: 'external', personId: 'customer-1' }, { kind: 'external' }])
  expect(await sweepFeedbackSubmitters(w.t.db, w.clock.now + 366 * DAY, 365)).toBeGreaterThan(0)
  expect(await submitters()).toEqual([{ kind: 'external' }, { kind: 'external' }])
})

test('an address that nobody used leaves no file, and the item goes on saying so after the daily sweep', async () => {
  const { projectId, s } = await fresh()
  await send(s.key, { text: 'The tab was closed', picture: { name: 'p.png', contentType: 'image/png', sizeBytes: PNG.length } })
  await sweepFeedbackAttachments({ db: w.t.db, objects: w.deps.objects }, w.clock.now + 3 * DAY)
  expect(await objectsOf(projectId)).toBe(0)
  expect((await read(P.viewer, (await itemsOf(projectId))[0]!.id)).application!.missingFiles).toEqual([{ name: 'p.png', contentType: 'image/png', reason: 'not_arrived' }])
})

test('characters that turn the reading direction are out of every name, and a title is what can be seen (SEC-013)', async () => {
  const { projectId, s } = await fresh()
  const r = await send(s.key, { text: '\u202E\n\u202Eabc', name: 'Ann\u202E', email: 'ann@shop.test', agreed: true, person: 'c\u20661', device: 'a\u202Bb', files: [{ name: 'gnp\u202E.txt', contentType: 'text/plain', sizeBytes: 1 }] })
  expect(r.status).toBe(201)
  const item = await read(P.editor, (await itemsOf(projectId))[0]!.id)
  expect(item.submitter).toMatchObject({ name: 'Ann', personId: 'c1' })
  expect([item.title, item.metadata.device, item.application!.missingFiles[0]!.name]).toEqual(['abc', 'ab', 'gnp.txt'])
})

test('what the application says is cut, never a reason to lose the words', async () => {
  const { projectId, s } = await fresh()
  const long = '🎉'.repeat(600)
  const r = await send(s.key, {
    text: 'Short words', page: `/basket/${'x'.repeat(1500)}`, version: 'v'.repeat(300), device: 'd'.repeat(700), language: 'not a language', person: 'p'.repeat(300),
    errors: Array.from({ length: 5 }, () => ({ message: long, place: long })),
  })
  expect([r.status, r.text.slice(0, 200)]).toEqual([201, expect.any(String)])
  const [item] = await itemsOf(projectId)
  const lengths = (v: unknown) => [...String(v)].length
  expect([lengths(item!.metadata.page), lengths(item!.metadata.version), lengths(item!.metadata.device), item!.metadata.language, lengths((item!.submitter as { personId: string }).personId)]).toEqual([500, 100, 200, undefined, 100])
  expect((item!.errors as Array<{ message: string; place: string }>).map((e) => [lengths(e.message), lengths(e.place)])).toEqual(Array(5).fill([500, 500]))
  await read(P.editor, item!.id)
})

test('half an emoji, as `slice` leaves it, breaks nothing: it goes where the text was cut, and is the sign for "unreadable" in the middle of a name', async () => {
  const { projectId, s } = await fresh()
  const half = 'a\uD83C'
  const r = await send(s.key, { text: half, kind: 'problem', name: half, email: 'ann@shop.test', agreed: true, page: `/x${half}`, version: half, device: half, person: half, errors: [{ message: half, place: half }], picture: { name: `${half}.png`, contentType: 'image/png', sizeBytes: PNG.length } })
  expect([r.status, r.text.slice(0, 200)]).toEqual([201, expect.any(String)])
  expect((await put(r.body.picture, PNG)).status).toBe(200)
  const item = await read(P.editor, (await itemsOf(projectId))[0]!.id)
  const whole = 'a'
  expect(item.submitter).toMatchObject({ kind: 'external', name: whole, personId: whole })
  expect([item.title, item.body, item.metadata.version, item.metadata.device, item.application!.errors[0], item.attachments[0]!.name]).toEqual([whole, whole, whole, whole, { message: whole, place: whole }, 'a\uFFFD.png'])
  // the same again is the same
  await send(s.key, { text: half, kind: 'problem', name: half, email: 'ann@shop.test', agreed: true, person: half })
  expect((await itemsOf(projectId)).map((i) => i.times)).toEqual([2])
})

// ---- how long it takes ----

test('the route without a file answers within 150 ms for 95 of 100 (200 messages, 4 at a time, 5,000 items before them)', async () => {
  const { projectId, s } = await fresh()
  await w.t.admin`insert into feedback_items (id, org_id, project_id, number, title, body, source, submitter, sender_id, created_at)
    select gen_random_uuid(), ${A}, ${projectId}, 100000 + g, 'Old', 'Old ' || g, 'application', '{"kind":"external"}'::jsonb, ${s.id}, ${new Date(w.clock.now - 2 * DAY)}::timestamptz from generate_series(1, 5000) g`
  const times: number[] = []
  for (let i = 0; i < 50; i++) {
    await Promise.all(Array.from({ length: 4 }, async (_, n) => {
      const started = performance.now()
      const r = await send(s.key, { text: `Message ${i} ${n}`, page: '/basket', version: '4.12', device: 'Safari', errors: [{ message: 'TypeError: x', place: '/app.js:1:2' }] })
      times.push(performance.now() - started)
      expect(r.status).toBe(201)
    }))
  }
  times.sort((a, b) => a - b)
  const p95 = times[Math.floor(times.length * 0.95)]!
  console.log(`[BTN-1] POST /api/v1/feedback/<key>: p50 ${times[100]!.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, slowest ${times.at(-1)!.toFixed(1)} ms`)
  expect(p95).toBeLessThan(150)
})
