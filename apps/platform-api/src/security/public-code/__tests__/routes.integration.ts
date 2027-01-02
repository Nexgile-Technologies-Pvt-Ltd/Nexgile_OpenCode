/**
 * The routes of "Copied from public code?" (SCN-7): what each role, a token and another organisation may do, wrong bodies, two at once, the outside service that
 * takes a new sign-in and a yes, the list with its filters, the table for the legal department, and what a person sees who may not open a repository.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { PUBLIC_CODE_ROUTES, type PublicCodeCheck, type PublicCodeOverview } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../../test/helpers/api-tokens.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { OWN, publicCodeWorld, type PublicCodeWorld, READ_PAIRS, SERVICE, SERVICE_KEY, WAITING_LINE } from './world.ts'

setDefaultTimeout(60_000)

let x: PublicCodeWorld
let mine: string
let before: Record<string, number> = {}
const RULES = { permissive: 'note', weak: 'note', strong: 'rewrite', unknown: 'note' } as const
const P = () => x.f.ctx.members.A
const overview = async (who: Person = P().viewer): Promise<PublicCodeOverview> => {
  const answer = await x.ask(who, 'GET')
  expect([answer.status, answer.text.slice(0, 200)]).toEqual([200, answer.text.slice(0, 200)])
  return answer.body
}
const checks = async (query = '', who: Person = P().viewer): Promise<{ items: PublicCodeCheck[]; nextCursor: string | null }> => {
  const answer = await x.ask(who, 'GET', `/checks${query}`)
  expect([query, answer.status, answer.text.slice(0, 200)]).toEqual([query, 200, answer.text.slice(0, 200)])
  return answer.body
}
const audits = async (action: string) => (await x.audits(action)).slice(before[action])
const settings = (version: number, more: object = {}) => ({ isOn: true, rules: RULES, waitsForCheck: false, allowed: [], version, ...more })
const fresh = (who: Person) => x.f.w.signIn(who.email)

beforeAll(async () => {
  x = await publicCodeWorld('public-code-routes')
}, 120_000)
afterAll(() => x?.close(), 60_000)
beforeEach(async () => {
  await x.f.w.t.admin`delete from public_code_settings where org_id = ${x.f.org}`
  await x.f.w.t.admin`delete from public_code_checks where org_id = ${x.f.org}`
  // the audit log cannot be wiped, also not by a test: each test looks at its own entries only
  before = {}
  for (const action of ['public_code.settings_changed', 'public_code.service_set', 'public_code.service_removed', 'public_code.exported']) before[action] = (await x.audits(action)).length
  await x.f.anew()
  mine = await x.workspace([x.f.repository])
  // the limits of a minute are of another test
  x.f.after(61_000)
})

describe('who may do what', () => {
  /** Each route with a request that is right, for a person who has just signed in. */
  const requests = {
    'publicCode.overview': ['GET', '', () => undefined],
    'publicCode.settings': ['PUT', '/settings', (version: number) => settings(version)],
    'publicCode.service': ['PUT', '/service', (version: number) => ({ address: SERVICE, key: null, agreed: true, version })],
    'publicCode.removeService': ['DELETE', '/service', () => undefined],
    'publicCode.checks': ['GET', '/checks', () => undefined],
    'publicCode.file': ['GET', '/checks/file', () => undefined],
  } satisfies Record<keyof typeof PUBLIC_CODE_ROUTES, [string, string, (version: number) => unknown]>
  const MANAGES = ['publicCode.settings', 'publicCode.service', 'publicCode.removeService']

  test('every route: all read, Owner and Admin say what happens, nobody else is let in', async () => {
    const people = Object.fromEntries(await Promise.all((['viewer', 'editor', 'admin', 'owner'] as const).map(async (role) => [role, await fresh(P()[role])]))) as Record<'viewer' | 'editor' | 'admin' | 'owner', Person>
    await x.wants({ isOn: true })
    const { checkId } = await x.check(mine, { 'src/line.ts': WAITING_LINE })
    for (const [id, [method, path, body]] of Object.entries(requests)) {
      const got: Record<string, number> = {}
      for (const role of ['viewer', 'editor', 'admin', 'owner'] as const) got[role] = (await x.ask(people[role], method, path, body((await overview()).settings.version))).status
      const may = MANAGES.includes(id) ? 403 : 200
      expect([id, got]).toEqual([id, { viewer: may, editor: may, admin: 200, owner: 200 }])
      expect([id, (await x.ask(null, method, path, body(0))).status]).toEqual([id, 401])
      const other = await x.ask(x.f.ctx.members.B.owner, method, path, body(0))
      expect([id, other.status, other.text.includes(checkId!)]).toEqual([id, 404, false])
    }
    // in their own organisation there is nothing of ours
    const theirs = x.f.ctx.orgB.id
    const owner = x.f.ctx.members.B.owner
    expect((await x.ask(owner, 'GET', '', undefined, theirs)).body).toMatchObject({ settings: { isOn: false, version: 0, service: null }, latest: null, counts: { checks: 0, withHits: 0, notChecked: 0 } })
    expect((await x.ask(owner, 'GET', `/checks?repositoryId=${x.f.repository}`, undefined, theirs)).body).toEqual({ items: [], nextCursor: null })
    expect((await x.ask(owner, 'GET', `/checks/file?repositoryId=${x.f.repository}`, undefined, theirs)).text).not.toContain('waiting-line')
  })
  test('tokens read with their right, and none says what the organisation wants', async () => {
    const [reads, service, others] = await Promise.all([mintToken(x.f.w, x.f.org, P().editor, ['security:read']), mintToken(x.f.w, x.f.org, P().owner, ['security:read', 'security:write'], { service: 'editor' }), mintToken(x.f.w, x.f.org, P().owner, ['repos:read'])])
    const at = (path: string) => `/api/v1/orgs/${x.f.org}/public-code${path}`
    for (const token of [reads, service]) {
      for (const path of ['', '/checks', '/checks/file']) expect([path, (await callWith(x.app, token, 'GET', at(path))).status]).toEqual([path, 200])
      expect((await callWith(x.app, token, 'GET', at(''))).body.mayManage).toBe(false)
    }
    const refused = await callWith(x.app, others, 'GET', at('/checks'))
    expect([refused.status, refused.text.includes('security:read')]).toEqual([403, true])
    const owners = await mintToken(x.f.w, x.f.org, P().owner, ['security:read', 'security:write'])
    for (const [method, path, body] of [['PUT', '/settings', settings(0)], ['PUT', '/service', { address: SERVICE, key: null, agreed: true, version: 0 }], ['DELETE', '/service', undefined]] as const) expect((await callWith(x.app, owners, method, at(path), body)).status).toBeGreaterThanOrEqual(401)
    expect((await overview()).settings).toMatchObject({ isOn: false, version: 0, service: null })
  })
  test('somebody who became a Viewer in the middle changes nothing any more', async () => {
    await x.f.w.t.admin`update memberships set role = 'viewer' where org_id = ${x.f.org} and user_id = ${P().admin.userId}`
    try {
      expect((await x.ask(P().admin, 'PUT', '/settings', settings(0))).status).toBe(403)
    } finally {
      await x.f.w.t.admin`update memberships set role = 'admin' where org_id = ${x.f.org} and user_id = ${P().admin.userId}`
    }
    expect((await overview()).settings.version).toBe(0)
  })
  test('the switch off: no route is there, and what was chosen stays', async () => {
    await x.wants({ isOn: true, allowed: ['our-own-tools'] })
    await x.flag(false)
    try {
      for (const [id, [method, path, body]] of Object.entries(requests)) {
        const answer = await x.ask(P().owner, method, path, body(1))
        expect([id, answer.status, answer.body.error?.code]).toEqual([id, 403, 'feature_disabled'])
      }
    } finally {
      await x.flag(true)
    }
    expect((await overview()).settings).toMatchObject({ isOn: true, allowed: ['our-own-tools'], version: 1 })
  })
})

describe('what the organisation wants', () => {
  test('before anybody chose: off, with rules that make sense; then it is kept, once in the audit log, and the same again changes nothing', async () => {
    expect(await overview()).toMatchObject({ settings: { isOn: false, rules: RULES, waitsForCheck: false, allowed: [], version: 0, changedAt: null, service: null }, set: { made: '2026-12-01', projects: 2, files: 2 }, setProblem: null, latest: null, mayManage: false })
    const wanted = { isOn: true, rules: { permissive: 'nothing', weak: 'note', strong: 'note', unknown: 'rewrite' }, waitsForCheck: true, allowed: ['lodash', 'org.hibernate:hibernate-core', '@scope/tools'] }
    const saved = await x.ask(P().admin, 'PUT', '/settings', { ...wanted, allowed: [...wanted.allowed, 'Lodash'].sort().reverse(), version: 0 })
    expect(saved.status).toBe(200)
    expect(saved.body.settings).toMatchObject({ isOn: true, rules: wanted.rules, waitsForCheck: true, version: 1 })
    expect(saved.body.settings.allowed.map((one: string) => one.toLowerCase()).sort()).toEqual([...wanted.allowed].sort())
    expect(saved.body.mayManage).toBe(true)
    const { settings: { service: _, changedAt: __, ...kept } } = saved.body
    expect((await x.ask(P().admin, 'PUT', '/settings', kept)).body.settings.version).toBe(1)
    expect(await audits('public_code.settings_changed')).toEqual([{ actorType: 'user', actorId: P().admin.userId, targetType: 'organization', targetId: x.f.org, details: { is_on: true, ...wanted.rules, waits_for_check: true, allowed: 3 } }])
  })
  test('two at once: one is kept, the other one hears of it', async () => {
    const answers = await Promise.all([x.ask(P().admin, 'PUT', '/settings', settings(0, { allowed: ['one'] })), x.ask(P().owner, 'PUT', '/settings', settings(0, { allowed: ['two'] }))])
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409])
    expect(answers.find((a) => a.status === 409)!.body.error.details).toMatchObject({ reason: 'changed_meanwhile', version: 1 })
    expect((await overview()).settings.version).toBe(1)
    expect(await audits('public_code.settings_changed')).toHaveLength(1)
  })
  test('wrong bodies: 400 with the field, and nothing changed', async () => {
    const owner = await fresh(P().owner)
    const wrong: Array<[string, string, unknown, string]> = [
      ['PUT', '/settings', undefined, 'body'], ['PUT', '/settings', {}, 'isOn'], ['PUT', '/settings', settings(0, { isOn: 'yes' }), 'isOn'], ['PUT', '/settings', settings(0, { rules: { ...RULES, strong: 'forbid' } }), 'rules'],
      ['PUT', '/settings', settings(0, { rules: { permissive: 'note' } }), 'rules'], ['PUT', '/settings', settings(0, { allowed: ['two words'] }), 'allowed'], ['PUT', '/settings', settings(0, { allowed: [''] }), 'allowed'],
      ['PUT', '/settings', settings(0, { allowed: ['x'.repeat(215)] }), 'allowed'], ['PUT', '/settings', settings(0, { allowed: Array.from({ length: 201 }, (_, i) => `p${i}`) }), 'allowed'], ['PUT', '/settings', settings(-1), 'version'], ['PUT', '/settings', settings(0, { merge: true }), 'merge'],
      ['PUT', '/service', { address: SERVICE, version: 0 }, 'agreed'], ['PUT', '/service', { address: SERVICE, agreed: false, version: 0 }, 'agreed'], ['PUT', '/service', { address: 'http://codes.fabrikam.test', agreed: true, version: 0 }, 'address'],
      ['PUT', '/service', { address: 'https://me:word@codes.fabrikam.test', agreed: true, version: 0 }, 'address'], ['PUT', '/service', { address: 'codes', agreed: true, version: 0 }, 'address'], ['PUT', '/service', { address: `https://${'a.'.repeat(150)}test`, agreed: true, version: 0 }, 'address'], ['PUT', '/service', { address: SERVICE, key: '', agreed: true, version: 0 }, 'key'],
      ['GET', '/checks?show=some', undefined, 'show'], ['GET', '/checks?limit=0', undefined, 'limit'], ['GET', '/checks?limit=101', undefined, 'limit'], ['GET', '/checks?cursor=nonsense', undefined, 'cursor'], ['GET', '/checks?repositoryId=x', undefined, 'repositoryId'],
      ['GET', '/checks?q=', undefined, 'q'], ['GET', '/checks/file?separator=dot', undefined, 'separator'],
    ]
    for (const [method, path, body, field] of wrong) {
      const answer = await x.ask(owner, method, path, body)
      const what = [method, path, JSON.stringify(body)?.slice(0, 120)]
      expect([...what, answer.status, answer.text.includes(field)]).toEqual([...what, 400, true])
    }
    expect((await overview()).settings.version).toBe(0)
  })
})

describe('the outside service', () => {
  test('takes somebody who has just signed in; its key is never given back, and stands nowhere in plain letters', async () => {
    const owner = await fresh(P().owner)
    x.f.after(6 * 60_000)
    const stale = await x.ask(owner, 'PUT', '/service', { address: `${SERVICE}/`, key: SERVICE_KEY, agreed: true, version: 0 })
    expect([stale.status, stale.body.error.code]).toEqual([401, 'reauth_required'])
    expect((await overview()).settings.service).toBeNull()
    const set = await x.ask(await fresh(P().owner), 'PUT', '/service', { address: `${SERVICE}/`, key: SERVICE_KEY, agreed: true, version: 0 })
    expect(set.body.settings).toMatchObject({ isOn: false, version: 1, service: { address: SERVICE, hasKey: true, agreedBy: { userId: P().owner.userId }, problem: null } })
    for (const text of [set.text, (await x.ask(P().viewer, 'GET')).text, JSON.stringify(await x.f.w.t.admin`select encode(service_key, 'escape') as key, s.* from public_code_settings s`), JSON.stringify(await x.f.w.t.admin`select details from audit_events`), x.log()]) expect(text).not.toContain(SERVICE_KEY)
    expect(await audits('public_code.service_set')).toEqual([{ actorType: 'user', actorId: P().owner.userId, targetType: 'organization', targetId: x.f.org, details: { host: 'codes.fabrikam.test', signs_in: true } }])
  })
  test('a key goes to no other server than its own; without one said it stays, and null takes it away', async () => {
    const owner = await fresh(P().owner)
    const put = (body: object) => x.ask(owner, 'PUT', '/service', { address: SERVICE, agreed: true, ...body })
    await put({ key: SERVICE_KEY, version: 0 })
    const moved = await put({ address: 'https://codes.elsewhere.test', version: 1 })
    expect([moved.status, moved.text.includes('key')]).toEqual([400, true])
    expect((await put({ version: 1 })).body.settings.service).toMatchObject({ address: SERVICE, hasKey: true })
    expect((await put({ address: 'https://codes.elsewhere.test', key: null, version: 2 })).body.settings.service).toMatchObject({ address: 'https://codes.elsewhere.test', hasKey: false })
    expect((await put({ version: 1 })).status).toBe(409)
  })
  test('is taken away with its key, once', async () => {
    const owner = await fresh(P().owner)
    await x.ask(owner, 'PUT', '/service', { address: SERVICE, key: SERVICE_KEY, agreed: true, version: 0 })
    for (const version of [2, 2]) expect((await x.ask(owner, 'DELETE', '/service')).body.settings).toMatchObject({ service: null, version })
    expect((await x.f.w.t.admin`select service_key from public_code_settings where org_id = ${x.f.org}`)[0].service_key).toBeNull()
    expect(await audits('public_code.service_removed')).toHaveLength(1)
  })
})

describe('the record', () => {
  const three = async () => {
    await x.wants({ isOn: true })
    const copied = await x.check(mine, { 'src/line.ts': WAITING_LINE }, { branch: 'feature/line', pullRequest: { number: 219, url: 'https://github.com/acme/shop/pull/219' } })
    x.f.after(1_000)
    const pairs = await x.check(mine, { 'src/pairs.ts': READ_PAIRS }, { branch: 'feature/pairs' })
    x.f.after(1_000)
    const free = await x.check(mine, { 'src/orders.ts': OWN }, { branch: 'feature/orders_100%' })
    return [copied.checkId!, pairs.checkId!, free.checkId!] as const
  }
  test('the newest first, page by page, with a filter for each question', async () => {
    const [copied, pairs, free] = await three()
    const ids = async (query = '') => (await checks(query)).items.map((c) => c.id)
    expect(await ids()).toEqual([free, pairs, copied])
    const first = await checks('?limit=2')
    expect(first.items.map((c) => c.id)).toEqual([free, pairs])
    const next = await checks(`?limit=2&cursor=${encodeURIComponent(first.nextCursor!)}`)
    expect([next.items.map((c) => c.id), next.nextCursor]).toEqual([[copied], null])
    expect(await ids('?show=hits')).toEqual([pairs, copied])
    expect(await ids('?show=not_checked')).toEqual([])
    expect([await ids('?q=GPL-3'), await ids('?q=READ-PAIRS'), await ids('?q=src/line'), await ids('?q=100%25'), await ids('?q=0%25_'), await ids("?q='%20or%201%3D1")]).toEqual([[copied], [pairs], [copied], [free], [], []])
    // the words of the record itself are none that somebody looks for
    for (const word of ['theirPath', 'isAllowed', 'rewrite', '"path"', 'null']) expect([word, await ids(`?q=${encodeURIComponent(word)}`)]).toEqual([word, []])
    expect([await ids('?q=waiting-line%202.1'), await ids('?q=lib/waiting')]).toEqual([[copied], [copied]])
    expect(await ids(`?repositoryId=${await x.f.newRepository('acme/empty')}`)).toEqual([])
    expect((await checks('?q=GPL-3')).items[0]).toMatchObject({ pullRequest: { number: 219 }, outcome: 'rewrite', comparedWith: { set: '2026-12-01', service: null }, repository: { id: x.f.repository } })
  })
  test('the page shows the newest one that found something, for a month; after that the newest one', async () => {
    const [, pairs, free] = await three()
    expect(await overview()).toMatchObject({ latest: { id: pairs }, counts: { checks: 3, withHits: 2, notChecked: 0 } })
    x.f.after(31 * 86_400_000)
    try {
      expect(await x.ask(await fresh(P().viewer), 'GET')).toMatchObject({ body: { latest: { id: free }, counts: { checks: 0, withHits: 0, notChecked: 0 } } })
    } finally {
      x.f.after(-31 * 86_400_000)
    }
  })
  test('the table for the legal department: a line for each passage, the words of the page, no formula of a spreadsheet, and who took it', async () => {
    await three()
    await x.f.w.t.admin`update public_code_checks set hits = jsonb_set(jsonb_set(hits, '{0,project,name}', '"=HYPERLINK(1)"'), '{0,isAllowed}', 'true') where branch = 'feature/pairs'`
    const file = await x.ask(P().viewer, 'GET', '/checks/file')
    expect([file.status, file.headers.get('content-type'), file.headers.get('cache-control')]).toEqual([200, 'text/csv; charset=utf-8', 'private, no-store'])
    expect(file.headers.get('content-disposition')).toMatch(/^attachment; .*''[a-z0-9-]+-public-code-checks-\d{4}-\d\d-\d\d\.csv/)
    const lines = file.text.replace(/^\ufeff/, '').trimEnd().split('\r\n')
    expect(lines).toHaveLength(4)
    expect(lines[0]).toBe('Checked at,Repository,Branch,Pull request,Commit,What came of it,Compared,Compared with,New lines,File,Lines,Alike,Open source project,Licence,File there,Also in,Your rule,Address of the project')
    expect(lines[1]).toContain('Nothing found,Checked.,2026-12-01')
    expect(lines[2]).toMatch(/Named in the pull request.*'=HYPERLINK.*This project may be used\./)
    expect(lines[3]).toContain('https://github.com/acme/shop/pull/219')
    for (const word of ['To be written anew', 'waiting-line 2.1.0', 'GPL-3.0-only', 'lib/waiting-line.js:', 'Write it anew', 'https://waiting-line.example.test']) expect(lines[3]).toContain(word)
    expect((await x.ask(P().viewer, 'GET', '/checks/file?separator=semicolon&show=hits&q=feature/line')).text.trimEnd().split('\r\n')).toHaveLength(2)
    expect(await audits('public_code.exported')).toEqual([{ actorType: 'user', actorId: P().viewer.userId, targetType: 'organization', targetId: x.f.org, details: { checks: 3 } }, { actorType: 'user', actorId: P().viewer.userId, targetType: 'organization', targetId: x.f.org, details: { checks: 1 } }])
    // a person gets the time by their own clock, and the spreadsheet can sort it
    const here = (await x.ask(P().viewer, 'GET', '/checks/file?timeZone=Asia/Kolkata')).text.replace(/^\ufeff/, '').split('\r\n')
    expect(here[0]).toStartWith('Checked at (Asia/Kolkata),Repository,')
    expect(here[1]).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d,acme\//)
  })
  test('where the Git host decides who opens a repository, nobody sees a check, a number or a line of one that is not theirs', async () => {
    await three()
    await x.f.w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access, updated_by, updated_at) values (${x.f.org}, true, ${P().owner.userId}, now()) on conflict (org_id) do update set agent_reads_person_access = true`
    try {
      expect(await overview()).toMatchObject({ latest: null, counts: { checks: 0, withHits: 0, notChecked: 0 } })
      expect(await checks()).toEqual({ items: [], nextCursor: null })
      expect(await checks(`?repositoryId=${x.f.repository}`)).toEqual({ items: [], nextCursor: null })
      expect((await x.ask(P().viewer, 'GET', '/checks/file')).text).not.toContain('waiting-line')
      // a service token is the organisation's own
      const service = await mintToken(x.f.w, x.f.org, P().owner, ['security:read'], { service: 'viewer' })
      expect((await callWith(x.app, service, 'GET', `/api/v1/orgs/${x.f.org}/public-code/checks`)).body.items).toHaveLength(3)
    } finally {
      await x.f.w.t.admin`update org_git_settings set agent_reads_person_access = false where org_id = ${x.f.org}`
    }
  })
})
