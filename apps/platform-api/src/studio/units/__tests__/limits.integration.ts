/**
 * BLD-10 on PostgreSQL through platform-api: limits of units over several Runtimes, from the person who writes one to the share that each Runtime goes by.
 * The Runtimes are made up; real ones are in limits-in-runtimes.integration.ts, and the sums alone in divide.test.ts and limits.test.ts. Run by
 * `bun run test:platform studio/units` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type StudioLinkLimitNow, StudioLinkRules, StudioLinkShare } from '@nexgile/agent-spec/studio-link'
import { type StudioUnitLimit, StudioUnitRules, type StudioUnitRuleSet } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'
import { orgRulesHold } from '../../env.ts'
import { rulesForRuntimes } from '../for-runtimes.ts'
import { limitDesk } from '../limit-desk.ts'
import { unitsWorld, type UnitsWorld } from './units-world.ts'

setDefaultTimeout(120_000)

const NOTHING: StudioUnitRuleSet = { models: null, connections: null, monthUsd: null, approverOfUnit: false, content: [], limits: [] }
const TOKENS: StudioUnitLimit = { per: 'day', what: 'tokens', amount: '1000', atEnd: 'wait', timeZone: 'Europe/Berlin' }
/** What Studio reads of the units and the Runtimes is looked at again after this. */
const AGAIN = 31_000

let s: UnitsWorld
let [olivia, adam, erik, victor, petra, grace] = [] as Person[]
let [europe, finance] = ['', '']
beforeAll(async () => {
  s = await unitsWorld('units-limits')
  ;({ owner: olivia, admin: adam, viewer: victor } = s.c.members.A)
  grace = s.c.members.B.owner
  ;[erik, petra] = [await s.member('erik', 'editor'), await s.member('petra', 'editor')]
})
afterAll(async () => {
  await s?.w.deps.studioLink.close()
  await s?.close()
})
beforeEach(async () => {
  s.w.clock.now += 61_000
  await s.clear()
  await s.w.t.admin`delete from org_unit_rules where org_id = ${s.A}`
  await s.w.t.admin`delete from studio_limit_shares where org_id = ${s.A}`
  europe = await s.unit('Europe', null, [[erik, 'manage'], [petra, 'people'], [victor, 'look']])
  finance = await s.unit('Finance', europe)
})

const put = (who: Person, place: string, rules: Partial<StudioUnitRuleSet>, was = 0, reason?: string) => s.call(who, 'PUT', `/units/${place}/rules`, { rules: { ...NOTHING, ...rules }, was, ...(reason && { reason }) })
async function write(who: Person, place: string, limits: StudioUnitLimit[], was = 0, reason?: string): Promise<StudioUnitRules> {
  const answer = await put(who, place, { limits }, was, reason)
  expect([answer.status, answer.text.slice(0, 400)]).toEqual([200, expect.any(String)])
  return StudioUnitRules.parse(answer.body)
}
const look = async (who: Person, place: string) => StudioUnitRules.parse(await s.ok(who, 'GET', `/units/${place}/rules`))
const reasonOf = ({ status, body }: { status: number; body: any }) => [status, body?.error?.details?.reason ?? body?.error?.code]

let count = 0
/** A Runtime that goes by limits as the real one does: it keeps a share until it hears another one, and says which one it goes by. */
class Sharer extends MadeUpRuntime {
  has: string | null = null
  limits = new Map<string, StudioLinkLimitNow>()
  told = new Map<string, StudioLinkShare>()
  static async in(unitId: string | null, over: { name?: string; takes?: string[] } = {}): Promise<Sharer> {
    const { pairing } = (await s.ok(olivia, 'POST', '/runtimes', { name: over.name ?? `Plant ${crypto.randomUUID().slice(0, 8)}`, unitId })) as { pairing: { code: string } }
    const program = new Sharer(s.w, s.w.clock)
    program.takes = over.takes ?? ['releases', 'rules']
    // so many from one address are taken for somebody who guesses
    expect((await program.pair(pairing.code, {}, `10.8.${count++ >> 8}.${count & 255}`)).status).toBe(200)
    return program
  }
  uses(used: number, wants = used, id = 'company-own-day-tokens'): this {
    const now = this.limits.get(id)
    if (!now) throw new Error(`goes by no limit ${id}`)
    this.limits.set(id, { ...now, used, wants })
    return this
  }
  /** One question. Answers whether something new was said. */
  async asks(over: object = {}): Promise<boolean> {
    const news = (await this.news({ rules: this.has, limits: [...this.limits.values()], ...over })) as { rules?: unknown; shares?: unknown[] }
    let isNew = false
    if (news.rules !== undefined) {
      const rules = StudioLinkRules.parse(news.rules)
      expect(news.rules).toEqual(rules)
      isNew = true
      this.has = rules.digest
      const those = rules.limits ?? []
      this.limits = new Map(those.map((limit) => [limit.id, this.limits.get(limit.id) ?? { id: limit.id, number: 0, share: 0, used: 0, wants: 0, until: limit.timeZone === null ? null : '2099-01-01T00:00:00.000Z' }]))
    }
    this.told = new Map((news.shares ?? []).map((share) => [(share as { id: string }).id, StudioLinkShare.parse(share)]))
    for (const { id, number, share } of this.told.values()) {
      const now = this.limits.get(id)
      if (!now) continue
      if (now.number !== number) isNew = true
      this.limits.set(id, { ...now, number, share })
    }
    return isNew
  }
  share(id = 'company-own-day-tokens'): number | undefined {
    return this.limits.get(id)?.share
  }
}
/** Everybody asks until nobody hears anything new, twice: what the last one says can be news for the first. */
async function settle(...those: Sharer[]): Promise<void> {
  let quiet = 0
  for (let round = 0; round < 15; round++) {
    let isNew = false
    for (const one of those) isNew = (await one.asks()) || isNew
    quiet = isNew ? 0 : quiet + 1
    if (quiet === 2) return
  }
  throw new Error('they never come to an end')
}
const sum = (...those: Sharer[]): number => those.reduce((all, one) => all + (one.share() ?? 0), 0)

describe('shares', () => {
  test('two Runtimes have half each; one needs more and gets what the other gives back; the sum is the limit', async () => {
    const [a, b] = [await Sharer.in(null), await Sharer.in(europe)]
    await write(olivia, 'company', [TOKENS])
    await settle(a, b)
    expect([a.share(), b.share()]).toEqual([500, 500])
    a.uses(450, 520)
    await a.asks()
    // what b still goes by nobody else has
    expect(a.share()).toBe(500)
    await settle(b, a)
    expect(a.share()).toBeGreaterThan(700)
    expect(sum(a, b)).toBe(1000)
    // b has nothing to do; what a used is what it hears of the others
    expect(b.told.get('company-own-day-tokens')).toMatchObject({ elsewhere: 450, runtimes: 2 })
    // and again nothing is new
    expect([await a.asks(), await b.asks()]).toEqual([false, false])
  })

  test('a Runtime with an open question hears of its smaller share at once', async () => {
    const [a, b] = [await Sharer.in(null), await Sharer.in(null)]
    await write(olivia, 'company', [TOKENS])
    await settle(a, b)
    const open = b.asks({ wait: true })
    await Bun.sleep(300)
    const at = performance.now()
    await a.uses(500, 600).asks()
    expect(await open).toBe(true)
    expect(performance.now() - at).toBeLessThan(5_000)
    expect(b.share()).toBeLessThan(500)
  })

  test('one without a line keeps its share, nobody else gets it, and all of them together stay below the limit', async () => {
    const [a, b] = [await Sharer.in(null), await Sharer.in(null)]
    await write(olivia, 'company', [TOKENS])
    await settle(a, b)
    await b.uses(100).asks()
    // the line of b is cut: it goes on by itself, up to its 500
    s.w.clock.now += 120_000
    a.uses(500, 900)
    await settle(a)
    expect(a.share()).toBe(500)
    expect(a.told.get('company-own-day-tokens')).toMatchObject({ most: 500, elsewhere: 100 })
    const { limitsNow } = await look(olivia, 'company')
    expect(limitsNow[0]!.runtimes.find(({ id }) => id === b.id)).toMatchObject({ share: '500', used: '100', state: 'away' })
    // it is back, with 480 used meanwhile: that counts, and together it is not above the limit
    b.uses(480)
    await settle(b, a)
    expect((await look(olivia, 'company')).limitsNow[0]).toMatchObject({ amount: '1000', used: '980', until: '2099-01-01T00:00:00.000Z' })
    expect(sum(a, b)).toBeLessThanOrEqual(1000)
  })

  test('a third Runtime is connected while the limit runs, and one is taken away', async () => {
    const [a, b] = [await Sharer.in(null), await Sharer.in(null)]
    await write(olivia, 'company', [TOKENS])
    await settle(a, b)
    const c = await Sharer.in(null)
    await settle(c, a, b)
    expect(sum(a, b, c)).toBe(1000)
    expect(c.share()).toBeGreaterThan(300)
    await s.ok(olivia, 'DELETE', `/runtimes/${c.id}`)
    s.w.clock.now += AGAIN
    await settle(a, b)
    // a Runtime that was removed works on with its last share, and nobody can tell it otherwise: that share is kept back until its day is over
    expect(sum(a, b)).toBe(1000 - c.share()!)
    expect((await look(olivia, 'company')).limitsNow[0]!.others).toEqual({ count: 1, share: String(c.share()), used: '0', unheard: 0 })
  })

  test('a limit of a unit counts in its own Runtimes and those below it, and where one of its packages runs', async () => {
    const pay = await s.project('Pay', olivia)
    await s.release(pay, 'refunds')
    await s.ok(olivia, 'PUT', `/projects/${pay}/unit`, { unitId: finance, was: null })
    // `refunds` runs in ours (REAL_AREA), could run in empty, and cannot run in the one of Asia
    const [ours, theirs, empty, beside] = [await Sharer.in(null), await Sharer.in(finance), await Sharer.in(null), await Sharer.in(await s.unit('Asia'))]
    for (const one of [empty, beside]) one.areas = [{ id: 'main', isTest: false, open: 0, active: [] }]
    await write(olivia, europe, [{ ...TOKENS, per: 'any_60_minutes', timeZone: null }])
    const id = `${europe}-given-any-60-minutes-tokens`
    await settle(ours, theirs, empty, beside)
    s.w.clock.now += AGAIN
    await settle(ours, theirs, empty, beside)
    expect([ours.share(id)! + theirs.share(id)!, empty.share(id), beside.share(id)]).toEqual([1000, 0, undefined])
    // it gets something as soon as it needs it, and one that a project left behind when it moved counts too
    empty.uses(0, 200, id)
    beside.areas = [{ id: 'main', isTest: false, open: 0, active: [{ package: 'refunds', version: '1.0.0', digest: 'a'.repeat(64) }] }]
    await settle(empty, beside, ours, theirs)
    s.w.clock.now += AGAIN
    await settle(empty, beside, ours, theirs)
    expect(empty.share(id)).toBeGreaterThanOrEqual(200)
    expect(beside.share(id)).toBeGreaterThan(0)
    expect(ours.share(id)! + theirs.share(id)! + empty.share(id)! + beside.share(id)!).toBe(1000)
  })

  test('the limit is made smaller, more is given for once, and it is taken away: each at once', async () => {
    const [a, b] = [await Sharer.in(null), await Sharer.in(null)]
    await write(olivia, 'company', [TOKENS])
    await settle(a, b)
    await write(olivia, 'company', [{ ...TOKENS, amount: '600' }], 1)
    await settle(a, b)
    expect([a.share(), b.share()]).toEqual([300, 300])
    const until = new Date(s.w.clock.now + 3_600_000).toISOString()
    await write(olivia, 'company', [{ ...TOKENS, amount: '600', more: { amount: '400', until } }], 2, 'The fair is on.')
    await settle(a, b)
    expect(sum(a, b)).toBe(1000)
    s.w.clock.now += 3_600_000 + AGAIN
    await settle(a, b)
    expect(sum(a, b)).toBe(600)
    await write(olivia, 'company', [], 3)
    await settle(a, b)
    expect([a.limits.size, b.limits.size, (await s.w.t.admin`select count(*)::int as n from studio_limit_shares where org_id = ${s.A}`)[0].n]).toEqual([0, 0, 0])
  })

  test('Studio comes back from a backup: what the Runtimes hold counts, and nobody gets more than is left', async () => {
    const [a, b] = [await Sharer.in(null), await Sharer.in(null)]
    await write(olivia, 'company', [TOKENS])
    await settle(a, b)
    a.uses(480, 700)
    await settle(a, b)
    const before = [a.share()!, b.share()!]
    await s.w.t.admin`delete from studio_limit_shares where org_id = ${s.A}`
    await settle(b, a)
    expect(sum(a, b)).toBeLessThanOrEqual(1000)
    expect(a.share()).toBeGreaterThanOrEqual(before[0]! - 20)
    const rows = await s.w.t.admin`select sum(greatest(holds, used))::int as n from studio_limit_shares where org_id = ${s.A}`
    expect(rows[0].n).toBeLessThanOrEqual(1000)
  })

  test('many at once: the sum of what they go by is never above the limit, at no moment', async () => {
    const those = await Promise.all(Array.from({ length: 6 }, () => Sharer.in(null)))
    await write(olivia, 'company', [TOKENS])
    await Promise.all(those.map((one) => one.asks()))
    let seed = 7
    const random = (most: number): number => (seed = (seed * 48271) % 2147483647) % (most + 1)
    let [worst, given] = [0, 0]
    for (let round = 0; round < 45; round++) {
      await Promise.all(those.map(async (one) => {
        const now = one.limits.get('company-own-day-tokens')
        if (now && random(2) > 0) one.uses(Math.min(now.share, now.used + random(40)), Math.min(now.share, now.used + random(40)) + random(200))
        await one.asks()
      }))
      worst = Math.max(worst, sum(...those))
      given = Math.max(given, those.reduce((all, one) => all + (one.limits.get('company-own-day-tokens')?.used ?? 0), 0))
    }
    expect(worst).toBeLessThanOrEqual(1000)
    // and what is there gets to those that need it
    expect(given).toBeGreaterThan(980)
  })

  test('two that hear of a limit at the same moment both get a share, also from two programs of Studio', async () => {
    const other = limitDesk(rulesForRuntimes(orgRulesHold(s.w.deps.flags)))
    for (let round = 0; round < 5; round++) {
      const [a, b] = [await Sharer.in(null), await Sharer.in(null)]
      const { sets } = await look(olivia, 'company')
      await write(olivia, 'company', [{ ...TOKENS, amount: String(1000 + round) }], sets[0]!.number)
      await Promise.all([a.asks(), b.asks()])
      await Promise.all([a.asks(), b.asks()])
      await settle(a, b)
      expect([a.share(), b.share()].map((share) => share! > 400)).toEqual([true, true])
      for (const { id } of [a, b]) await s.ok(olivia, 'DELETE', `/runtimes/${id}`)
      await s.w.t.admin`delete from studio_limit_shares where org_id = ${s.A}`
    }
    // the other program has read who is there before c came
    const [a, c] = [await Sharer.in(null), await Sharer.in(null)]
    await settle(a)
    const now = (one: Sharer) => ({ limits: [...one.limits.values()] })
    const hears = (one: Sharer) => s.w.t.db.withOrg(s.A, (tx) => other.heard(tx, one.id, now(one), s.w.clock.now))
    await hears(a)
    await settle(c, a)
    s.w.clock.now += 1
    await hears(a)
    expect((await look(olivia, 'company')).limitsNow[0]!.runtimes.map(({ state }) => state)).toEqual(['goes', 'goes'])
  })

  test('one from before shares goes by none and is counted as such; the switch off takes all of them away', async () => {
    const [older, a] = [await Sharer.in(null), await Sharer.in(null)]
    await write(olivia, 'company', [TOKENS])
    const heard = (await older.news({ rules: null })) as { shares?: unknown; rules?: unknown }
    expect([heard.shares, heard.rules]).toEqual([undefined, expect.anything()])
    await settle(a)
    expect(a.share()).toBe(1000)
    const page = await look(olivia, 'company')
    expect(page.runtimes).toEqual({ all: 2, take: 2, divides: 1 })
    // the page says of whom nobody can say that the limit holds
    expect(page.limitsNow[0]!.runtimes.map(({ id, share, used, state, toldAt }) => [id, share, used, state, toldAt === null])).toEqual([[a.id, '1000', '0', 'goes', false], [older.id, '0', null, 'unheard', true]])
    await s.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('studio.gaps.org', ${{ enabled: false }}::jsonb, now(), 'test')`
    try {
      await s.w.deps.flags.refresh()
      await settle(a)
      expect(a.limits.size).toBe(0)
    } finally {
      await s.w.t.admin`delete from feature_flags where key = 'studio.gaps.org'`
      await s.w.deps.flags.refresh()
    }
    await settle(a)
    expect(a.share()).toBe(1000)
  })
})

describe('who writes a limit, and which', () => {
  test('Olivia and Adam for everybody, Erik for Europe, whoever looks after its people the limits and the budget alone; a Viewer reads, and another organisation finds nothing', async () => {
    await write(olivia, 'company', [TOKENS])
    await write(adam, europe, [{ ...TOKENS, amount: '800' }])
    const own = await write(erik, europe, [{ ...TOKENS, amount: '700' }])
    expect(own.here.limits.map(({ of, layer, limit }) => [of?.name ?? null, layer, limit.amount])).toEqual([[null, 'own', '1000'], ['Europe', 'given', '800'], ['Europe', 'own', '700']])
    // Petra looks after the people: no other rule than the budget and the limits
    expect((await look(petra, europe)).writes).toEqual({ layer: 'own', budgetOnly: true })
    await write(petra, europe, [{ ...TOKENS, amount: '650' }], 1)
    expect(reasonOf(await put(petra, europe, { limits: [TOKENS], models: ['small'] }, 2))).toEqual([403, 'budget_only'])
    expect([(await put(erik, 'company', { limits: [] }, 1)).status, (await put(victor, europe, { limits: [] }, 2)).status]).toEqual([403, 403])
    expect((await look(victor, europe)).limitsNow.map(({ amount }) => amount)).toEqual(['1000', '800', '650'])
    const theirs = `/api/v1/orgs/${s.A}/studio/units/${europe}/rules`
    expect([(await s.w.call(grace, 'GET', theirs)).status, (await s.w.call(grace, 'PUT', theirs, { rules: NOTHING, was: 0 })).status]).toEqual([404, 404])
  })

  test('a looser one than above is refused with the reason; of another length or in another measure it is no looser one', async () => {
    await write(olivia, 'company', [TOKENS])
    const looser = await put(erik, europe, { limits: [{ ...TOKENS, amount: '1001' }] })
    expect([looser.status, looser.body.error.details]).toEqual([400, { reason: 'looser', field: 'rules.limits', names: ['day tokens 1000'] }])
    expect(looser.body.error.message).toContain('The limit above is 1000 tokens a day.')
    await write(erik, europe, [{ ...TOKENS, amount: '5000', per: 'week' }, { ...TOKENS, what: 'runs', amount: '9000' }, TOKENS])
  })

  test('what cannot be is refused, each with its words', async () => {
    const until = (ms: number) => new Date(s.w.clock.now + ms).toISOString()
    for (const [limit, status, reason] of [
      [{ ...TOKENS, amount: '10.5' }, 400, 'is not an amount of tokens'],
      [{ ...TOKENS, amount: '-1' }, 400, 'must be an amount'],
      [{ ...TOKENS, timeZone: null }, 400, 'is missing'],
      [{ ...TOKENS, per: 'any_7_days' }, 400, 'belongs only to an hour, a day, a week or a month'],
      [{ ...TOKENS, timeZone: 'Atlantis/Main' }, 400, 'is not a time zone'],
      [{ ...TOKENS, amount: '0' }, 400, 'must be \\"refuse\\"'],
      [{ ...TOKENS, amount: '0', atEnd: 'refuse' }, 400, 'say why nothing begins'],
      [{ ...TOKENS, more: { amount: '5', until: until(32 * 86_400_000) } }, 400, 'after 31 days'],
      [{ ...TOKENS, more: { amount: '5', until: until(-1000) } }, 400, 'over already'],
    ] as Array<[StudioUnitLimit, number, string]>) {
      const answer = await put(olivia, 'company', { limits: [limit] })
      expect([answer.status, answer.text]).toEqual([status, expect.stringContaining(reason)])
    }
    expect((await put(olivia, 'company', { limits: [TOKENS, { ...TOKENS, amount: '5' }] })).text).toContain('two limits of the same length')
    expect((await look(olivia, 'company')).here.limits).toEqual([])
  })

  test('an app from before limits leaves them as they are, and what is written stands in the audit log with its reason', async () => {
    const until = new Date(s.w.clock.now + 60_000).toISOString()
    await write(olivia, 'company', [{ ...TOKENS, what: 'money', amount: '20.50' }, { ...TOKENS, per: 'any_60_minutes', timeZone: null }])
    const { limits: _, ...older } = NOTHING
    await s.ok(olivia, 'PUT', '/units/company/rules', { rules: { ...older, monthUsd: '900' }, was: 1 })
    expect((await look(olivia, 'company')).here).toMatchObject({ budget: { monthUsd: '900' }, limits: [{ limit: { what: 'money', amount: '20.5' } }, { limit: { per: 'any_60_minutes' } }] })
    await s.ok(olivia, 'PUT', '/units/company/rules', { rules: { ...NOTHING, monthUsd: '900', limits: [{ ...TOKENS, what: 'money', amount: '20.5', more: { amount: '5', until } }] }, was: 2, reason: 'The fair is on.' })
    // over: the next change leaves it out without a word
    s.w.clock.now += 61_000
    expect((await look(olivia, 'company')).limitsNow[0]).toMatchObject({ amount: '20.5' })
    await s.ok(olivia, 'PUT', '/units/company/rules', { rules: { ...NOTHING, limits: [{ ...TOKENS, what: 'money', amount: '20.5', more: { amount: '5', until } }] }, was: 3 })
    expect((await look(olivia, 'company')).here.limits[0]!.limit).toEqual({ ...TOKENS, what: 'money', amount: '20.5' })
    const events = await s.w.t.admin`select details from audit_events where org_id = ${s.A} and action = 'studio.company.rules_written' order by occurred_at, id`
    expect(events.map(({ details }: { details: object }) => details).slice(-4)).toEqual([
      { number: 1, changed: ['limits'], limits: [{ per: 'day', what: 'money', was: null, now: '20.5', atEnd: 'wait' }, { per: 'any_60_minutes', what: 'tokens', was: null, now: '1000', atEnd: 'wait' }] },
      { number: 2, changed: ['monthUsd'], budgetWas: null, budget: '900' },
      { number: 3, changed: ['limits'], limits: [{ per: 'day', what: 'money', was: '20.5', now: '20.5', atEnd: 'wait', more: '5', until }, { per: 'any_60_minutes', what: 'tokens', was: '1000', now: null }], reason: 'The fair is on.' },
      { number: 4, changed: ['monthUsd'], budgetWas: '900', budget: null },
    ])
  })

  test('names of Runtimes only for whoever sees them; what one keeps back is counted and not shown', async () => {
    const [a, b] = [await Sharer.in(europe, { name: 'Lisbon' }), await Sharer.in(null, { name: 'Headquarters' })]
    await write(olivia, 'company', [TOKENS])
    await settle(a, b)
    await a.uses(30).asks()
    await b.uses(12).asks()
    const [all, some] = [(await look(olivia, 'company')).limitsNow[0]!, (await look(victor, europe)).limitsNow[0]!]
    expect(all.runtimes.map(({ name, used }) => [name, used]).sort()).toEqual([['Headquarters', '12'], ['Lisbon', '30']])
    expect([some.used, some.others]).toEqual(['42', all.others.count === 0 && some.runtimes.length === 2 ? { count: 0, share: '0', used: '0', unheard: 0 } : { count: 1, share: '500', used: '12', unheard: 0 }])
    await s.w.t.admin`update studio_runtimes set keeps_back = array['cost'] where org_id = ${s.A} and id = ${b.id}`
    const kept = (await look(olivia, 'company')).limitsNow[0]!
    expect([kept.used, kept.isUsedPartly, kept.runtimes.find(({ id }) => id === b.id)!.used]).toEqual(['30', true, null])
  })
})
