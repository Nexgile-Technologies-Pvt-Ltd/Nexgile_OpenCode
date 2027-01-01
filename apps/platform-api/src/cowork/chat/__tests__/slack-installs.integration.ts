/**
 * DOR-5 (#2310): how an app of Slack comes in over the page of Slack, what is missing there by its name, and what the settings say when somebody took it out.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ChatProgramList, ConnectedChatProgram, PreparedChatProgram } from '@nexgile/platform-client'
import { chatWorld, type ChatWorld, type Spot } from '../../../../test/helpers/chat-world.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { slackChat, type SlackChat } from '../../../../test/helpers/slack-chat.ts'
import { checksDue } from '../health.ts'
import { finishInstall } from '../installs.ts'
import { SLACK_EVENTS, SLACK_RIGHTS } from '../slack/app.ts'
import { SLACK } from '../slack/kind.ts'

setDefaultTimeout(60_000)
let W: ChatWorld<SlackChat>
let fields: Record<string, string>
beforeAll(async () => {
  W = await chatWorld('slackin', slackChat)
  for (const name of ['admin', 'dana'] as const) await W.link(W.who[name], W.T.P[name])
}, 120_000)
afterAll(() => W?.close())
beforeEach(() => {
  W.errors.length = 0
  // ten questions of a person a minute
  W.T.w.clock.now += 121_000
})

const FORM = { kind: 'slack', way: 'address' }
const api = (method: string, path: string, body?: unknown, who: Person | null = W.T.P.admin) => W.api(who, method, path, body)
const list = async (who = W.T.P.admin) => ChatProgramList.parse((await api('GET', '/chat-programs', undefined, who)).body)
const own = async () => (await list()).items.find(({ id }) => id === W.programId)!
const rows = async () => (await W.T.w.t.admin`select count(*)::int as n from cowork_chat_installs`)[0]!.n as number
/** The form is sent, and this is the address to which the page of Slack sends people back. */
async function begin(o: { as?: string; fields?: Record<string, string>; who?: Person } = {}): Promise<string> {
  const answer = await api('POST', '/chat-programs', { ...FORM, programId: W.programId, fields: o.fields ?? {} }, o.who ?? W.T.P.admin)
  expect([answer.status, answer.body.error ?? null]).toEqual([200, null])
  const { item, open } = ConnectedChatProgram.parse(answer.body)
  expect(item).toBeNull()
  const page = await fetch(`${open}&as=${o.as ?? 'adam'}`, { redirect: 'manual' })
  return page.headers.get('location')!.replace(/^https?:\/\/[^/]+/, '')
}
/** What the page Chat programs hears, or where else somebody comes. */
async function back(path: string, who: Person | null = W.T.P.admin): Promise<string> {
  const { status, headers } = await W.T.w.call(who, 'GET', path)
  expect(status).toBe(303)
  expect(headers.get('cache-control')).toBe('no-store')
  return headers.get('location')!
}
const page = (rest: string) => expect.stringMatching(new RegExp(`^/o/[^/]+/settings/chat-programs\\?${rest}$`))

describe('the file of the app', () => {
  test('has the addresses of this program and the page to come back to, every right with a reason, and no secret', async () => {
    const prepared = PreparedChatProgram.parse((await api('POST', '/chat-programs/prepare', { ...FORM, programId: W.programId })).body)
    const file = JSON.parse(prepared.file!.text)
    expect(prepared).toMatchObject({ programId: W.programId, address: expect.stringMatching(new RegExp(`/api/v1/webhooks/chat/${W.programId}$`)), file: { name: 'nexgile-slack-app.json', type: 'application/json', isBase64: false } })
    expect([file.settings.event_subscriptions.request_url, file.settings.interactivity.request_url, file.features.slash_commands[0].url]).toEqual([prepared.address, prepared.address, prepared.address])
    expect(file.oauth_config.redirect_urls).toEqual([expect.stringMatching(/\/api\/v1\/chat-programs\/installed$/)])
    expect(file.settings).toMatchObject({ socket_mode_enabled: false, token_rotation_enabled: false })
    // the page of Slack that makes an app of it has the same file
    expect(JSON.parse(new URL(prepared.link!).searchParams.get('manifest_json')!)).toEqual(file)
    const line = PreparedChatProgram.parse((await api('POST', '/chat-programs/prepare', { kind: 'slack', way: 'line' })).body)
    expect(JSON.parse(line.file!.text).settings.socket_mode_enabled).toBe(true)
    expect(line.file!.text).not.toContain('http')
    const { ways } = (await list()).kinds.find(({ kind }) => kind === 'slack')!
    expect(ways.map(({ way, fields: asked, rights, hasFile, asksThere }) => [way, asked.map(({ name, isSecret }) => `${name}${isSecret ? '*' : ''}`), rights.length, hasFile, asksThere])).toEqual([
      ['address', ['clientId', 'clientSecret*', 'signingSecret*'], SLACK_RIGHTS.length, true, true],
      ['line', ['botToken*', 'appToken*'], SLACK_RIGHTS.length, true, false],
    ])
  })
})

describe('over the page of Slack', () => {
  test('it comes in, and a new login for the same program keeps what the form leaves out', async () => {
    expect(await own()).toMatchObject({ kind: 'slack', way: 'address', name: 'Fabrikam', state: 'works', word: null, missing: [], appPage: expect.stringMatching(/\/apps\/A\w+\/oauth$/) })
    fields = await (W.fake.fields as (p: PreparedChatProgram) => Promise<Record<string, string>>)(PreparedChatProgram.parse((await api('POST', '/chat-programs/prepare', { ...FORM, programId: W.programId })).body))
    expect(await back(await begin())).toEqual(page('connected=ok'))
    expect(await rows()).toBe(0)
    expect((await list()).items).toHaveLength(1)
    const audit = (await W.T.w.t.admin`select actor_id as by, details from audit_events where action = 'cowork_chat.program_connected' and org_id = ${W.T.A} order by occurred_at desc limit 1`) as unknown[]
    expect([...audit]).toEqual([{ by: W.T.P.admin.userId, details: { kind: 'slack', isNew: false } }])
  })

  test('the address of the page has a right for each thing, a state that nobody can guess, and no secret', async () => {
    const { open } = ConnectedChatProgram.parse((await api('POST', '/chat-programs', { ...FORM, programId: W.programId, fields })).body)
    const { searchParams: q } = new URL(open!)
    expect(q.get('scope')!.split(',').sort()).toEqual(SLACK_RIGHTS.map(({ name }) => name as string).sort())
    expect(q.get('state')).toMatch(/^cc\.[0-9a-f-]{36}\.[\w-]{43}$/)
    expect(open).not.toContain(fields.clientSecret!)
    expect(open).not.toContain(fields.signingSecret!)
    const kept = JSON.stringify([...(await W.T.w.t.admin`select i::text as row from cowork_chat_installs i`)])
    for (const secret of [fields.clientSecret!, fields.signingSecret!, q.get('state')!]) expect(kept).not.toContain(secret)
  })

  test('no, too late, twice, by somebody else, and with a state that nobody made: nothing changes, and the page says which', async () => {
    const { version, checkedAt } = (await own()) as { version: number; checkedAt?: string }
    expect(await back(await begin({ as: '' }))).toEqual(page('connected=denied'))
    const late = await begin()
    W.T.w.clock.now += 10 * 60_000 + 1_000
    expect(await back(late)).toEqual(page('connected=expired'))
    const once = await begin()
    expect(await back(once)).toEqual(page('connected=ok'))
    W.T.w.clock.now += 1_000
    expect(await back(once)).toEqual(page('connected=expired'))
    // both of two at the same time: one of them has it
    const twice = await begin()
    expect((await Promise.all([back(twice), back(twice)])).map((to) => to.replace(/^.*connected=/, '')).sort()).toEqual(['expired', 'ok'])
    const mine = await begin()
    expect(await back(mine, W.T.P.owner)).toEqual(page('connected=not_yours'))
    // whoever opened it with another account has used it up
    expect(await back(mine)).toEqual(page('connected=expired'))
    // somebody of another organisation does not even hear its name
    expect(await back(await begin(), W.T.P.outsider)).toBe('/?connected=not_yours')
    for (const state of ['', 'x', `cc.${W.T.A}.${'a'.repeat(43)}`, `cc.${W.T.c.orgB.id}.${'a'.repeat(43)}`, `cc.${Bun.randomUUIDv7()}.${'a'.repeat(43)}`])
      expect(await back(`/api/v1/chat-programs/installed?code=x&state=${state}`)).toMatch(/connected=expired$/)
    expect(await back('/api/v1/chat-programs/installed')).toBe('/?connected=expired')
    expect((await own()).version).toBeGreaterThanOrEqual(version)
    expect(checkedAt).toBeUndefined()
  })

  test('without a sign-in it leads to the sign-in, and the state still works after it', async () => {
    const path = await begin()
    const { status, headers } = await W.T.w.call(null, 'GET', path)
    expect([status, headers.get('location')!.startsWith('/')]).toEqual([303, true])
    expect(await rows()).toBe(1)
    expect(await back(path)).toEqual(page('connected=ok'))
  })

  test('whoever lost the right meanwhile brings nothing in', async () => {
    const path = await begin({ who: W.T.P.owner })
    await W.T.w.t.admin`update memberships set role = 'editor' where org_id = ${W.T.A} and user_id = ${W.T.P.owner.userId}`
    try {
      expect(await back(path, W.T.P.owner)).toEqual(page('connected=not_yours'))
    } finally {
      await W.T.w.t.admin`update memberships set role = 'owner' where org_id = ${W.T.A} and user_id = ${W.T.P.owner.userId}`
    }
  })

  test('what Slack does not take is named by its own word, and what is there stays', async () => {
    const wrong = await begin({ fields: { ...fields, clientSecret: 'another' } })
    expect(await back(wrong)).toEqual(page('connected=refused&word=[a-z_]+'))
    const code = (await begin()).replace(/code=[^&]+/, 'code=made-up')
    expect(await back(code)).toEqual(page('connected=refused&word=invalid_code'))
    // a word that is none is not shown to anybody
    const state = new URLSearchParams((await begin()).split('?')[1]).get('state')!
    expect(await back(`/api/v1/chat-programs/installed?${new URLSearchParams({ state, error: '<b>Call 0800</b>' })}`)).toEqual(page('connected=refused&word=no_code'))
    expect(await own()).toMatchObject({ state: 'works' })
  })

  test('an installation in the whole company, or with tokens that end each night, is refused with its reason', async () => {
    const env = W.env
    const real = env.kindDeps.fetch
    const run = { caller: { orgId: W.T.A, userId: W.T.P.admin.userId, meta: {} } as never, run: (work: (tx: never) => Promise<unknown>) => env.db.withOrg(W.T.A, work as never, { name: 'test' }) }
    for (const [more, word] of [[{ is_enterprise_install: true, team: null }, 'whole_company'], [{ refresh_token: 'xoxe-1', expires_in: 43_200 }, 'token_rotation']] as const) {
      const query = Object.fromEntries(new URLSearchParams((await begin()).split('?')[1]))
      Object.assign(env.kindDeps, { fetch: async () => Response.json({ ok: true, access_token: 'xoxb-made-up', team: { id: 'T1' }, ...more }) })
      try {
        expect(await finishInstall(env, W.T.P.admin.userId, query, () => run as never)).toMatchObject({ result: 'refused', word })
      } finally {
        Object.assign(env.kindDeps, { fetch: real })
      }
    }
    expect(await own()).toMatchObject({ state: 'works' })
  })

  test('while the switch is off, nobody comes in', async () => {
    const path = await begin()
    await W.flag('cloud.chat_programs', false)
    try {
      expect(await back(path)).toBe('/?connected=expired')
      expect((await api('POST', '/chat-programs/prepare', FORM)).body.error.code).toBe('feature_disabled')
    } finally {
      await W.flag('cloud.chat_programs', true)
    }
  })
})

describe('what is missing at Slack', () => {
  test('a right is named as Slack names it, with what does not work without it, to those who may change it', async () => {
    await W.fake.slack.do('slack', 'app', { scopes: SLACK_RIGHTS.map(({ name }) => name).filter((name) => name !== 'files:read' && name !== 'groups:read') })
    try {
      const { item } = (await api('POST', `/chat-programs/${W.programId}/check`)).body
      expect(item.missing).toEqual(SLACK_RIGHTS.filter(({ name }) => name === 'files:read' || name === 'groups:read').map(({ name, why }) => ({ name, why, where: [] })))
      expect(item.state).toBe('missing')
      expect((await list(W.T.P.dana)).items[0]).toMatchObject({ missing: [], appPage: null })
    } finally {
      await W.fake.slack.do('slack', 'app', { scopes: SLACK_RIGHTS.map(({ name }) => name) })
    }
    expect((await api('POST', `/chat-programs/${W.programId}/check`)).body.item).toMatchObject({ missing: [], state: 'works' })
  })

  test('it is asked by itself every five minutes, once, and not while it is paused or switched off', async () => {
    const due = () => checksDue(W.env.db, W.T.w.clock.now, W.env.enabled)
    const missing = async () => (await W.T.w.t.admin`select missing_rights as missing from cowork_chat_programs where id = ${W.programId}`)[0]!.missing
    await W.fake.slack.do('slack', 'app', { scopes: SLACK_RIGHTS.map(({ name }) => name).filter((name) => name !== 'users:read') })
    expect(await due()).toBe(0)
    W.T.w.clock.now += 5 * 60_000
    expect(await due()).toBe(1)
    // two copies that look at the same time ask once
    expect(await due()).toBe(1)
    const queued = () => W.T.w.t.admin`select count(*)::int as n from jobs where kind = 'cowork_chat.check' and status = 'queued'`
    expect((await queued())[0]!.n).toBe(1)
    await W.settle()
    expect(await missing()).toEqual(['users:read'])
    await W.fake.slack.do('slack', 'app', { scopes: SLACK_RIGHTS.map(({ name }) => name) })
    W.T.w.clock.now += 6 * 60_000
    await W.flag('cloud.chat_programs', false)
    expect(await due()).toBe(0)
    await W.flag('cloud.chat_programs', true)
    for (const paused of [true, false]) {
      expect((await api('PATCH', `/chat-programs/${W.programId}`, { paused, version: (await own()).version })).status).toBe(200)
      expect(await due()).toBe(paused ? 0 : 1)
    }
    await W.settle()
    expect(await missing()).toEqual([])
  })

  test('the app hears everything that it needs for what it shows', () => {
    const rights = SLACK_RIGHTS.map(({ name }) => name as string)
    expect(Object.values(SLACK_EVENTS).filter((right) => right !== null && !rights.includes(right))).toEqual([])
    expect(SLACK.rights).toBe(SLACK_RIGHTS)
  })
})

describe('taken out at Slack', () => {
  test('the page says so at once, the thread works on, and after it came in again its messages are there', async () => {
    const where = await W.newRoom('taken-out', false)
    await W.hear(W.fake.added(where))
    const { id, version } = await W.room(where)
    await api('PATCH', `/chat-rooms/${id}`, { repositoryId: W.T.repos.app.id, version })
    const at: Spot = W.fake.thread(where, 'one')
    await W.hear(W.fake.write({ by: W.who.dana, in: at, text: 'Repair the total' }))
    const thread = W.last()
    W.fake.caught()
    await W.fake.slack.do('slack', 'uninstall')
    for (const raw of W.fake.caught()) await W.post(raw)
    expect(await own()).toMatchObject({ state: 'login', word: expect.stringMatching(/^(?:app_uninstalled|token_revoked)$/) })
    await W.says({ running: true, needsYou: false })
    expect((await W.T.row(thread.outside.id)).state).toBe('working')
    // a check says the same, and does not take it for one that works
    W.T.w.clock.now += 121_000
    expect((await api('POST', `/chat-programs/${W.programId}/check`)).body.item).toMatchObject({ state: 'login' })

    const prepared = PreparedChatProgram.parse((await api('POST', '/chat-programs/prepare', { ...FORM, programId: W.programId })).body)
    await (W.fake.fields as (p: PreparedChatProgram) => Promise<unknown>)(prepared)
    expect(await back(await begin())).toEqual(page('connected=ok'))
    expect(await own()).toMatchObject({ state: 'works', word: null })
    // its settings are as they were
    expect((await api('GET', `/chat-rooms/${id}`)).body.item.repository.id).toBe(W.T.repos.app.id)
    await W.hear(W.fake.added(where))
    await W.says(W.T.report('finished', 'Done.'), thread)
    await W.later(10 * 60_000)
    expect(W.fake.shown(at).at(-1)!.text).toContain('Finished')
    expect(W.errors).toEqual([])
  })
})
