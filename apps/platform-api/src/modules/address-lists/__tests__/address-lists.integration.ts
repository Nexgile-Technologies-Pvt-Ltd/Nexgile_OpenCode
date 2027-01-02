/** CTL-4 (#2384): the list of addresses from which an organisation is reached: who saves it, whom it refuses, and the way back of an Owner. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { AddressList, readAddress } from '@nexgile/platform-client'
import { callWith } from '../../../../test/helpers/api-tokens.ts'
import { agentWith } from '../../../../test/helpers/ask-agent.ts'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { type Answer, type Person, uniqueEmail } from '../../../../test/helpers/two-orgs.ts'
import { FlagService } from '../../../flags/flags.ts'
import { setClosed } from '../../installation/gate.ts'
import { AddressLists } from '../address-lists.ts'
import { comesFrom } from '../came-from.ts'
import { type AddressWorld, addressWorld, HOME, listOf, OFFICE, OFFICE_RANGE, setSwitch } from './world.ts'

let a: AddressWorld
beforeAll(async () => { a = await addressWorld('adr') })
afterAll(() => a.close())
beforeEach(async () => {
  a.provider.fails = null
  a.mail.length = 0
  const { w, ctx } = a
  await w.t.admin`delete from org_address_lists where org_id = any(${`{${ctx.orgA.id},${ctx.orgB.id}}`}::uuid[])`
  await w.t.admin`delete from org_address_refusals where org_id = ${ctx.orgA.id}`
  await w.t.admin`delete from org_address_ways_back where org_id = ${ctx.orgA.id}`
  await a.app.deps.addressLists.write()
  await w.t.admin`delete from org_address_refusals where org_id = ${ctx.orgA.id}`
  await a.app.deps.addressLists.reread()
})

const said = (answer: Answer) => [answer.status, answer.body.error?.code, answer.body.error?.details?.reason]
const people = () => a.ctx.members.A
const orgPath = () => `/api/v1/orgs/${a.ctx.orgA.id}`
const refusalsOf = async (query = '') => (await a.from(OFFICE, people().owner, 'GET', `${listOf(a.ctx.orgA.id)}/refusals${query}`)).body as { items: Array<Record<string, any>>; nextCursor: string | null; total: number }
const audits = async (action: string) => (await a.w.t.admin`select actor_id, target_type, details from audit_events where org_id = ${a.ctx.orgA.id} and action = ${action} order by occurred_at, id`) as Array<Record<string, any>>

describe('the page', () => {
  test('an empty list says from where the question came; what is saved comes back as it was typed, with the ranges as they are written everywhere', async () => {
    const empty = await a.from(OFFICE, people().owner, 'GET', listOf(a.ctx.orgA.id))
    expect(empty.body).toEqual({ version: 0, mode: 'off', entries: [], anywhere: [], ask: '', since: null, changed: null, you: OFFICE })
    const name = `Büro 🏢 <b>משרד</b> ${'x'.repeat(170)}`
    const saved = await a.save({
      mode: 'watch',
      entries: [{ range: ' 198.51.100.7/24 ', name, for: ['service_tokens', 'people'] }, { range: '2001:DB8:1:0:aa::1/48', name: 'VPN', for: ['tokens'] }, { range: '192.0.2.31', name: 'Alone', for: ['people'] }],
      anywhere: ['service_tokens', 'tokens'],
    })
    expect([saved.status, saved.text]).toEqual([200, saved.text])
    const list = AddressList.parse(saved.body)
    expect(list).toMatchObject({ version: 1, mode: 'watch', anywhere: ['tokens', 'service_tokens'], ask: 'Ask the IT desk, phone 4711.', you: OFFICE, changed: { by: { id: people().owner.userId } } })
    expect(list.since).not.toBeNull()
    expect(list.entries).toEqual([{ range: '192.0.2.31/32', name: 'Alone', for: ['people'] }, { range: '198.51.100.0/24', name, for: ['people', 'service_tokens'] }, { range: '2001:db8:1::/48', name: 'VPN', for: ['tokens'] }])
    expect((await a.from(HOME, people().admin, 'GET', listOf(a.ctx.orgA.id))).body).toEqual({ ...list, you: HOME })
    expect((await audits('address_list.updated')).at(-1)).toEqual({
      actor_id: people().owner.userId, target_type: 'organization',
      details: { mode: 'watch', mode_before: 'off', ranges: 3, anywhere: ['tokens', 'service_tokens'], added: ['198.51.100.0/24', '2001:db8:1::/48', '192.0.2.31/32'], removed: [] },
    })
  })

  test('Owners and Admins only, signed in a moment ago, and never with a token', async () => {
    const body = { version: 0, mode: 'off', entries: [], anywhere: [], ask: '' }
    for (const who of [people().editor, people().viewer]) {
      for (const [method, path] of [['GET', ''], ['PUT', ''], ['GET', '/refusals']] as const) expect(said(await a.from(OFFICE, who, method, `${listOf(a.ctx.orgA.id)}${path}`, method === 'PUT' ? body : undefined))).toEqual([403, 'forbidden', undefined])
    }
    const { B } = a.ctx.members
    for (const [method, path] of [['GET', ''], ['PUT', ''], ['GET', '/refusals']] as const) expect(said(await a.from(OFFICE, B.owner, method, `${listOf(a.ctx.orgA.id)}${path}`, method === 'PUT' ? body : undefined))).toEqual([404, 'not_found', undefined])
    const token = await a.token(people().owner)
    for (const [method, path] of [['GET', ''], ['PUT', ''], ['GET', '/refusals']] as const) expect((await callWith(a.app, token, method, `${listOf(a.ctx.orgA.id)}${path}`, method === 'PUT' ? body : undefined)).status).toBe(401)
    expect((await a.from(OFFICE, people().admin, 'PUT', listOf(a.ctx.orgA.id), body)).status).toBe(200)
    a.w.clock.now += 6 * 60_000
    expect(said(await a.from(OFFICE, people().admin, 'PUT', listOf(a.ctx.orgA.id), { ...body, version: 1 }))).toEqual([401, 'reauth_required', undefined])
    a.w.clock.now -= 6 * 60_000
  })

  test('a wrong body names its field, and nothing is saved', async () => {
    const good = { version: 0, mode: 'watch', entries: [OFFICE_RANGE], anywhere: [], ask: '' }
    const entry = (over: object) => ({ ...good, entries: [OFFICE_RANGE, { range: '192.0.2.1', name: 'x', for: ['people'], ...over }] })
    const wrong: Array<[unknown, string]> = [
      [undefined, 'body'], [{}, 'body.version'], [{ ...good, more: 1 }, 'body.more'], [{ ...good, mode: 'maybe' }, 'body.mode'], [{ ...good, version: -1 }, 'body.version'], [{ ...good, version: '1' }, 'body.version'],
      [{ ...good, anywhere: ['people', 'people'] }, 'body.anywhere'], [{ ...good, ask: 'x'.repeat(301) }, 'body.ask'],
      [entry({ range: '300.1.1.1' }), 'body.entries.1.range'], [entry({ range: '192.0.2.0/33' }), 'body.entries.1.range'], [entry({ range: '0.0.0.0/0' }), 'body.entries.1.range'], [entry({ range: '::/0' }), 'body.entries.1.range'],
      [entry({ range: '198.51.100.9/24' }), 'body.entries.1.range'], [entry({ range: '' }), 'body.entries.1.range'], [entry({ name: '  ' }), 'body.entries.1.name'], [entry({ name: 'x'.repeat(201) }), 'body.entries.1.name'], [entry({ for: [] }), 'body.entries.1.for'],
      [{ ...good, entries: Array.from({ length: 1001 }, (_, i) => ({ range: `10.${i >> 8}.${i & 255}.1`, name: 'x', for: ['people'] })) }, 'body.entries'],
    ]
    for (const [body, path] of wrong) {
      const answer = await a.from(OFFICE, people().admin, 'PUT', listOf(a.ctx.orgA.id), body)
      expect([path, answer.status, (answer.body.error?.details as Array<{ path: string }> | undefined)?.map((one) => one.path)]).toEqual([path, expect.any(Number), expect.arrayContaining([path])])
      expect([400, 422]).toContain(answer.status)
    }
    expect((await a.from(OFFICE, people().owner, 'PUT', listOf(a.ctx.orgA.id), { ...good, ask: 'x'.repeat(600_000) })).status).toBe(413)
    expect((await a.from(OFFICE, people().owner, 'GET', listOf(a.ctx.orgA.id))).body.version).toBe(0)
  })

  test('two people save at once: one is told, and nothing is overwritten', async () => {
    const send = (name: string, version: number, who = people().owner) => a.from(OFFICE, who, 'PUT', listOf(a.ctx.orgA.id), { version, mode: 'watch', entries: [{ ...OFFICE_RANGE, name }], anywhere: [], ask: '' })
    for (const version of [0, 1]) {
      const [first, second] = await Promise.all([send('One', version), send('Two', version, people().admin)])
      expect([first.status, second.status].sort()).toEqual([200, 409])
      expect(said(first.status === 409 ? first : second)).toEqual([409, 'conflict', 'changed_meanwhile'])
      expect((await a.from(OFFICE, people().owner, 'GET', listOf(a.ctx.orgA.id))).body).toMatchObject({ version: version + 1, entries: [{ name: first.status === 200 ? 'One' : 'Two' }] })
    }
    expect(said(await send('Old', 1))).toEqual([409, 'conflict', 'changed_meanwhile'])
    expect(said(await send('From nowhere', 7))).toEqual([409, 'conflict', 'changed_meanwhile'])
  })

  test('nobody locks themselves out, and no group is forgotten', async () => {
    const elsewhere = { ...OFFICE_RANGE, range: '192.0.2.0/24' }
    const locked = await a.save({ entries: [elsewhere] })
    expect([said(locked), locked.body.error.details.address]).toEqual([[409, 'conflict', 'locks_you_out'], OFFICE])
    // the own address is there, but not for people
    expect(said(await a.save({ entries: [{ ...OFFICE_RANGE, for: ['tokens', 'service_tokens'] }, elsewhere] }))).toEqual([409, 'conflict', 'locks_you_out'])
    const forgotten = await a.save({ entries: [{ ...OFFICE_RANGE, for: ['people'] }] })
    expect([said(forgotten), forgotten.body.error.details.groups]).toEqual([[409, 'conflict', 'group_without_range'], ['tokens', 'service_tokens']])
    // the same is fine while it only watches, and with people from anywhere
    expect((await a.save({ mode: 'watch', entries: [elsewhere] })).status).toBe(200)
    expect((await a.save({ entries: [{ ...elsewhere, for: ['tokens'] }], anywhere: ['people', 'service_tokens'] })).status).toBe(200)
    // `off` keeps what was written
    expect((await a.save({ mode: 'off', entries: [elsewhere] })).body).toMatchObject({ mode: 'off', since: null, entries: [elsewhere] })
  })

  test('a thousand ranges are saved and read, and a request is asked about in less than a millisecond', async () => {
    const entries = Array.from({ length: 999 }, (_, i) => ({ range: `10.${i >> 8}.${i & 255}.0/28`, name: `Shop ${i} ${'ä'.repeat(180)}`, for: ['people' as const] }))
    expect((await a.save({ entries: [...entries, OFFICE_RANGE] })).status).toBe(200)
    const read = await a.from(OFFICE, people().owner, 'GET', listOf(a.ctx.orgA.id))
    expect(read.body.entries.length).toBe(1000)
    expect((await a.from('10.3.200.9', people().viewer, 'GET', orgPath())).status).toBe(200)
    expect((await a.from('10.3.200.16', people().viewer, 'GET', orgPath())).status).toBe(403)
    // what every request pays: measured where it is asked, with half of the callers outside
    const { addressLists } = a.app.deps
    const { userId, sessionId } = people().viewer
    const callers = ['10.3.200.9', '10.3.200.16'].map((ip) => comesFrom({ kind: 'user', userId, sessionId, identityProviderId: null } as const, { address: readAddress(ip), userAgent: null, written: new Set() }))
    const from = performance.now()
    let out = 0
    for (let i = 0; i < 20_000; i++) if (addressLists.outside(callers[i % 2]!, a.ctx.orgA.id)) out++
    expect(out).toBe(10_000)
    expect((performance.now() - from) / 20_000).toBeLessThan(1)
  })
})

describe('whom it refuses', () => {
  test('on: from another address nobody of the organisation comes in, and hears what is wrong, their own address and whom to ask, and nothing of the list', async () => {
    await a.save()
    for (const who of Object.values(people())) {
      expect((await a.from(OFFICE, who, 'GET', orgPath())).status).toBe(200)
      const refused = await a.from(HOME, who, 'GET', orgPath())
      expect(refused.status).toBe(403)
      expect(refused.body.error).toMatchObject({ code: 'address_refused', details: { organisation: a.ctx.orgA.name, address: HOME, ask: 'Ask the IT desk, phone 4711.', wayBack: who === people().owner } })
      expect(refused.text).not.toContain('198.51.100')
      expect(refused.text).not.toContain('Office')
    }
    // who is nobody here learns nothing, from wherever they ask
    for (const ip of [OFFICE, HOME]) expect(said(await a.from(ip, a.ctx.members.B.owner, 'GET', orgPath()))).toEqual([404, 'not_found', undefined])
    // and the other organisation has no list
    expect((await a.from(HOME, a.ctx.members.B.owner, 'GET', `/api/v1/orgs/${a.ctx.orgB.id}`)).status).toBe(200)
    // a change is refused as a look is, and nothing happened
    expect(said(await a.from(HOME, people().owner, 'PATCH', orgPath(), { name: 'Changed from home' }))[1]).toBe('address_refused')
    expect((await a.from(OFFICE, people().owner, 'GET', orgPath())).text).not.toContain('Changed from home')
  })

  test('each group apart: people, their tokens and apps, and the tokens of the organisation', async () => {
    const { w } = a
    const [own, specs, service] = [await a.token(people().editor), await a.token(people().editor, ['specs:read']), await a.token(people().owner, ['org:read'], 'viewer')]
    const app = await issueTestGrant({ db: w.t.db, userId: people().editor.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const callers = {
      people: (ip: string) => a.from(ip, people().editor, 'GET', orgPath()),
      tokens: (ip: string) => callWith(a.app, own, 'GET', orgPath(), undefined, { 'x-test-ip': ip }),
      service_tokens: (ip: string) => callWith(a.app, service, 'GET', orgPath(), undefined, { 'x-test-ip': ip }),
    }
    // the tools of an app (/mcp), with the sign-in of the app and with a token of the person
    const tool = async (ip: string, token: string, args: Record<string, unknown> = { organisation: a.ctx.orgA.slug }) => {
      const said = await agentWith(token, { fetch: (url: string, init?: RequestInit) => { const headers = new Headers(init?.headers); headers.set('x-test-ip', ip); return a.app.fetch(url, { ...init, headers }) } } as typeof a.app).call('list_projects', args)
      const why = JSON.stringify(said.structuredContent ?? said.content)
      if (!said.isError) return args.organisation ? 'in' : JSON.stringify(said.content)
      expect(why).toContain(ip)
      expect(why.replaceAll(ip, '')).not.toContain('198.51.100')
      return why.includes('address_refused') ? 'address_refused' : why
    }
    const all = async (ip: string) => ({
      ...Object.fromEntries(await Promise.all(Object.entries(callers).map(async ([name, call]) => [name, (await call(ip)).body.error?.code ?? 'in']))),
      apps: await tool(ip, app.accessToken), tokens_of_tools: await tool(ip, specs.token),
    })
    const [x, inside] = ['address_refused', 'in']
    expect(await all(HOME)).toEqual({ people: inside, tokens: inside, apps: inside, tokens_of_tools: inside, service_tokens: inside })
    await a.save()
    expect(await all(HOME)).toEqual({ people: x, tokens: x, apps: x, tokens_of_tools: x, service_tokens: x })
    expect(await all(OFFICE)).toEqual({ people: inside, tokens: inside, apps: inside, tokens_of_tools: inside, service_tokens: inside })
    // a look over all organisations of the person says why this one is missing
    expect(await tool(HOME, app.accessToken, {})).toContain(`${a.ctx.orgA.slug} can only be reached from its own network addresses, and this call came from ${HOME}`)
    await a.save({ anywhere: ['service_tokens'], entries: [{ ...OFFICE_RANGE, for: ['people'] }, { range: `${HOME}/32`, name: 'Build server', for: ['tokens'] }] })
    expect(await all(HOME)).toEqual({ people: x, tokens: inside, apps: inside, tokens_of_tools: inside, service_tokens: inside })
    expect(await all(OFFICE)).toEqual({ people: inside, tokens: x, apps: x, tokens_of_tools: x, service_tokens: inside })
  })

  test('the audit log has a refusal once an hour for each caller and address: a page that is left open asks every few seconds', async () => {
    await a.save()
    const { editor, viewer } = people()
    // addresses that no other test of this file has used
    const [there, elsewhere] = ['203.0.113.171', '203.0.113.172']
    const denied = async () => ((await a.w.t.admin`select actor_id, details from audit_events where org_id = ${a.ctx.orgA.id} and action = 'authz.denied' and host(ip) in (${there}, ${elsewhere})`) as Array<{ actor_id: string; details: { reason: string } }>).map((row) => [row.actor_id, row.details.reason]).sort()
    for (let i = 0; i < 4; i++) expect((await a.from(there, editor, 'GET', orgPath())).status).toBe(403)
    expect(await denied()).toEqual([[editor.userId, 'address_refused']])
    expect((await a.from(elsewhere, editor, 'GET', orgPath())).status).toBe(403)
    expect((await a.from(there, viewer, 'GET', orgPath())).status).toBe(403)
    expect(await denied()).toEqual([[editor.userId, 'address_refused'], [editor.userId, 'address_refused'], [viewer.userId, 'address_refused']].sort())
    a.w.clock.now += 3_600_001
    expect((await a.from(there, viewer, 'GET', orgPath())).status).toBe(403)
    a.w.clock.now -= 3_600_001
    expect((await denied()).length).toBe(4)
  })

  test('a tool that was refused first, and wrote its own row, takes the hour from nobody: the next route writes one', async () => {
    await a.save()
    const ip = '203.0.113.173'
    const own = await a.token(people().editor, ['org:read', 'specs:read'])
    const away = { fetch: (url: string, init?: RequestInit) => { const headers = new Headers(init?.headers); headers.set('x-test-ip', ip); return a.app.fetch(url, { ...init, headers }) } } as typeof a.app
    const denied = async () => ((await a.w.t.admin`select details from audit_events where org_id = ${a.ctx.orgA.id} and action = 'authz.denied' and host(ip) = ${ip}`) as Array<{ details: { reason: string } }>).map(({ details }) => details.reason)
    for (let i = 0; i < 2; i++) expect((await agentWith(own.token, away).call('list_projects', { organisation: a.ctx.orgA.slug })).isError).toBe(true)
    expect(await denied()).toEqual([])
    for (let i = 0; i < 2; i++) expect((await callWith(a.app, own, 'GET', orgPath(), undefined, { 'x-test-ip': ip })).status).toBe(403)
    expect(await denied()).toEqual(['address_refused'])
  })

  test('"only watch" refuses nobody, and writes down who would have been: once for each caller, address and program, counted', async () => {
    await a.save({ mode: 'watch' })
    const token = await a.token(people().editor, ['org:read'])
    for (let i = 0; i < 3; i++) expect((await a.from(HOME, people().viewer, 'GET', orgPath(), undefined, { 'user-agent': 'Phone <b>1</b>' })).status).toBe(200)
    expect((await callWith(a.app, token, 'GET', orgPath(), undefined, { 'x-test-ip': '2001:db8::7' })).status).toBe(200)
    expect((await a.from(OFFICE, people().viewer, 'GET', orgPath())).status).toBe(200)
    const { items, total, nextCursor } = await refusalsOf()
    expect([total, nextCursor]).toEqual([2, null])
    expect(items).toContainEqual({ id: expect.any(String), refused: false, group: 'people', person: { id: people().viewer.userId, name: expect.any(String) }, token: null, address: HOME, userAgent: 'Phone <b>1</b>', times: 3, firstAt: expect.any(String), lastAt: expect.any(String) })
    expect(items).toContainEqual(expect.objectContaining({ refused: false, group: 'tokens', token: token.name, address: '2001:db8::7', times: 1, person: { id: people().editor.userId, name: expect.any(String) } }))
    expect((await refusalsOf(`?q=${encodeURIComponent('<b>1')}`)).total).toBe(1)
    expect((await refusalsOf('?q=2001')).items.map((one) => one.group)).toEqual(['tokens'])
    expect((await refusalsOf('?q=%25')).total).toBe(0)
    const first = await refusalsOf('?limit=1')
    const second = await refusalsOf(`?limit=1&cursor=${first.nextCursor}`)
    expect([...first.items, ...second.items].map((one) => one.id).sort()).toEqual(items.map((one) => one.id).sort())
    expect(second.nextCursor).toBeNull()
    expect((await a.from(OFFICE, people().owner, 'GET', `${listOf(a.ctx.orgA.id)}/refusals?cursor=x`)).status).toBe(400)
    // on: the same people are refused, in a line of their own
    await a.save()
    expect((await a.from(HOME, people().viewer, 'GET', orgPath(), undefined, { 'user-agent': 'Phone <b>1</b>' })).status).toBe(403)
    expect((await refusalsOf()).items.filter((one) => one.group === 'people').map((one) => [one.refused, one.times]).sort()).toEqual([[false, 3], [true, 1]])
  })

  test('addresses of version 6: a phone that changes its end stays in its /64; one of version 4 in the dress of version 6 is the one of version 4', async () => {
    await a.save({ entries: [OFFICE_RANGE, { range: '2001:db8:5:7::/64', name: 'Office, version 6', for: ['people'] }] })
    for (const ip of ['2001:db8:5:7::1', '2001:db8:5:7:a1b2:c3d4:e5f6:7', `::ffff:${OFFICE}`]) expect([ip, (await a.from(ip, people().editor, 'GET', orgPath())).status]).toEqual([ip, 200])
    for (const ip of ['2001:db8:5:8::1', `::ffff:${HOME}`]) expect([ip, (await a.from(ip, people().editor, 'GET', orgPath())).status]).toEqual([ip, 403])
  })

  test('with proxies in front, only the address that they saw counts: an invented one does not, and none or too few lets nobody in', async () => {
    const app = await a.copy({ config: { trustProxyHops: 3 } })
    await a.save()
    await app.deps.addressLists.reread()
    const ask = (forwarded: string | null, more: Record<string, string> = {}) => app.call(people().editor, 'GET', orgPath(), undefined, { 'x-test-ip': OFFICE, ...(forwarded === null ? {} : { 'x-forwarded-for': forwarded }), ...more })
    const [edge, proxy] = ['192.0.2.1', '10.0.0.1']
    const wants: Array<[string | null, number]> = [
      [`${OFFICE}, ${edge}, ${proxy}`, 200],
      [`${HOME}, ${edge}, ${proxy}`, 403],
      // written by the caller, in front of what the proxies wrote
      [`${OFFICE}, ${HOME}, ${edge}, ${proxy}`, 403],
      [`${HOME}, ${OFFICE}, ${edge}, ${proxy}`, 200],
      // the proxy in front sent no address, two at once, or none that is one
      [null, 403], ['', 403], [`${OFFICE}`, 403], [`${OFFICE}, ${proxy}`, 403], [`${OFFICE} ${HOME}, ${edge}, ${proxy}`, 403], [`unknown, ${edge}, ${proxy}`, 403], [`x, ${edge}, ${proxy}`, 403],
      [`${OFFICE}:4711, ${edge}, ${proxy}`, 200],
    ]
    for (const [forwarded, status] of wants) expect([forwarded, (await ask(forwarded)).status]).toEqual([forwarded, status])
    expect((await ask(`${HOME}, ${edge}, ${proxy}`, { 'cf-connecting-ip': OFFICE, 'x-real-ip': OFFICE, forwarded: `for=${OFFICE}`, 'true-client-ip': OFFICE })).status).toBe(403)
    expect((await ask(null)).body.error.details.address).toBeNull()
    expect(app.logs().filter((line) => line.event === 'address_list_no_address').length).toBeGreaterThan(5)
    // without proxies the header of a caller counts for nothing
    expect((await a.from(HOME, people().editor, 'GET', orgPath(), undefined, { 'x-forwarded-for': OFFICE })).status).toBe(403)
  })

  test('the switch: off, everybody comes in and the page is gone; an organisation that turned the part off itself keeps its list', async () => {
    const { w, ctx, app } = a
    await a.save()
    await setSwitch(w, { enabled: false } as never)
    await app.deps.flags.refresh()
    expect((await a.from(HOME, people().editor, 'GET', orgPath())).status).toBe(200)
    expect(said(await a.from(OFFICE, people().owner, 'GET', listOf(ctx.orgA.id)))[1]).toBe('feature_disabled')
    await setSwitch(w, { enabled: true, percent: 0, allowOrgs: [ctx.orgA.id, ctx.orgB.id] } as never)
    await app.deps.flags.refresh()
    expect((await a.from(HOME, people().editor, 'GET', orgPath())).status).toBe(403)
  })

  test('a list counts in the other copy of the platform without a question, and there too when it cannot hear', async () => {
    const other = await a.copy()
    await a.save()
    await Bun.sleep(300)
    const ask = () => other.call(people().editor, 'GET', orgPath(), undefined, { 'x-test-ip': HOME })
    expect((await ask()).status).toBe(403)
    // deaf and without its reading for more than a minute: the question reads the list itself
    await other.deps.addressLists.stop()
    await a.save({ mode: 'off' })
    expect((await ask()).status).toBe(403)
    a.w.clock.now += 61_000
    expect((await ask()).status).toBe(200)
    await a.save()
    expect((await ask()).status).toBe(403)
    a.w.clock.now -= 61_000
  })

  test('a list that is saved while the line of the listener is cut counts as soon as the platform listens again, and not ten seconds later', async () => {
    await a.save({ mode: 'off' })
    // the database, but what it tells arrives nowhere, and the test says when the line is there again
    let isBack = () => {}
    const db = new Proxy(a.w.t.db, {
      get(target, key) {
        if (key === 'listen') return async (_channel: string, _heard: unknown, { onListen }: { onListen?(): void } = {}) => { isBack = onListen ?? isBack; return { unlisten: async () => {} } }
        const value = Reflect.get(target, key) as unknown
        return typeof value === 'function' ? (value as (...of: unknown[]) => unknown).bind(target) : value
      },
    })
    const lists = new AddressLists({ db, now: () => a.w.clock.now, logger: a.w.deps.logger, isOn: (orgId) => orgId === a.ctx.orgA.id })
    const { editor } = people()
    const fromHome = comesFrom({ kind: 'user', userId: editor.userId, sessionId: editor.sessionId, identityProviderId: null } as const, { address: readAddress(HOME)!, userAgent: null, written: new Set() } as never)
    await lists.start()
    try {
      expect(lists.outside(fromHome, a.ctx.orgA.id)).toBe(false)
      await a.save()
      expect(lists.outside(fromHome, a.ctx.orgA.id)).toBe(false)
      isBack()
      for (const until = Date.now() + 3_000; !lists.outside(fromHome, a.ctx.orgA.id) && Date.now() < until; ) await Bun.sleep(10)
      expect(lists.outside(fromHome, a.ctx.orgA.id)).toBe(true)
    } finally {
      await lists.stop()
    }
  })

  test('a copy that starts while the switches cannot be read keeps everybody out who is kept out, and nobody else', async () => {
    const { owner, viewer } = a.ctx.members.A
    expect((await a.save()).status).toBe(200)
    let isAway = true
    const flags = new FlagService({ env: 'test', refreshMs: 1, logger: a.w.deps.logger, source: { load: async () => (isAway ? Promise.reject(new Error('the database is away')) : new Map()) } })
    await flags.start()
    const late = await a.copy({ deps: { flags } })
    const org = (ip: string, who: Person, id = a.ctx.orgA.id) => late.call(who, 'GET', `/api/v1/orgs/${id}`, undefined, { 'x-test-ip': ip }).then(({ status }) => status)
    expect([await org(HOME, viewer), await org(OFFICE, viewer), await org(HOME, a.ctx.members.B.owner, a.ctx.orgB.id)]).toEqual([403, 200, 200])
    expect([late.deps.addressLists.outside(comesFrom({ kind: 'user', userId: owner.userId, sessionId: owner.sessionId, identityProviderId: null }, undefined), a.ctx.orgA.id)]).toEqual([true])
    // the switches say now that there is no such part
    isAway = false
    await flags.refresh()
    expect(await org(HOME, viewer)).toBe(200)
    flags.stop()
  })

  test('a copy that has never read the lists lets nobody in who might be refused, and does once it has', async () => {
    let isAway = true
    const db = new Proxy(a.w.t.db, {
      get(target, key) {
        const value = Reflect.get(target, key) as unknown
        if (key === 'system') return (...given: unknown[]) => (isAway ? Promise.reject(new Error('the database is away')) : (value as (...of: unknown[]) => unknown).apply(target, given))
        return typeof value === 'function' ? (value as (...of: unknown[]) => unknown).bind(target) : value
      },
    })
    const lists = new AddressLists({ db, now: () => a.w.clock.now, logger: a.w.deps.logger, isOn: (orgId) => orgId === a.ctx.orgA.id })
    const { viewer } = people()
    const me = comesFrom({ kind: 'user', userId: viewer.userId, sessionId: viewer.sessionId, identityProviderId: null } as const, { address: readAddress(OFFICE)!, userAgent: null, written: new Set() } as never)
    await lists.start()
    try {
      expect([lists.outside(me, a.ctx.orgA.id), lists.outside(me, a.ctx.orgB.id), lists.holdsPeople(a.ctx.orgA.id), lists.mostLinkSeconds(a.ctx.orgA.id)]).toEqual([true, false, true, 60])
      expect(() => lists.outsideOf(me)).toThrow(expect.objectContaining({ code: 'unavailable' }))
      expect(() => lists.require(me, a.ctx.orgA.id)).toThrow(expect.objectContaining({ code: 'unavailable' }))
      isAway = false
      await lists.reread()
      expect([lists.outside(me, a.ctx.orgA.id), lists.outsideOf(me)]).toEqual([false, []])
    } finally {
      await lists.stop()
    }
  })

  test('a person who leaves, and one whose account is new, are what they were: the list opens nothing', async () => {
    const { w, ctx } = a
    await a.save()
    const guest = await w.signIn(uniqueEmail('stranger', 'elsewhere.test'))
    for (const ip of [OFFICE, HOME]) expect((await a.from(ip, guest, 'GET', orgPath())).status).toBe(404)
    await w.t.admin`insert into memberships (org_id, user_id, role) values (${ctx.orgA.id}, ${guest.userId}, 'editor')`
    expect([(await a.from(OFFICE, guest, 'GET', orgPath())).status, (await a.from(HOME, guest, 'GET', orgPath())).status]).toEqual([200, 403])
    await w.t.admin`delete from memberships where org_id = ${ctx.orgA.id} and user_id = ${guest.userId}`
    for (const ip of [OFFICE, HOME]) expect((await a.from(ip, guest, 'GET', orgPath())).status).toBe(404)
  })
})

describe('the way back of an owner', () => {
  const send = (who = people().owner, ip = HOME, orgId = a.ctx.orgA.id) => a.from(ip, who, 'POST', '/api/v1/me/ways-back', { orgId })
  const use = (token: string, who = people().owner, ip = HOME) => a.from(ip, who, 'POST', '/api/v1/me/ways-back/use', { token })
  const linkOf = (i = -1) => /\/way-back#token=([A-Za-z0-9_-]{43})/.exec(a.mail.at(i)!.text)![1]!

  test('an installation that sends no email says so instead of promising one, and keeps nothing (CTL-10)', async () => {
    await a.save()
    setClosed(['mail'])
    try {
      expect(said(await send())).toEqual([409, 'conflict', 'no_email'])
    } finally {
      setClosed([])
    }
    expect(a.mail).toEqual([])
    expect(await a.w.t.admin`select id from org_address_ways_back where org_id = ${a.ctx.orgA.id}`).toHaveLength(0)
  })

  test('by email, once, for the browser that used it, for an hour, and in the audit log', async () => {
    await a.save()
    const { owner } = people()
    const again = await a.w.signIn(owner.email)
    const sent = await send()
    expect([sent.status, sent.body]).toEqual([200, { sentTo: owner.email.replace(/^(.)[^@]*/, '$1•••'), expiresAt: new Date(a.w.clock.now + 15 * 60_000).toISOString() }])
    expect(a.mail.map((one) => [one.to, one.headers?.['X-Nexgile-Notification']])).toEqual([[owner.email, 'address_list.way_back']])
    expect(a.mail[0]!.subject).toBe(`Your way back into ${a.ctx.orgA.name}`)
    expect(a.mail[0]!.html).toContain(`/way-back#token=${linkOf()}`)
    // the link alone opens nothing
    expect((await a.from(HOME, owner, 'GET', orgPath())).status).toBe(403)
    const used = await use(linkOf())
    expect([used.status, used.body]).toEqual([200, { org: { id: a.ctx.orgA.id, slug: a.ctx.orgA.slug, name: a.ctx.orgA.name }, until: new Date(a.w.clock.now + 3_600_000).toISOString() }])
    expect((await a.from(HOME, owner, 'GET', orgPath())).status).toBe(200)
    expect((await a.from('192.0.2.200', owner, 'GET', orgPath())).status).toBe(200)
    // another browser of theirs, and a second time
    expect((await a.from(HOME, again, 'GET', orgPath())).status).toBe(403)
    expect(said(await use(linkOf()))).toEqual([409, 'conflict', 'way_back_over'])
    expect(said(await use(linkOf(), again))).toEqual([409, 'conflict', 'way_back_over'])
    // the list is repaired from here, and not so that it would lock them out again
    const { version } = (await a.from(HOME, owner, 'GET', listOf(a.ctx.orgA.id))).body
    expect(said(await a.from(HOME, owner, 'PUT', listOf(a.ctx.orgA.id), { version, mode: 'on', entries: [OFFICE_RANGE], anywhere: [], ask: '' }))[2]).toBe('locks_you_out')
    expect([(await audits('address_list.way_back_sent')).length, (await audits('address_list.way_back_used')).at(-1)]).toEqual([1, { actor_id: owner.userId, target_type: 'address_way_back', details: { until: used.body.until } }])
    a.w.clock.now += 3_600_001
    expect((await a.from(HOME, owner, 'GET', orgPath())).status).toBe(403)
    a.w.clock.now -= 3_600_001
    // nothing in the database opens it: only the hash of the link is there
    expect(JSON.stringify(await a.w.t.admin`select * from org_address_ways_back`)).not.toContain(linkOf())
  })

  test('who is no Owner any more is let in no longer, in the middle of the hour: not by a route, and not by a line or the address of an app', async () => {
    await a.save()
    const { owner, admin } = people()
    await send()
    expect((await use(linkOf())).status).toBe(200)
    const role = (who: Person, to: string) => a.w.t.admin`update memberships set role = ${to} where org_id = ${a.ctx.orgA.id} and user_id = ${who.userId}`
    const fromHome = comesFrom({ kind: 'user', userId: owner.userId, sessionId: owner.sessionId, identityProviderId: null } as const, { address: readAddress(HOME)!, userAgent: null, written: new Set() } as never)
    const isOut = async () => {
      await a.app.deps.addressLists.reread()
      return [(await a.from(HOME, owner, 'GET', orgPath())).status, a.app.deps.addressLists.outside(fromHome, a.ctx.orgA.id)]
    }
    expect(await isOut()).toEqual([200, false])
    await role(admin, 'owner')
    await role(owner, 'editor')
    expect(await isOut()).toEqual([403, true])
    await role(owner, 'owner')
    await role(admin, 'admin')
    expect(await isOut()).toEqual([200, false])
  })

  test('who signs in again meanwhile stays let in', async () => {
    await a.save()
    const { owner } = people()
    await send()
    const first = await a.w.signIn(owner.email)
    expect((await use(linkOf(), first)).status).toBe(200)
    // as the browser does it: the new sign-in replaces the session of the cookie
    const { signIn } = await import('../../../../test/helpers/sign-in.ts')
    const second = await signIn('http://localhost:8080', owner.email, { fetch: a.w.fetch, prompt: 'login', cookies: { nexgile_session: first.token } })
    expect(second.sessionId).not.toBe(first.sessionId)
    expect((await a.from(HOME, first, 'GET', orgPath())).status).toBe(401)
    expect((await a.from(HOME, second, 'GET', orgPath())).status).toBe(200)
  })

  test('nobody else has one: no admin, no stranger, nobody who is let in, and not with the link of somebody else', async () => {
    await a.save()
    expect(said(await send(people().admin))).toEqual([403, 'forbidden', undefined])
    expect(said(await send(a.ctx.members.B.owner))).toEqual([404, 'not_found', undefined])
    expect(said(await send(people().owner, HOME, Bun.randomUUIDv7()))).toEqual([404, 'not_found', undefined])
    expect(said(await send(people().owner, OFFICE))).toEqual([409, 'conflict', 'not_refused'])
    expect(a.mail).toEqual([])
    expect((await send()).status).toBe(200)
    for (const who of [people().admin, a.ctx.members.B.owner]) expect(said(await use(linkOf(), who))).toEqual([404, 'not_found', undefined])
    expect((await a.app.call(null, 'POST', '/api/v1/me/ways-back/use', { token: linkOf() })).status).toBe(401)
    for (const body of [undefined, {}, { token: 'x' }, { token: linkOf(), more: 1 }]) expect([400, 422]).toContain((await a.from(HOME, people().owner, 'POST', '/api/v1/me/ways-back/use', body)).status)
    // no owner any more: the link is good for nothing
    await a.w.t.admin`update memberships set role = 'admin' where org_id = ${a.ctx.orgA.id} and user_id = ${people().owner.userId}`
    expect((await use(linkOf())).status).toBe(404)
    await a.w.t.admin`update memberships set role = 'owner' where org_id = ${a.ctx.orgA.id} and user_id = ${people().owner.userId}`
    a.w.clock.now += 15 * 60_000
    expect(said(await use(linkOf()))).toEqual([409, 'conflict', 'way_back_over'])
    a.w.clock.now -= 15 * 60_000
  })

  test('pressed twice at once it is one email and one way in; a new link ends the one before', async () => {
    await a.save()
    const both = await Promise.all([send(), send()])
    expect(both.map((one) => one.status)).toEqual([200, 200])
    expect(a.mail.length).toBe(1)
    const first = linkOf()
    a.w.clock.now += 61_000
    await send()
    expect(a.mail.length).toBe(2)
    expect(said(await use(first))).toEqual([404, 'not_found', undefined])
    const used = await Promise.all([use(linkOf()), use(linkOf())])
    expect(used.map((one) => one.status).sort()).toEqual([200, 409])
    a.w.clock.now -= 61_000
  })

  test('an email that does not go out leaves nothing behind, and the next try is a new one', async () => {
    // more than twice the quarter of an hour of the limit: what the tests before sent counts in part for the one that follows
    a.w.clock.now += 31 * 60_000
    await a.w.signIn(people().owner.email)
    await a.save({ entries: [{ ...OFFICE_RANGE }] }, await a.w.signIn(people().owner.email))
    a.provider.fails = new Error('smtp down')
    expect(said(await send())[1]).toBe('unavailable')
    expect(((await a.w.t.admin`select 1 from org_address_ways_back`) as unknown[]).length).toBe(0)
    a.provider.fails = null
    expect((await send()).status).toBe(200)
    expect(a.mail.length).toBe(1)
    a.w.clock.now -= 31 * 60_000
  })
})
