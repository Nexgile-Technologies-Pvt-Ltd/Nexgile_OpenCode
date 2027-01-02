/**
 * Preview addresses against PostgreSQL (SHW-1): who gets to an app that runs in a workspace, what the app and the visitor see of each other, WebSockets,
 * limits, and how an address ends. The way is the real one, through the public listener, the door and the runner's own part, up to an app of this test
 * (helpers/previews-world.ts). Run by `bun run test:platform previews`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DbUnavailableError } from '@nexgile/db'
import { createLocalJWKSet, jwtVerify } from 'jose'
import { RunnerClock } from '../src/modules/keys/runner-clock.ts'
import { sweepPreviews } from '../src/modules/previews/index.ts'
import { Places } from '../src/modules/previews/limits.ts'
import { CHAT, PAGE, PORT, PREVIEWS_HOST, previewsWorld, type PreviewsWorld, type Shared } from './helpers/previews-world.ts'
import { BASE } from './helpers/two-orgs.ts'

setDefaultTimeout(30_000)

let all: PreviewsWorld
let workspaceId: string
let shared: Shared
let mine: string
const people = () => all.ctx.members.A
/** Longer than an answer about a pass is taken as it was. */
const later = (ms = 6_000) => void (all.w.clock.now += ms)
const until = async (is: () => boolean, ms = 5_000): Promise<void> => {
  const end = Date.now() + ms
  while (!is()) {
    if (Date.now() > end) throw new Error('it did not happen in time')
    await Bun.sleep(5)
  }
}

beforeAll(async () => {
  all = await previewsWorld({ more: { recheckMs: 200, answerMs: 3_000 } })
  const { editor, viewer } = people()
  workspaceId = await all.workspace({ access: [[editor, 'editor'], [viewer, 'viewer']] })
  all.listening.push({ owner: CHAT, port: PORT, at: all.appPort })
  shared = await all.share(workspaceId)
  mine = (await all.enter(shared, people().owner)).cookie
}, 60_000)
afterAll(() => all?.close())
beforeEach(() => {
  all.seen.length = 0
})

describe('an address', () => {
  test('is made for an app that listens, and is the same for the same app', async () => {
    const path = `/api/v1/orgs/${all.ctx.orgA.id}/workspaces/${workspaceId}/previews`
    const again = await all.app.call(people().editor, 'POST', path, { port: PORT, sessionId: CHAT, audience: 'org' })
    expect(again.status).toBe(200)
    expect(again.body.preview).toMatchObject({ id: shared.id, name: shared.name, audience: 'org', port: PORT, sessionId: CHAT, title: 'The start page', endedAt: null, createdBy: { userId: people().owner.userId } })
    expect(shared.url).toBe(`http://${shared.name}.${PREVIEWS_HOST}/`)
    const none = await all.app.call(people().owner, 'POST', path, { port: 4444, sessionId: CHAT })
    expect([none.status, none.body.error.details]).toEqual([409, { reason: 'nothing_listens', port: 4444 }])
    expect(JSON.stringify(again.body)).not.toContain('npm run dev')
  })

  test('is made, seen and ended by the people of the workspace only', async () => {
    const { owner, editor, viewer, admin } = people()
    const path = `/api/v1/orgs/${all.ctx.orgA.id}/workspaces/${workspaceId}/previews`
    const statusOf = async (who: typeof owner, method: string, more = '', body?: unknown) => (await all.app.call(who, method, path + more, body)).status
    expect(await statusOf(viewer, 'POST', '', { port: PORT })).toBe(403)
    expect(await statusOf(viewer, 'DELETE', `/${shared.id}`)).toBe(403)
    expect(await statusOf(viewer, 'GET')).toBe(200)
    expect(await statusOf(admin, 'POST', '', { port: PORT })).toBeGreaterThanOrEqual(403)
    expect(await statusOf(admin, 'GET')).toBeGreaterThanOrEqual(403)
    const other = all.ctx.members.B.owner
    for (const [method, more, body] of [['POST', '', { port: PORT }], ['GET', '', undefined], ['DELETE', `/${shared.id}`, undefined]] as const) expect(await statusOf(other, method, more, body)).toBe(404)
    for (const body of [{}, { port: 80 }, { port: 70_000 }, { port: '5173' }, { port: PORT, audience: 'everybody' }, { port: PORT, days: 8 }, { port: PORT, days: 0 }, { port: PORT, more: 1 }, { port: PORT, sessionId: '../x' }]) expect(await statusOf(editor, 'POST', '', body)).toBe(400)
    expect(await statusOf(owner, 'DELETE', `/${Bun.randomUUIDv7()}`)).toBe(404)
    const list = await all.app.call(editor, 'GET', path)
    expect(list.body.previews).toHaveLength(1)
  })

  test('is made with a token by who may make it, and by no token whose role only looks', async () => {
    const { owner } = people()
    const orgPath = `/api/v1/orgs/${all.ctx.orgA.id}`
    const path = `${orgPath}/workspaces/${workspaceId}/previews`
    const token = async (more: string, body: Record<string, unknown>): Promise<string> => {
      const made = await all.app.call(owner, 'POST', `${orgPath}${more}`, { name: Bun.randomUUIDv7(), expiresInDays: 1, ...body })
      expect(made.status).toBe(201)
      return made.body.token as string
    }
    const both = ['workspaces:read', 'workspaces:write']
    const [personal, reads, editor, viewer] = [await token('/me/api-tokens', { scopes: both }), await token('/me/api-tokens', { scopes: ['workspaces:read'] }), await token('/api-tokens', { scopes: both, role: 'editor' }), await token('/api-tokens', { scopes: both, role: 'viewer' })]
    const as = (key: string, method: string, more = '', body?: unknown) => all.app.call(null, method, path + more, body, { authorization: `Bearer ${key}` })
    for (const key of [personal, editor]) expect((await as(key, 'POST', '', { port: PORT })).body.preview.id).toBe(shared.id)
    for (const key of [personal, reads, editor, viewer]) expect((await as(key, 'GET')).status).toBe(200)
    const noScope = await as(reads, 'POST', '', { port: PORT })
    expect([noScope.status, noScope.body.error.details]).toEqual([403, { requiredScopes: ['workspaces:write'] }])
    // Made by the owner of the workspace, but its own role only looks
    expect((await as(viewer, 'POST', '', { port: PORT })).status).toBe(403)
    expect((await as(viewer, 'DELETE', `/${shared.id}`)).status).toBe(403)
    // A token opens no preview
    expect((await all.app.call(null, 'POST', '/api/v1/me/previews/open', { name: shared.name }, { authorization: `Bearer ${personal}` })).status).toBe(401)
    expect((await all.go(shared, '/', { headers: { authorization: `Bearer ${personal}` } })).status).toBe(401)
  })

  test('two people who share the same app at once get one address', async () => {
    const other = await all.workspace({ access: [[people().editor, 'editor']] })
    const names = await Promise.all([people().owner, people().editor, people().owner, people().editor].map(async (who) => (await all.share(other, {}, who)).name))
    expect(new Set(names).size).toBe(1)
  })

  test('there are at most 20 for a workspace', async () => {
    const other = await all.workspace()
    for (let i = 0; i < 21; i++) all.listening.push({ owner: `chat-${i}`, port: 6000 + i, at: all.appPort })
    for (let i = 0; i < 20; i++) all.chats.add(`chat-${i}`)
    all.chats.add('chat-20')
    for (let i = 0; i < 20; i++) await all.share(other, { port: 6000 + i, sessionId: `chat-${i}` })
    const more = await all.app.call(people().owner, 'POST', `/api/v1/orgs/${all.ctx.orgA.id}/workspaces/${other}/previews`, { port: 6020, sessionId: 'chat-20' })
    expect([more.status, more.body.error.details]).toEqual([422, { limit: 'previews_per_workspace', max: 20 }])
  })
})

describe('whoever is signed in and may open it', () => {
  test('comes to the page that they wanted, and the app hears nothing of the platform', async () => {
    const { cookie, to, headers } = await all.enter(shared, people().viewer, { path: '/todos/7?tab=open&q=%C3%A4#last' })
    expect(to).toBe('/todos/7?tab=open&q=%C3%A4#last')
    expect(headers.get('clear-site-data')).toBe('"storage"')
    expect(headers.getSetCookie()[0]).toMatch(/^nexgile_preview=[\w-]{43}; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Lax$/)
    all.seen.length = 0
    const answer = await all.go(shared, '/todos/7?tab=open&q=%C3%A4', { cookie: `${cookie}; theirs=1`, headers: { ...PAGE, 'accept-language': 'de', 'x-forwarded-for': '6.6.6.6', 'cf-connecting-ip': '6.6.6.6', 'x-nexgile-visitor': 'a lie', 'x-nexgile-preview-token': 'a lie', forwarded: 'for=6.6.6.6' } })
    expect([answer.status, await answer.text()]).toEqual([200, expect.stringMatching(/an app at \/todos\/7$/)])
    expect(answer.headers.get('cdn-cache-control')).toBe('no-store')
    expect(answer.headers.get('origin-agent-cluster')).toBe('?1')
    expect([...answer.headers.keys()].filter((name) => name.startsWith('x-nexgile'))).toEqual([])
    expect(all.seen).toHaveLength(1)
    const [came] = all.seen
    expect(came).toMatchObject({ method: 'GET', path: '/todos/7?tab=open&q=%C3%A4', headers: { host: `localhost:${PORT}`, cookie: 'theirs=1', 'accept-language': 'de', 'x-forwarded-host': `${shared.name}.${PREVIEWS_HOST}`, 'x-forwarded-proto': 'http', 'x-nexgile-preview-address': `http://${shared.name}.${PREVIEWS_HOST}` } })
    const said = JSON.stringify(came)
    for (const secret of [cookie.split('=')[1]!, '6.6.6.6', 'a lie', people().viewer.userId, people().viewer.email]) expect(said).not.toContain(secret)
    expect(Object.keys(came!.headers).filter((name) => name.startsWith('x-nexgile'))).toEqual(['x-nexgile-preview-address'])
  })

  test('sends a form, a file and JSON, and gets cookies, redirects and statuses back', async () => {
    const form = new FormData()
    form.set('name', 'Grüße 😀')
    form.set('file', new File(['x'.repeat(200_000)], 'a.txt'))
    const own = `http://${shared.name}.${PREVIEWS_HOST}`
    const sent = await all.go(shared, '/count', { method: 'POST', body: form, cookie: mine, headers: { origin: own, referer: `${own}/form` } })
    expect(sent.status).toBe(200)
    const got = (await sent.json()) as { bytes: number; length: string }
    expect(got.bytes).toBeGreaterThan(200_000)
    // Not every server reads a body whose length it is not told
    expect(got.length).toBe(String(got.bytes))
    // The frameworks' check of the origin of a form compares it with the host
    expect(all.seen[0]!.headers).toMatchObject({ origin: `http://localhost:${PORT}`, referer: `http://localhost:${PORT}/form`, host: `localhost:${PORT}` })
    expect(all.seen[0]!.headers['x-forwarded-host']).toBeUndefined()

    const json = await all.go(shared, '/x', { method: 'PATCH', body: '{"a":1}', cookie: mine, headers: { origin: own, 'content-type': 'application/json' } })
    expect([json.status, all.seen.at(-1)!.body]).toEqual([200, '{"a":1}'])
    for (const status of [201, 204, 304, 404, 418, 500, 503]) expect((await all.go(shared, `/status?s=${status}`, { cookie: mine })).status).toBe(status)
    const head = await all.go(shared, '/page', { method: 'HEAD', cookie: mine })
    expect([head.status, head.headers.get('etag'), await head.text()]).toEqual([200, '"1"', ''])

    for (const [to, seen] of [['/next', '/next'], [`http://localhost:${PORT}/next?a=1`, `${own}/next?a=1`], [`http://127.0.0.1:${PORT}`, own], ['http://localhost:9999/x', 'http://localhost:9999/x'], [`http://localhost:${PORT}1/x`, `http://localhost:${PORT}1/x`], ['https://example.test/', 'https://example.test/']]) {
      expect((await all.go(shared, `/away?${new URLSearchParams({ to: to! })}`, { cookie: mine })).headers.get('location')).toBe(seen!)
    }
    const h = new URLSearchParams([['h', 'set-cookie: s=1; Domain=localhost; Path=/; HttpOnly'], ['h', 'set-cookie: nexgile_preview=stolen; Path=/'], ['h', 'set-cookie: __Host-nexgile_preview=stolen; Path=/; Secure'], ['h', 'set-cookie: b=2; DOMAIN = previews.localhost ; Secure'],
      ['h', 'clear-site-data: "cookies", "cache"'], ['h', 'strict-transport-security: max-age=1; includeSubDomains'], ['h', 'alt-svc: h3=":443"'], ['h', 'x-nexgile-preview: no_listener'], ['h', `content-security-policy: connect-src ws://localhost:${PORT} http://localhost:${PORT}`]])
    const back = await all.go(shared, `/headers?${h}`, { cookie: mine })
    expect(back.status).toBe(200)
    expect(back.headers.getSetCookie()).toEqual(['s=1; Path=/; HttpOnly', 'b=2; Secure'])
    expect(back.headers.get('clear-site-data')).toBe('"cache"')
    for (const name of ['strict-transport-security', 'alt-svc', 'x-nexgile-preview']) expect(back.headers.get(name)).toBeNull()
    expect(back.headers.get('content-security-policy')).toBe(`connect-src ws://${shared.name}.${PREVIEWS_HOST} ${own}`)
  })

  test('downloads and uploads 300 MB, and nothing on the way holds them', async () => {
    let bytes = 0
    const down = await all.go(shared, '/big?mb=300', { cookie: mine })
    for await (const chunk of down.body!) bytes += (chunk as Uint8Array).length
    expect(bytes).toBe(300 * 1024 * 1024)
    let left = 300
    const up = await all.go(shared, '/count', { method: 'PUT', cookie: mine, body: new ReadableStream({ pull: (out) => { if (left-- > 0) out.enqueue(new Uint8Array(1024 * 1024)); else out.close() } }) })
    expect(((await up.json()) as { bytes: number }).bytes).toBe(300 * 1024 * 1024)
    // Somebody who does not read on is not sent for: the app waits with them
    all.given.mb = 0
    const slow = (await all.go(shared, '/big?mb=300', { cookie: mine })).body!.getReader()
    await slow.read()
    let before = -1
    for (let i = 0; i < 40 && before !== all.given.mb; i++) {
      before = all.given.mb
      await Bun.sleep(100)
    }
    expect(all.given.mb).toBeLessThan(100)
    await slow.cancel()
    await until(() => all.previews.open().short === 0)
  }, 60_000)

  test('gets 200 pictures at once, each of them whole', async () => {
    const answers = await Promise.all(Array.from({ length: 200 }, async (_, i) => (await all.go(shared, `/picture-${i}`, { cookie: mine })).text()))
    expect(answers).toEqual(Array.from({ length: 200 }, (_, i) => `an app at /picture-${i}`))
    expect(all.previews.open()).toEqual({ short: 0, long: 0 })
  })

  test('an answer that breaks off is broken off for them too, and never looks whole', async () => {
    const answer = await all.go(shared, '/cut', { cookie: mine })
    expect(answer.status).toBe(200)
    expect(await answer.arrayBuffer().then(() => 'whole', () => 'broken')).toBe('broken')
  })

  test('what changes something reaches the app once, also when the way breaks before the app answered', async () => {
    const same = { cookie: mine, headers: { 'sec-fetch-dest': 'empty', 'sec-fetch-site': 'same-origin' } }
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      // A connection from before stands ready: a request on it is the one that a client likes to send again
      expect((await all.go(shared, '/', same)).status).toBe(200)
      all.seen.length = 0
      const answer = await all.go(shared, '/way-breaks', { ...same, method, ...(method !== 'DELETE' && { body: 'pay' }) })
      expect([method, answer.status, all.seen.length]).toEqual([method, 502, 1])
    }
    // What only reads may come again, and in the end the visitor hears that nothing answered
    expect((await all.go(shared, '/way-breaks', same)).status).toBe(502)
  })

  test('hears events as they come, and no longer than they may', async () => {
    const { cookie } = await all.enter(shared, people().editor)
    const answer = await all.go(shared, '/events', { cookie, headers: { accept: 'text/event-stream' } })
    const reader = answer.body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('data: first\n\n')
    expect(all.previews.open()).toEqual({ short: 0, long: 1 })
    await all.w.t.admin`update user_sessions set revoked_at = now() where user_id = ${people().editor.userId}`
    later()
    expect(await reader.read().then(({ done }) => (done ? 'over' : 'more'), () => 'over')).toBe('over')
    await until(() => all.previews.open().long === 0)
    await all.w.t.admin`update user_sessions set revoked_at = null where user_id = ${people().editor.userId}`
  })

  test('who reads their name is an app that was shared so, and it can check it', async () => {
    all.listening.push({ owner: CHAT, port: 5200, at: all.appPort })
    const named = await all.share(workspaceId, { port: 5200, namesVisitors: true })
    const { cookie } = await all.enter(named, people().viewer)
    all.seen.length = 0
    await all.go(named, '/', { cookie })
    const keys = await (await all.go(named, '/.nexgile/keys.json')).json()
    const { payload } = await jwtVerify(all.seen[0]!.headers['x-nexgile-visitor']!, createLocalJWKSet(keys as never), { issuer: BASE, audience: `http://${named.name}.${PREVIEWS_HOST}`, typ: 'nexgile-preview-visitor+jwt', currentDate: new Date(all.w.clock.now) })
    expect(payload.sub).toMatch(/^[0-9a-f]{32}$/)
    expect(typeof payload.name).toBe('string')
    expect(JSON.stringify(payload)).not.toContain(people().viewer.userId)
    expect(JSON.stringify(payload)).not.toContain('@')
  })

  test('the way costs little time', async () => {
    const direct: number[] = []
    const through: number[] = []
    for (let i = 0; i < 300; i++) {
      let at = performance.now()
      await (await fetch(`http://127.0.0.1:${all.appPort}/a`)).text()
      direct.push(performance.now() - at)
      at = performance.now()
      await (await all.go(shared, '/a', { cookie: mine })).text()
      through.push(performance.now() - at)
      if (i % 100 === 0) later(1_000)
    }
    const p95 = (times: number[]) => times.sort((a, b) => a - b)[Math.floor(times.length * 0.95)]!
    expect(p95(through) - p95(direct)).toBeLessThan(50)
  })
})

describe('everybody else', () => {
  test('sees the same for every name, and an app hears nothing', async () => {
    const names = [shared.name, 'quiet-otter-41', 'brave-lamp-999']
    const answers = await Promise.all(names.map(async (name) => {
      const page = await all.go({ name }, '/secret?x=1', { headers: PAGE })
      const data = await all.go({ name }, '/api', { method: 'POST', body: '{}', headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' } })
      const wrong = await all.go({ name }, '/secret', { headers: PAGE, cookie: `nexgile_preview=${'x'.repeat(43)}` })
      return [page.status, page.headers.get('location')!.replace(name, 'NAME'), data.status, await data.text(), wrong.status, [...page.headers.keys()].sort().join()]
    }))
    expect(answers[0]).toMatchObject([303, `${new URL(BASE).origin}/previews/NAME?to=%2Fsecret%3Fx%3D1`, 401, expect.stringContaining('not_signed_in'), 303, expect.any(String)])
    for (const answer of answers) expect(answer).toEqual(answers[0]!)
    // Names that no preview can have
    for (const host of [`www.${PREVIEWS_HOST}`, `a.b.${PREVIEWS_HOST}`, `UPPER_${PREVIEWS_HOST}`.replace('_', '.')]) expect((await all.go({ name: host }, '/', { headers: PAGE })).headers.get('location')).toBe(`${new URL(BASE).origin}/previews/none`)
    expect(all.seen).toEqual([])
  })

  test('somebody of another organisation hears that there is nothing, as for a name that never was', async () => {
    const other = all.ctx.members.B.owner
    const answers = await Promise.all([shared.name, 'quiet-otter-41'].map((name) => all.app.call(other, 'POST', '/api/v1/me/previews/open', { name })))
    expect(answers.map(({ status }) => status)).toEqual([404, 404])
    const same = answers.map(({ body }) => ({ ...body.error, requestId: '' }))
    expect(same[0]).toEqual(same[1])
    expect((await all.app.call(null, 'POST', '/api/v1/me/previews/open', { name: shared.name })).status).toBe(401)
    for (const body of [{}, { name: 'x' }, { name: '../../x' }, { name: shared.name, path: 'https://elsewhere.test' }, { name: shared.name, path: '' }]) expect((await all.app.call(people().owner, 'POST', '/api/v1/me/previews/open', body)).status).toBe(400)
  })

  test('a colleague hears whose it is on the first visit, and is asked no more after that', async () => {
    const other = await all.share(await all.workspace())
    const open = (who = people().admin, more = {}) => all.app.call(who, 'POST', '/api/v1/me/previews/open', { name: other.name, ...more })
    const first = await open()
    expect(first.body).toMatchObject({ state: 'first', address: `http://${other.name}.${PREVIEWS_HOST}`, title: 'The start page', namesVisitors: false, organization: expect.any(String) })
    expect(first.body.person).toEqual(expect.any(String))
    expect((await open()).body.state).toBe('first')
    expect((await open(people().owner)).body.state).toBe('open')
    await all.enter(other, people().admin)
    expect((await open()).body.state).toBe('open')
  })

  test('one that is for the people of the workspace opens for nobody else', async () => {
    all.listening.push({ owner: CHAT, port: 5300, at: all.appPort })
    const small = await all.share(workspaceId, { port: 5300, audience: 'workspace' })
    const open = async (who: typeof all.ctx.members.A.owner) => (await all.app.call(who, 'POST', '/api/v1/me/previews/open', { name: small.name, seen: true })).body
    expect((await open(people().viewer)).state).toBe('open')
    const asked = await open(people().admin)
    expect(asked).toMatchObject({ state: 'ask', person: expect.any(String), organization: expect.any(String) })
    expect(JSON.stringify(asked)).not.toContain('start page')
    // Taken off the list, they are out
    const { cookie } = await all.enter(small, people().viewer)
    expect((await all.go(small, '/', { cookie })).status).toBe(200)
    const path = `/api/v1/orgs/${all.ctx.orgA.id}/workspaces/${workspaceId}/access/${people().viewer.userId}`
    expect((await all.app.call(people().owner, 'DELETE', path)).status).toBeLessThan(300)
    later()
    expect((await all.go(small, '/', { cookie })).status).toBe(401)
    expect((await all.app.call(people().owner, 'PUT', path, { role: 'viewer' })).status).toBeLessThan(300)
  })

  test('a code works once, for a minute, at its own address', async () => {
    const codeFor = async () => {
      const url = new URL((await all.app.call(people().owner, 'POST', '/api/v1/me/previews/open', { name: shared.name, path: '/a' })).body.url)
      return `${url.pathname}${url.search}`
    }
    const once = await codeFor()
    expect((await all.go({ name: 'quiet-otter-41' }, once, { headers: PAGE })).headers.getSetCookie()).toEqual([])
    const [a, b] = await Promise.all([all.go(shared, once, { headers: PAGE }), all.go(shared, once, { headers: PAGE })])
    expect([a, b].filter((one) => one.headers.getSetCookie().length > 0)).toHaveLength(1)
    // "Back" in the browser of somebody who is in
    const back = await all.go(shared, once, { headers: PAGE, cookie: mine })
    expect([back.status, back.headers.get('location'), back.headers.getSetCookie()]).toEqual([303, '/a', []])
    const late = await codeFor()
    later(61_000)
    expect((await all.go(shared, late, { headers: PAGE })).headers.getSetCookie()).toEqual([])
    // A browser that keeps no cookies hears so, and is not sent round for ever
    const noCookies = await all.go(shared, '/.nexgile/entered?to=%2Fa', { headers: PAGE })
    expect([noCookies.status, await noCookies.text()]).toEqual([403, expect.stringContaining('keeps no cookies')])
  })

  test('what somebody else left in the browser goes, and what one left oneself stays', async () => {
    const again = await all.enter(shared, people().owner, { cookie: `${mine}; theirs=1` })
    expect([again.headers.get('clear-site-data'), again.headers.getSetCookie().length]).toEqual([null, 1])
    const other = await all.enter(shared, people().admin, { cookie: `${mine}; theirs=1; __Host-x=2` })
    expect(other.headers.get('clear-site-data')).toBe('"storage"')
    expect(other.headers.getSetCookie().slice(1)).toEqual(['theirs=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax', '__Host-x=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax'])
  })

  test('a code leads to a page of the app and nowhere else', async () => {
    for (const path of ['//elsewhere.test/', '/\\elsewhere.test', '/.nexgile/enter?code=x', '/%2e%2e//elsewhere.test', '/\t/elsewhere.test']) expect((await all.enter(shared, people().owner, { path })).to).toBe('/')
    const { cookie } = await all.enter(shared, people().owner)
    for (const to of ['//elsewhere.test', 'https://elsewhere.test', '/.nexgile/entered?to=x', '/.nexgile']) expect((await all.go(shared, `/.nexgile/entered?${new URLSearchParams({ to })}`, { headers: PAGE, cookie })).headers.get('location')).toBe('/')
    for (const path of ['/.nexgile', '/.nexgile/', '/.nexgile/state', '/.nexgile/../.nexgile/x', '/a/..//.nexgile/x']) all.go(shared, path, { cookie })
    all.seen.length = 0
    expect((await all.go(shared, '/.nexgile/state', { cookie })).status).toBe(404)
    expect((await all.go(shared, '/x/../.nexgile/state', { cookie })).status).toBe(404)
    expect((await all.go(shared, '/%2e%2e/.nexgile/state', { cookie })).status).toBe(404)
    expect(all.seen).toEqual([])
  })

  test('a page of somewhere else cannot ask with their pass', async () => {
    const own = `http://${shared.name}.${PREVIEWS_HOST}`
    const refused: Array<[string, RequestInit]> = [
      ['another site that sends a form', { method: 'POST', body: 'a=1', headers: { origin: 'https://elsewhere.test', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } }],
      ['another preview that asks for data', { headers: { origin: `http://quiet-otter-41.${PREVIEWS_HOST}`, 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' } }],
      ['another preview that shows a picture', { headers: { 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' } }],
      ['another preview that loads a script', { headers: { 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script' } }],
      ['a frame', { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe', accept: 'text/html' } }],
      ['our own pages', { headers: { origin: new URL(BASE).origin, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' } }],
      ['a page without an origin', { method: 'POST', body: 'a=1', headers: { origin: 'null' } }],
      ['a preflight', { method: 'OPTIONS', headers: { origin: 'https://elsewhere.test', 'access-control-request-method': 'POST' } }],
    ]
    for (const [who, init] of refused) expect([who, (await all.go(shared, '/x', { ...init, cookie: mine })).status]).toEqual([who, 403])
    expect(all.seen).toEqual([])
    const link = await all.go(shared, '/x', { cookie: mine, headers: { ...PAGE, 'sec-fetch-site': 'cross-site', referer: 'https://elsewhere.test/secret' } })
    expect(link.status).toBe(200)
    expect(all.seen[0]!.headers.referer).toBeUndefined()
    expect((await all.go(shared, '/x', { method: 'OPTIONS', cookie: mine, headers: { origin: own } })).status).toBe(200)
  })

  test('an app that left a worker in their browser loses it', async () => {
    const answer = await all.go(shared, '/sw.js', { headers: { 'service-worker': 'script', 'sec-fetch-dest': 'serviceworker', 'sec-fetch-site': 'same-origin' } })
    expect([answer.status, answer.headers.get('content-type'), await answer.text()]).toEqual([200, 'text/javascript; charset=utf-8', expect.stringContaining('unregister')])
  })

  test('neither a code nor a pass stands in the database or the log', async () => {
    const url = (await all.app.call(people().owner, 'POST', '/api/v1/me/previews/open', { name: shared.name })).body.url as string
    const rows = JSON.stringify(await all.w.t.admin`select row_to_json(p)::text as t from preview_passes p`) + all.log.lines.join('\n') + all.app.logs().map((line) => JSON.stringify(line)).join('\n')
    for (const secret of [new URL(url).searchParams.get('code')!, mine.split('=')[1]!]) expect(rows).not.toContain(secret)
  })
})

describe('a WebSocket', () => {
  const opened = (ws: WebSocket): Promise<string> => new Promise((resolve) => {
    ws.addEventListener('open', () => resolve('open'))
    ws.addEventListener('close', ({ code }) => resolve(`closed ${code}`))
    ws.addEventListener('error', () => {})
  })
  const closed = (ws: WebSocket): Promise<{ code: number; reason: string }> => new Promise((resolve) => ws.addEventListener('close', ({ code, reason }) => resolve({ code, reason })))
  const next = (ws: WebSocket): Promise<unknown> => new Promise((resolve) => ws.addEventListener('message', ({ data }) => resolve(data), { once: true }))

  test('goes both ways, with the subprotocol that the app chose', async () => {
    const own = `http://${shared.name}.${PREVIEWS_HOST}`
    const ws = all.socket(shared, '/hmr?token=1', { cookie: `${mine}; theirs=1`, protocols: ['vite-hmr', 'vite-ping'], headers: { origin: own } })
    expect(await opened(ws)).toBe('open')
    expect(ws.protocol).toBe('vite-ping')
    expect(all.seen[0]).toMatchObject({ path: '/hmr?token=1', headers: { host: `localhost:${PORT}`, origin: `http://localhost:${PORT}`, cookie: 'theirs=1', 'sec-websocket-protocol': 'vite-hmr, vite-ping' } })
    expect(JSON.stringify(all.seen[0])).not.toContain(mine.split('=')[1]!)
    ws.send('ä 😀')
    expect(await next(ws)).toBe('ä 😀')
    ws.binaryType = 'arraybuffer'
    ws.send(new Uint8Array(3 * 1024 * 1024).fill(7))
    expect(new Uint8Array((await next(ws)) as ArrayBuffer)).toHaveLength(3 * 1024 * 1024)
    // An empty message is a message too, both ways, and the connection goes on after it
    ws.send('')
    expect(await next(ws)).toBe('')
    ws.send(new Uint8Array(0))
    expect(((await next(ws)) as ArrayBuffer).byteLength).toBe(0)
    ws.send('still here')
    expect(await next(ws)).toBe('still here')
    ws.send('leave')
    expect(await closed(ws)).toEqual({ code: 4002, reason: 'as you like' })
    await until(() => all.previews.open().long === 0)
  })

  test('hears what the app says at once, how it ends, and that it went away', async () => {
    const greeted = all.socket(shared, '/greets', { cookie: mine })
    expect(await next(greeted)).toBe('hello')
    greeted.close(4100, 'enough')
    expect(await closed(greeted)).toMatchObject({ code: 4100 })
    const left = all.socket(shared, '/leaves', { cookie: mine })
    expect(await closed(left)).toEqual({ code: 4001, reason: 'the app is over' })
    const dead = all.socket(shared, '/', { cookie: mine })
    await opened(dead)
    dead.send('die')
    expect((await closed(dead)).code).toBe(1006)
    await until(() => all.previews.open().long === 0)
  })

  test('is not for strangers, other addresses and an app that has none', async () => {
    const statusOf = async (path: string, init: { cookie?: string; headers?: Record<string, string> }, of: Pick<Shared, 'name'> = shared) => (await all.go(of, path, { ...init, headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==', ...init.headers } })).status
    expect(await statusOf('/', {})).toBe(401)
    expect(await statusOf('/', {}, { name: 'quiet-otter-41' })).toBe(401)
    expect(await statusOf('/', { cookie: mine, headers: { origin: 'https://elsewhere.test' } })).toBe(403)
    expect(await statusOf('/', { cookie: mine, headers: { origin: `http://quiet-otter-41.${PREVIEWS_HOST}` } })).toBe(403)
    expect(all.seen).toEqual([])
    expect(await statusOf('/no-socket', { cookie: mine })).toBe(502)
  })

  test('ends with the right to open it', async () => {
    const { cookie } = await all.enter(shared, people().viewer)
    const ws = all.socket(shared, '/', { cookie })
    expect(await opened(ws)).toBe('open')
    await all.w.t.admin`update user_sessions set revoked_at = now() where user_id = ${people().viewer.userId}`
    later()
    expect((await closed(ws)).code).toBe(1008)
    await all.w.t.admin`update user_sessions set revoked_at = null where user_id = ${people().viewer.userId}`
  })
})

describe('when the app is not there', () => {
  test('a person reads what to do, by what they may do', async () => {
    const gone = all.listening.findIndex((one) => one.port === PORT && one.owner === CHAT)
    const [app] = all.listening.splice(gone, 1)
    const reads = async (who: typeof all.ctx.members.A.owner) => {
      const { cookie } = await all.enter(shared, who)
      const answer = await all.go(shared, '/x', { cookie, headers: PAGE })
      return { status: answer.status, refresh: answer.headers.get('refresh'), text: await answer.text() }
    }
    const [owner, admin] = [await reads(people().owner), await reads(people().admin)]
    expect(owner).toMatchObject({ status: 502, refresh: '5' })
    expect(owner.text).toContain('Nothing answers on port 5173')
    expect(owner.text).toContain('npm run dev -- --port 5173')
    expect(owner.text).toMatch(new RegExp(`/o/[a-z0-9-]+/agents/w/${workspaceId}`))
    expect(admin.text).toContain('Nothing answers on port 5173')
    expect(admin.text).not.toContain('npm run dev')
    expect(admin.text).toMatch(/Ask .+ to start it/)
    const data = await all.go(shared, '/api', { cookie: mine, headers: { 'sec-fetch-dest': 'empty', 'sec-fetch-site': 'same-origin' } })
    expect([data.status, ((await data.json()) as { error: { code: string } }).error.code]).toEqual([502, 'nothing_listens'])
    // It is there again on another real port, as after a restart
    all.listening.push(app!)
    expect((await all.go(shared, '/x', { cookie: mine })).status).toBe(200)
  })

  test('an app that closes the connection or takes too long is told as such', async () => {
    const slow = await all.go(shared, '/slow?ms=4000', { cookie: mine, headers: PAGE })
    expect([slow.status, await slow.text()]).toEqual([502, expect.stringContaining('gave no answer')])
    const closing = (await import('node:net')).createServer((socket) => socket.once('data', () => socket.destroy()))
    await new Promise<void>((resolve) => closing.listen(0, '127.0.0.1', resolve))
    all.listening.push({ owner: CHAT, port: 5400, at: (closing.address() as { port: number }).port })
    const bad = await all.share(workspaceId, { port: 5400 })
    const { cookie } = await all.enter(bad, people().owner)
    expect((await all.go(bad, '/', { cookie, headers: PAGE })).status).toBe(502)
    closing.close()
  })

  test('a workspace that sleeps wakes for whoever may open the address, when they come to look and not by itself', async () => {
    const asleep = await all.workspace({ access: [[people().editor, 'editor']] })
    const there = await all.share(asleep)
    const [owner, admin] = [await all.enter(there, people().owner), await all.enter(there, people().admin)]
    const stop = async () => {
      expect((await all.app.call(people().owner, 'POST', `/api/v1/orgs/${all.ctx.orgA.id}/workspaces/${asleep}/stop`)).status).toBe(200)
      await all.settle(asleep)
      later()
    }
    // At once, and not only when what is known of the preview is asked again
    later()
    expect((await all.go(there, '/.nexgile/enter?code=used', { cookie: owner.cookie })).headers.get('location')).toBe('/')
    expect((await all.app.call(people().owner, 'POST', `/api/v1/orgs/${all.ctx.orgA.id}/workspaces/${asleep}/stop`)).status).toBe(200)
    await all.settle(asleep)
    const atOnce = await all.go(there, '/', { cookie: owner.cookie, headers: { 'sec-fetch-dest': 'empty', 'sec-fetch-site': 'same-origin' } })
    expect([atOnce.status, ((await atOnce.json()) as { error: { code: string } }).error.code]).toEqual([503, 'workspace_sleeps'])
    expect((await all.app.call(people().owner, 'POST', `/api/v1/orgs/${all.ctx.orgA.id}/workspaces/${asleep}/start`)).status).toBe(200)
    await all.settle(asleep)
    later()
    const wanted = async () => (await all.w.t.admin`select desired_state from workspaces where id = ${asleep}`)[0]!.desired_state as string
    await stop()
    // Neither a picture nor a page that asks again by itself
    expect((await all.go(there, '/a.png', { cookie: owner.cookie, headers: { 'sec-fetch-dest': 'image', 'sec-fetch-site': 'same-origin' } })).status).toBe(503)
    const byItself = await all.go(there, '/', { cookie: owner.cookie, headers: { ...PAGE, 'sec-fetch-site': 'same-origin', 'sec-fetch-user': '' } })
    expect([byItself.status, await byItself.text()]).toEqual([503, expect.stringContaining('Wake it up')])
    expect(await wanted()).toBe('stopped')
    const woken = await all.go(there, '/', { cookie: owner.cookie, headers: PAGE })
    expect([woken.status, woken.headers.get('refresh'), await woken.text()]).toEqual([503, '3', expect.stringContaining('The workspace starts')])
    expect(await wanted()).toBe('running')
    const [started] = await all.w.t.admin`select actor_type, actor_id from audit_events where action = 'workspace.started' and target_id = ${asleep} order by occurred_at desc limit 1`
    expect(started).toMatchObject({ actor_type: 'user', actor_id: people().owner.userId })
    await all.settle(asleep)
    later()
    expect((await all.go(there, '/', { cookie: admin.cookie, headers: PAGE })).status).toBe(200)
    // Somebody of the organisation who has no place in the workspace, in their own name (SHW-2)
    await stop()
    expect((await all.go(there, '/', { headers: PAGE })).status).not.toBe(503)
    expect(await wanted()).toBe('stopped')
    const guest = await all.go(there, '/', { cookie: admin.cookie, headers: PAGE })
    expect([guest.status, await guest.text()]).toEqual([503, expect.stringContaining('The workspace starts')])
    expect(await wanted()).toBe('running')
    const [by] = await all.w.t.admin`select actor_type, actor_id from audit_events where action = 'workspace.started' and target_id = ${asleep} order by occurred_at desc limit 1`
    expect(by).toMatchObject({ actor_type: 'user', actor_id: people().admin.userId })
  })

  test('while the clock of the program is wrong, a runner refuses it once, and the next visit sees the app (LST-4)', async () => {
    for (const offMs of [600_000, -300_000]) {
      const runnerClock = new RunnerClock(() => all.w.clock.now + offMs, async () => new Date(all.w.clock.now))
      const copy = all.serve({}, { keys: { ...all.w.deps.keys, runnerClock } })
      await copy.app.deps.flags.refresh()
      const visit = async () => (await all.go(shared, '/hello', { cookie: mine, port: copy.servers.public.port, headers: PAGE })).status
      expect([await visit(), await visit()]).toEqual([502, 200])
    }
  })
})

describe('without the database', () => {
  test('nobody comes in, a person reads that it goes on by itself, and what is open stays open', async () => {
    let isAway = false
    const db = new Proxy(all.w.t.db, {
      get: (real, key) => {
        const value = Reflect.get(real, key, real) as unknown
        if (typeof value !== 'function') return value
        return isAway && ['system', 'withOrg', 'withUser'].includes(String(key)) ? () => Promise.reject(new DbUnavailableError('connection', 'gone', 'test')) : (value as (...args: unknown[]) => unknown).bind(real)
      },
    })
    const copy = all.serve({}, { db })
    const { port } = copy.servers.public
    const { cookie } = await all.enter(shared, people().owner)
    await copy.app.deps.flags.refresh()
    const events = (await all.go(shared, '/events', { cookie, port })).body!.getReader()
    expect(new TextDecoder().decode((await events.read()).value)).toBe('data: first\n\n')
    isAway = true
    later()
    all.seen.length = 0
    const page = await all.go(shared, '/x', { cookie, port, headers: PAGE })
    expect([page.status, page.headers.get('refresh'), page.headers.get('content-type')]).toEqual([503, '5', 'text/html; charset=utf-8'])
    expect(await page.text()).toContain('Previews cannot be opened right now')
    const data = await all.go(shared, '/api', { method: 'POST', body: '{}', cookie, port, headers: { 'sec-fetch-dest': 'empty', 'sec-fetch-site': 'same-origin' } })
    expect([data.status, data.headers.get('retry-after'), ((await data.json()) as { error: { code: string } }).error.code]).toEqual([503, '5', 'unavailable'])
    // Also a code for a pass, and a WebSocket
    expect((await all.go(shared, '/.nexgile/enter?code=x', { port, headers: PAGE })).status).toBe(503)
    const socket = await all.go(shared, '/ws', { cookie, port, headers: { upgrade: 'websocket', connection: 'Upgrade', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==', origin: `http://${shared.name}.${PREVIEWS_HOST}` } })
    expect(socket.status).toBe(503)
    expect(all.seen).toEqual([])
    expect(await Promise.race([events.read().then(() => 'ended', () => 'ended'), Bun.sleep(600).then(() => 'open')])).toBe('open')
    expect(copy.log.entries().filter(({ event }) => event === 'request_failed')).toEqual([])
    isAway = false
    expect((await all.go(shared, '/x', { cookie, port })).status).toBe(200)
    await events.cancel()
  })
})

describe('the limits', () => {
  test('of requests in a minute hold for one preview over all copies, and other previews go on', async () => {
    const other = await all.share(await all.workspace())
    const { cookie } = await all.enter(other, people().owner)
    const key = `previews:requests:${other.id}`
    for (let i = 0; i < 119; i++) await all.app.deps.rateLimitStore.hit(key, 120, 60)
    let refused: Response | null = null
    for (let i = 0; i < 205 && !refused; i++) {
      const answer = await all.go(other, '/', { cookie })
      if (answer.status !== 200) refused = answer
    }
    expect(refused?.status).toBe(429)
    expect(Number(refused!.headers.get('retry-after'))).toBeGreaterThan(0)
    expect((await all.go(shared, '/', { cookie: mine })).status).toBe(200)
    later(121_000)
    expect((await all.go(other, '/', { cookie })).status).toBe(200)
  })

  test('of bytes in a day end a download and close the address', async () => {
    const other = await all.share(await all.workspace())
    const { cookie } = await all.enter(other, people().owner)
    const key = `previews:bytes:${other.id}`
    for (let i = 0; i < 3_199; i++) await all.app.deps.rateLimitStore.hit(key, 3_200, 86_400)
    const big = await all.go(other, '/big?mb=64', { cookie })
    expect(await big.arrayBuffer().then(() => 'whole', () => 'broken')).toBe('broken')
    const after = await all.go(other, '/', { cookie, headers: PAGE })
    expect([after.status, await after.text()]).toEqual([429, expect.stringContaining('as much as it may in one day')])
    expect((await all.go(shared, '/', { cookie: mine })).status).toBe(200)
  })

  test('of requests at once: more wait for their turn, and somebody who waited too long hears so', async () => {
    const copy = all.serve({}, {}, { places: new Places({ mine: 8, all: 12, waitMs: 1_500 }) })
    await copy.app.deps.flags.refresh()
    const { port } = copy.servers.public
    const at = (path: string) => all.go(shared, path, { cookie: mine, port, headers: PAGE })
    expect(await Promise.all(Array.from({ length: 60 }, async (_, i) => (await at(`/slow?ms=${i % 3}`)).status))).toEqual(Array.from({ length: 60 }, () => 200))
    const taken = Array.from({ length: 9 }, () => copy.door.places.take(shared.id))
    expect(taken.filter(Boolean)).toHaveLength(8)
    // One preview does not take the places of all
    expect(copy.door.places.take('another')).not.toBeNull()
    const [late, soon] = [at('/'), Bun.sleep(300).then(() => taken[0]!())]
    await soon
    expect((await late).status).toBe(200)
    copy.door.places.take(shared.id)
    const none = await at('/')
    expect([none.status, none.headers.get('refresh'), await none.text()]).toEqual([503, '3', expect.stringContaining('busy')])
    const socket = await all.go(shared, '/', { cookie: mine, port, headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' } })
    expect(socket.status).toBe(503)
  })

  test('of one network address: whoever tries names has to wait', async () => {
    const copy = all.serve({ trustProxyHops: 1 })
    let status = 0
    await copy.app.deps.rateLimitStore.hit('previews:ip:7.7.7.7', 3_000, 60)
    for (let i = 0; i < 2_999; i++) await copy.app.deps.rateLimitStore.hit('previews:ip:7.7.7.7', 3_000, 60)
    status = (await all.go({ name: 'quiet-otter-41' }, '/', { port: copy.servers.public.port, headers: { ...PAGE, 'x-forwarded-for': '7.7.7.7' } })).status
    expect(status).toBe(429)
    expect((await all.go({ name: 'quiet-otter-41' }, '/', { port: copy.servers.public.port, headers: { ...PAGE, 'x-forwarded-for': '7.7.7.8' } })).status).toBe(303)
  })
})

describe('it ends', () => {
  const ended = async (id: string) => (await all.w.t.admin`select end_reason, ended_at, ended_by from previews where id = ${id}`)[0] as { end_reason: string | null; ended_at: Date | null; ended_by: string | null }

  test('at once when a person ends it, also for who has it open', async () => {
    const other = await all.workspace()
    const there = await all.share(other)
    const { cookie } = await all.enter(there, people().admin)
    const ws = all.socket(there, '/', { cookie })
    const closed = new Promise((resolve) => ws.addEventListener('close', resolve))
    await new Promise((resolve) => ws.addEventListener('open', resolve))
    const path = `/api/v1/orgs/${all.ctx.orgA.id}/workspaces/${other}/previews/${there.id}`
    const over = await all.app.call(people().owner, 'DELETE', path)
    expect(over.body.preview).toMatchObject({ endReason: 'person' })
    expect((await all.app.call(people().owner, 'DELETE', path)).body.preview.endedAt).toBe(over.body.preview.endedAt)
    later()
    await closed
    expect((await all.go(there, '/', { cookie, headers: PAGE })).status).toBe(303)
    expect((await all.app.call(people().owner, 'POST', '/api/v1/me/previews/open', { name: there.name })).status).toBe(404)
    expect((await all.w.t.admin`select count(*)::int as n from preview_passes where preview_id = ${there.id}`)[0]!.n).toBe(0)
    const again = await all.share(other)
    expect(again.name).not.toBe(there.name)
    const rows = await all.w.t.admin`select action, details from audit_events where target_id = ${there.id} order by occurred_at`
    expect(rows.map((row: { action: string }) => row.action)).toEqual(['preview.created', 'preview.opened', 'preview.ended'])
  })

  test('at once for somebody who loses their place in the workspace, also what they have open; the others go on', async () => {
    const { owner, editor } = people()
    const id = await all.workspace({ access: [[editor, 'editor']] })
    const there = await all.share(id, { audience: 'workspace' })
    const [theirs, mine] = [await all.enter(there, editor), await all.enter(there, owner)]
    const statusOf = async (cookie: string) => (await all.go(there, '/', { cookie, headers: PAGE })).status
    const open = async (cookie: string) => {
      const ws = all.socket(there, '/', { cookie })
      const closed = new Promise<void>((resolve) => ws.addEventListener('close', () => resolve()))
      await new Promise((resolve) => ws.addEventListener('open', resolve))
      return { ws, closed }
    }
    const [one, two] = [await open(theirs.cookie), await open(mine.cookie)]
    expect([await statusOf(theirs.cookie), await statusOf(mine.cookie)]).toEqual([200, 200])
    // the clock stands: what was known of them a moment ago would go on counting
    expect((await all.app.call(owner, 'DELETE', `/api/v1/orgs/${all.ctx.orgA.id}/workspaces/${id}/access/${editor.userId}`)).status).toBeLessThan(300)
    await one.closed
    expect(await statusOf(theirs.cookie)).toBe(303)
    expect(await statusOf(mine.cookie)).toBe(200)
    expect(two.ws.readyState).toBe(WebSocket.OPEN)
    two.ws.close()
  })

  test('with its time, its chat, its workspace, and the rights of who made it', async () => {
    const { owner, editor, admin } = people()
    const make = async () => {
      const id = await all.workspace({ access: [[editor, 'editor']] })
      const there = await all.share(id, { days: 1 }, editor)
      return { id, there, cookie: (await all.enter(there, admin)).cookie }
    }
    const [time, chat, workspace, maker] = [await make(), await make(), await make(), await make()]
    const statusOf = async ({ there, cookie }: Awaited<ReturnType<typeof make>>) => (await all.go(there, '/', { cookie, headers: PAGE })).status
    for (const one of [time, chat, workspace, maker]) expect(await statusOf(one)).toBe(200)

    // The runner hears first that a chat was deleted, and says so
    all.chats.delete(CHAT)
    expect(await statusOf(chat)).toBe(303)
    expect(await ended(chat.there.id)).toMatchObject({ end_reason: 'chat_deleted' })
    all.chats.add(CHAT)

    expect((await all.app.call(owner, 'PUT', `/api/v1/orgs/${all.ctx.orgA.id}/workspaces/${maker.id}/access/${editor.userId}`, { role: 'viewer' })).status).toBeLessThan(300)
    later()
    expect(await statusOf(maker)).toBe(303)
    expect(await ended(maker.there.id)).toMatchObject({ end_reason: 'creator_left' })

    await all.w.t.admin`update workspaces set desired_state = 'deleted' where id = ${workspace.id}`
    later()
    expect(await statusOf(workspace)).toBe(303)
    expect(await ended(workspace.there.id)).toMatchObject({ end_reason: 'workspace_deleted' })

    await all.w.t.admin`update previews set expires_at = ${new Date(all.w.clock.now + 1_000)} where id = ${time.there.id}`
    later()
    const swept = await sweepPreviews({ ...all.app.deps, now: () => all.w.clock.now })
    expect(swept.ended).toBeGreaterThanOrEqual(1)
    expect(await statusOf(time)).toBe(303)
    expect(await ended(time.there.id)).toMatchObject({ end_reason: 'expired', ended_by: null })
    await sweepPreviews({ ...all.app.deps, now: () => all.w.clock.now + 31 * 86_400_000 })
    expect(await ended(time.there.id)).toBeUndefined()
    expect((await all.w.t.admin`select count(*)::int as n from preview_passes`)[0]!.n).toBe(0)
    mine = ''
  })
})

describe('the switch', () => {
  test('off: nobody makes one, nobody opens one, and it is on again as before', async () => {
    all.w.clock.now = Math.max(all.w.clock.now, Date.now())
    const id = await all.workspace()
    const there = await all.share(id)
    const { cookie } = await all.enter(there, people().owner)
    expect((await all.go(there, '/', { cookie })).status).toBe(200)
    await all.flags('--percent', '0')
    expect((await all.go(there, '/', { cookie })).status).toBe(401)
    const made = await all.app.call(people().owner, 'POST', `/api/v1/orgs/${all.ctx.orgA.id}/workspaces/${id}/previews`, { port: PORT })
    expect([made.status, made.body.error.code]).toEqual([403, 'feature_disabled'])
    expect((await all.app.call(people().owner, 'POST', '/api/v1/me/previews/open', { name: there.name })).status).toBe(404)
    await all.flags('--percent', '100')
    expect((await all.go(there, '/', { cookie })).status).toBe(200)
  })

  test('without an address in the settings there are none', async () => {
    const copy = all.serve({ previews: null })
    await copy.app.deps.flags.refresh()
    expect((await copy.app.call(people().owner, 'POST', `/api/v1/orgs/${all.ctx.orgA.id}/workspaces/${workspaceId}/previews`, { port: PORT })).body.error).toMatchObject({ code: 'unavailable', details: { reason: 'previews_not_configured' } })
    expect((await copy.app.call(people().owner, 'GET', `/api/v1/orgs/${all.ctx.orgA.id}/workspaces/${workspaceId}/previews`)).body).toEqual({ previews: [], may: { audiences: [], days: 0 } })
  })

  test('behind an edge, the host that the visitor asked for counts only from the edge', async () => {
    const copy = all.serve({ edgeSecrets: ['a-secret-of-the-edge-that-is-long-enough'] })
    const ask = (headers: Record<string, string>) => fetch(`http://127.0.0.1:${copy.servers.public.port}/x`, { redirect: 'manual', headers: { ...PAGE, host: 'platform.fly.test', 'x-nexgile-preview-host': `quiet-otter-41.${PREVIEWS_HOST}`, ...headers } })
    expect((await ask({ 'x-nexgile-edge-secret': 'a-secret-of-the-edge-that-is-long-enough' })).headers.get('location')).toContain('/previews/quiet-otter-41')
    expect((await ask({})).status).toBe(403)
    // The host's own health check needs no secret, and is the platform's whatever name it asks for: no way to an app around the edge, whose word on the visitor's address counts
    const own = (host: string) => fetch(`http://127.0.0.1:${copy.servers.public.port}/healthz`, { redirect: 'manual', headers: { ...PAGE, host } }).then(async (answer) => [answer.status, await answer.text()])
    expect(await own(`quiet-otter-41.${PREVIEWS_HOST}`)).toEqual(await own('platform.fly.test'))
    // Without an edge the header is a visitor's own word
    const plain = await fetch(`http://127.0.0.1:${all.servers.public.port}/x`, { redirect: 'manual', headers: { ...PAGE, host: 'platform.fly.test', 'x-nexgile-preview-host': `quiet-otter-41.${PREVIEWS_HOST}` } })
    expect(plain.headers.get('location') ?? '').not.toContain('/previews/')
  })
})
