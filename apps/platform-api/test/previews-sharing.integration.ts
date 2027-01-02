/**
 * Sharing an app (SHW-2, #2340) against PostgreSQL: with whom, by whose right and by which rules of the organisation, what a visitor sees and writes, how the
 * app starts again for them, and how the address gets into a pull request and out of it. The way is the real one, as in previews.integration.ts; the
 * workspace's side (branch, start, chat) is `all.engine` of helpers/previews-world.ts. Run by `bun run test:platform previews-sharing`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { PREVIEW_RULES, type OrgPreview, type Preview, type PreviewRules } from '@nexgile/platform-client'
import { sweepPreviews } from '../src/modules/previews/index.ts'
import { tellDueLinks } from '../src/modules/previews/links.ts'
import { withOnly } from './helpers/own-role.ts'
import { CHAT, PAGE, PORT, PREVIEWS_HOST, previewsWorld, type PreviewsWorld, type Shared } from './helpers/previews-world.ts'
import { whileShut } from './helpers/shut-organisation.ts'
import { addMember, type Person } from './helpers/two-orgs.ts'

setDefaultTimeout(30_000)

const COMMIT = '9f3ab21c0d5e6f7a8b9c0d1e2f3a4b5c6d7e8f90'
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const PASSWORD = 'three blue boats at noon'

let all: PreviewsWorld
let workspaceId: string
let revision = 0
const people = () => all.ctx.members.A
const org = () => `/api/v1/orgs/${all.ctx.orgA.id}`
const later = (ms = 6_000) => void (all.w.clock.now += ms)
const until = async (is: () => boolean | Promise<boolean>, ms = 5_000): Promise<void> => {
  const end = Date.now() + ms
  while (!(await is())) {
    if (Date.now() > end) throw new Error('it did not happen in time')
    await Bun.sleep(20)
  }
}
const change = (who: Person | null, one: Shared, body: unknown) => all.app.call(who, 'PATCH', `${org()}/workspaces/${one.workspaceId}/previews/${one.id}`, body)
const listOf = async (who: Person, id = workspaceId) => (await all.app.call(who, 'GET', `${org()}/workspaces/${id}/previews`)).body as { previews: Preview[]; may: { audiences: string[]; days: number } }
const statusFor = async (who: Person, name: string): Promise<string> => {
  const { status, body } = await all.app.call(who, 'POST', '/api/v1/me/previews/open', { name })
  return status === 200 ? (body.state as string) : String(status)
}
/** The rules as an administrator saves them. */
const rules = async (to: Partial<PreviewRules>, who = people().admin) => {
  const saved = await all.app.call(who, 'PUT', `${org()}/preview-rules`, { ...PREVIEW_RULES, ...to })
  if (saved.status !== 200) throw new Error(`rules answered ${saved.status} ${saved.text}`)
  revision = saved.body.revision as number
  later()
  return saved.body as { rules: PreviewRules; revision: number; ended: number }
}
/** An app of its own in the workspace, and its address. */
let ports = 7_000
const newApp = async (body: Record<string, unknown> = {}, who = people().owner, workspace = workspaceId): Promise<Shared & { port: number; chat: string }> => {
  const [port, chat] = [++ports, `chat-of-${ports}`]
  all.listening.push({ owner: chat, port, at: all.appPort })
  all.chats.add(chat)
  return { ...(await all.share(workspace, { port, sessionId: chat, ...body }, who)), port, chat }
}
/** The last thing that administrators read of somebody who was refused: who, and why. */
const lastDenied = async () => (await all.w.t.admin`select actor_id as "who", details->>'action' as action, details->>'reason' as reason from audit_events where org_id = ${all.ctx.orgA.id} and action = 'authz.denied' order by occurred_at desc, id desc limit 1`)[0]
const audits = async (id: string, action: string) => (await all.w.t.admin`select actor_type, actor_id, details from audit_events where target_id = ${id} and action = ${action} order by occurred_at, id`) as Array<{ actor_type: string; actor_id: string; details: Record<string, unknown> }>

beforeAll(async () => {
  all = await previewsWorld({ more: { recheckMs: 200, answerMs: 3_000 } })
  const { editor, viewer } = people()
  workspaceId = await all.workspace({ access: [[editor, 'editor'], [viewer, 'viewer']] })
  all.listening.push({ owner: CHAT, port: PORT, at: all.appPort })
}, 60_000)
afterAll(() => all?.close())
beforeEach(() => {
  all.seen.length = 0
  Object.assign(all.engine, { code: null, start: { state: 'unknown', command: null }, asked: [], comments: [], links: [], threads: new Map() })
})

describe('with whom an app is shared', () => {
  test('is the organisation without a word, and one named person opens it when only they are named', async () => {
    const { owner, admin, viewer } = people()
    const one = await newApp()
    expect((await listOf(owner)).previews[0]).toMatchObject({ id: one.id, audience: 'org', people: [], revision: 1, inPullRequest: false })
    const fresh = await all.w.signIn(`fresh-${ports}@a.test`)
    await addMember(all.w, all.ctx.orgA.id, fresh, 'viewer')
    expect([await statusFor(admin, one.name), await statusFor(fresh, one.name)]).toEqual(['first', 'first'])

    const named = await change(owner, one, { audience: 'people', people: [fresh.userId] })
    expect(named.status).toBe(200)
    expect(named.body.preview).toMatchObject({ audience: 'people', people: [{ userId: fresh.userId }], revision: 2 })
    // The person who is named, those of the workspace, and the others: only that they may ask
    expect(await Promise.all([fresh, viewer, admin].map((who) => statusFor(who, one.name)))).toEqual(['first', 'first', 'ask'])
    expect(await statusFor(all.ctx.members.B.owner, one.name)).toBe('404')
    // Who leaves the organisation is named no more, and the next change does not fail for it
    await all.w.t.admin`delete from memberships where org_id = ${all.ctx.orgA.id} and user_id = ${fresh.userId}`
    expect(await statusFor(fresh, one.name)).toBe('404')
    const kept = await change(owner, one, { days: 2 })
    expect(kept.body.error?.details ?? kept.body.preview.people).toEqual([{ path: 'body.people', message: 'must name somebody' }])
    expect((await change(owner, one, { audience: 'workspace' })).body.preview).toMatchObject({ audience: 'workspace', people: [] })
  })

  test('takes only people of the organisation, at least one and at most fifty', async () => {
    const { owner, editor } = people()
    const path = `${org()}/workspaces/${workspaceId}/previews`
    const ask = async (more: Record<string, unknown>) => (await all.app.call(owner, 'POST', path, { port: PORT, sessionId: CHAT, ...more })).status
    expect(await ask({ audience: 'people' })).toBe(400)
    expect(await ask({ audience: 'people', people: [] })).toBe(400)
    expect(await ask({ audience: 'people', people: [all.ctx.members.B.owner.userId] })).toBe(400)
    expect(await ask({ audience: 'people', people: ['eddie'] })).toBe(400)
    expect(await ask({ audience: 'people', people: Array.from({ length: 51 }, () => editor.userId) })).toBe(400)
    expect(await ask({ audience: 'people', people: [editor.userId, editor.userId] })).toBe(200)
    const [there] = (await listOf(owner)).previews
    expect(there!.people).toHaveLength(1)
    // The same app for somebody else is a question to the person, and never a wider address in silence
    const wider = await all.app.call(editor, 'POST', path, { port: PORT, sessionId: CHAT, audience: 'org' })
    expect([wider.status, wider.body.error.details]).toEqual([409, { reason: 'already_shared', previewId: there!.id }])
    await all.app.call(owner, 'DELETE', `${path}/${there!.id}`)
  })

  test('is changed by the owner and the editors of the workspace, and by nobody else', async () => {
    const { owner, editor, viewer, admin } = people()
    const one = await newApp()
    const status = async (who: Person | null, body: unknown = { days: 3 }) => (await change(who, one, body)).status
    expect([await status(owner), await status(editor), await status(viewer), await status(null)]).toEqual([200, 200, 403, 401])
    expect(await status(admin)).toBeGreaterThanOrEqual(403)
    expect(await status(all.ctx.members.B.owner)).toBe(404)
    expect((await change(owner, one, undefined)).status).toBe(400)
    for (const body of [null, {}, [], { revision: 1 }, { days: 0 }, { days: 8 }, { days: '3' }, { audience: 'everybody' }, { audience: null }, { people: [editor.userId] }, { password: PASSWORD }, { namesVisitors: 'yes' }, { more: 1 }, { audience: 'public', password: 'short' }]) expect([body, await status(owner, body)]).toEqual([body, 400])
    // Further than the rules of the organisation
    for (const body of [{ audience: 'public' }, { audience: 'public', password: PASSWORD }]) expect([body, await status(owner, body)]).toEqual([body, 403])
    expect((await change(owner, { ...one, id: Bun.randomUUIDv7() }, { days: 3 })).status).toBe(404)
    // One workspace says nothing of the addresses of another one
    const other = await all.workspace()
    expect((await change(owner, { ...one, workspaceId: other }, { days: 3 })).status).toBe(404)
    expect((await listOf(owner)).previews.find(({ id }) => id === one.id)).toMatchObject({ audience: 'org', revision: 3 })
    expect((await audits(one.id, 'preview.changed')).map(({ actor_id }) => actor_id)).toEqual([owner.userId, editor.userId])
    // who may only look hears that, and who works there and lost the right in the organisation hears which one, the owner of the workspace too
    expect((await change(viewer, one, { days: 3 })).body.error.message).toBe("Only the workspace's owner and its editors can share an app.")
    for (const who of [owner, editor]) {
      const without = await withOnly(all.w, all.ctx.orgA.id, who.userId, ['cowork.threads.start', 'cowork.terminal'], () => change(who, one, { days: 3 }))
      expect([without.status, without.body.error.message]).toEqual([403, 'Your roles in the organisation do not have the right "Use the browser", which sharing an app needs.'])
      expect((await withOnly(all.w, all.ctx.orgA.id, who.userId, ['cowork.browser.use'], () => change(who, one, { days: 3 }))).status).toBe(200)
    }
  })

  test('is changed by one of two who press at the same moment, and the other one hears of it', async () => {
    const { owner, editor } = people()
    const one = await newApp()
    const both = await Promise.all([change(owner, one, { audience: 'workspace', revision: 1 }), change(editor, one, { days: 2, revision: 1 })])
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(both.find(({ status }) => status === 409)!.body.error.details).toEqual({ reason: 'changed_meanwhile' })
    expect((await listOf(owner)).previews.find(({ id }) => id === one.id)!.revision).toBe(2)
    await all.app.call(owner, 'DELETE', `${org()}/workspaces/${workspaceId}/previews/${one.id}`)
    const over = await change(owner, one, { days: 2 })
    expect([over.status, over.body.error.details]).toEqual([409, { reason: 'preview_ended' }])
  })

  test('and whoever may not see it any more is out, also of a page that is open', async () => {
    const { owner, admin } = people()
    const one = await newApp()
    const { cookie } = await all.enter(one, admin)
    const live = async () => {
      const answer = await all.go(one, '/.nexgile/live', { cookie, headers: { 'sec-fetch-dest': 'empty', 'sec-fetch-site': 'same-origin' } })
      return [answer.status, ((await answer.json()) as { nexgile: string }).nexgile]
    }
    expect(await live()).toEqual([200, 'open'])
    const events = (await all.go(one, '/events', { cookie })).body!.getReader()
    await events.read()
    const socket = all.socket(one, '/ws', { cookie, headers: { origin: `http://${one.name}.${PREVIEWS_HOST}` } })
    let closed = 0
    socket.onclose = () => { closed = Date.now() }
    await until(() => socket.readyState === WebSocket.OPEN)
    const started = Date.now()
    expect((await change(owner, one, { audience: 'workspace' })).status).toBe(200)
    await events.read().then(({ done }) => { if (!done) throw new Error('it goes on') }, () => {})
    await until(() => closed > 0)
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(await live()).toEqual([401, 'over'])
    expect((await all.go(one, '/x', { cookie, headers: PAGE })).headers.get('location')).toStartWith('http://localhost:8080/previews/')
  })
})

describe('the rules of the organisation', () => {
  test('are read and saved by its owner and its administrators only', async () => {
    const { owner, admin, editor, viewer } = people()
    const path = `${org()}/preview-rules`
    expect((await all.app.call(owner, 'GET', path)).body).toEqual({ rules: PREVIEW_RULES, revision: 0, mostDays: 7, ended: 0 })
    for (const who of [editor, viewer]) {
      expect((await all.app.call(who, 'GET', path)).status).toBe(403)
      expect((await all.app.call(who, 'PUT', path, PREVIEW_RULES)).status).toBe(403)
      expect((await all.app.call(who, 'GET', `${org()}/previews`)).status).toBe(403)
      expect((await all.app.call(who, 'POST', `${org()}/previews/end`, { all: true })).status).toBe(403)
    }
    for (const [method, more, body] of [['GET', '/preview-rules'], ['PUT', '/preview-rules', PREVIEW_RULES], ['GET', '/previews'], ['POST', '/previews/end', { all: true }]] as const) {
      expect((await all.app.call(all.ctx.members.B.owner, method, `${org()}${more}`, body)).status).toBe(404)
      expect((await all.app.call(null, method, `${org()}${more}`, body)).status).toBe(401)
    }
    for (const body of [{}, { ...PREVIEW_RULES, days: 8 }, { ...PREVIEW_RULES, owners: 'everybody' }, { ...PREVIEW_RULES, more: 1 }, { owners: 'org', editors: 'org' }]) expect((await all.app.call(admin, 'PUT', path, body)).status).toBe(400)
    const both = await Promise.all([admin, owner].map((who) => all.app.call(who, 'PUT', path, { ...PREVIEW_RULES, days: 6, revision: 0 })))
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    await rules({})
    const [row] = await all.w.t.admin`select details from audit_events where org_id = ${all.ctx.orgA.id} and action = 'preview.rules_changed' order by occurred_at desc, id desc limit 1`
    expect(row!.details).toMatchObject({ ...PREVIEW_RULES, ended: 0 })
  })

  test('a set of rules lets whoever it holds for share less far, from the moment on when it is given', async () => {
    const { owner, admin, editor, viewer } = people()
    await rules({})
    const flag = async (on: boolean) => {
      await all.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.rule_sets', ${{ enabled: on, percent: 100 }}::jsonb, now(), 'test')
        on conflict (key) do update set rules = excluded.rules, updated_at = now()`
      for (let i = 0; i < 2; i++) await all.app.deps.flags.refresh()
    }
    await flag(true)
    const set = async (name: string, sharing: string, to: unknown[]) => {
      const made = await all.app.call(admin, 'POST', `${org()}/rule-sets`, { name, rules: { sharing } })
      expect(made.status).toBe(201)
      expect((await all.app.call(admin, 'POST', `${org()}/rule-sets/${made.body.id}/places`, { to })).status).toBeLessThan(300)
      later()
      return made.body.id as string
    }
    const group = Bun.randomUUIDv7()
    await all.w.t.admin`insert into org_groups (id, org_id, name, created_by) values (${group}, ${all.ctx.orgA.id}, 'Outside help', ${owner.userId})`
    await all.w.t.admin`insert into org_group_members (org_id, group_id, user_id) values (${all.ctx.orgA.id}, ${group}, ${editor.userId})`
    const [mine, theirs, here] = [await newApp(), await newApp({}, editor), await newApp({ audience: 'workspace' }, editor)]
    const { cookie } = await all.enter(theirs, admin)
    expect((await all.go(theirs, '/', { cookie, headers: PAGE })).status).toBe(200)

    const strict = await set('Strict', 'workspace', [{ kind: 'group', id: group }])
    // Whoever had it open is out, the workspace's people come in to what was for them, and the app of the owner is as before
    expect((await all.go(theirs, '/', { cookie, headers: PAGE })).status).toBe(303)
    expect([await statusFor(admin, theirs.name), await statusFor(viewer, here.name), await statusFor(admin, mine.name)]).toEqual(['404', 'first', 'first'])
    expect([(await listOf(editor)).may.audiences, (await listOf(owner)).may.audiences]).toEqual([['workspace'], ['workspace', 'people', 'org']])
    const more = await change(editor, here, { audience: 'org' })
    expect([more.status, more.body.error.message, more.body.error.details]).toEqual([
      403, 'Your organisation does not let you share an app with so many people (set of rules: Strict).', expect.objectContaining({ reason: 'preview_rules', audiences: ['workspace'] }),
    ])
    expect(await lastDenied()).toEqual({ who: editor.userId, action: 'rule_set.sharing', reason: 'rule_set' })
    // The address stands for whoever made it: the owner does not open it wider either
    expect((await change(owner, here, { audience: 'org' })).status).toBe(403)
    // Without a word it goes as far as it may
    const less = await newApp({}, editor)
    expect((await listOf(editor)).previews.find(({ id }) => id === less.id)!.audience).toBe('workspace')
    // What the door refuses is off the lists a little later, and says why it ended
    await sweepPreviews(all.app.deps)
    expect((await listOf(owner)).previews.map(({ id }) => id)).not.toContain(theirs.id)
    expect((await listOf(owner)).previews.map(({ id }) => id)).toEqual(expect.arrayContaining([mine.id, here.id, less.id]))
    expect(await audits(theirs.id, 'preview.ended')).toEqual([expect.objectContaining({ actor_type: 'system', details: expect.objectContaining({ reason: 'rules' }) })])

    // For the whole workspace: nobody shares anything there, the owner neither
    const nobody = await set('Nothing leaves', 'nobody', [{ kind: 'workspace', id: workspaceId }])
    expect((await listOf(owner)).may.audiences).toEqual([])
    const refused = await all.app.call(owner, 'POST', `${org()}/workspaces/${workspaceId}/previews`, { port: PORT, sessionId: CHAT })
    expect([refused.status, refused.body.error.message]).toEqual([403, 'Your organisation does not let you share the apps of this workspace (set of rules: Nothing leaves).'])
    expect(await statusFor(admin, mine.name)).toBe('404')
    for (const id of [strict, nobody]) expect((await all.app.call(admin, 'DELETE', `${org()}/rule-sets/${id}?expectedVersion=1&evenInUse=true`)).status).toBe(204)
    later()
    // An address that ended does not come back; without the sets a new one goes as far as before
    expect([await statusFor(admin, mine.name), await statusFor(admin, (await newApp({}, editor)).name)]).toEqual(['404', 'first'])
    await flag(false)
    await all.app.call(admin, 'POST', `${org()}/previews/end`, { all: true })
  })

  test('hold for the owner and the editors of a workspace, also when somebody else changes the address, and end what goes further', async () => {
    const { owner, editor } = people()
    const [ofOwner, ofEditor] = [await newApp(), await newApp({}, editor)]
    const { cookie } = await all.enter(ofEditor, people().admin)
    const said = await rules({ editors: 'people', days: 2 })
    expect(said.ended).toBe(1)
    expect((await all.go(ofEditor, '/', { cookie, headers: PAGE })).status).toBe(303)
    const now = await listOf(editor)
    expect(now.may).toEqual({ audiences: ['workspace', 'people'], days: 2 })
    expect((await listOf(owner)).may.audiences).toEqual(['workspace', 'people', 'org'])
    expect((await listOf(people().viewer)).may.audiences).toEqual([])
    const left = now.previews.find(({ id }) => id === ofOwner.id)!
    expect(Date.parse(left.expiresAt) - all.w.clock.now).toBeLessThanOrEqual(2 * 86_400_000)
    expect((await all.w.t.admin`select end_reason from previews where id = ${ofEditor.id}`)[0]).toEqual({ end_reason: 'rules' })

    // Without a word it goes as far as this person may; a wish for more is refused, with what is allowed
    const less = await newApp({}, editor)
    expect((await listOf(editor)).previews.find(({ id }) => id === less.id)!.audience).toBe('workspace')
    const more = await change(editor, less, { audience: 'org' })
    expect([more.status, more.body.error.details]).toEqual([403, expect.objectContaining({ reason: 'preview_rules', audiences: ['workspace', 'people'] })])
    expect(await lastDenied()).toEqual({ who: editor.userId, action: 'preview.share', reason: 'preview_rules' })
    // The address stands for the editor who made it, so the owner cannot open it wider either
    expect((await change(owner, less, { audience: 'org' })).status).toBe(403)
    // Three days are asked, and two are given
    const long = await newApp({ days: 7 })
    expect(Date.parse((await listOf(owner)).previews.find(({ id }) => id === long.id)!.expiresAt) - all.w.clock.now).toBeLessThanOrEqual(2 * 86_400_000)

    await rules({ owners: 'nobody', editors: 'nobody' })
    expect((await listOf(owner)).previews).toEqual([])
    const none = await all.app.call(owner, 'POST', `${org()}/workspaces/${workspaceId}/previews`, { port: PORT, sessionId: CHAT })
    expect([none.status, none.body.error.message]).toEqual([403, expect.stringContaining('does not let you share')])
    await rules({})
  })

  test('hold at once for the door, before anybody wrote down that an address ended', async () => {
    const one = await newApp()
    const { cookie } = await all.enter(one, people().admin)
    expect((await all.go(one, '/', { cookie })).status).toBe(200)
    // As when the right of the person who made it changed, not the rules
    await all.w.t.admin`update preview_rules set owners = 'workspace' where org_id = ${all.ctx.orgA.id}`
    later(60_000)
    expect((await all.go(one, '/', { cookie, headers: PAGE })).status).toBe(303)
    await rules({})
  })
})

describe('people without an account', () => {
  const unlock = (body: unknown, headers: Record<string, string> = {}) => all.app.call(null, 'POST', '/api/v1/previews/unlock', body, headers)

  test('are let in by an administrator alone, with a password and an end', async () => {
    const { owner } = people()
    const path = `${org()}/workspaces/${workspaceId}/previews`
    const port = ++ports
    all.listening.push({ owner: CHAT, port, at: all.appPort })
    const ask = (more: Record<string, unknown>) => all.app.call(owner, 'POST', path, { port, sessionId: CHAT, audience: 'public', ...more })
    expect((await ask({ password: PASSWORD })).status).toBe(403)
    await rules({ owners: 'public' })
    expect((await ask({})).status).toBe(400)
    expect((await ask({ password: 'too short' })).status).toBe(400)
    const made = await ask({ password: PASSWORD })
    expect(made.body.preview).toMatchObject({ audience: 'public', people: [] })
    expect(made.text).not.toContain(PASSWORD)
    expect(JSON.stringify(await all.w.t.admin`select * from previews where id = ${made.body.preview.id}`)).not.toContain(PASSWORD)
    expect(Date.parse(made.body.preview.expiresAt) - all.w.clock.now).toBeLessThanOrEqual(7 * 86_400_000)
    // Asked again, it is a question: nobody hears the password of somebody else, and nobody replaces it by accident
    expect((await ask({ password: 'another one for it' })).status).toBe(409)
  })

  test('come in with the password, hear the same for every wrong one, and are nobody in particular to the app', async () => {
    await rules({ owners: 'public' })
    const open = await newApp({ audience: 'public', password: PASSWORD, namesVisitors: true })
    const closed = await newApp()
    const wrong = [{ name: open.name, password: 'not this one' }, { name: closed.name, password: PASSWORD }, { name: 'never-was-12', password: PASSWORD }]
    const answers = await Promise.all(wrong.map((body) => unlock(body)))
    expect(answers.map(({ status }) => status)).toEqual([403, 403, 403])
    expect(new Set(answers.map(({ body }) => JSON.stringify({ ...body.error, requestId: '' }))).size).toBe(1)
    for (const body of [{}, { name: open.name }, { name: open.name, password: '' }, { name: '../x', password: PASSWORD }, { name: open.name, password: PASSWORD, more: 1 }]) expect((await unlock(body)).status).toBe(400)

    const first = await unlock({ name: open.name, password: PASSWORD })
    expect(first.body).toMatchObject({ state: 'first', organization: expect.any(String), namesVisitors: false })
    const second = await unlock({ name: open.name, password: PASSWORD, seen: true, path: '/start?x=1' })
    const url = new URL(second.body.url as string)
    const entered = await all.go(open, `${url.pathname}${url.search}`, { headers: { ...PAGE, 'sec-fetch-site': 'cross-site' } })
    const cookie = entered.headers.getSetCookie()[0]!.split(';')[0]!
    // The code works once
    expect((await all.go(open, `${url.pathname}${url.search}`, { headers: { ...PAGE, 'sec-fetch-site': 'cross-site' } })).headers.get('location')).toContain('/previews/')
    all.seen.length = 0
    const page = await all.go(open, '/start?x=1', { cookie, headers: PAGE })
    expect([page.status, await page.text()]).toEqual([200, expect.stringContaining('"comments":null'.replaceAll('"', '&#34;'))])
    expect(all.seen[0]!.headers['x-nexgile-visitor']).toBeUndefined()
    // They write nothing: they have no name here
    const frame = await all.go(open, '/.nexgile/comment', { cookie, headers: { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'same-origin' } })
    expect(frame.status).toBe(403)
    expect(await audits(open.id, 'preview.unlocked')).toEqual([expect.objectContaining({ actor_type: 'system' })])
    const listed = (await all.app.call(people().admin, 'GET', `${org()}/previews`)).body.previews as OrgPreview[]
    expect(listed.find(({ id }) => id === open.id)).toMatchObject({ guestVisits: 1, visitorCount: 0 })

    // Another password: whoever came with the one before needs the new one
    expect((await change(people().owner, open, { password: 'a completely new one' })).status).toBe(200)
    later()
    expect((await all.go(open, '/', { cookie, headers: PAGE })).status).toBe(303)
    expect((await unlock({ name: open.name, password: PASSWORD })).status).toBe(403)
    expect((await unlock({ name: open.name, password: 'a completely new one' })).status).toBe(200)
    // And the rules of the organisation throw them out
    expect((await rules({})).ended).toBeGreaterThanOrEqual(1)
    expect((await unlock({ name: open.name, password: 'a completely new one' })).status).toBe(403)
  })

  test('find the door shut while the organisation is suspended, deleted or without its own key, also with a pass that they have', async () => {
    await rules({ owners: 'public' })
    const open = await newApp({ audience: 'public', password: PASSWORD })
    const url = new URL((await unlock({ name: open.name, password: PASSWORD, seen: true })).body.url as string)
    const entered = await all.go(open, `${url.pathname}${url.search}`, { headers: { ...PAGE, 'sec-fetch-site': 'cross-site' } })
    const cookie = entered.headers.getSetCookie()[0]!.split(';')[0]!
    const answers = async () => [(await unlock({ name: open.name, password: PASSWORD })).status, (await all.go(open, '/', { cookie, headers: PAGE })).status]
    expect(await answers()).toEqual([200, 200])
    await whileShut(all.w.t.admin, all.ctx.orgA.id, async (state) => {
      later()
      expect([state, ...(await answers())]).toEqual([state, 403, 303])
    })
    later()
    expect(await answers()).toEqual([200, 200])
  })

  test('guess a few times from one place, and one address does not take guesses without end', async () => {
    const from = { 'x-test-ip': '203.0.113.77' }
    const said: number[] = []
    for (let i = 0; i < 24; i++) said.push((await unlock({ name: 'never-was-13', password: `guess ${i}` }, from)).status)
    expect(said.slice(0, 3)).toEqual([403, 403, 403])
    expect(said.at(-1)).toBe(429)
  })
})

describe('the bar of the visitor', () => {
  test('names who shared it, the branch and the commit of now, and until when; the app cannot write it', async () => {
    all.engine.code = { branch: 'voucher-total', commit: COMMIT }
    const one = await newApp()
    const { cookie } = await all.enter(one, people().viewer)
    const text = await (await all.go(one, '/', { cookie, headers: PAGE })).text()
    const about = JSON.parse(/data-nexgile="([^"]+)"/.exec(text)![1]!.replaceAll('&#34;', '"').replaceAll('&amp;', '&')) as Record<string, unknown>
    expect(about).toMatchObject({ branch: 'voucher-total', commit: COMMIT, comments: { origin: `http://comment.${PREVIEWS_HOST}` } })
    expect(about.until).toBe((await listOf(people().owner)).previews.find(({ id }) => id === one.id)!.expiresAt)
    const script = await all.go(one, '/.nexgile/bar.js', { cookie })
    expect([script.status, script.headers.get('content-type')]).toEqual([200, 'text/javascript; charset=utf-8'])
    // A picture and data go through as they are
    expect(await (await all.go(one, '/', { cookie, headers: { 'sec-fetch-dest': 'empty', 'sec-fetch-site': 'same-origin' } })).text()).not.toContain('nexgile')

    const live = async (headers: Record<string, string> = {}, by: string | undefined = cookie) => (await (await all.go(one, '/.nexgile/live', { cookie: by, headers: { 'sec-fetch-dest': 'empty', 'sec-fetch-site': 'same-origin', ...headers } })).json()) as Record<string, unknown>
    all.engine.code = { branch: 'voucher-total', commit: '1'.repeat(40) }
    await all.go(one, '/api', { cookie })
    expect(await live()).toMatchObject({ nexgile: 'open', branch: 'voucher-total', commit: '1'.repeat(40) })
    expect(await live({ 'sec-fetch-site': 'cross-site' })).toEqual({ nexgile: 'over' })
    expect(await live({}, 'nexgile_preview=nothing')).toEqual({ nexgile: 'over' })
  })
})

describe('an app that does not run', () => {
  const [command, output] = ['npm run dev', 'Listening soon <b>\n']
  const visit = async (state: PreviewsWorld['engine']['start']) => {
    const one = await newApp()
    const [owner, admin, viewer] = [await all.enter(one, people().owner), await all.enter(one, people().admin), await all.enter(one, people().viewer)]
    all.listening.splice(all.listening.findIndex(({ port }) => port === one.port), 1)
    all.engine.start = state
    const read = async (cookie: string) => {
      later(1_100)
      const answer = await all.go(one, '/todos?x=1', { cookie, headers: PAGE })
      return { status: answer.status, refresh: answer.headers.get('refresh'), referrer: answer.headers.get('referrer-policy'), text: await answer.text() }
    }
    return { one, owner: await read(owner.cookie), admin: await read(admin.cookie), viewer: await read(viewer.cookie), cookies: { owner: owner.cookie, admin: admin.cookie, viewer: viewer.cookie } }
  }

  test('is started for whoever comes, and the page says how far it is; what it writes only the people of the workspace read', async () => {
    const { one, owner, admin, viewer, cookies } = await visit({ state: 'starting', command, output, startedAt: all.w.clock.now - 240_000 })
    expect(owner).toMatchObject({ status: 503, refresh: '3' })
    expect(owner.text).toContain('It was started 4 minutes ago')
    for (const { text } of [owner, viewer]) {
      expect(text).toContain('npm run dev')
      expect(text).toContain('Listening soon &#60;b&#62;')
    }
    expect(admin.text).toContain('The app starts')
    expect(admin.text).not.toContain('npm run dev')
    expect(admin.text).not.toContain('Listening soon')
    expect(all.engine.asked).toEqual([1, 2, 3].map(() => ({ owner: one.chat, port: one.port, again: false })))
    // Data that a page asks for starts nothing, and hears why
    const data = await all.go(one, '/api', { cookie: cookies.owner, headers: { 'sec-fetch-dest': 'empty', 'sec-fetch-site': 'same-origin' } })
    expect([data.status, ((await data.json()) as { error: { code: string } }).error.code]).toEqual([502, 'nothing_listens'])
    expect(all.engine.asked).toHaveLength(3)
    // A hundred people who wait ask once
    later(1_100)
    all.engine.asked.length = 0
    await Promise.all(Array.from({ length: 30 }, () => all.go(one, '/', { cookie: cookies.owner, headers: PAGE })))
    expect(all.engine.asked).toHaveLength(1)
  })

  test('that failed starts again when somebody who may change the workspace says so, and by nobody else', async () => {
    const { one, owner, admin, viewer, cookies } = await visit({ state: 'failed', command, output: 'Error: no such module', startedAt: all.w.clock.now, why: 'exited', exitCode: 1 })
    expect(owner).toMatchObject({ status: 502, refresh: null })
    expect(owner.text).toContain('It ended by itself with code 1.')
    expect(owner.text).toContain('Error: no such module')
    expect(owner.text).toContain('method="post"')
    for (const { text } of [admin, viewer]) expect(text).not.toContain('method="post"')
    expect(admin.text).not.toContain('no such module')
    // As a browser does it: the form of a page that sends no referrer comes from the origin `null`
    const origin = owner.referrer === 'no-referrer' ? 'null' : `http://${one.name}.${PREVIEWS_HOST}`
    all.engine.asked.length = 0
    const again = (cookie: string, headers: Record<string, string> = {}) => all.go(one, '/.nexgile/again?to=%2Ftodos%3Fx%3D1', { method: 'POST', cookie, headers: { ...PAGE, 'sec-fetch-site': 'same-origin', origin, ...headers } })
    expect([(await again(cookies.admin)).status, (await again(cookies.viewer)).status, (await again(cookies.owner, { 'sec-fetch-site': 'cross-site', origin: 'https://evil.test' })).status]).toEqual([403, 403, 403])
    expect(all.engine.asked).toEqual([])
    const started = await again(cookies.owner)
    expect([started.status, started.headers.get('location')]).toEqual([303, '/todos?x=1'])
    expect(all.engine.asked).toEqual([{ owner: one.chat, port: one.port, again: true }])
  })

  test('says what is true when it is silent, when its thread is closed, and when nobody knows how it was started', async () => {
    expect((await visit({ state: 'failed', command, output: '', startedAt: 0, why: 'silent', exitCode: null })).admin.text).toContain('nothing answers on port')
    const closed = await visit({ state: 'gone' })
    expect([closed.admin.status, closed.admin.text]).toEqual([410, expect.stringContaining('The work on this app is finished')])
    expect((await visit({ state: 'unknown', command: null })).admin.text).toContain('Nothing answers on port')
  })
})

describe('the language of a visitor (EVR-5)', () => {
  const ANY = { accept: 'text/html,application/xhtml+xml', 'accept-language': 'de-AT,de;q=0.9,en;q=0.8' }
  const barOf = (text: string) => JSON.parse(/data-nexgile="([^"]+)"/.exec(text)![1]!.replaceAll('&#34;', '"').replaceAll('&amp;', '&')) as { language: string; words: Record<string, string> }
  const speaks = async (on: boolean) => {
    await all.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.languages', ${{ enabled: on, percent: 100 }}::jsonb, now(), 'test')
      on conflict (key) do update set rules = excluded.rules, updated_at = excluded.updated_at`
    for (let i = 0; i < 2; i++) await all.app.deps.flags.refresh()
    later()
  }

  test('the bar, the card of a comment and the pages of the door are in it; a guest is asked in the language of their browser; English while the switch is off', async () => {
    const { viewer, admin } = people()
    await all.w.t.admin`update users set language = 'de' where id = ${viewer.userId}`
    const one = await newApp()
    const mine = (await all.enter(one, viewer)).cookie
    const theirs = (await all.enter(one, admin)).cookie
    const read = async (cookie: string, headers: Record<string, string> = PAGE) => barOf(await (await all.go(one, '/', { cookie, headers })).text())
    try {
      expect(await read(mine)).toMatchObject({ language: 'en', words: { comment: 'Leave a comment here', of: 'Preview of {{name}}' } })
      await speaks(true)
      expect(await read(mine)).toMatchObject({ language: 'de', words: { comment: 'Hier kommentieren', of: 'Vorschau von {{name}}', cancel: 'Abbrechen' } })
      expect((await read(theirs)).language).toBe('en')

      const frame = await all.go(one, '/.nexgile/comment', { cookie: mine, headers: { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'same-origin' } })
      const at = new URL(frame.headers.get('location')!)
      const card = async (search: string) => (await all.go({ name: `comment.${PREVIEWS_HOST}` }, `/${one.name}${search}`, { headers: { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'same-site' } })).text()
      const german = await card(at.search)
      expect(german).toContain('<html lang="de"')
      for (const words of ['Was soll hier anders sein?', 'An den Thread senden', 'Abbrechen', 'Dieses Bild mitsenden']) expect(german).toContain(words)
      // An address that somebody changed says it in English, and carries nothing into the page
      for (const search of ['', '?lang=xx', '?lang="><b>']) expect((await card(search)).slice(0, 200)).toContain('<html lang="en"')

      // The runner has no app there any more
      all.listening.splice(all.listening.findIndex((app) => app.port === one.port && app.owner === one.chat), 1)
      all.engine.start = { state: 'unknown', command: null }
      const page = await (await all.go(one, '/', { cookie: mine, headers: PAGE })).text()
      expect(page).toContain('<html lang="de">')
      expect(page).toContain(`Auf Port ${one.port} antwortet nichts`)

      // Who has no account
      await rules({ owners: 'public' })
      const open = await newApp({ audience: 'public', password: PASSWORD })
      const url = new URL((await all.app.call(null, 'POST', '/api/v1/previews/unlock', { name: open.name, password: PASSWORD, seen: true })).body.url as string)
      const guest = (await all.go(open, `${url.pathname}${url.search}`, { headers: { ...PAGE, 'sec-fetch-site': 'cross-site' } })).headers.getSetCookie()[0]!.split(';')[0]!
      const shown = async (headers: Record<string, string>) => barOf(await (await all.go(open, '/', { cookie: guest, headers: { ...PAGE, ...headers } })).text()).language
      expect([await shown(ANY), await shown({ 'accept-language': 'xx, ;;q=1,*' }), await shown({ 'accept-language': `${'a,'.repeat(5_000)}de` })]).toEqual(['de', 'en', 'en'])
    } finally {
      await speaks(false)
      await rules({})
      await all.w.t.admin`update users set language = null where id = ${viewer.userId}`
    }
  })
})

describe('a comment', () => {
  /** The frame of this visitor: its token and what it can send. */
  const frameOf = async (one: Shared, cookie: string) => {
    const frame = await all.go(one, '/.nexgile/comment', { cookie, headers: { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'same-origin' } })
    if (frame.status !== 303) return { status: frame.status, send: null }
    const url = new URL(frame.headers.get('location')!)
    expect(url.origin).toBe(`http://comment.${PREVIEWS_HOST}`)
    expect(url.search).toBe('?lang=en')
    const token = url.hash.slice(1)
    const send = async (body: unknown, headers: Record<string, string> = {}, name = one.name) => {
      const answer = await all.go({ name: `comment.${PREVIEWS_HOST}` }, `/${name}`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { origin: url.origin, 'content-type': 'application/json', authorization: `Bearer ${token}`, ...headers } })
      const said = (await answer.json()) as { state?: string; error?: { code: string; message: string } }
      return { status: answer.status, code: said.error?.code ?? said.state, message: said.error?.message }
    }
    return { status: 303, send, token }
  }
  const comment = (more: Record<string, unknown> = {}) => ({ id: crypto.randomUUID(), text: 'The button is too small.', place: { path: '/todos/7', title: 'To do', selector: 'main > button', tag: 'button', text: 'Save', rect: { x: 10, y: 20, width: 80, height: 32 }, window: { width: 1280, height: 720 } }, picture: null, ...more })

  test('of somebody with no place in the workspace reaches the chat once, in their name, with the place and the picture', async () => {
    const one = await newApp()
    const { admin } = people()
    const { send } = await frameOf(one, (await all.enter(one, admin)).cookie)
    const words = comment({ picture: PNG })
    expect(await send!(words)).toMatchObject({ status: 200, code: 'sent' })
    expect(await send!(words)).toMatchObject({ status: 200, code: 'sent' })
    expect(all.engine.comments).toHaveLength(1)
    expect(all.engine.comments[0]).toMatchObject({ owner: one.chat, chat: one.chat, port: one.port, id: words.id, by: { id: admin.userId }, text: words.text, place: words.place, picture: PNG })
    // One line in the audit log, without a word of it
    const rows = await audits(one.id, 'preview.commented')
    expect(rows).toEqual([{ actor_type: 'user', actor_id: admin.userId, details: { workspace_id: workspaceId, comment_id: words.id, with_picture: true } }])
    expect(JSON.stringify(all.log.entries())).not.toContain('too small')
  })

  test('that reached the chat before the platform could write it down is written down when it comes again, and once when it comes many times at one moment', async () => {
    const one = await newApp()
    const { admin } = people()
    const { send } = await frameOf(one, (await all.enter(one, admin)).cookie)
    const words = comment()
    // The copy of the platform that brought it to the chat ended there
    all.engine.comments.push({ port: one.port, owner: one.chat, chat: one.chat, by: { id: admin.userId, name: 'Adam Admin' }, text: words.text, place: words.place as never, picture: null, id: words.id })
    const all8 = await Promise.all(Array.from({ length: 8 }, () => send!(words)))
    expect(all8.map(({ code }) => code)).toEqual(all8.map(() => 'sent'))
    expect(all.engine.comments).toHaveLength(1)
    expect((await audits(one.id, 'preview.commented')).map(({ details }) => details)).toEqual([{ workspace_id: workspaceId, comment_id: words.id, with_picture: false }])
  })

  test('is refused without the right, for another preview, from elsewhere, and with a body that is none', async () => {
    const [one, other] = [await newApp(), await newApp({ audience: 'workspace' })]
    const { cookie } = await all.enter(one, people().admin)
    const { send, token } = await frameOf(one, cookie)
    expect((await frameOf(one, 'nexgile_preview=none')).status).toBe(401)
    expect((await all.go(one, '/.nexgile/comment', { cookie, headers: { 'sec-fetch-dest': 'empty', 'sec-fetch-site': 'same-origin' } })).status).toBe(403)
    expect((await all.go(one, '/.nexgile/comment', { cookie, headers: { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'cross-site' } })).status).toBe(403)
    expect((await send!(comment(), {}, other.name)).status).toBe(401)
    expect((await send!(comment(), { origin: `http://${one.name}.${PREVIEWS_HOST}` })).code).toBe('from_elsewhere')
    expect((await send!(comment(), { authorization: '' })).status).toBe(401)
    expect((await send!(comment(), { authorization: `Bearer ${token!.slice(0, -4)}AAAA` })).status).toBe(401)
    for (const [body, field] of [[{}, 'id'], [comment({ text: '  ' }), 'text'], [comment({ text: 'a'.repeat(20_000) }), 'text'], [comment({ id: 'x' }), 'id'], [comment({ place: { path: 1 } }), 'place'], [comment({ more: 1 }), 'more'], [null, 'body']] as const) {
      const said = await send!(body)
      expect([said.status, said.message?.toLowerCase()]).toEqual([422, expect.stringContaining(field)])
    }
    expect((await send!('{"id"')).status).toBe(400)
    expect((await send!(comment({ picture: 'A'.repeat(12_000_000) }))).status).toBe(413)
    expect(all.engine.comments).toEqual([])
    // A token is good for ten minutes, and only as long as the person may see the preview
    all.w.clock.now += 601_000
    expect((await send!(comment())).status).toBe(401)
    const later = await frameOf(one, cookie)
    await change(people().owner, one, { audience: 'workspace' })
    expect((await later.send!(comment())).status).toBe(401)
    expect(all.engine.comments).toEqual([])
  })

  test('is one of twenty an hour for a person at a preview, and the twenty-first hears when the next one goes', async () => {
    const one = await newApp()
    const { send } = await frameOf(one, (await all.enter(one, people().admin)).cookie)
    const all20 = await Promise.all(Array.from({ length: 20 }, () => send!(comment())))
    expect(all20.every(({ status }) => status === 200)).toBe(true)
    expect(await send!(comment())).toMatchObject({ status: 429, code: 'too_many_comments', message: expect.stringMatching(/in \d+ minutes/) })
    const { send: ofViewer } = await frameOf(one, (await all.enter(one, people().viewer)).cookie)
    expect((await ofViewer!(comment())).status).toBe(200)
  })

  test('wakes a workspace that sleeps, in the name of its author, and is sent again by the frame', async () => {
    const asleep = await all.workspace()
    const one = await newApp({}, people().owner, asleep)
    const { cookie } = await all.enter(one, people().admin)
    const { send } = await frameOf(one, cookie)
    expect((await all.app.call(people().owner, 'POST', `${org()}/workspaces/${asleep}/stop`)).status).toBe(200)
    await all.settle(asleep)
    later()
    const words = comment()
    expect(await send!(words)).toMatchObject({ status: 503, code: 'workspace_starting' })
    const [by] = await all.w.t.admin`select actor_type, actor_id from audit_events where action = 'workspace.started' and target_id = ${asleep} order by occurred_at desc limit 1`
    expect(by).toMatchObject({ actor_type: 'user', actor_id: people().admin.userId })
    await all.settle(asleep)
    later()
    expect(await send!(words)).toMatchObject({ status: 200 })
    expect(all.engine.comments).toHaveLength(1)
  })
})

describe('the address in the pull request', () => {
  const threaded = async (body: Record<string, unknown> = {}, workspace = workspaceId) => {
    const one = await newApp({ inPullRequest: false }, people().owner, workspace)
    all.engine.threads.set(one.chat, `thr_${one.port}`)
    if (Object.keys(body).length > 0) await change(people().owner, one, body)
    return one
  }
  const url = (one: Shared) => `http://${one.name}.${PREVIEWS_HOST}/`
  const isDue = async (id: string) => (await all.w.t.admin`select link_due from previews where id = ${id}`)[0]!.link_due as boolean

  test('goes in when a person says so, follows its end, and comes out with the address', async () => {
    const one = await threaded()
    expect(all.engine.links).toEqual([])
    expect((await change(people().owner, one, { inPullRequest: true })).body.preview.inPullRequest).toBe(true)
    expect(all.engine.links).toEqual([{ thread: `thr_${one.port}`, preview: { url: url(one), until: expect.any(String) } }])
    await change(people().owner, one, { namesVisitors: true })
    expect(all.engine.links).toHaveLength(1)
    await change(people().owner, one, { days: 1 })
    expect(Date.parse(all.engine.links[1]!.preview!.until) - all.w.clock.now).toBeLessThanOrEqual(86_400_000)
    await all.app.call(people().owner, 'DELETE', `${org()}/workspaces/${workspaceId}/previews/${one.id}`)
    expect(all.engine.links.at(-1)).toEqual({ thread: `thr_${one.port}`, preview: null })
    expect(await isDue(one.id)).toBe(false)
  })

  test('comes out too when an administrator ends it, when the rules do, and when its time is over', async () => {
    const [byPerson, byRules, byTime] = [await threaded({ inPullRequest: true }), await threaded({ inPullRequest: true, audience: 'org' }), await threaded({ inPullRequest: true, audience: 'workspace', days: 1 })]
    const out = () => all.engine.links.filter(({ preview }) => preview === null).map(({ thread }) => thread)
    expect((await all.app.call(people().admin, 'POST', `${org()}/previews/end`, { ids: [byPerson.id] })).body).toEqual({ ended: 1 })
    const [job] = await all.w.t.admin`select org_id, status from jobs where kind = 'previews.links' order by created_at desc limit 1`
    expect(job!.org_id).toBe(all.ctx.orgA.id)
    await tellDueLinks(all.app.deps, all.ctx.orgA.id)
    expect(out()).toEqual([`thr_${byPerson.port}`])
    await rules({ owners: 'workspace' })
    await sweepPreviews(all.app.deps)
    expect(out()).toContain(`thr_${byRules.port}`)
    expect(out()).not.toContain(`thr_${byTime.port}`)
    all.w.clock.now += 86_400_000 + 1_000
    await sweepPreviews(all.app.deps)
    expect(out()).toContain(`thr_${byTime.port}`)
    await rules({})
  })

  test('waits for a workspace that sleeps, and is told when it runs again', async () => {
    const asleep = await all.workspace()
    const one = await threaded({ inPullRequest: true }, asleep)
    await all.app.call(people().owner, 'POST', `${org()}/workspaces/${asleep}/stop`)
    await all.settle(asleep)
    later()
    all.engine.links.length = 0
    expect((await all.app.call(people().owner, 'DELETE', `${org()}/workspaces/${asleep}/previews/${one.id}`)).status).toBe(200)
    await sweepPreviews(all.app.deps)
    expect(all.engine.links).toEqual([])
    expect(await isDue(one.id)).toBe(true)
    await all.app.call(people().owner, 'POST', `${org()}/workspaces/${asleep}/start`)
    await all.settle(asleep)
    later()
    await sweepPreviews(all.app.deps)
    await sweepPreviews(all.app.deps)
    expect(all.engine.links).toEqual([{ thread: `thr_${one.port}`, preview: null }])
    expect(await isDue(one.id)).toBe(false)
  })

  test('is asked for by the runner where the workstream says so, and the organisation\'s rules decide', async () => {
    const own = await all.workspace()
    const ask = await all.asRunner(own)
    const app = { sessionId: 'chat-of-thread', owner: 'thread-app-thr_1', port: 3001, title: 'Voucher\u202E total', command: 'npm run dev', branch: 'voucher-total' }
    const made = await ask('previews', app)
    expect(made).toEqual({ status: 200, body: { preview: { url: expect.stringMatching(new RegExp(`^http://[a-z]+-[a-z]+-\\d+\\.${PREVIEWS_HOST}/$`)), until: expect.any(String) } } })
    const [there] = (await listOf(people().owner, own)).previews
    expect(there).toMatchObject({ audience: 'org', inPullRequest: true, branch: 'voucher-total', title: 'Voucher total', createdBy: { userId: people().owner.userId } })
    expect(await audits(there!.id, 'preview.created')).toEqual([expect.objectContaining({ actor_type: 'system' })])
    // Asked twice, there is one; ended by a person, a new wish makes a new one; and shared by hand without the link, it stays so
    expect((await Promise.all([ask('previews', app), ask('previews', app)])).map(({ body }) => (body.preview as { url: string }).url)).toEqual([there!.url, there!.url])
    await all.app.call(people().owner, 'PATCH', `${org()}/workspaces/${own}/previews/${there!.id}`, { inPullRequest: false })
    expect((await ask('previews', app)).body).toEqual({ preview: null })
    // Nothing of another workspace can be asked for, and no wrong body goes through
    for (const body of [{}, { ...app, port: 80 }, { ...app, workspaceId }, { ...app, owner: '../x' }, { ...app, title: 1 }]) expect((await ask('previews', body)).status).toBe(400)
    expect((await all.app.request('/internal/v1/runner/previews', { listener: 'internal', method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer nrs_wrong' }, body: JSON.stringify(app) })).status).toBe(401)
    expect((await all.app.request('/internal/v1/runner/previews', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(app) })).status).toBe(404)
    await rules({ owners: 'nobody' })
    expect((await ask('previews', { ...app, port: 3002 })).body).toEqual({ preview: null })
    await rules({})
    await all.flags('--enabled', 'false')
    expect((await ask('previews', { ...app, port: 3003 })).body).toEqual({ preview: null })
    await all.flags('--enabled', 'true', '--percent', '100')
  })
})

describe('what administrators see', () => {
  test('is every open address with who made it, its age and who came, found by its words and page by page', async () => {
    const { owner, admin, editor, viewer } = people()
    const one = await newApp()
    for (const who of [viewer, editor]) {
      await all.enter(one, who)
      all.w.clock.now += 1_000
    }
    const list = async (query = '') => (await all.app.call(admin, 'GET', `${org()}/previews${query}`)).body as { previews: OrgPreview[]; total: number; nextCursor: string | null }
    const [first] = (await list()).previews
    expect(first).toMatchObject({ id: one.id, workspaceId, workspaceName: expect.any(String), createdBy: { userId: owner.userId }, visitorCount: 2, visitors: [{ userId: editor.userId }, { userId: viewer.userId }], guestVisits: 0 })
    expect((await list(`?search=${one.name}`)).previews.map(({ id }) => id)).toEqual([one.id])
    expect((await list('?search=%25')).total).toBe(0)
    expect((await list('?search=no-such-thing')).previews).toEqual([])
    expect((await all.app.call(admin, 'GET', `${org()}/previews?cursor=x`)).status).toBe(400)
    // An administrator who is none of its people sees that it is there, and does not open it
    await change(owner, one, { audience: 'workspace' })
    expect(await statusFor(admin, one.name)).toBe('ask')
  })

  test('is ended: these, all of one person, all; and nothing of another organisation', async () => {
    const { owner, admin, editor } = people()
    const end = (who: Person, body: unknown, orgId = all.ctx.orgA.id) => all.app.call(who, 'POST', `/api/v1/orgs/${orgId}/previews/end`, body)
    const [mine, theirs, third] = [await newApp(), await newApp({}, editor), await newApp()]
    const { cookie } = await all.enter(theirs, admin)
    const events = (await all.go(theirs, '/events', { cookie })).body!.getReader()
    await events.read()
    for (const body of [{}, { ids: [] }, { ids: ['x'] }, { all: false }, { all: true, ids: [mine.id] }, { createdBy: 'eddie' }]) expect((await end(admin, body)).status).toBe(400)
    expect((await end(all.ctx.members.B.owner, { ids: [mine.id] }, all.ctx.orgB.id)).body).toEqual({ ended: 0 })
    expect((await end(admin, { createdBy: editor.userId })).body.ended).toBeGreaterThanOrEqual(1)
    const started = Date.now()
    await events.read().then(({ done }) => { if (!done) throw new Error('it goes on') }, () => {})
    expect(Date.now() - started).toBeLessThan(5_000)
    expect((await listOf(owner)).previews.map(({ id }) => id)).not.toContain(theirs.id)
    expect((await listOf(owner)).previews.map(({ id }) => id)).toContain(mine.id)
    // Pressed twice, it happened once
    const twice = await Promise.all([end(admin, { ids: [mine.id] }), end(owner, { ids: [mine.id] })])
    expect(twice.map(({ body }) => body.ended as number).sort()).toEqual([0, 1])
    expect(await audits(mine.id, 'preview.ended')).toHaveLength(1)
    expect((await end(admin, { all: true })).body.ended).toBeGreaterThanOrEqual(1)
    expect((await all.app.call(admin, 'GET', `${org()}/previews`)).body).toEqual({ previews: [], total: 0, nextCursor: null })
    expect(await statusFor(owner, third.name)).toBe('404')
  })

  test('is there in a moment with a thousand open addresses, fifty at a time', async () => {
    const { owner, admin } = people()
    await all.app.call(admin, 'POST', `${org()}/previews/end`, { all: true })
    const at = new Date(all.w.clock.now)
    const workspaces: string[] = []
    for (let i = 0; i < 2; i++) workspaces.push(await all.workspace())
    await all.w.t.admin`insert into previews (id, org_id, workspace_id, name, port, app_owner, title, audience, names_visitors, created_by, created_at, expires_at)
      select gen_random_uuid(), ${all.ctx.orgA.id}, ${workspaces[0]!}, 'many-apps-' || (1000 + i), 20000 + i, 'chat-many-' || i, 'App number ' || i, 'org', false, ${owner.userId}, ${at}, ${new Date(at.getTime() + 86_400_000)} from generate_series(1, 1000) i`
    const ids = new Set<string>()
    const took: number[] = []
    let cursor: string | null = null
    do {
      const started = performance.now()
      const { status, body } = await all.app.call(admin, 'GET', `${org()}/previews${cursor ? `?cursor=${cursor}` : ''}`)
      took.push(performance.now() - started)
      expect([status, body.total]).toEqual([200, 1000])
      for (const { id } of body.previews as OrgPreview[]) ids.add(id)
      cursor = body.nextCursor as string | null
    } while (cursor)
    expect(ids.size).toBe(1000)
    expect(took.sort((a, b) => a - b)[Math.floor(took.length * 0.95)]!).toBeLessThan(1_000)
    expect((await all.app.call(admin, 'GET', `${org()}/previews?search=number%20777`)).body.previews).toHaveLength(1)
    const started = performance.now()
    expect((await all.app.call(admin, 'POST', `${org()}/previews/end`, { all: true })).body).toEqual({ ended: 1000 })
    expect(performance.now() - started).toBeLessThan(10_000)
  })
})

test('everything is off with the switch', async () => {
  const one = await newApp({ audience: 'org' })
  const { cookie } = await all.enter(one, people().admin)
  await all.flags('--enabled', 'false')
  expect((await all.go(one, '/', { cookie, headers: PAGE })).status).not.toBe(200)
  expect((await all.app.call(null, 'POST', '/api/v1/previews/unlock', { name: one.name, password: PASSWORD })).status).toBe(403)
  for (const [method, path, body] of [['GET', '/previews'], ['GET', '/preview-rules'], ['PUT', '/preview-rules', PREVIEW_RULES], ['POST', '/previews/end', { all: true }], ['GET', `/workspaces/${workspaceId}/previews`], ['GET', `/workspaces/${workspaceId}/previews/apps`], ['POST', `/workspaces/${workspaceId}/previews`, { port: PORT }]] as const) {
    const said = await all.app.call(people().owner, method, `${org()}${path}`, body)
    expect([path, said.status, said.body.error?.code]).toEqual([path, 403, 'feature_disabled'])
  }
  await all.flags('--enabled', 'true', '--percent', '100')
  expect(revision).toBeGreaterThan(0)
})

describe('the app of a thread that works on a machine of its own (MCH-2)', () => {
  const PLACE = { thread: 'thr_far', chat: 'chat-far', owner: 'thread-app-thr_far' }
  const desired = async (id: string) => (await all.w.t.admin`select desired_state from workspaces where id = ${id}`)[0]!.desired_state as string
  const stop = async (id: string) => {
    await all.w.t.admin`update workspaces set desired_state = 'stopped' where id = ${id}`
    await all.settle(id)
    later()
  }
  /** A workspace, and the machine of a thread of it: a row of `workspaces` with a runner, as MCH-1 makes it. Its runner speaks. */
  const pair = async (port: number) => {
    const home = await all.workspace({ access: [[people().editor, 'editor']] })
    const machine = await all.workspace()
    const ask = await all.asRunner(machine)
    await all.w.t.admin`update workspaces set kind = 'thread', thread_of = ${home} where id = ${machine}`
    await all.w.t.admin`insert into thread_machines (workspace_id, org_id, parent_id, thread_id, created_at) values (${machine}, ${all.ctx.orgA.id}, ${home}, ${PLACE.thread}, ${new Date(all.w.clock.now)})`
    all.listening.push({ owner: PLACE.owner, port, at: all.appPort })
    all.chats.add(PLACE.chat)
    all.engine.threads.set(PLACE.chat, PLACE.thread)
    return { home, machine, ask }
  }

  test('is reached there: it is woken there, starts there, and the workspace is not needed for it', async () => {
    const { owner, admin } = people()
    const { home, machine } = await pair(3101)
    const one = await all.share(home, { port: 3101, sessionId: PLACE.chat })
    // Its workspace hears how long the machine is needed, also when no pull request says the address
    const [{ previews: [there] }] = [await listOf(owner, home)]
    expect(there).toMatchObject({ id: one.id, inPullRequest: false })
    expect(all.engine.links).toEqual([{ thread: PLACE.thread, preview: null, sharedUntil: there!.expiresAt }])
    const { cookie } = await all.enter(one, admin)
    const page = () => all.go(one, '/cart', { headers: { ...PAGE, 'sec-fetch-site': 'none' }, cookie })
    expect(await (await page()).text()).toEndWith('an app at /cart')

    await stop(home)
    expect(await (await page()).text()).toEndWith('an app at /cart')
    expect(await desired(home)).toBe('stopped')

    await stop(machine)
    expect((await page()).status).toBe(503)
    expect([await desired(machine), await desired(home)]).toEqual(['running', 'stopped'])
    await all.settle(machine)
    later()
    await until(async () => (await (await page()).text()).endsWith('an app at /cart'))

    // The app stopped: its machine is asked to start it
    all.listening.splice(all.listening.findIndex(({ port }) => port === 3101), 1)
    all.engine.start = { state: 'starting', command: 'npm run dev', startedAt: all.w.clock.now, output: '' }
    await page()
    expect(all.engine.asked).toEqual([{ owner: PLACE.owner, port: 3101, again: false }])

    // The thread is over: nothing of that machine is reached any more, and its workspace, which would answer, sleeps
    await all.w.t.admin`update thread_machines set over_at = now(), delete_at = now() where workspace_id = ${machine}`
    await all.app.call(owner, 'POST', `${org()}/workspaces/${machine}/stop`)
    later()
    expect((await page()).status).toBe(503)
    expect(await desired(home)).toBe('running')
  })

  test('has the rights of its workspace', async () => {
    const { editor, viewer } = people()
    const { home, machine } = await pair(3102)
    const one = await all.share(home, { port: 3102, sessionId: PLACE.chat, audience: 'workspace' }, editor)
    expect([await statusFor(editor, one.name), await statusFor(people().owner, one.name)]).toEqual(['open', 'first'])
    expect(await statusFor(viewer, one.name)).toBe('ask')
    expect(await statusFor(all.ctx.members.B.owner, one.name)).toBe('404')
    // The machine is no workspace that a page could name
    expect((await all.app.call(people().owner, 'POST', `${org()}/workspaces/${machine}/previews`, { port: 3102, sessionId: PLACE.chat })).status).toBe(404)
    expect((await all.app.call(people().owner, 'GET', `${org()}/workspaces/${machine}/previews`)).status).toBe(404)
  })

  test('is shared by its machine for the workspace, which hears of it, of a change and of its end', async () => {
    const { owner } = people()
    const { home, machine, ask } = await pair(3103)
    const made = await ask('previews', { sessionId: PLACE.chat, owner: PLACE.owner, port: 3103, title: 'Voucher', command: 'npm run dev', branch: 'voucher' })
    const [one] = (await listOf(owner, home)).previews
    expect(made).toEqual({ status: 200, body: { preview: { url: `${one!.url}`, until: one!.expiresAt } } })
    expect(await all.w.t.admin`select 1 from previews where workspace_id = ${machine}`).toHaveLength(0)
    const [job] = await all.w.t.admin`select org_id, status from jobs where kind = 'previews.links' order by created_at desc, id desc limit 1`
    expect(job).toMatchObject({ org_id: all.ctx.orgA.id, status: 'queued' })
    await tellDueLinks(all.app.deps, all.ctx.orgA.id)
    expect(all.engine.links).toEqual([{ thread: PLACE.thread, preview: { url: one!.url, until: one!.expiresAt }, sharedUntil: one!.expiresAt }])
    expect(await tellDueLinks(all.app.deps, all.ctx.orgA.id)).toBe(0)

    const shared = { ...one!, workspaceId: home } as unknown as Shared
    const shorter = (await change(owner, shared, { days: 1, inPullRequest: false })).body.preview as Preview
    expect(all.engine.links.at(-1)).toEqual({ thread: PLACE.thread, preview: null, sharedUntil: shorter.expiresAt })
    expect((await change(owner, shared, { days: 3 })).status).toBe(200)
    expect(all.engine.links).toHaveLength(3)
    await all.app.call(owner, 'DELETE', `${org()}/workspaces/${home}/previews/${one!.id}`)
    expect(all.engine.links.at(-1)).toEqual({ thread: PLACE.thread, preview: null, sharedUntil: null })
  })
})
