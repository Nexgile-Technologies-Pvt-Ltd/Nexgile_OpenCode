/** SHW-9 (#2347): who shares a sign-in of the browser, which workspace gets it, how it is made new, and how it ends. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { runUserDisabledHooks } from '../../identity/hooks.ts'
import { runMemberLeavingHooks } from '../../orgs/hooks.ts'
import { BROWSER_SIGN_IN_ROUTES, BROWSER_SIGN_INS_LIMITS } from '@nexgile/platform-client'
import { A, account, app, asks, audits, B, beat, buyer, call, clear, closeWorld, cookieIn, copyOfService, DAY, end, ended, flip, FLAG, list, log, lookAt, MINUTE, offer, offerBody, ok, opens, openWorld, P, PLACE, renewed, share, sharedFrom, space, stateOf, told, toldAll, tryEnd, tryRenew, tryShare, w } from './world.ts'

beforeAll(() => openWorld('browsersignins'))
afterAll(closeWorld)
beforeEach(clear)

/** Every value that is a secret in these tests. */
const SECRETS = ['a-secret-pass-word', 'a-secret-cookie', 'JBSWY3DPEHPK3PXP']

describe('a sign-in for the whole organisation', () => {
  test('is an offer first; when the person shares it, each workspace that opens the environment gets it, and nobody any more when it ends', async () => {
    const [shop, second, third] = [await space(), await space(), await space()]
    const made = await offer(shop, { state: stateOf('a-secret-cookie'), sites: ['staging.shop.test', 'login.shop.test'], accounts: [buyer(), buyer({ name: 'admin-test' })], account: 'admin-test' })
    // it holds for nobody before they say so
    expect(await opens(second)).toEqual({ is: 'none' })
    expect(await lookAt(made.id)).toMatchObject({
      environment: 'staging',
      address: 'https://staging.shop.test',
      kind: 'staging',
      sites: ['staging.shop.test', 'login.shop.test'],
      workspace: { id: shop.id, name: shop.name },
      accounts: [{ name: 'buyer', usual: false }, { name: 'admin-test', usual: true }],
      replaces: null,
      until: new Date(w.clock.now + 15 * MINUTE).toISOString(),
    })
    const before = await beat(second)
    const one = await share({ offerId: made.id, days: 7 })
    expect(one).toMatchObject({ environment: 'staging', address: 'https://staging.shop.test', state: 'works', account: null, by: { id: P.admin.userId }, endsAt: new Date(w.clock.now + 7 * DAY).toISOString(), used: { last: null, week: 0, workspaces: 0 }, version: 1 })
    expect(await beat(second)).not.toBe(before)

    expect([cookieIn(await opens(second)), cookieIn(await opens(third)), cookieIn(await opens(shop))]).toEqual(['a-secret-cookie', 'a-secret-cookie', 'a-secret-cookie'])
    w.clock.now += 5 * MINUTE
    expect(await opens(second)).toMatchObject({ is: 'there', id: one.id, version: 1, endsAt: one.endsAt, account: null })
    const there = await list()
    expect(there).toMatchObject({ total: 1, nextCursor: null, production: [], items: [{ id: one.id, used: { last: { at: new Date(w.clock.now).toISOString(), workspace: { id: second.id, name: second.name } }, week: 4, workspaces: 3 } }] })
    const uses = ok(await call('GET', `/browser-sign-ins/${one.id}/uses`))
    expect(uses.items.map((u: any) => [u.workspace.name, u.week, u.times])).toEqual([[second.name, 2, 2], ...[shop, third].sort((a, b) => (a.id < b.id ? 1 : -1)).map((s) => [s.name, 1, 1])])

    expect(await ended(second, one.id)).toEqual([])
    const version = await beat(third)
    expect(await end(one.id, P.owner)).toMatchObject({ state: 'ended', ended: { why: 'person', by: { id: P.owner.userId } } })
    expect(await beat(third)).not.toBe(version)
    expect([await ended(second, one.id), await ended(third, one.id, crypto.randomUUID())]).toEqual([[one.id], expect.arrayContaining([one.id])])
    expect(await opens(second)).toEqual({ is: 'none' })
    // it stays in the list, so that people see why
    expect((await list()).items.map((i) => [i.id, i.state])).toEqual([[one.id, 'ended']])

    expect((await audits(one.id)).map((a) => [a.action, a.by])).toEqual([['browser_sign_in.shared', P.admin.userId], ['browser_sign_in.ended', P.owner.userId]])
    // its cookies are gone, not only hidden
    const [row] = await w.t.admin<any[]>`select state_encrypted, account_encrypted from browser_sign_ins where id = ${one.id}`
    expect(row).toEqual({ state_encrypted: null, account_encrypted: null })
  })

  test('no answer for a person, no line of the log, no audit row and no column has a cookie, a password or the key of the codes', async () => {
    const at = await space()
    const made = await offer(at, { state: stateOf('a-secret-cookie'), accounts: [buyer({ authenticator: 'JBSWY3DPEHPK3PXP' })], account: 'buyer' })
    const said = [JSON.stringify(await lookAt(made.id))]
    const one = await share({ offerId: made.id, account: 'buyer' })
    said.push(JSON.stringify(one), JSON.stringify(await list()), JSON.stringify(await audits(one.id)))
    expect(await account(at, 'buyer')).toEqual({ ...buyer({ authenticator: 'JBSWY3DPEHPK3PXP' }), sites: ['staging.shop.test'] })
    said.push(JSON.stringify(ok(await tryRenew(one.id, 1))), JSON.stringify(await end(one.id)), JSON.stringify(log.lines))
    await sharedFrom(at, { withAccount: true, state: 'a-secret-cookie' })
    for (const table of ['browser_sign_ins', 'browser_sign_in_offers', 'browser_sign_in_uses', 'audit_events', 'jobs']) {
      said.push(...(await w.t.admin.unsafe(`select t::text as t from ${table} t`)).map((r: any) => r.t))
    }
    for (const secret of SECRETS) expect([secret, said.filter((text) => text.includes(secret) || text.includes(Buffer.from(secret).toString('hex')))]).toEqual([secret, []])
  })
})

describe('which environment', () => {
  test('40 made-up ones that are not the same get nothing; the same address written in another way does', async () => {
    const at = await space()
    const one = await sharedFrom(at, { address: 'https://staging.shop.test/shop' })
    const others: Array<[string, string]> = [
      ...['https://staging.shop.test', 'https://staging.shop.test/', 'https://staging.shop.test/shop2', 'https://staging.shop.test/shop/admin', 'https://staging.shop.test/Shop', 'https://staging.shop.test/sho', 'https://staging.shop.test//shop', 'https://staging.shop.test/shop%2F', 'https://staging.shop.test/shop;a=1',
        'http://staging.shop.test/shop', 'https://staging.shop.test:8443/shop', 'https://staging.shop.test:80/shop', 'http://staging.shop.test:443/shop',
        'https://staging.shop.test.evil.test/shop', 'https://staging.shop.tests/shop', 'https://astaging.shop.test/shop', 'https://staging-shop.test/shop', 'https://shop.test/shop', 'https://a.staging.shop.test/shop', 'https://staging.shop.test./shop', 'https://www.staging.shop.test/shop', 'https://staging.shоp.test/shop',
        'https://evil.test/shop?to=https://staging.shop.test/shop', 'https://evil.test/https://staging.shop.test/shop', 'https://evil.test/#https://staging.shop.test/shop', 'https://user:word@staging.shop.test/shop', 'https://staging.shop.test@evil.test/shop',
        'ftp://staging.shop.test/shop', 'file:///shop', 'javascript:alert(1)', 'staging.shop.test/shop', 'http://localhost:3000/shop', 'http://127.0.0.1/shop', 'http://[::1]/shop', 'https://staging.shop.localhost/shop',
      ].map((address): [string, string] => ['staging', address]),
      // the same address, and another name
      ...['staging2', 'Staging', 'stagin', 'test', 'staging-eu'].map((name): [string, string] => [name, 'https://staging.shop.test/shop']),
    ]
    expect(others.length).toBe(40)
    const got = []
    for (const [environment, address] of others) if ((await opens(at, { environment, address })).is !== 'none') got.push([environment, address])
    expect(got).toEqual([])
    // nor its test account
    for (const [environment, address] of others) if (await account(at, 'buyer', { environment, address })) got.push([environment, address])
    expect(got).toEqual([])
    for (const address of ['https://staging.shop.test/shop', 'https://staging.shop.test/shop/', 'HTTPS://Staging.Shop.Test:443/shop//', ' https://staging.shop.test/shop?a=1#b ']) expect([address, (await opens(at, { environment: 'staging', address })).is]).toEqual([address, 'there'])
    expect((await list()).items.map((i) => [i.id, i.used.week])).toEqual([[one.id, 4]])
  })

  test('two of one name, and two at one address, are two', async () => {
    const at = await space()
    await sharedFrom(at, { state: 'eu', address: 'https://eu.shop.test' })
    await sharedFrom(at, { state: 'us', address: 'https://us.shop.test' })
    await sharedFrom(at, { state: 'admin', environment: 'backoffice', address: 'https://us.shop.test' })
    expect(await Promise.all([['staging', 'https://eu.shop.test'], ['staging', 'https://us.shop.test'], ['backoffice', 'https://us.shop.test']].map(async ([environment, address]) => cookieIn(await opens(at, { environment: environment!, address: address! }))))).toEqual(['eu', 'us', 'admin'])
  })

  test('nothing is kept for what a project file marks as production, whatever another one calls it, and what was kept ends', async () => {
    const [at, other] = [await space(), await space()]
    const one = await sharedFrom(at)
    const production = [{ environment: 'live', address: 'https://staging.shop.test/' }, { environment: 'www', address: 'https://www.shop.test' }]
    // a browser of another workspace opens something else, and its project file marks this host as production
    expect(await opens(other, { environment: 'test', address: 'https://test.shop.test' }, { production })).toEqual({ is: 'none' })
    expect((await list()).items).toMatchObject([{ id: one.id, state: 'ended', ended: { why: 'production', by: null } }])
    expect(await ended(at, one.id)).toEqual([one.id])
    expect((await list()).production).toEqual([{ environment: 'live', address: 'https://staging.shop.test' }, { environment: 'www', address: 'https://www.shop.test' }])
    // neither the same address nor another path of its host, also when its own file calls it staging
    for (const address of ['https://staging.shop.test', 'https://staging.shop.test/shop']) {
      const refused = await asks(at, 'browser-sign-ins/offer', offerBody({ address }))
      expect([address, refused.status, refused.body.error.details]).toEqual([address, 409, { reason: 'not_for_all' }])
    }
    // an offer that was made before it was marked
    const made = await offer(at, { address: 'https://third.shop.test' })
    await opens(other, { environment: 'test', address: 'https://test.shop.test' }, { production: [...production, { environment: 'live2', address: 'https://third.shop.test' }] })
    const late = await tryShare({ offerId: made.id })
    expect([late.status, late.body.error.details.reason]).toEqual([409, 'production'])
    // somebody corrects that file: the mark goes when its own workspace opens the address, and not when another one does
    await opens(at, PLACE)
    expect((await list()).production).toHaveLength(3)
    await opens(other, PLACE, { production: [production[1]!] })
    expect((await list()).production.map((p) => p.environment)).toEqual(['live2', 'www'])
    expect((await asks(at, 'browser-sign-ins/offer', offerBody())).status).toBe(200)
  })

  test('an address on the machine itself is another program in each workspace', async () => {
    const at = await space()
    for (const address of ['http://localhost:3000', 'http://127.0.0.1:8080', 'http://app.localhost', 'http://[::1]:3000', 'http://0.0.0.0:3000']) expect([address, (await asks(at, 'browser-sign-ins/offer', offerBody({ address, kind: 'local' }))).status]).toEqual([address, 409])
  })
})

describe('who may', () => {
  test('Owners and Admins; Editors, Members and Viewers not, and nobody of another organisation hears that there is one', async () => {
    const at = await space()
    const [one, made] = [await sharedFrom(at), await offer(at, { address: 'https://second.shop.test' })]
    const statuses = async (who: Parameters<typeof tryEnd>[1], orgId = A) => [
      (await call('GET', '/browser-sign-ins', undefined, who, orgId)).status,
      (await call('GET', `/browser-sign-ins/${one.id}/uses`, undefined, who, orgId)).status,
      (await call('GET', `/browser-sign-ins/offers/${made.id}`, undefined, who, orgId)).status,
      (await tryShare({ offerId: made.id }, who, orgId)).status,
      (await tryRenew(one.id, 1, who, orgId)).status,
      (await tryEnd(one.id, who, orgId)).status,
    ]
    for (const who of [P.editor, P.viewer]) expect([who.userId, await statuses(who)]).toEqual([who.userId, Array(6).fill(403)])
    expect(await statuses(null)).toEqual(Array(6).fill(401))
    expect(await statuses(P.outsider)).toEqual(Array(6).fill(404))
    // the ids of the other organisation, in their own
    expect((await statuses(P.outsider, B)).slice(1)).toEqual(Array(5).fill(404))
    // an offer is for who pressed the button, also when somebody else may share too
    expect((await call('GET', `/browser-sign-ins/offers/${made.id}`, undefined, P.owner)).status).toBe(404)
    expect((await tryShare({ offerId: made.id }, P.owner)).status).toBe(404)
    expect((await list()).items).toMatchObject([{ id: one.id, state: 'works' }])
    expect((await list('', P.owner)).total).toBe(1)
  })

  test('a runner cannot offer one in the name of somebody who may not share, or who does not work there; and it alone shares nothing', async () => {
    const at = await space()
    const refused = async (person: string) => {
      const r = await asks(at, 'browser-sign-ins/offer', offerBody({ person }))
      return [r.status, r.body.error?.code]
    }
    for (const person of [P.editor.userId, P.viewer.userId, crypto.randomUUID()]) expect(await refused(person)).toEqual([403, 'forbidden'])
    // an Admin of the organisation who does not work in this workspace
    await w.t.admin`delete from workspace_access where workspace_id = ${at.id} and user_id = ${P.admin.userId}`
    expect(await refused(P.admin.userId)).toEqual([403, 'forbidden'])
    expect((await w.t.admin`select 1 from browser_sign_in_offers`).length).toBe(0)
  })

  test('somebody who is no Admin any more shares nothing more; a person who leaves takes their own sign-in along, and not one of a test account', async () => {
    const at = await space()
    const made = await offer(at)
    await w.t.admin`update memberships set role = 'editor' where org_id = ${A} and user_id = ${P.admin.userId}`
    try {
      expect((await tryShare({ offerId: made.id })).status).toBe(403)
    } finally {
      await w.t.admin`update memberships set role = 'admin' where org_id = ${A} and user_id = ${P.admin.userId}`
    }
    const own = await share({ offerId: made.id })
    const tests = await sharedFrom(at, { withAccount: true, address: 'https://second.shop.test' })
    // as they are removed from the organisation
    await w.t.db.withOrg(A, (tx) => runMemberLeavingHooks(tx, { orgId: A, userId: P.admin.userId }), { name: 'test.leaves' })
    expect((await list('', P.owner)).items.map((i) => [i.id, i.state, i.ended?.why ?? null]).sort()).toEqual([[own.id, 'ended', 'left'], [tests.id, 'works', null]].sort())
  })

  test('the own sign-in of a person who is disabled ends, and that of a test account goes on', async () => {
    const at = await space()
    const own = await sharedFrom(at)
    const tests = await sharedFrom(at, { withAccount: true, address: 'https://second.shop.test' })
    const after = await w.t.db.withUser(P.admin.userId, (tx) => runUserDisabledHooks(tx, { userId: P.admin.userId, at: new Date(w.clock.now) }), { name: 'test.disabled' })
    for (const then of after) await then()
    expect((await list('', P.owner)).items.map((i) => [i.id, i.state, i.ended?.why ?? null]).sort()).toEqual([[own.id, 'ended', 'left'], [tests.id, 'works', null]].sort())
  })

  test('a long address is whole at the sign-in, and short in the audit log', async () => {
    const at = await space()
    const address = `https://staging.shop.test/${'a-long-path/'.repeat(30)}end`
    const one = await sharedFrom(at, { address })
    expect(one.address).toBe(address)
    expect((await audits(one.id)).map((a) => (a.details as { address: string }).address)).toEqual([address.slice(0, 200)])
  })
})

describe('at the same moment', () => {
  test('two administrators share one: the second is told whose is there, and shares theirs only after that', async () => {
    const at = await space()
    const [adam, olivia] = [await offer(at, { state: stateOf('adam') }), await offer(at, { state: stateOf('olivia'), person: P.owner.userId })]
    const [first, second] = await Promise.all([tryShare({ offerId: adam.id }), tryShare({ offerId: olivia.id }, P.owner)])
    expect([first.status, second.status].sort()).toEqual([200, 409])
    const [won, lost, lostOffer, lostWho] = first.status === 200 ? [first, second, olivia, P.owner] : [second, first, adam, P.admin]
    expect(lost.body.error.details).toMatchObject({ reason: 'changed_meanwhile', signIn: { id: won.body.signIn.id, by: won.body.signIn.by } })
    // what was offered stays, so that nobody has to sign in again
    expect(await lookAt(lostOffer.id, lostWho)).toMatchObject({ replaces: { version: 1, by: won.body.signIn.by } })
    expect(await share({ offerId: lostOffer.id, replaces: 1 }, lostWho)).toMatchObject({ id: won.body.signIn.id, version: 2 })
    expect(cookieIn(await opens(at))).toBe(lostWho === P.owner ? 'olivia' : 'adam')
  })

  test('pressed twice, it is shared once', async () => {
    const at = await space()
    const made = await offer(at)
    const all = await Promise.all(Array.from({ length: 5 }, () => tryShare({ offerId: made.id })))
    expect(all.map((r) => r.status).sort()).toEqual([200, 404, 404, 404, 404])
    expect((await list()).total).toBe(1)
    const one = (await list()).items[0]!
    const ends = await Promise.all([tryEnd(one.id), tryEnd(one.id, P.owner), tryEnd(one.id)])
    expect(ends.map((r) => r.status)).toEqual([200, 200, 200])
    expect((await audits(one.id)).filter((a) => a.action === 'browser_sign_in.ended')).toHaveLength(1)
  })
})

describe('one that ended is made new', () => {
  /** Shared with a test account a day ago, so that it is no sign-in of the last minutes. */
  const older = async (at: Awaited<ReturnType<typeof space>>, over: Parameters<typeof sharedFrom>[1] = {}) => {
    const one = await sharedFrom(at, { withAccount: true, ...over })
    w.clock.now += DAY
    return one
  }
  const refusedOne = (one: { id: string; version: number }) => ({ refused: { id: one.id, version: one.version } })

  test('by the first workspace that finds out, once, also when ten ask two copies of the service in the same second; the others wait and get the new one', async () => {
    const spaces = [await space(), await space()]
    const one = await older(spaces[0]!)
    const copy = await copyOfService()
    const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => opens(spaces[i % 2]!, PLACE, refusedOne(one), i % 3 === 0 ? copy : app)))
    const turns = answers.filter((a) => a.is === 'turn')
    expect(answers.map((a) => a.is).sort()).toEqual([...Array(9).fill('wait'), 'turn'].sort())
    const turn = turns[0] as Extract<(typeof answers)[number], { is: 'turn' }>
    expect(turn.account).toEqual({ ...buyer(), sites: ['staging.shop.test'] })
    expect(await list()).toMatchObject({ items: [{ state: 'renews' }] })
    const winner = spaces.find((_, i) => answers.some((a, k) => a.is === 'turn' && k % 2 === i))!
    const kept = await renewed(winner, turn.id, turn.turn, 'two')
    expect(kept.endsAt).toBe(new Date(w.clock.now + 7 * DAY).toISOString())
    expect(await Promise.all(spaces.map(async (s) => cookieIn(await opens(s))))).toEqual(['two', 'two'])
    expect(await list()).toMatchObject({ items: [{ state: 'works', renewedAt: new Date(w.clock.now).toISOString(), problem: null, version: kept.version }] })
    expect((await audits(one.id)).map((a) => [a.action, a.by])).toEqual([['browser_sign_in.shared', P.admin.userId], ['browser_sign_in.renewed', null]])
  })

  test('also when its days are over; without a test account it ends then', async () => {
    const at = await space()
    await sharedFrom(at, { withAccount: true, days: 1 })
    const without = await sharedFrom(at, { days: 1, address: 'https://second.shop.test' })
    w.clock.now += DAY
    expect((await opens(at)).is).toBe('turn')
    expect(await opens(at, { environment: 'staging', address: 'https://second.shop.test' })).toEqual({ is: 'over', id: without.id, version: 1, why: 'ended', account: null })
    expect((await list('?q=second')).items).toMatchObject([{ state: 'ended', ended: { why: 'time' } }])
    // that was known from the start
    expect(await told()).toEqual([])
  })

  test('without a test account one that the environment refuses ends, and says so', async () => {
    const at = await space()
    const one = await sharedFrom(at)
    w.clock.now += DAY
    expect(await opens(at, PLACE, refusedOne(one))).toMatchObject({ is: 'over', why: 'ended' })
    expect((await list()).items).toMatchObject([{ state: 'ended', ended: { why: 'site', by: null } }])
    // it was to hold for a week: whoever can share one again hears of it, once
    expect(await told()).toMatchObject(toldAll('refused'))
    await opens(at, PLACE, refusedOne(one))
    expect(await told()).toHaveLength(2)
  })

  test('30 workspaces that are killed in the middle of it: the next one takes over after a minute and a half, and nothing is done twice or lost', async () => {
    const spaces = [await space(), await space()]
    let one: { id: string; version: number } = await older(spaces[0]!)
    let turnsGiven = 0
    for (let i = 0; i < 30; i++) {
      const [killed, next] = [spaces[i % 2]!, spaces[(i + 1) % 2]!]
      const first = await opens(killed, PLACE, refusedOne(one))
      if (first.is !== 'turn') throw new Error(`${i}: ${first.is}`)
      turnsGiven++
      // killed at a random place of its turn
      w.clock.now += Math.floor(Math.random() * 89_000)
      expect((await opens(next)).is).toBe('wait')
      w.clock.now += 90_000
      const second = await opens(next)
      if (second.is !== 'turn') throw new Error(`${i}: ${second.is}`)
      turnsGiven++
      const kept = await renewed(next, second.id, second.turn, `new ${i}`)
      // the one that was cut off comes back, or sends its answer twice: too late
      expect(await renewed(killed, first.id, first.turn, 'late')).toEqual({ version: null, endsAt: null })
      expect(await renewed(next, second.id, second.turn, 'twice')).toEqual({ version: null, endsAt: null })
      expect(cookieIn(await opens(killed))).toBe(`new ${i}`)
      w.clock.now += 11 * MINUTE
      one = { id: second.id, version: kept.version! }
    }
    expect(turnsGiven).toBe(60)
    expect((await audits(one.id)).filter((a) => a.action === 'browser_sign_in.renewed')).toHaveLength(30)
  })

  test('a workspace whose turn was over and that has a new one: the answer of the first turn changes nothing', async () => {
    const at = await space()
    const first = await opens(at, PLACE, refusedOne(await older(at)))
    w.clock.now += 91_000
    const second = await opens(at)
    if (first.is !== 'turn' || second.is !== 'turn') throw new Error('no turn')
    expect(await renewed(at, first.id, first.turn, 'late')).toEqual({ version: null, endsAt: null })
    expect((await renewed(at, second.id, second.turn, 'new')).version).toBe(second.version + 1)
    expect(cookieIn(await opens(at))).toBe('new')
  })

  test('that the test account does not get in is tried three times, a quarter of an hour apart; then the administrators hear of it, and Renew begins again', async () => {
    const at = await space()
    let one: { id: string; version: number } = await older(at)
    const whys = ['not_let_in', 'asks_more', 'no_form'] as const
    for (const [i, failed] of whys.entries()) {
      const turn = await opens(at, PLACE, i === 0 ? refusedOne(one) : {})
      if (turn.is !== 'turn') throw new Error(turn.is)
      const kept = await renewed(at, turn.id, turn.turn, { failed })
      expect(kept.endsAt).toBeNull()
      expect((await list()).items).toMatchObject([{ state: 'renews', problem: { why: failed, stopped: i === 2 } }])
      expect(await opens(at)).toMatchObject({ is: 'over', why: 'failed', account: null })
      expect(await told()).toMatchObject(i === 2 ? toldAll(failed) : [])
      w.clock.now += 14 * MINUTE
      expect((await opens(at)).is).toBe('over')
      w.clock.now += 2 * MINUTE
      one = { id: one.id, version: kept.version! }
    }
    w.clock.now += 5 * DAY
    expect(await opens(at)).toMatchObject({ is: 'over', why: 'failed' })
    const shown = (await list()).items[0]!
    expect((await tryRenew(one.id, shown.version - 1)).body.error.details).toMatchObject({ reason: 'changed_meanwhile', signIn: { version: shown.version } })
    expect(ok(await tryRenew(one.id, shown.version)).signIn).toMatchObject({ state: 'renews', problem: null })
    expect((await opens(at)).is).toBe('turn')
    expect((await audits(one.id)).at(-1)).toMatchObject({ action: 'browser_sign_in.renew_asked', by: P.admin.userId })
  })

  test('an old program that cannot sign in by itself takes no turn from the others', async () => {
    const at = await space()
    const one = await older(at)
    expect(await opens(at, PLACE, { ...refusedOne(one), renews: false })).toMatchObject({ is: 'over', why: 'failed', account: null })
    expect((await opens(at)).is).toBe('turn')
  })

  test('an environment that takes it only from where it was made: that workspace signs in for itself, and the others keep theirs', async () => {
    const [at, elsewhere] = [await space(), await space()]
    const one = await sharedFrom(at, { withAccount: true })
    const got = await opens(elsewhere)
    expect(got.is).toBe('there')
    expect(await opens(elsewhere, PLACE, refusedOne(one))).toEqual({ is: 'over', id: one.id, version: 1, why: 'alone', account: { ...buyer(), sites: ['staging.shop.test'] } })
    expect(cookieIn(await opens(at))).toBe('one')
    // the same a day later: it is known by now
    w.clock.now += DAY
    expect(await opens(elsewhere, PLACE, refusedOne(one))).toMatchObject({ is: 'over', why: 'alone' })
    expect((await list()).items).toMatchObject([{ state: 'works', version: 1 }])
    // one that was kept anew by a person begins afresh
    ok(await tryRenew(one.id, 1))
    expect((await opens(elsewhere)).is).toBe('turn')
  })

  test('Renew of one without a test account is refused in words, and so is one that ended', async () => {
    const at = await space()
    const one = await sharedFrom(at)
    expect((await tryRenew(one.id, one.version)).body.error).toMatchObject({ code: 'conflict', details: { reason: 'no_account' } })
    const other = await sharedFrom(at, { withAccount: true, address: 'https://second.shop.test' })
    const over = await end(other.id)
    expect((await tryRenew(other.id, over.version)).status).toBe(409)
  })

  test('the shared test account is given by its name, for that environment alone, and not after the end', async () => {
    const at = await space()
    const one = await sharedFrom(at, { withAccount: true })
    expect(await account(at, 'buyer')).toEqual({ ...buyer(), sites: ['staging.shop.test'] })
    expect([await account(at, 'admin-test'), await account(at, 'Buyer'), await account(at, 'buyer', { environment: 'test', address: PLACE.address }), await account(at, 'buyer', { environment: 'staging', address: 'https://other.test' })]).toEqual([null, null, null, null])
    await end(one.id)
    expect(await account(at, 'buyer')).toBeNull()
  })
})

describe('the list', () => {
  test('a thousand: in pages, found by a part of the address, the environment or the account, and no more than that', async () => {
    const at = await space()
    await sharedFrom(at, { address: 'https://aaa.shop.test' })
    const sealed = new Uint8Array([1])
    await w.t.admin`
      insert into browser_sign_ins (org_id, id, environment, address, kind, sites, state_encrypted, account, account_encrypted, days, saved_by, saved_at, expires_at, changed_at)
      select ${A}, gen_random_uuid(), 'staging', 'https://shop-' || lpad(i::text, 4, '0') || '.test', 'staging', '{}', ${sealed}, case when i % 100 = 0 then 'admin_%' || i end, case when i % 100 = 0 then ${sealed}::bytea end, 7, ${P.owner.userId}, now(), ${new Date(w.clock.now + DAY)}, now()
      from generate_series(1, 999) i`
    await w.t.admin`
      insert into browser_sign_in_uses (org_id, id, sign_in_id, workspace_id, used_at) select ${A}, gen_random_uuid(), s.id, ${at.id}, ${new Date(w.clock.now - MINUTE)} from browser_sign_ins s, generate_series(1, 20) where s.org_id = ${A}`
    const [seen, began] = [new Set<string>(), performance.now()]
    let pages = 0
    for (let cursor: string | null = ''; cursor !== null; pages++) {
      const page = await list(`?limit=100${cursor && `&cursor=${encodeURIComponent(cursor)}`}`)
      expect(page.total).toBe(1000)
      for (const one of page.items) seen.add(one.address)
      cursor = page.nextCursor
    }
    expect([pages, seen.size]).toEqual([10, 1000])
    expect((performance.now() - began) / pages).toBeLessThan(500)
    const found = async (q: string) => (await list(`?q=${encodeURIComponent(q)}`)).total
    expect(await Promise.all([found('SHOP-01'), found('admin_%3'), found('_'), found('%'), found('aaa.shop'), found('stag'), found('nothing like it')])).toEqual([100, 1, 9, 9, 1, 1000, 0])
    // the last one that the organisation may have was taken
    const made = await offer(at, { address: 'https://one-more.test' })
    expect((await tryShare({ offerId: made.id })).body.error.details).toEqual({ reason: 'too_many', max: BROWSER_SIGN_INS_LIMITS.perOrganisation })
    // and one that is there already is made new
    const again = await offer(at, { address: 'https://aaa.shop.test' })
    expect((await share({ offerId: again.id, replaces: 1 })).version).toBe(2)
  }, 60_000)

  test('the name of a workspace in any writing is shown as it was typed', async () => {
    const at = await space()
    const name = `Größe 🛒 <b>מבחן</b> ${'x'.repeat(40)}`
    await w.t.admin`update workspaces set name = ${name} where id = ${at.id}`
    const made = await offer(at)
    expect((await lookAt(made.id)).workspace).toEqual({ id: at.id, name })
    const one = await share({ offerId: made.id })
    await opens(at)
    expect((await list()).items.find((it) => it.id === one.id)!.used.last!.workspace).toEqual({ id: at.id, name })
    expect(ok(await call('GET', `/browser-sign-ins/${one.id}/uses`)).items[0].workspace).toEqual({ id: at.id, name })
  })
})

describe('what is refused', () => {
  test('each route names the field of a wrong body, and changes nothing', async () => {
    const at = await space()
    const [one, made] = [await sharedFrom(at, { withAccount: true }), await offer(at, { address: 'https://second.shop.test' })]
    const good = { offerId: made.id, days: 7, account: null, replaces: null }
    const wrong: Array<[string, string, unknown]> = [
      ...([{}, { ...good, days: 8 }, { ...good, days: '7' }, { ...good, offerId: 'x' }, { ...good, account: '' }, { ...good, account: 'x'.repeat(101) }, { ...good, replaces: 0 }, { ...good, more: 1 }, (({ days: _, ...rest }) => rest)(good), []] as unknown[]).map((body): [string, string, unknown] => ['POST', '/browser-sign-ins', body]),
      ...([{}, { version: 0 }, { version: 'one' }, { version: 1, more: 1 }] as unknown[]).map((body): [string, string, unknown] => ['POST', `/browser-sign-ins/${one.id}/renew`, body]),
      ['GET', '/browser-sign-ins?limit=0', undefined],
      ['GET', '/browser-sign-ins?limit=101', undefined],
      ['GET', '/browser-sign-ins?cursor=nothing', undefined],
      ['GET', `/browser-sign-ins?cursor=${Buffer.from('["2","a","b"]').toString('base64url')}`, undefined],
      ['GET', `/browser-sign-ins?q=${'x'.repeat(201)}`, undefined],
      ['GET', `/browser-sign-ins/${one.id}/uses?cursor=nothing`, undefined],
      ['GET', `/browser-sign-ins/not-an-id/uses`, undefined],
      ['GET', '/browser-sign-ins/offers/not-an-id', undefined],
      ['DELETE', '/browser-sign-ins/not-an-id', undefined],
    ]
    for (const [method, path, body] of wrong) {
      const r = await call(method, path, body)
      expect([method, path, body, r.status, r.body.error.code, r.body.error.details.length > 0 && r.body.error.details.every((d: any) => typeof d.path === 'string')]).toEqual([method, path, body, 400, 'validation_failed', true])
    }
    // an account that the workspace has no password for
    expect((await tryShare({ ...good, account: 'buyer' } as never)).body.error).toMatchObject({ code: 'validation_failed', details: [{ path: 'account' }] })
    for (const id of [crypto.randomUUID()]) expect([(await tryEnd(id)).status, (await tryRenew(id, 1)).status, (await call('GET', `/browser-sign-ins/${id}/uses`)).status, (await tryShare({ offerId: id })).status]).toEqual([404, 404, 404, 404])
    expect((await list()).items).toMatchObject([{ id: one.id, version: 1, state: 'works' }])
  })

  test('a runner with a wrong body, without its session, and with too much', async () => {
    const at = await space()
    for (const [route, body] of [
      ['offer', { ...offerBody(), kind: 'production' }],
      ['offer', offerBody({ state: 'x'.repeat(1024 * 1024 + 1) })],
      ['offer', offerBody({ sites: Array(21).fill('a.test') })],
      ['open', { environment: 'staging', address: PLACE.address, production: [], refused: null, renews: true }],
      ['open', { ...PLACE, kind: 'production', production: [], refused: null, renews: true }],
      ['renewed', { id: crypto.randomUUID(), turn: crypto.randomUUID(), result: { is: 'done' } }],
      ['held', { ids: ['x'] }],
      ['account', { ...PLACE, production: [] }],
    ] as const) expect([route, (await asks(at, `browser-sign-ins/${route}`, body)).status]).toEqual([route, 400])
    for (const route of ['offer', 'open', 'renewed', 'held', 'account']) expect([route, (await asks({ ...at, session: 'nobody' }, `browser-sign-ins/${route}`, {})).status]).toEqual([route, 401])
    // what one runner may tell is for its own organisation: an id of another one is answered like one that is gone
    expect(await renewed(at, crypto.randomUUID(), crypto.randomUUID(), 'x')).toEqual({ version: null, endsAt: null })
  })

  test('an offer is good for a quarter of an hour, and the last one of a person takes the place of the one before', async () => {
    const at = await space()
    const first = await offer(at)
    const second = await offer(at, { state: stateOf('two') })
    expect((await tryShare({ offerId: first.id })).status).toBe(404)
    w.clock.now += 15 * MINUTE
    const late = await tryShare({ offerId: second.id })
    expect([late.status, late.body.error.message]).toEqual([404, 'This is over. Press "For the whole organisation" in the browser of the workspace again.'])
  })
})

describe('the switch', () => {
  test('off: no page, no runner gets anything, the heartbeat says nothing; on again, it is as it was', async () => {
    const at = await space()
    const one = await sharedFrom(at, { withAccount: true })
    expect(typeof (await beat(at))).toBe('string')
    await flip(FLAG, false)
    expect(await beat(at)).toBeUndefined()
    expect((await call('GET', '/browser-sign-ins')).body.error).toMatchObject({ details: { flag: FLAG } })
    for (const [route, body] of [['open', { ...PLACE, production: [], refused: null, renews: true }], ['offer', offerBody()], ['account', { ...PLACE, production: [], account: 'buyer' }], ['held', { ids: [one.id] }]] as const) expect([route, (await asks(at, `browser-sign-ins/${route}`, body)).status]).toEqual([route, 404])
    await flip(FLAG, true)
    expect(cookieIn(await opens(at))).toBe('one')
  })
  test('every route of a person is for their own session only: no API token reaches one', () => {
    expect(Object.values(BROWSER_SIGN_IN_ROUTES).map((r) => [r.id, r.auth])).toEqual(Object.keys(BROWSER_SIGN_IN_ROUTES).map((id) => [id as never, 'session']))
  })
})

describe('the hourly job', () => {
  test('ends what is over, deletes what nobody needs any more, and does nothing the second time', async () => {
    const { registerBrowserSignInJobs, BROWSER_SIGN_INS_SWEEP_JOB } = await import('../jobs.ts')
    const { signIns } = await import('./world.ts')
    const handlers = new Map<string, any>()
    registerBrowserSignInJobs({ has: (k: string) => handlers.has(k), register: (k: string, def: any) => handlers.set(k, def) } as never, signIns)
    const lines: any[] = []
    const run = async () => {
      lines.length = 0
      await handlers.get(BROWSER_SIGN_INS_SWEEP_JOB).handler({}, { db: w.t.db, now: () => new Date(w.clock.now), log: { info: (_: string, fields: any) => lines.push(fields) } })
      return [lines[0].ended, lines[0].deleted]
    }
    const at = await space()
    const [short, long, tested] = [await sharedFrom(at, { days: 1 }), await sharedFrom(at, { days: 30, address: 'https://long.shop.test' }), await sharedFrom(at, { days: 1, withAccount: true, address: 'https://tested.shop.test' })]
    await opens(at)
    await offer(at, { address: 'https://never.shop.test' })
    expect(await run()).toEqual([0, 0])
    w.clock.now += DAY
    expect(await run()).toEqual([1, 1])
    expect(await run()).toEqual([0, 0])
    expect((await list()).items.map((i) => [i.id, i.state]).sort()).toEqual([[short.id, 'ended'], [long.id, 'works'], [tested.id, 'renews']].sort())
    w.clock.now += 30 * DAY + MINUTE
    expect(await run()).toEqual([1, 1])
    expect((await w.t.admin<{ id: string }[]>`select id from browser_sign_ins`).map((i) => i.id).sort()).toEqual([long.id, tested.id].sort())
  })
})
