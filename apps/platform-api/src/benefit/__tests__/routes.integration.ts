/** CTL-11: who may see the numbers, what an organisation enters, the list of single people that everybody is told of, and what a person or an organisation takes along or away. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { BenefitSettings } from '@nexgile/platform-client'
import { mintToken } from '../../../test/helpers/api-tokens.ts'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import type { ExportPartContext } from '../../privacy/index.ts'
import { personalPart } from '../privacy.ts'
import { DAY, benefitWorld, NOW, type BenefitWorld, type Member } from './benefit-world.ts'

setDefaultTimeout(60_000)

let x: BenefitWorld
let shop: Member[]
let design: Member[]
const g = { shop: '', design: '' }
let web: Awaited<ReturnType<BenefitWorld['repository']>>
let theirs: string

beforeAll(async () => {
  x = await benefitWorld('routes')
  shop = await x.members(['Zoë Ångström', 'Shop 1', 'Shop 2', 'Shop 3', 'Shop 4'])
  design = await x.members(['Design 0', 'Design 1', 'Design 2', 'Design 3'])
  g.shop = await x.group('Shop', shop)
  g.design = await x.group('Design', design)
  web = await x.repository({ name: 'northwind/web' })
  theirs = (await x.repository({ name: 'globex/secret-plans', orgId: x.B })).id
  for (const [i, who] of [shop[0]!, shop[1]!, design[0]!].entries()) {
    const thread = `${i + 1}1111111`
    x.pull(web, { thread, opened: `2026-12-0${i + 1}T08:00:00Z`, merged: `2026-12-0${i + 1}T10:00:00Z` })
    await x.use(who, `2026-12-0${i + 1}`, i + 1, { thread, work: 'thread' })
  }
  x.pull(web, { by: 'ada', opened: '2026-12-04T08:00:00Z', merged: '2026-12-04T10:00:00Z' })
  expect(await x.count()).toBe(true)
}, 120_000)
afterAll(async () => {
  await x?.close()
})

const READS = ['', '/lines?by=group', '/lines?by=person', '/lines.csv?by=group', '/people-shown']
const settings = async () => (await x.report()).settings
const body = (s: BenefitSettings, change: Partial<BenefitSettings> = {}) => {
  const { version, ...rest } = { ...s, ...change }
  return { ...rest, expectedVersion: version }
}
const put = (who: Person | null, sent: unknown, headers?: Record<string, string>) => x.app.call(who, 'PUT', x.path('/settings'), sent, headers)
const audits = async (action: string) => (await auditRows(x.w.t.admin, x.A, action)).map((r) => ({ actor: r.actor_id, details: r.details }))

describe('who may see it', () => {
  test('owners and administrators; the others get only whether a list of people is shown', async () => {
    const seen: Record<string, number[]> = {}
    for (const role of ['owner', 'admin', 'editor', 'viewer'] as const) seen[role] = await Promise.all(READS.map(async (at) => (await x.app.call(x.P[role], 'GET', x.path(at))).status))
    expect(seen).toEqual({ owner: [200, 200, 200, 200, 200], admin: [200, 200, 200, 200, 200], editor: [403, 403, 403, 403, 200], viewer: [403, 403, 403, 403, 200] })
    const [before, s] = [await x.rows('benefit_orgs'), await settings()]
    for (const role of ['editor', 'viewer'] as const) {
      expect((await put(x.P[role], body(s, { lookMinutes: 5 }))).status).toBe(403)
      expect((await x.app.call(x.P[role], 'POST', x.path('/count'), { from: '2026-12' })).status).toBe(403)
    }
    expect(await x.rows('benefit_orgs')).toEqual(before)
    for (const at of READS) expect((await x.app.call(null, 'GET', x.path(at))).status).toBe(401)
  })

  test('nothing for another organisation, not even that it exists; and its group and repository are nobody’s here', async () => {
    for (const at of READS) {
      const other = await x.app.call(x.outsider, 'GET', x.path(at))
      const nobody = await x.app.call(x.outsider, 'GET', x.path(at, Bun.randomUUIDv7()))
      expect([other.status, other.body.error.message]).toEqual([404, nobody.body.error.message])
    }
    expect((await x.app.call(x.outsider, 'PUT', x.path('/settings'), body(await settings()))).status).toBe(404)
    expect((await x.app.call(x.outsider, 'POST', x.path('/count'), { from: '2026-12' })).status).toBe(404)
    const mine = await x.report('', x.outsider, x.B)
    expect(mine).toMatchObject({ repositories: 0, countedUntil: null, groups: [], repositoryChoices: [], notRead: [] })
    // the repository of others is answered as one that nobody has
    const [real, madeUp] = await Promise.all([theirs, Bun.randomUUIDv7()].map((id) => x.app.call(x.P.admin, 'GET', x.path(`?repository=${id}`))))
    expect([real!.status, real!.body.error.details]).toEqual([400, madeUp!.body.error.details])
  })

  test('tokens: with the scope, without it, and one of nobody', async () => {
    const good = await mintToken(x.w, x.A, x.P.admin, ['usage:read'])
    const service = await mintToken(x.w, x.A, x.P.admin, ['usage:read'], { service: 'admin' })
    const weak = await mintToken(x.w, x.A, x.P.viewer, ['usage:read'])
    const other = await mintToken(x.w, x.A, x.P.admin, ['audit:read'])
    const status = async (t: { headers: Record<string, string> }, at: string, method = 'GET', sent?: unknown) => (await x.app.call(null, method, x.path(at), sent, t.headers)).status
    for (const at of READS) expect([await status(good, at), await status(service, at)]).toEqual([200, 200])
    expect(await status(weak, '')).toBe(403)
    const refused = await x.app.call(null, 'GET', x.path(), undefined, other.headers)
    expect(refused.status).toBe(403)
    expect(refused.text).toContain('usage:read')
    // what an organisation enters is a person's decision, in the app
    for (const t of [good, service]) expect([await status(t, '/settings', 'PUT', body(await settings())), await status(t, '/count', 'POST', { from: '2026-12' })]).toEqual([401, 401])
  })

  test('somebody who is no administrator any more, or left, gets nothing from the next question on', async () => {
    const who = await x.w.signIn('leaves@a.test')
    await x.addMember(who, 'admin')
    const ask = async () => (await x.app.call(who, 'GET', x.path())).status
    expect(await ask()).toBe(200)
    await x.w.t.admin`update memberships set role = 'viewer' where org_id = ${x.A} and user_id = ${who.userId}`
    expect(await ask()).toBe(403)
    await x.w.t.admin`delete from memberships where org_id = ${x.A} and user_id = ${who.userId}`
    expect(await ask()).toBe(404)
  })

  test('with the switch off it is not there, for anybody, and nothing is read or counted', async () => {
    await x.flag(false)
    try {
      for (const at of READS) expect((await x.app.call(x.P.owner, 'GET', x.path(at))).body.error).toMatchObject({ code: 'feature_disabled' })
      expect((await put(x.P.owner, { requestMinutes: 1, lookMinutes: 1, peopleShown: false, expectedVersion: 1 })).status).toBe(403)
      expect(await x.due()).toBe(0)
      expect(await x.jobs()).toEqual([])
    } finally {
      await x.flag(true)
    }
  })
})

describe('what is asked', () => {
  test('a question that makes no sense is told which part', async () => {
    const wrong: Record<string, string> = { 'from=2026-13': 'from', 'from=2026-1': 'from', 'to=soon': 'to', 'group=x': 'group', 'repository=1': 'repository', 'work=magic': 'work', 'day=2026-12-01': 'day', 'from=2026-12&to=2026-10': 'from', 'from=2020-01&to=2026-12': 'from' }
    for (const [query, part] of Object.entries(wrong)) {
      const res = await x.app.call(x.P.admin, 'GET', x.path(`?${query}`))
      expect([query, res.status]).toEqual([query, 400])
      expect(res.text).toContain(part)
    }
    for (const query of ['', 'by=colour', 'by=group&cursor=%00', `by=group&q=${'x'.repeat(201)}`]) expect([query, (await x.app.call(x.P.admin, 'GET', x.path(`/lines?${query}`))).status]).toEqual([query, 400])
  })

  test('a body that is empty, too much, of the wrong kind or too large', async () => {
    const s = body(await settings())
    for (const sent of [{}, { ...s, peopleShown: 'yes' }, { ...s, requestMinutes: 0 }, { ...s, requestMinutes: 6_001 }, { ...s, requestMinutes: 1.5 }, { ...s, lookMinutes: -1 }, { ...s, lookMinutes: undefined }, { ...s, colour: 'red' }, [], null]) {
      expect([JSON.stringify(sent), (await put(x.P.admin, sent)).status]).toEqual([JSON.stringify(sent), 400])
    }
    expect((await put(x.P.admin, { ...s, requestMinutes: 0 })).text).toContain('requestMinutes')
    expect((await put(x.P.admin, { ...s, note: 'x'.repeat(3_000_000) })).status).toBe(413)
    for (const from of [undefined, 'yesterday', '2027-01', 12]) expect([from, (await x.app.call(x.P.admin, 'POST', x.path('/count'), { from })).status]).toEqual([from, 400])
    expect(await settings()).toMatchObject({ version: s.expectedVersion })
  })

  test('without a cookie token of the page nothing is changed', async () => {
    const res = await x.app.call({ cookie: x.P.admin.cookie, csrfToken: 'wrong' } as Person, 'PUT', x.path('/settings'), body(await settings(), { lookMinutes: 9 }))
    expect(res.status).toBe(403)
    expect((await settings()).lookMinutes).toBeNull()
  })

  test('a name is shown as it was typed', async () => {
    const name = `Ünïcode <b>fett</b> ‏עברית‎ 🚀 ${'x'.repeat(60)}`
    await x.w.t.admin`update org_groups set name = ${name} where id = ${g.shop}`
    const { groups } = await x.report()
    expect(groups.find((c) => c.id === g.shop)?.name).toBe(name)
    expect((await x.lines('group', `q=${encodeURIComponent('ÜNÏCODE <B>')}`)).items.map((l) => l.name)).toEqual([name])
    await x.w.t.admin`update org_groups set name = 'Shop' where id = ${g.shop}`
  })
})

describe('a group of four people', () => {
  test('has no number on the page, in the table, in the file and through a token', async () => {
    const token = await mintToken(x.w, x.A, x.P.admin, ['usage:read'])
    for (const headers of [undefined, token.headers]) {
      const who = headers ? null : x.P.admin
      const page = (await x.app.call(who, 'GET', x.path(`?group=${g.design}`), undefined, headers)).body
      expect(page).toMatchObject({ group: { kind: 'small', name: 'Design' }, agents: null, people: null, programsMerged: null, weeks: [], used: { days: [], weeks: [], months: [] } })
      const { items } = (await x.app.call(who, 'GET', x.path('/lines?by=group'), undefined, headers)).body
      expect(items.find((l: { key: string }) => l.key === g.design)).toMatchObject({ kind: 'small', used: null, agents: null, people: null })
      const file = (await x.app.call(who, 'GET', x.path('/lines.csv?by=group'), undefined, headers)).text
      expect(file.split('\r\n').find((l) => l.startsWith('Design'))).toMatch(/^Design,small,3,*$/)
      // by month, for this group alone
      expect((await x.app.call(who, 'GET', x.path(`/lines?by=month&group=${g.design}`), undefined, headers)).body.items.every((l: { agents: unknown; people: unknown; used: unknown }) => l.agents === null && l.people === null && l.used === null)).toBe(true)
      for (const by of ['repository', 'work']) expect((await x.app.call(who, 'GET', x.path(`/lines?by=${by}&group=${g.design}`), undefined, headers)).body.items).toEqual([])
    }
  })
})

describe('what an organisation enters', () => {
  test('is kept with who did it; the same once more changes nothing', async () => {
    const before = await settings()
    const res = await put(x.P.admin, body(before, { requestMinutes: 45, lookMinutes: 10 }))
    expect(res.body).toEqual({ settings: { requestMinutes: 45, lookMinutes: 10, peopleShown: false, version: before.version + 1 } })
    expect(await settings()).toEqual(res.body.settings)
    expect((await put(x.P.admin, body(res.body.settings))).body).toEqual(res.body)
    expect(await audits('benefit.settings_changed')).toEqual([{ actor: x.P.admin.userId, details: { from: { request_minutes: null, look_minutes: null, people_shown: false }, to: { request_minutes: 45, look_minutes: 10, people_shown: false } } }])
  })

  test('of two at the same moment one is told that it changed', async () => {
    const s = await settings()
    const both = await Promise.all([put(x.P.admin, body(s, { requestMinutes: 30 })), put(x.P.owner, body(s, { requestMinutes: 60 }))])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect(both.find((r) => r.status === 409)!.body.error).toMatchObject({ details: { reason: 'version_conflict', currentVersion: s.version + 1 } })
    expect((await settings()).requestMinutes).toBe(both.find((r) => r.status === 200)!.body.settings.requestMinutes)
  })
})

describe('the list of single people', () => {
  const told = async () => [...(await x.w.t.admin`select user_id::text as id from notifications where org_id = ${x.A} and type = 'benefit.people_shown' order by user_id`)].map((r) => r.id as string)

  test('is not there from the beginning; an administrator switches it on, once, and every member is told', async () => {
    expect(await x.lines('person')).toMatchObject({ shown: false, items: [] })
    expect((await x.file('person')).length).toBe(1)
    expect((await x.app.call(x.P.viewer, 'GET', x.path('/people-shown'))).body).toEqual({ isShown: false, since: null })
    const s = await settings()
    expect((await put(x.P.admin, body(s, { peopleShown: true }))).status).toBe(200)
    const everybody = [...(await x.w.t.admin`select user_id::text as id from memberships where org_id = ${x.A} order by user_id`)].map((r) => r.id as string)
    // whoever did it knows it
    expect(await told()).toEqual(everybody.filter((id) => id !== x.P.admin.userId))
    expect((await x.app.call(x.P.viewer, 'GET', x.path('/people-shown'))).body).toEqual({ isShown: true, since: new Date(NOW).toISOString() })
    const { shown, items } = await x.lines('person')
    expect([shown, items.map((l) => [l.key, l.agents!.merged, l.agents!.usd])]).toEqual([true, expect.arrayContaining([[shop[0]!.userId, 1, 1], [shop[1]!.userId, 1, 2], [design[0]!.userId, 1, 3]]) as never])
    expect((await x.file('person'))[1]!.length).toBe((await x.file('person'))[0]!.length)
    // another change says nothing again
    await put(x.P.admin, body(await settings(), { lookMinutes: 12 }))
    expect((await told()).length).toBe(everybody.length - 1)
  })

  test('whoever is in two organisations is told by each of them', async () => {
    const [both] = await x.members(['In two'])
    await x.w.t.admin`insert into memberships (org_id, user_id, role) values (${x.B}, ${both!.userId}, 'viewer')`
    const mine = async () => [...(await x.w.t.admin`select org_id::text as id from notifications where user_id = ${both!.userId} and type = 'benefit.people_shown'`)].map((r) => r.id as string).sort()
    // the same version in both
    await x.w.t.admin`update benefit_orgs set version = 40, people_shown = false, people_shown_at = null where org_id = ${x.A}`
    await x.report('', x.outsider, x.B)
    for (const [who, orgId] of [[x.P.admin, x.A], [x.outsider, x.B]] as const) {
      await x.w.t.admin`insert into benefit_orgs (org_id, version) values (${orgId}, 40) on conflict (org_id) do update set version = 40`
      expect((await x.app.call(who, 'PUT', x.path('/settings', orgId), { requestMinutes: null, lookMinutes: null, peopleShown: true, expectedVersion: 40 })).status).toBe(200)
    }
    expect(await mine()).toEqual([x.A, x.B].sort())
    // one person more would change who is counted in the tests below
    await x.w.t.admin`delete from memberships where user_id = ${both!.userId}`
  })

  test('not where the organisation shows nobody what single people do, also not when it was on', async () => {
    await x.w.t.admin`update organizations set settings = settings || '{"studio":{"showsPeople":false}}'::jsonb where id = ${x.A}`
    try {
      const s = await settings()
      expect((await x.report()).mayShowPeople).toBe(false)
      expect(await x.lines('person')).toMatchObject({ shown: false, items: [] })
      expect((await x.app.call(x.P.viewer, 'GET', x.path('/people-shown'))).body.isShown).toBe(false)
      expect((await put(x.P.admin, body(s, { peopleShown: false }))).status).toBe(200)
      const refused = await put(x.P.admin, body(await settings(), { peopleShown: true }))
      expect([refused.status, refused.body.error.details.reason]).toEqual([409, 'people_not_shown'])
    } finally {
      await x.w.t.admin`update organizations set settings = settings - 'studio' where id = ${x.A}`
    }
    expect(await x.lines('person')).toMatchObject({ shown: false })
  })
})

describe('worked out again', () => {
  test('an administrator asks for it from a month on; twice at once it is one job, and it is in the audit log', async () => {
    const all = await Promise.all([1, 2].map(() => x.app.call(x.P.admin, 'POST', x.path('/count'), { from: '2026-10' })))
    expect(all.map((r) => [r.status, r.body])).toEqual([[200, { isCounting: true }], [200, { isCounting: true }]])
    expect((await x.jobs()).filter((j) => j.orgId === x.A).length).toBe(1)
    expect((await x.report()).isCounting).toBe(true)
    // the timer finds that it was asked for, and has nothing to add
    await x.due()
    expect((await x.jobs()).filter((j) => j.orgId === x.A).length).toBe(1)
    const before = { page: await x.report(), lines: await x.lines('group') }
    expect(await x.count()).toBe(true)
    expect({ page: { ...(await x.report()), isCounting: true }, lines: await x.lines('group') }).toEqual(before)
    expect((await x.report()).isCounting).toBe(false)
    expect((await audits('benefit.count_asked')).map((a) => a.details)).toEqual([{ from: '2026-10' }, { from: '2026-10' }])
  })

  test('not more than six times an hour', async () => {
    const app = x.w.app({ config: { rateLimitFactor: 1 }, deps: { flags: x.w.deps.flags }, handlers: (await import('../handlers.ts')).benefitHandlers({ ...x.w.app({ deps: { flags: x.w.deps.flags }, handlers: {} }).deps, flags: x.w.deps.flags }, x.env) })
    const statuses: number[] = []
    for (let i = 0; i < 7; i++) statuses.push((await app.call(x.P.owner, 'POST', x.path('/count'), { from: '2026-12' })).status)
    expect(statuses).toEqual([200, 200, 200, 200, 200, 200, 429])
    await x.count()
  })
})

describe('the file', () => {
  test('has a name, and who took it stands in the audit log', async () => {
    const res = await x.app.fetch(`http://localhost:8080${x.path('/lines.csv?by=repository&from=2026-12&to=2026-12&separator=semicolon')}`, { headers: { cookie: x.P.admin.cookie } })
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="[a-z0-9-]+-benefit-by-repository-2026-12-to-2026-12\.csv"$/)
    expect(res.headers.get('cache-control')).toContain('no-store')
    const text = await res.text()
    expect(text.split('\r\n')[1]).toMatch(/^northwind\/web;/)
    expect((await audits('benefit.exported')).at(-1)).toEqual({ actor: x.P.admin.userId, details: { by: 'repository', from: '2026-12', to: '2026-12', lines: 1 } })
  })

  test('no cell of it is a formula', async () => {
    await x.w.t.admin`update org_groups set name = '=HYPERLINK("https://a.test")' where id = ${g.shop}`
    const line = (await x.app.call(x.P.admin, 'GET', x.path('/lines.csv?by=group'))).text.split('\r\n').find((l) => l.includes('HYPERLINK'))!
    expect(line.startsWith('"\'=HYPERLINK')).toBe(true)
    await x.w.t.admin`update org_groups set name = 'Shop' where id = ${g.shop}`
  })
})

describe('what somebody takes along, and what goes with them', () => {
  test('a person gets what is counted of them, and only that; deleted, they are in no row, and the numbers stay', async () => {
    const files: Record<string, unknown[]> = {}
    const counts: Record<string, number> = {}
    const take = (userId: string) => personalPart({ db: x.w.t.db, userId, archive: { addRedactedJson: (name: string, rows: unknown[]) => void (files[name] = rows) }, count: (name: string, n: number) => void (counts[name] = n) } as unknown as ExportPartContext)
    await take(shop[1]!.userId)
    expect(files['benefit-days.json']).toEqual([{ orgId: x.A, day: '2026-12-02', group: g.shop, thread: '21111111', work: 'thread', usd: 2 }])
    expect(files['benefit-pull-requests.json']).toMatchObject([{ orgId: x.A, repositoryId: web.id, number: 2, state: 'merged', madeBy: 'agent', group: g.shop }])
    expect([files['benefit-threads.json'], counts]).toEqual([[], { benefitDays: 1, benefitPullRequests: 1, benefitThreads: 0 }])

    const before = await x.report()
    await x.w.t.admin`delete from memberships where org_id = ${x.A} and user_id = ${shop[1]!.userId}`
    // the use keeps the number of the person for a moment longer: a runner told of it late
    await x.w.t.admin`delete from users where id = ${shop[1]!.userId}`
    for (const table of ['benefit_days', 'benefit_requests', 'benefit_threads']) expect((await x.rows(table)).filter((r) => r.user_id === shop[1]!.userId)).toEqual([])
    x.w.clock.now = NOW + DAY
    await x.count()
    const after = await x.report()
    expect([after.agents, after.people]).toEqual([before.agents, before.people])
    // that they used one stays; December is not over, so its people are those of today
    const december = (r: typeof before) => r.used.months.find((m) => m.startsOn === '2026-12-01')!
    expect(december(after)).toEqual({ ...december(before), of: december(before).of - 1 })
    x.w.clock.now = NOW
  })

  test('a workspace that is deleted takes nothing of the numbers with it, an organisation everything', async () => {
    const before = await x.report()
    await x.w.t.admin`delete from workspace_repositories where org_id = ${x.A}`
    await x.count()
    expect((await x.report()).agents).toEqual(before.agents)
    const id = Bun.randomUUIDv7()
    await x.w.t.admin`insert into organizations (id, name, slug, created_at) values (${id}, 'Gone soon', ${`gone-${id.slice(-8)}`}, now())`
    await x.w.t.admin`insert into benefit_orgs (org_id) values (${id})`
    await x.w.t.admin`insert into benefit_days (org_id, day) values (${id}, '2026-12-01')`
    await x.w.t.admin`delete from organizations where id = ${id}`
    expect([await x.rows('benefit_orgs', id), await x.rows('benefit_days', id)]).toEqual([[], []])
  })
})
