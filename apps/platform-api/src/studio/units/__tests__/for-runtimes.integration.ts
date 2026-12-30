/**
 * ORG-3 on PostgreSQL through platform-api: what a connected Runtime hears of the rules of the units, and when. The Runtime is made up; what a
 * real one does with them is in apps/agent-runtime/src/__tests__/studio-rules.integration.ts. Run by `bun run test:platform studio/units` with
 * TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type StudioLinkRuleSet, StudioLinkRules } from '@nexgile/agent-spec/studio-link'
import type { StudioUnitRuleSet } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'
import { NO_RULES } from '../for-runtimes.ts'
import { unitsWorld, type UnitsWorld } from './units-world.ts'

setDefaultTimeout(120_000)

const NOTHING: StudioUnitRuleSet = { models: null, connections: null, monthUsd: null, approverOfUnit: false, content: [], limits: [] }
const OPEN: StudioLinkRuleSet = { unit: null, packages: null, models: null, connections: { only: null, not: [] }, content: [] }
/** What others have used is looked at again after this. */
const AGAIN = 31_000

let s: UnitsWorld
let olivia: Person
let [europe, finance, asia] = ['', '', '']
beforeAll(async () => {
  s = await unitsWorld('units-told')
  olivia = s.c.members.A.owner
})
afterAll(async () => {
  await s?.w.deps.studioLink.close()
  await s?.close()
})
beforeEach(async () => {
  s.w.clock.now += 61_000
  await s.clear()
  await s.w.t.admin`delete from org_unit_rules where org_id = ${s.A}`
  europe = await s.unit('Europe')
  finance = await s.unit('Finance', europe)
  asia = await s.unit('Asia')
})

/** A Runtime of this unit that takes rules, and remembers those it heard, as the real one does. */
class Listener extends MadeUpRuntime {
  has: string | null = null
  static async in(unitId: string | null, takes = ['releases', 'rules']): Promise<Listener> {
    const { pairing } = (await s.ok(olivia, 'POST', '/runtimes', { name: `Plant ${crypto.randomUUID().slice(0, 8)}`, unitId })) as { pairing: { code: string } }
    const program = new Listener(s.w, s.w.clock)
    program.takes = takes
    expect((await program.pair(pairing.code)).status).toBe(200)
    return program
  }
  /** The rules when they are new. Null: nothing was said about them. */
  async hears(over: object = {}): Promise<StudioLinkRules | null> {
    const news = (await this.news({ rules: this.has, ...over })) as { rules?: unknown }
    if (news.rules === undefined) return null
    const rules = StudioLinkRules.parse(news.rules)
    // exactly what the message has a place for
    expect(news.rules).toEqual(rules)
    this.has = rules.digest
    return rules
  }
}
async function write(place: string, rules: Partial<StudioUnitRuleSet>, who = olivia): Promise<void> {
  const { sets } = await s.ok(who, 'GET', `/units/${place}/rules`)
  const { number } = sets.find(({ layer }: { layer: string }) => layer === (place === 'company' ? 'own' : 'given'))
  await s.ok(who, 'PUT', `/units/${place}/rules`, { rules: { ...NOTHING, ...rules }, was: number })
}

describe('when a Runtime hears of rules', () => {
  test('nothing as long as nobody has written one; then at once, once, and again with each change; the last word is that there are none', async () => {
    const program = await Listener.in(null)
    expect(await program.hears()).toBeNull()
    await write('company', { models: ['small'] })
    const first = await program.hears()
    expect(first).toEqual({ digest: expect.any(String), sets: [{ ...OPEN, models: ['small'] }], budgets: [] })
    expect(await program.hears()).toBeNull()
    await write('company', { models: ['small', 'large'], monthUsd: '50' })
    expect(await program.hears()).toMatchObject({ sets: [{ models: ['large', 'small'] }], budgets: [{ id: 'company', unit: null, monthUsd: '50', elsewhereUsd: '0', packages: null }] })
    // one that was started anew and has lost them says so, and hears all of them
    program.has = null
    expect(await program.hears()).not.toBeNull()
    await write('company', {})
    expect(await program.hears()).toEqual({ digest: expect.any(String), sets: [OPEN], budgets: [] })
    await s.w.t.admin`delete from org_unit_rules where org_id = ${s.A}`
    expect(await program.hears()).toEqual(NO_RULES)
    expect(await program.hears()).toBeNull()
  })

  test('a question that is open ends when somebody writes a rule', async () => {
    const program = await Listener.in(finance)
    const open = program.hears({ wait: true })
    await Bun.sleep(300)
    await write(europe, { connections: { not: ['todoist'] } })
    const at = performance.now()
    expect(await open).toMatchObject({ sets: [{ unit: 'Europe', packages: null, connections: { only: null, not: ['todoist'] } }] })
    expect(performance.now() - at).toBeLessThan(5_000)
  })

  test('one whose settings do not take rules is never told, and neither is one of another organisation', async () => {
    const [deaf, listens] = [await Listener.in(null, ['releases', 'try']), await Listener.in(null)]
    const { pairing } = (await s.w.call(s.c.members.B.owner, 'POST', `/api/v1/orgs/${s.B}/studio/runtimes`, { name: 'Of the others' })).body
    const other = new Listener(s.w, s.w.clock)
    other.takes = ['releases', 'rules']
    await other.pair(pairing.code)
    await write('company', { models: ['small'] })
    expect(await listens.hears()).toMatchObject({ sets: [{ models: ['small'] }] })
    expect([await deaf.hears(), await other.hears()]).toEqual([null, null])
  })

  test('the switch off: a Runtime that had rules hears that there are none, and hears them again when it is on', async () => {
    const program = await Listener.in(null)
    await write('company', { models: ['small'] })
    const had = await program.hears()
    await s.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('studio.gaps.org', ${{ enabled: false }}::jsonb, now(), 'test')`
    try {
      await s.w.deps.flags.refresh()
      expect(await program.hears()).toEqual(NO_RULES)
      expect(await program.hears()).toBeNull()
    } finally {
      await s.w.t.admin`delete from feature_flags where key = 'studio.gaps.org'`
      await s.w.deps.flags.refresh()
    }
    expect(await program.hears()).toEqual(had)
  })
})

describe('what it hears', () => {
  test('its own line, and for the packages of units below it what those say more: also after a unit or a project has moved', async () => {
    const pay = await s.project('Pay', olivia)
    await s.release(pay, 'pay-bills')
    await s.ok(olivia, 'PUT', `/projects/${pay}/unit`, { unitId: finance, was: null })
    await write('company', { models: ['small', 'large'] })
    await write(finance, { models: ['small'] })
    const [ours, theirs, far] = [await Listener.in(null), await Listener.in(finance), await Listener.in(asia)]
    const company = { ...OPEN, models: ['large', 'small'] }
    expect((await ours.hears())!.sets).toEqual([company, { ...OPEN, unit: 'Finance', packages: ['pay-bills'], models: ['small'] }])
    expect((await theirs.hears())!.sets).toEqual([{ ...OPEN, unit: 'Finance', models: ['small'] }])
    expect((await far.hears())!.sets).toEqual([company])

    // a unit that moves: at once, because the tree is another one
    await write(asia, { connections: { not: ['todoist'] } })
    await Promise.all([ours.hears(), theirs.hears(), far.hears()])
    s.w.clock.now += 5
    await s.ok(olivia, 'POST', `/units/${finance}/move`, { to: asia, was: europe })
    expect((await theirs.hears())!.sets).toEqual([{ ...OPEN, unit: 'Finance', models: ['small'], connections: { only: null, not: ['todoist'] } }])

    // a project that moves: within half a minute
    await ours.hears()
    await s.ok(olivia, 'PUT', `/projects/${pay}/unit`, { unitId: null, was: finance })
    s.w.clock.now += AGAIN
    expect((await ours.hears())!.sets).toEqual([company])
  })

  test('a budget: what the other Runtimes have used is heard again after a while, and never what it has used itself', async () => {
    const [ours, theirs, far] = [await Listener.in(europe), await Listener.in(finance), await Listener.in(asia)]
    await write(europe, { monthUsd: '100' })
    expect((await ours.hears())!.budgets).toEqual([{ id: europe, unit: 'Europe', month: new Date(s.w.clock.now).toISOString().slice(0, 7), monthUsd: '100', elsewhereUsd: '0', packages: null }])
    expect((await far.hears())!.budgets).toEqual([])
    await ours.numbers({ package: 'refunds', started: 1, costUsd: '7' })
    await theirs.numbers({ package: 'refunds', started: 1, costUsd: '40.5' })
    await far.numbers({ package: 'refunds', started: 1, costUsd: '9' })
    // not with every number that somebody tells
    expect(await ours.hears()).toBeNull()
    s.w.clock.now += AGAIN
    expect((await ours.hears())!.budgets).toMatchObject([{ elsewhereUsd: '40.5' }])
    expect((await theirs.hears())!.budgets).toMatchObject([{ id: europe, elsewhereUsd: '7' }])
    s.w.clock.now += AGAIN
    expect([await ours.hears(), await theirs.hears()]).toEqual([null, null])
  })

  test('says names of units, models and connections, and nothing of who wrote a rule, of people or of projects', async () => {
    const program = await Listener.in(finance)
    const pay = await s.project('A secret plan', olivia)
    await s.release(pay, 'pay-bills')
    await s.ok(olivia, 'PUT', `/projects/${pay}/unit`, { unitId: finance, was: null })
    await write(finance, { models: ['small'], approverOfUnit: true, monthUsd: '5' })
    const said = JSON.stringify(await program.hears())
    for (const hidden of ['secret plan', olivia.userId, 'pprover', pay]) expect(said).not.toContain(hidden)
  })
})
