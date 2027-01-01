/**
 * The editor in the browser against PostgreSQL (SHW-6): who opens one, the address of it, what a frame of the web app gets, and what is kept for a
 * person. The way is the one of the preview addresses (helpers/previews-world.ts); in place of the editor itself stands an app of this test.
 * Run by `bun run test:platform web-editor`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { WEB_EDITOR_KEPT_CHARS } from '@nexgile/platform-client/internal'
import { sweepPreviews } from '../src/modules/previews/index.ts'
import { OFF } from '../src/modules/web-editor/editor.ts'
import { editorSettingsPart } from '../src/modules/web-editor/privacy.ts'
import type { ExportPartContext } from '../src/privacy/index.ts'
import { CHAT, PAGE, PORT, PREVIEWS_HOST, previewsWorld, type PreviewsWorld, type StandInEditor } from './helpers/previews-world.ts'
import { BASE, type Person } from './helpers/two-orgs.ts'

setDefaultTimeout(30_000)

let all: PreviewsWorld
let workspaceId: string
let runner: Awaited<ReturnType<PreviewsWorld['asRunner']>>
const people = () => all.ctx.members.A
const later = (ms = 6_000) => void (all.w.clock.now += ms)
const HTML = '<!doctype html><html><head><title>Code</title></head><body></body></html>'
/** As a browser asks for a page in a frame of another site. */
const FRAME = { accept: 'text/html', 'sec-fetch-dest': 'iframe', 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'cross-site' }
const WITHIN = { 'sec-fetch-dest': 'script', 'sec-fetch-mode': 'no-cors', 'sec-fetch-site': 'same-origin' }

const editorPath = (id = workspaceId, orgId = all.ctx.orgA.id) => `/api/v1/orgs/${orgId}/workspaces/${id}/editor`
const open = (who: Person | null, body: Record<string, unknown> = {}, path = editorPath(), headers = {}) => all.app.call(who, 'POST', path, body, headers)
/** The person's editor runs from now on. */
const ready = (who: Person, page = '/?folder=/w'): StandInEditor => {
  const one: StandInEditor = { status: { ...OFF, phase: 'ready', readyMs: 3_000, memoryMb: 410, storeHost: 'open-vsx.org', store: 'ok' }, page, isShown: false, asked: [], closed: 0 }
  all.editors.set(who.userId, one)
  return one
}
/** Opens it as the web app and a browser do it together, in a frame. */
async function frameOf(who: Person, body: Record<string, unknown> = {}): Promise<{ name: string; cookie: string; to: string; set: string; first: Headers }> {
  const said = await open(who, body)
  if (said.status !== 200 || said.body.url === null) throw new Error(`open answered ${said.status} ${said.text}`)
  const url = new URL(said.body.url as string)
  const name = url.hostname.split('.')[0]!
  const first = await all.go({ name }, `${url.pathname}${url.search}`, { headers: FRAME })
  const set = first.headers.getSetCookie()[0] ?? ''
  const second = await all.go({ name }, first.headers.get('location')!, { headers: FRAME, cookie: set.split(';')[0]! })
  return { name, cookie: set.split(';')[0]!, to: second.headers.get('location')!, set, first: first.headers }
}
const rowsOf = (who: Person) => all.w.t.admin`select id, name, kind, audience, port, app_owner, ended_at, end_reason, expires_at from previews where created_by = ${who.userId} and kind = 'web_editor' order by created_at` as unknown as Promise<Array<Record<string, any>>>
const auditOf = (action: string) => all.w.t.admin`select actor_id, target_id, details from audit_events where action = ${action} order by seq` as unknown as Promise<Array<Record<string, any>>>
const keep = (person: Person, change: { files?: Record<string, string | null>; extensions?: Record<string, { version: string; name: string } | null> }, as = runner) => as('editor-settings', { person: person.userId, change: { files: {}, extensions: {}, ...change } })
const GO = { version: '0.60.0', name: 'Go' }

beforeAll(async () => {
  all = await previewsWorld({ more: { recheckMs: 200, answerMs: 3_000 }, app: (request) => (request.headers.get('host') === 'localhost:8765' && new URL(request.url).pathname === '/' ? new Response(HTML, { headers: { 'content-type': 'text/html', 'x-frame-options': 'DENY', 'content-security-policy': "default-src 'self'; connect-src *" } }) : undefined) })
  await all.flag('cloud.web_editor', '--enabled', 'true', '--percent', '100')
  const { editor, viewer } = people()
  workspaceId = await all.workspace({ access: [[editor, 'editor'], [viewer, 'viewer']] })
  runner = await all.asRunner(workspaceId)
}, 60_000)
afterAll(() => all?.close())
beforeEach(() => {
  all.seen.length = 0
})

describe('opening', () => {
  test('starts it with what the person has, says how far it is, and gives a way in when it runs', async () => {
    const { editor } = people()
    const one = ready(editor, '/?folder=/w&payload=%5B%5B%22openFile%22%5D%5D')
    one.status = { ...OFF, phase: 'fetching', percent: 40 }
    const starts = await open(editor, { folder: '/w', file: '/w/a.go', line: 7, column: 2, theme: 'dark' })
    expect([starts.status, starts.body]).toEqual([200, { editor: { ...OFF, phase: 'fetching', percent: 40 }, url: null, origin: null, isShown: false }])
    expect(one.asked).toEqual([{ person: editor.userId, folder: '/w', file: '/w/a.go', line: 7, column: 2, profile: { files: {}, extensions: {} } }])
    expect(await rowsOf(editor)).toEqual([])

    one.status = { ...OFF, phase: 'ready' }
    const there = await open(editor, { theme: 'dark' })
    const [row] = await rowsOf(editor)
    expect(row).toMatchObject({ kind: 'web_editor', audience: 'people', port: 8765, app_owner: `editor:${editor.userId}`, ended_at: null })
    expect(there.body.origin).toBe(`http://${row!.name}.${PREVIEWS_HOST}`)
    expect(there.headers.get('cache-control')).toBe('no-store')
    const url = new URL(there.body.url)
    expect([url.origin, url.pathname, url.searchParams.get('to')]).toEqual([there.body.origin, '/.nexgile/enter', '/?folder=/w&payload=%5B%5B%22openFile%22%5D%5D&nexgileTheme=dark'])
    expect(await auditOf('web_editor.opened')).toEqual([{ actor_id: editor.userId, target_id: workspaceId, details: {} }])

    // A window that is open shows it: no other way in
    one.isShown = true
    expect((await open(editor, { file: '/w/b.go' })).body).toMatchObject({ url: null, origin: null, isShown: true })
    one.isShown = false
    expect((await open(editor, { file: '/w/b.go', anew: true })).body.url).toStartWith(there.body.origin)
    expect(one.asked.at(-1)).toMatchObject({ file: '/w/b.go', anew: true })
  })

  test('is for whoever may change files and use the terminal there, and for nobody else', async () => {
    const { owner, admin, editor, viewer } = people()
    ready(owner)
    for (const who of [owner, editor]) expect((await open(who)).status).toBe(200)
    for (const [method, path] of [['GET', editorPath()], ['POST', editorPath()], ['DELETE', editorPath()]] as const) {
      const body = method === 'POST' ? {} : undefined
      expect((await all.app.call(viewer, method, path, body)).status).toBe(403)
      expect((await all.app.call(admin, method, path, body)).status).toBe(403)
      expect((await all.app.call(all.ctx.members.B.owner, method, path, body)).status).toBe(404)
      expect((await all.app.call(all.ctx.members.B.owner, method, editorPath(workspaceId, all.ctx.orgB.id), body)).status).toBe(404)
      expect((await all.app.call(owner, method, editorPath(Bun.randomUUIDv7()), body)).status).toBe(404)
      expect((await all.app.call(null, method, path, body)).status).toBe(401)
    }
    expect(all.editors.has(viewer.userId)).toBe(false)
    for (const body of [{ folder: 'w' }, { file: '' }, { file: '/a', line: 0 }, { line: '7' }, { theme: 'blue' }, { person: owner.userId }, { profile: null }, { file: `/${'x'.repeat(4_100)}` }]) expect((await open(owner, body)).status).toBe(400)
  })

  test('a token reads and closes, within its role, and never gets a way in', async () => {
    const { owner } = people()
    const orgPath = `/api/v1/orgs/${all.ctx.orgA.id}`
    const token = async (more: string, body: Record<string, unknown>): Promise<Record<string, string>> => {
      const made = await all.app.call(owner, 'POST', `${orgPath}${more}`, { name: Bun.randomUUIDv7(), expiresInDays: 1, ...body })
      expect(made.status).toBe(201)
      return { authorization: `Bearer ${made.body.token as string}` }
    }
    const one = ready(owner)
    const both = ['workspaces:read', 'workspaces:write']
    const [personal, reads, viewer, none] = [await token('/me/api-tokens', { scopes: both }), await token('/me/api-tokens', { scopes: ['workspaces:read'] }), await token('/api-tokens', { scopes: both, role: 'viewer' }), await token('/me/api-tokens', { scopes: ['org:read'] })]
    const asked = (headers: Record<string, string>, method: string) => all.app.call(null, method, editorPath(), method === 'POST' ? {} : undefined, headers)
    expect((await asked(personal, 'GET')).body.editor.phase).toBe('ready')
    expect((await asked(reads, 'GET')).status).toBe(200)
    expect((await asked(reads, 'DELETE')).status).toBe(403)
    expect([(await asked(viewer, 'GET')).status, (await asked(viewer, 'DELETE')).status]).toEqual([403, 403])
    expect((await asked(none, 'GET')).status).toBe(403)
    expect((await asked(personal, 'POST')).status).toBe(401)
    expect(one.closed).toBe(0)
    expect((await asked(personal, 'DELETE')).body.editor).toEqual(OFF)
    expect(one.closed).toBe(1)
  })

  test('again and at the same moment leads to one address, and each person has their own', async () => {
    const { owner, editor } = people()
    const other = await all.workspace({ access: [[editor, 'editor']] })
    ready(owner)
    ready(editor)
    const answers = await Promise.all(Array.from({ length: 6 }, () => open(owner, {}, editorPath(other))))
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200, 200])
    const origins = new Set(answers.map(({ body }) => body.origin as string))
    expect(origins.size).toBe(1)
    const theirs = (await open(editor, {}, editorPath(other))).body.origin as string
    expect(origins.has(theirs)).toBe(false)
    // It stands in no list of what is shared, and nobody changes or ends it there
    expect((await all.app.call(owner, 'GET', `/api/v1/orgs/${all.ctx.orgA.id}/workspaces/${other}/previews`)).body.previews).toEqual([])
    const [row] = (await rowsOf(editor)).slice(-1)
    for (const method of ['PATCH', 'DELETE']) expect((await all.app.call(owner, method, `/api/v1/orgs/${all.ctx.orgA.id}/workspaces/${other}/previews/${row!.id}`, method === 'PATCH' ? { days: 1 } : undefined)).status).toBe(404)
    const listed = await all.app.call(owner, 'GET', `/api/v1/orgs/${all.ctx.orgA.id}/previews`)
    expect([listed.status, JSON.stringify(listed.body).includes(row!.name)]).toEqual([200, false])
    // A longer day: a week from the last time that it was opened
    later(3 * 86_400_000)
    await all.w.t.admin`update user_sessions set idle_expires_at = ${new Date(all.w.clock.now + 86_400_000)}, absolute_expires_at = ${new Date(all.w.clock.now + 9 * 86_400_000)}`
    expect((await open(editor, {}, editorPath(other))).body.origin).toBe(theirs)
    expect((await rowsOf(editor)).at(-1)!.expires_at.getTime()).toBe(all.w.clock.now + 7 * 86_400_000)
  })

  test('says in words when the workspace does not run, is too old, or does not answer', async () => {
    const { owner } = people()
    const before = async (fn: () => unknown, status: number, reason: string) => {
      all.editorAnswer.now = fn
      const said = await open(owner)
      all.editorAnswer.now = null
      expect([said.status, said.body.error.details]).toEqual([status, { reason }])
    }
    await before(() => { throw Object.assign(new Error('No handler for channel'), { code: 'CHANNEL_NOT_FOUND' }) }, 409, 'workspace_outdated')
    await before(() => { throw new Error('something') }, 503, 'runner_runner_error')
    await before(() => ({ status: 'something else' }), 503, 'runner_runner_error')
    const stopped = await all.workspace()
    await all.w.t.admin`update workspaces set state = 'stopped', desired_state = 'stopped' where id = ${stopped}`
    const state = await all.app.call(owner, 'GET', editorPath(stopped))
    const asleep = { ...OFF, problem: 'workspace_not_running' }
    expect([state.status, state.body]).toEqual([200, { editor: asleep, settingsKeptAt: null }])
    expect((await all.app.call(owner, 'DELETE', editorPath(stopped))).body.editor).toEqual(asleep)
    const [{ state: still }] = (await all.w.t.admin`select state from workspaces where id = ${stopped}`) as unknown as [{ state: string }]
    expect(still).toBe('stopped')
  })
})

describe('the address', () => {
  test('opens in a frame of the web app, with a pass for frames alone, and its page reaches nothing but itself', async () => {
    const { editor } = people()
    ready(editor)
    const { name, cookie, to, set, first } = await frameOf(editor, { theme: 'light' })
    expect(to).toBe('/?folder=/w&nexgileTheme=light')
    expect(set).toMatch(/^nexgile_preview=[\w-]{43}; Path=\/; Max-Age=\d+; HttpOnly; SameSite=None; Secure; Partitioned$/)
    // What an editor keeps in the browser is one person's from its first day
    expect(first.get('clear-site-data')).toBeNull()
    all.seen.length = 0
    const page = await all.go({ name }, to, { headers: { ...FRAME, 'x-nexgile-editor-key': 'a lie' }, cookie: `${cookie}; own=1` })
    expect([page.status, await page.text()]).toEqual([200, HTML])
    expect(all.seen[0]).toMatchObject({ path: '/?folder=/w&nexgileTheme=light', headers: { host: 'localhost:8765', cookie: 'own=1', 'x-nexgile-editor-key': `the-key-of-${editor.userId}` } })
    expect(JSON.stringify(all.seen)).not.toContain(cookie.split('=')[1]!)
    expect(page.headers.get('x-frame-options')).toBeNull()
    const [own, ours] = page.headers.get('content-security-policy')!.split(', ')
    expect(own).toBe("default-src 'self'; connect-src *")
    const rules = Object.fromEntries(ours!.split('; ').map((one) => [one.slice(0, one.indexOf(' ')), one.slice(one.indexOf(' ') + 1)]))
    expect(rules['frame-ancestors']).toBe(`'self' ${BASE}`)
    expect(rules['connect-src']).toBe(`'self' ws://${name}.${PREVIEWS_HOST} blob: data: https://*.vscode-resource.vscode-cdn.net`)
    for (const [rule, sources] of Object.entries(rules)) expect([rule, sources.split(' ').filter((one) => /^(?:\*|https?:|wss?:)/.test(one) && ![BASE, `ws://${name}.${PREVIEWS_HOST}`, 'https://*.vscode-resource.vscode-cdn.net'].includes(one))]).toEqual([rule, []])
    // The files of the page keep that rule, and come as they are
    const part = await all.go({ name }, '/part.js', { headers: WITHIN, cookie })
    expect([part.status, await part.text(), part.headers.get('content-security-policy')]).toEqual([200, 'an app at /part.js', ours!])
    const script = await (await all.go({ name }, '/.nexgile/editor.js', { headers: WITHIN })).text()
    expect(script).toContain(JSON.stringify(BASE))
  })

  test('opens in a tab too, and in its own window the cookie is the usual one', async () => {
    const { editor } = people()
    ready(editor)
    const name = (await rowsOf(editor))[0]!.name as string
    const { cookie, headers } = await all.enter({ name }, editor, { path: '/?folder=/w' })
    expect(headers.getSetCookie()).toEqual([expect.stringMatching(/; HttpOnly; SameSite=Lax$/)])
    const page = await all.go({ name }, '/?folder=/w', { headers: PAGE, cookie })
    // No bar of a visitor: it is the person's own
    expect([page.status, await page.text()]).toEqual([200, expect.not.stringContaining('bar.js')])
  })

  test('is nobody else\'s: not the owner\'s, not a colleague\'s, and not another organisation\'s', async () => {
    const { owner, admin, editor, viewer } = people()
    ready(editor)
    const { name, cookie } = await frameOf(editor)
    for (const who of [owner, admin, viewer, all.ctx.members.B.owner]) {
      const said = await all.app.call(who, 'POST', '/api/v1/me/previews/open', { name, path: '/', seen: true })
      expect([said.status, JSON.stringify(said.body).includes(editor.userId)]).toEqual([404, false])
    }
    // Neither does the password's way lead there
    expect((await all.app.call(null, 'POST', '/api/v1/previews/unlock', { name, password: 'open sesame', seen: true })).status).toBe(403)
    // The runner asks for the person as well, whatever a door lets through
    all.seen.length = 0
    expect((await all.go({ name }, '/', { headers: FRAME, cookie })).status).toBe(200)
    expect(all.seen).toHaveLength(1)
    // An app never says of itself that it is somebody's editor
    const said = await runner('previews', { owner: `editor:${editor.userId}`, port: 8765, sessionId: CHAT, title: null, command: null })
    expect([said.status, said.body.preview ?? null]).toEqual([said.status, null])
  })

  test('without a pass every name gets the same page in a frame, and the web app hears why', async () => {
    const { editor } = people()
    ready(editor)
    const { name } = await frameOf(editor)
    const [mine, none] = await Promise.all([name, 'calm-river-99'].map(async (one) => {
      const answer = await all.go({ name: one }, '/', { headers: FRAME })
      return [answer.status, await answer.text(), answer.headers.get('content-security-policy')] as const
    }))
    expect(mine).toEqual(none!)
    expect(mine![0]).toBe(401)
    expect(mine![1]).toContain('data-nexgile="signed_out"')
    expect(mine![2]).toContain(`frame-ancestors ${BASE}`)
    // A code that was used, and a browser that keeps no cookie in a frame
    const used = await all.go({ name }, '/.nexgile/enter?code=used&to=/', { headers: FRAME })
    expect([used.status, (await used.text()).includes('data-nexgile="signed_out"')]).toEqual([401, true])
    const dropped = await all.go({ name }, '/.nexgile/entered?to=/', { headers: FRAME })
    expect([dropped.status, (await dropped.text()).includes('data-nexgile="no_cookies"')]).toEqual([403, true])
  })

  test('another page gets nothing with this browser\'s pass, and an app that was shared opens in no frame', async () => {
    const { owner, editor } = people()
    ready(editor)
    const { name, cookie } = await frameOf(editor)
    for (const headers of [{ 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'cross-site' }, { ...FRAME, origin: 'https://evil.test' }, { 'sec-fetch-dest': 'image', 'sec-fetch-mode': 'no-cors', 'sec-fetch-site': 'same-site' }]) expect((await all.go({ name }, '/', { headers, cookie })).status).toBe(403)
    expect((await all.go({ name }, '/', { method: 'POST', headers: { ...FRAME, origin: BASE }, cookie })).status).toBe(403)
    all.listening.push({ owner: CHAT, port: PORT, at: all.appPort })
    const shared = await all.share(workspaceId)
    const pass = (await all.enter(shared, owner)).cookie
    all.seen.length = 0
    const framed = await all.go(shared, '/', { headers: FRAME, cookie: pass })
    expect([framed.status, all.seen.length, framed.headers.get('content-security-policy') ?? '']).toEqual([403, 0, expect.not.stringContaining(BASE)])
  })

  test('its windows talk over WebSockets, for that person only', async () => {
    const { editor, owner } = people()
    ready(editor)
    const { name, cookie } = await frameOf(editor)
    const talk = all.socket({ name }, '/stable-x?reconnectionToken=1', { cookie, headers: { origin: `http://${name}.${PREVIEWS_HOST}` } })
    const said = await new Promise<string>((resolve, reject) => {
      talk.onopen = () => talk.send('hello')
      talk.onmessage = ({ data }) => resolve(String(data))
      talk.onerror = () => reject(new Error('refused'))
    })
    expect(said).toBe('hello')
    // Their right is gone: the window closes within seconds, and the editor in the workspace ends
    const one = all.editors.get(editor.userId)!
    const closed = new Promise<number>((resolve) => void (talk.onclose = ({ code }) => resolve(code)))
    expect((await all.app.call(owner, 'PUT', `/api/v1/orgs/${all.ctx.orgA.id}/workspaces/${workspaceId}/access/${editor.userId}`, { role: 'viewer' })).status).toBeLessThan(300)
    later()
    expect(await closed).toBe(1008)
    for (let i = 0; i < 200 && one.closed === 0; i++) await Bun.sleep(10)
    expect(one.closed).toBe(1)
    const [row] = (await rowsOf(editor)).filter(({ ended_at }) => ended_at !== null)
    expect(row).toMatchObject({ name, end_reason: 'creator_left' })
    expect((await auditOf('preview.ended')).at(-1)).toMatchObject({ target_id: row!.id, details: { workspace_id: workspaceId, reason: 'creator_left', kind: 'web_editor' } })
    expect((await open(editor)).status).toBe(403)
    // Back again: a new address, and the old one leads nowhere
    await all.app.call(owner, 'PUT', `/api/v1/orgs/${all.ctx.orgA.id}/workspaces/${workspaceId}/access/${editor.userId}`, { role: 'editor' })
    ready(editor)
    expect((await frameOf(editor)).name).not.toBe(name)
    expect((await all.go({ name }, '/', { headers: FRAME, cookie })).status).toBe(401)
  })

  test('starts the editor again when it ended, and says how far it is and why it cannot', async () => {
    const { editor } = people()
    const one = ready(editor)
    const { name, cookie } = await frameOf(editor)
    one.status = { ...OFF, phase: 'fetching', percent: 12 }
    one.asked.length = 0
    const page = await all.go({ name }, '/?folder=/w', { headers: FRAME, cookie })
    expect([page.status, page.headers.get('refresh'), (await page.text()).includes('12 %')]).toEqual([503, '2', true])
    expect(one.asked).toEqual([{ person: editor.userId, profile: expect.anything() }])
    // What a page asks for starts nothing
    expect((await all.go({ name }, '/part.js', { headers: WITHIN, cookie })).status).toBe(503)
    expect(one.asked).toHaveLength(1)
    one.status = { ...OFF, phase: 'failed', problem: 'memory' }
    const failed = await (await all.go({ name }, '/', { headers: { ...PAGE, 'sec-fetch-site': 'cross-site' }, cookie })).text()
    expect(failed).toContain('too little memory')
    ready(editor)
    expect((await all.go({ name }, '/', { headers: FRAME, cookie })).status).toBe(200)
  })

  test('ends with a right that somebody lost while no window was open', async () => {
    const { editor, owner } = people()
    const other = await all.workspace({ access: [[editor, 'editor']] })
    const one = ready(editor)
    await open(editor, {}, editorPath(other))
    const before = await sweepPreviews(all.app.deps)
    expect(before.ended).toBe(0)
    expect((await all.app.call(owner, 'DELETE', `/api/v1/orgs/${all.ctx.orgA.id}/workspaces/${other}/access/${editor.userId}`)).status).toBeLessThan(300)
    expect((await sweepPreviews(all.app.deps)).ended).toBe(1)
    expect(one.closed).toBe(1)
    expect((await rowsOf(editor)).at(-1)).toMatchObject({ end_reason: 'creator_left' })
  })
})

describe('what is kept for a person', () => {
  let home: string
  beforeAll(async () => {
    home = await all.workspace({ access: [[people().editor, 'editor'], [people().viewer, 'viewer']] })
    runner = await all.asRunner(home)
  })

  test('comes from the runner of a workspace where they have an editor, and goes into the next one', async () => {
    const { owner, admin, viewer } = people()
    ready(owner)
    // Nobody has one there yet
    expect((await keep(owner, { extensions: { 'golang.go': GO } })).body).toEqual({ result: 'not_theirs' })
    await open(owner, {}, editorPath(home))
    expect(await keep(owner, { files: { 'settings.json': '{"editor.fontSize": 15}', 'snippets/go.json': '{}' }, extensions: { 'golang.go': GO } })).toEqual({ status: 200, body: { result: 'kept' } })
    expect((await keep(owner, { files: { 'snippets/go.json': null }, extensions: { 'ms-python.python': { version: '2026.1.0', name: 'Python' } } })).body).toEqual({ result: 'kept' })
    expect((await all.app.call(owner, 'GET', editorPath())).body.settingsKeptAt).toBe(new Date(all.w.clock.now).toISOString())
    const one = ready(owner)
    const other = await all.workspace()
    await open(owner, {}, editorPath(other))
    expect(one.asked[0]!.profile).toEqual({ files: { 'settings.json': '{"editor.fontSize": 15}' }, extensions: { 'golang.go': GO, 'ms-python.python': { version: '2026.1.0', name: 'Python' } } })
    // Encrypted where it lies
    const [row] = (await all.w.t.admin`select profile_encrypted, revision from web_editor_profiles where user_id = ${owner.userId}`) as unknown as [{ profile_encrypted: Buffer; revision: number }]
    expect([Buffer.from(row.profile_encrypted).toString('latin1').includes('fontSize'), row.revision]).toEqual([false, 2])
    // Who has none there, may none, or is of another organisation
    for (const who of [admin, viewer, all.ctx.members.B.owner]) expect((await keep(who, { files: { 'settings.json': '{}' } })).body).toEqual({ result: 'not_theirs' })
    const theirs = await all.asRunner(await all.workspace({ by: all.ctx.members.B.owner }))
    expect((await keep(owner, { files: { 'settings.json': '{}' } }, theirs)).body).toEqual({ result: 'not_theirs' })
    expect(await all.w.t.admin`select user_id from web_editor_profiles`).toEqual([{ user_id: owner.userId }] as never)
  })

  test('has a limit, takes no other file, and loses nothing when two workspaces change it at once', async () => {
    const { owner } = people()
    expect((await keep(owner, { files: { 'keybindings.json': `"${'x'.repeat(200_000)}"`, 'tasks.json': `"${'x'.repeat(200_000)}"`, 'snippets/a.json': `"${'x'.repeat(WEB_EDITOR_KEPT_CHARS - 400_000)}"` } })).body).toEqual({ result: 'too_large' })
    expect((await keep(owner, { files: { 'keybindings.json': `"${'\u0001'.repeat(240_000)}"`, 'tasks.json': `"${'\u0001'.repeat(240_000)}"` } })).body).toEqual({ result: 'too_large' })
    for (const files of [{ '../settings.json': '{}' }, { 'globalStorage/x.json': '{}' }, { 'snippets/../x.json': '{}' }] as Array<Record<string, string>>) expect((await keep(owner, { files })).status).toBe(400)
    const ids = Array.from({ length: 8 }, (_, i) => `ext-${i}.one`)
    expect((await Promise.all(ids.map((id) => keep(owner, { extensions: { [id]: GO } })))).map(({ body }) => body.result)).toEqual(ids.map(() => 'kept'))
    const one = ready(owner)
    await open(owner)
    expect(Object.keys(one.asked[0]!.profile!.extensions).filter((id) => id.startsWith('ext-'))).toEqual(ids)
  })

  test('is in the person\'s own export, without what looks like a token', async () => {
    const { owner } = people()
    await keep(owner, { files: { 'settings.json': '{"a.token": "ghp_0123456789abcdefghijABCDEFGHIJ012345", "editor.tabSize": 3}' } }) // gitleaks:allow: a test value, not a secret (OPS-05)
    const [files, counts]: [Record<string, unknown>, Record<string, number>] = [{}, {}]
    await editorSettingsPart(all.w.deps.keys)({ db: all.w.t.db, userId: owner.userId, archive: { addRedactedJson: (name: string, value: unknown) => void (files[name] = value) }, count: (name: string, n: number) => void (counts[name] = n) } as unknown as ExportPartContext)
    expect(counts).toEqual({ editor_settings: 1 })
    expect(files['editor-settings.json']).toMatchObject([{ orgId: all.ctx.orgA.id, userId: owner.userId, extensions: expect.arrayContaining([{ id: 'golang.go', version: '0.60.0' }]) }])
  })

  test('is deleted when the person says so, also while the editor is switched off, and by nobody else', async () => {
    const { owner, editor } = people()
    const forget = (who: Person, orgId = all.ctx.orgA.id) => all.app.call(who, 'DELETE', `/api/v1/orgs/${orgId}/editor-settings`)
    expect((await forget(editor)).status).toBe(204)
    expect((await forget(all.ctx.members.B.owner)).status).toBe(404)
    expect((await all.w.t.admin`select 1 from web_editor_profiles`).length).toBe(1)
    await all.flag('cloud.web_editor', '--enabled', 'false')
    expect((await forget(owner)).status).toBe(204)
    expect((await all.w.t.admin`select 1 from web_editor_profiles`).length).toBe(0)
    expect((await auditOf('web_editor.settings_forgotten')).map(({ actor_id }) => actor_id)).toEqual([owner.userId])
    await all.flag('cloud.web_editor', '--enabled', 'true', '--percent', '100')
  })
})

test('with the switch off nobody opens one, and an address from before leads nowhere', async () => {
  const { owner } = people()
  ready(owner)
  const { name, cookie } = await frameOf(owner)
  const own = all.socket({ name }, '/live', { cookie })
  await new Promise((resolve, reject) => { own.onopen = resolve; own.onerror = () => reject(new Error('refused')) })
  const over = new Promise((resolve) => void (own.onclose = resolve))
  await all.flag('cloud.web_editor', '--enabled', 'false')
  for (const method of ['GET', 'POST', 'DELETE']) {
    const said = await all.app.call(owner, method, editorPath(), method === 'POST' ? {} : undefined)
    expect([said.status, said.body.error.code]).toEqual([403, 'feature_disabled'])
  }
  await over
  expect((await all.go({ name }, '/', { headers: FRAME, cookie })).status).toBe(401)
  expect((await all.app.call(owner, 'POST', '/api/v1/me/previews/open', { name, path: '/', seen: true })).status).toBe(404)
  // The addresses of apps have a switch of their own
  all.listening.push({ owner: CHAT, port: PORT, at: all.appPort })
  const shared = await all.share(workspaceId)
  expect((await all.go(shared, '/x', { cookie: (await all.enter(shared, owner)).cookie })).status).toBe(200)
  await all.flag('cloud.web_editor', '--enabled', 'true', '--percent', '100')
  await all.flags('--enabled', 'false')
  expect((await all.go({ name }, '/', { headers: FRAME, cookie })).status).toBe(200)
  await all.flags('--enabled', 'true', '--percent', '100')
})
