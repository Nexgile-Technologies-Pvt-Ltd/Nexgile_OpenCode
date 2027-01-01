/** CTL-7 (#2387): many calls at once, two copies of the service, and what is killed or away in the middle. The desk's own record says who was there. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { PERSON_SOURCE_CALL_PATH, PERSON_SOURCE_CALL_TYPE } from '@nexgile/platform-client/internal'
import { DESK_PEOPLE, type DeskPerson } from '../../../../../../infra/dev/fake-oauth-mcp/tickets.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { DbUnavailableError } from '@nexgile/db'
import { besides } from '../../../relay/__tests__/relay-world.ts'
import { PersonSources } from '../service.ts'
import { A, API, app, ask, choose, clear, closeWorld, desk, isThere, MCP, noOf, openWorld, P, partsOf, shared, type Shared, signIn, sources, Talk, w } from './world.ts'

beforeAll(() => openWorld('person-sources-mixed'), 120_000)
afterAll(closeWorld)
beforeEach(clear)

const person = (who: Person) => ({ person: who.userId })
const THREE: ReadonlyArray<[() => Person, DeskPerson]> = [[() => P.owner, 'olivia'], [() => P.admin, 'mia'], [() => P.editor, 'eddie']]
/** The same order each time, so that a mistake comes again. */
function dice(seed: number): (max: number) => number {
  let x = seed
  return (max) => {
    x = (Math.imul(x, 1_103_515_245) + 12_345) & 0x7fffffff
    return (x >>> 8) % max
  }
}
async function atOnce(jobs: Array<() => Promise<void>>, many: number): Promise<void> {
  let next = 0
  await Promise.all(Array.from({ length: many }, async () => { while (next < jobs.length) await jobs[next++]!() }))
}
async function three(ws: Shared): Promise<{ mcp: string; api: string }> {
  const [mcp, api] = [await choose(ws, 'tickets'), await choose(ws, 'tickets-api')]
  for (const [who, as] of THREE) for (const id of [mcp, api]) expect((await signIn(who(), id, as)).result).toBe('ok')
  return { mcp, api }
}
const anotherCopy = async () => besides({ personSources: new PersonSources(partsOf()) })

describe('three people in one workspace', () => {
  test('1,000 mixed calls, 40 at once and over two copies of the service: each one goes out as the person whom it serves', async () => {
    const ws = await shared(MCP(), API())
    const { mcp, api } = await three(ws)
    const copies = [app, await anotherCopy()]
    const roll = dice(2387)
    // each person has two threads, and each thread its own session at each copy: as in a workspace
    const talks = THREE.map(([who]) => copies.flatMap((on) => [new Talk(ws.session, mcp, person(who()), on), new Talk(ws.session, mcp, person(who()), on)]))
    for (const talk of talks.flat()) await talk.use('who_am_i')
    desk.record.length = 0
    const wrong: string[] = []
    let done = 0
    const jobs = Array.from({ length: 1_000 }, (_, i) => async () => {
      const [t, kind] = [roll(3), roll(4)]
      const [who, as] = THREE[t]!
      const mark = `call-${i}-${as}`
      const { account, reads } = DESK_PEOPLE[as]
      // now and then an access is taken back before its time, of one after the other: it is renewed while others ask
      if (i % 100 === 50) desk.make({ forgetAccess: THREE[(i - 50) / 100 % 3]![1] })
      const said = kind < 2 ? await talks[t]![roll(4)]!.use(kind === 0 ? 'find_tickets' : 'write_ticket', kind === 0 ? { words: mark } : { text: mark }) : await (await ask(ws.session, { source: api, for: person(who()), ...(kind === 2 ? { path: `/tickets?words=${mark}` } : { method: 'POST', path: '/tickets', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: mark }) }) }, copies[roll(2)])).text()
      const isRight = kind % 2 === 0 ? reads.every((id) => said.includes(id)) && ['T-1', 'T-2', 'T-3', 'T-4'].filter((id) => said.includes(id)).length === reads.length : said.includes(account)
      if (!isRight) wrong.push(`${mark}: ${said.slice(0, 200)}`)
      done++
    })
    for (let from = 0; from < jobs.length; from += 200) {
      await atOnce(jobs.slice(from, from + 200), 40)
      // an hour later all of them are over. Not in the middle: whoever renews has a minute for it.
      w.clock.now += 3_600_000
      for (const [who] of THREE) await isThere(ws.id, who())
    }
    expect({ done, wrong }).toEqual({ done: 1_000, wrong: [] })
    // the desk saw the same: each call once, and by the person whose name it bears
    const marks = desk.record.map(({ person, input }) => [person, String((input as { words?: string; text?: string }).words ?? (input as { text?: string }).text)] as const)
    expect(marks.filter(([as, mark]) => !mark.endsWith(`-${as}`))).toEqual([])
    expect(new Set(marks.map(([, mark]) => mark)).size).toBe(1_000)
    expect(desk.written.length).toBe(new Set(desk.written.map((t) => t.text)).size)
    expect(desk.counts.renewals).toBeGreaterThan(20)
    expect(desk.counts.reused).toBe(0)
  }, 120_000)

  test('two copies renew at once: once, and nobody has to sign in again', async () => {
    const ws = await shared(MCP(), API())
    const { api } = await three(ws)
    const copies = [app, await anotherCopy()]
    for (let hour = 1; hour <= 5; hour++) {
      w.clock.now += 3_600_000
      await isThere(ws.id, P.admin)
      const all = await Promise.all(Array.from({ length: 40 }, (_, i) => ask(ws.session, { source: api, for: person(P.admin), path: '/me' }, copies[i % 2])))
      expect(all.map((r) => r.status)).toEqual(all.map(() => 200))
      expect(desk.counts.renewals).toBe(hour)
    }
    expect(desk.counts.reused).toBe(0)
  })
})

describe('killed or away', () => {
  test('30 times the runner is gone in the middle: what was written is written once, and the sign-in stays', async () => {
    const ws = await shared(MCP(), API())
    const { api } = await three(ws)
    const roll = dice(30)
    let cut = 0
    for (let i = 0; i < 30; i++) {
      // each time the access is over, so that it can hit the renewal too
      desk.make({ forgetAccess: 'mia', waitMs: roll(3) * 5 })
      const gone = new AbortController()
      setTimeout(() => gone.abort(), roll(25))
      const res = await Promise.resolve(app.request(PERSON_SOURCE_CALL_PATH, {
        listener: 'internal', method: 'POST', signal: gone.signal,
        headers: { authorization: `Bearer ${ws.session}`, 'content-type': PERSON_SOURCE_CALL_TYPE },
        body: `${JSON.stringify({ source: api, for: person(P.admin), method: 'POST', path: '/tickets', headers: { 'content-type': 'application/json' } })}\n${JSON.stringify({ text: `order-${i}` })}`,
      })).then((r) => r.text(), () => null)
      if (res === null || !res.includes('Written by mia')) cut++
      w.clock.now += 2_000
    }
    expect(cut).toBeGreaterThan(3)
    desk.make({ waitMs: 0 })
    await isThere(ws.id, P.admin)
    const after = await ask(ws.session, { source: api, for: person(P.admin), path: '/me' })
    expect([after.status, await after.text()]).toEqual([200, expect.stringContaining('mia@tickets.test')])
    const texts = desk.written.map((t) => t.text)
    expect(texts.length).toBe(new Set(texts).size)
    expect(desk.counts.reused).toBe(0)
  }, 60_000)

  test('a copy that died while it renewed: the other one takes over after a minute', async () => {
    const ws = await shared(MCP(), API())
    const { api } = await three(ws)
    desk.make({ forgetAccess: 'mia' })
    await w.t.admin`update person_source_sign_ins set renewing_until = ${new Date(w.clock.now + 60_000)}, expires_at = ${new Date(w.clock.now - 1)} where user_id = ${P.admin.userId}`
    const waiting = ask(ws.session, { source: api, for: person(P.admin), path: '/me' })
    await Bun.sleep(300)
    expect(desk.counts.renewals).toBe(0)
    w.clock.now += 60_001
    expect((await waiting).status).toBe(200)
    expect(desk.counts.renewals).toBe(1)
  })

  test('the database is away before the call: nothing is sent, and the runner is told that it may ask again', async () => {
    const ws = await shared(MCP(), API())
    const { api } = await three(ws)
    let isAway = true
    const away = Object.create(w.t.db, { withOrg: { value: (...args: Parameters<typeof w.t.db.withOrg>) => (isAway ? Promise.reject(new DbUnavailableError('connection', 'The database is away.')) : w.t.db.withOrg(...args)) } })
    const copy = await besides({ personSources: new PersonSources(partsOf({ db: away })) })
    desk.record.length = 0
    const no = await ask(ws.session, { source: api, for: person(P.admin), method: 'POST', path: '/tickets', headers: { 'content-type': 'application/json' }, body: '{"text":"once"}' }, copy)
    expect([no.status, noOf(no), no.headers.get('retry-after')]).toEqual([503, 'away', '1'])
    expect(desk.record).toHaveLength(0)
    isAway = false
    expect((await ask(ws.session, { source: api, for: person(P.admin), path: '/me' }, copy)).status).toBe(200)
  })

  test('the database is away while the source answered with a renewal: it is written down when it is back', async () => {
    const ws = await shared(MCP(), API())
    const { api } = await three(ws)
    let left = 0
    // the third time is the one that writes the renewal down
    let nth = 0
    const flaky = Object.create(w.t.db, {
      withOrg: {
        value: (...args: Parameters<typeof w.t.db.withOrg>) => {
          const name = (args[2] as { name?: string } | undefined)?.name
          if (name === 'person_sources.renewed' && nth++ < 3) return left++, Promise.reject(new DbUnavailableError('connection', 'The database is away.'))
          return w.t.db.withOrg(...args)
        },
      },
    })
    const copy = await besides({ personSources: new PersonSources(partsOf({ db: flaky })) })
    desk.make({ forgetAccess: 'mia' })
    const res = await ask(ws.session, { source: api, for: person(P.admin), path: '/me' }, copy)
    expect([res.status, left, desk.counts.renewals]).toEqual([200, 3, 1])
    expect((await ask(ws.session, { source: api, for: person(P.admin), path: '/me' })).status).toBe(200)
    expect([desk.counts.renewals, desk.counts.reused]).toEqual([1, 0])
  })

  test('the person signs out while a renewal is under way: what comes is given back, and the call hears that a sign-in is needed', async () => {
    const ws = await shared(MCP(), API())
    const { api } = await three(ws)
    const slow = Object.create(w.t.db, {
      withOrg: {
        value: async (...args: Parameters<typeof w.t.db.withOrg>) => {
          if ((args[2] as { name?: string } | undefined)?.name === 'person_sources.renewed') await sources.endMine({ orgId: A, userId: P.admin.userId, meta: null }, api)
          return w.t.db.withOrg(...args)
        },
      },
    })
    const copy = await besides({ personSources: new PersonSources(partsOf({ db: slow })) })
    desk.make({ forgetAccess: 'mia' })
    const res = await ask(ws.session, { source: api, for: person(P.admin), path: '/me' }, copy)
    expect([res.status, noOf(res)]).toEqual([409, 'sign_in_needed'])
    await sources.told()
    expect(desk.liveOf('mia')).toBe(1) // the one at the MCP server
    expect(noOf(await ask(ws.session, { source: api, for: person(P.admin), path: '/me' }))).toBe('sign_in_needed')
  })
})
