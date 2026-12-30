/**
 * ORG-3 on PostgreSQL through platform-api: what holds in a unit and below it, who writes it, and that nothing below is looser than what is
 * above. What it does to a release is in releases/__tests__/unit-rules.integration.ts. Run by `bun run test:platform studio/units` with
 * TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_UNIT_RULE_LIMITS as L, StudioUnitRules, type StudioUnitRuleSet } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'
import { unitsWorld, type UnitsWorld } from './units-world.ts'

setDefaultTimeout(120_000)

const NOTHING: StudioUnitRuleSet = { models: null, connections: null, monthUsd: null, approverOfUnit: false, content: [], limits: [] }
const CARDS = { kind: 'card', place: 'to_model', rule: 'hide' }

let s: UnitsWorld
let [olivia, adam, eddie, victor, grace, erik, fiona, amir, petra] = [] as Person[]
/** Europe with Finance below it, and Asia beside. Erik manages Europe, Petra looks after its people, Fiona manages Finance, Amir manages Asia. */
let [europe, finance, asia] = ['', '', '']
let known = 0
beforeAll(async () => {
  s = await unitsWorld('units-rules')
  ;({ owner: olivia, admin: adam, editor: eddie, viewer: victor } = s.c.members.A)
  grace = s.c.members.B.owner
  ;[erik, fiona, amir, petra] = [await s.member('erik', 'editor'), await s.member('fiona', 'editor'), await s.member('amir', 'editor'), await s.member('petra', 'editor')]
})
afterAll(() => s?.close())
beforeEach(async () => {
  s.w.clock.now += 61_000
  await s.clear()
  await s.w.t.admin`delete from org_unit_rules where org_id = ${s.A}`
  europe = await s.unit('Europe', null, [[erik, 'manage'], [petra, 'people']])
  finance = await s.unit('Finance', europe, [[fiona, 'manage']])
  asia = await s.unit('Asia', null, [[amir, 'manage']])
  known = 0
  known = (await audit()).length
})

const audit = async () => (await s.w.t.admin`select action, target_id as id, details from audit_events where org_id = ${s.A} and action like 'studio.%.rules_written' order by occurred_at, id offset ${known}`) as Array<{ action: string; id: string; details: Record<string, unknown> }>
const reasonOf = (answer: { status: number; body: any }) => [answer.status, answer.body?.error?.details?.reason ?? answer.body?.error?.code]
const look = async (who: Person, place: string) => StudioUnitRules.parse(await s.ok(who, 'GET', `/units/${place}/rules`))
const put = (who: Person, place: string, rules: Partial<StudioUnitRuleSet>, was = 0) => s.call(who, 'PUT', `/units/${place}/rules`, { rules: { ...NOTHING, ...rules }, was })
async function write(who: Person, place: string, rules: Partial<StudioUnitRuleSet>, was = 0): Promise<StudioUnitRules> {
  const answer = await put(who, place, rules, was)
  expect([answer.status, answer.text.slice(0, 500)]).toEqual([200, expect.any(String)])
  return StudioUnitRules.parse(answer.body)
}

describe('rules from above', () => {
  test('without any everything is allowed, and nobody is asked for more', async () => {
    const at = await look(fiona, finance)
    expect(at).toEqual({
      unit: { id: finance, name: 'Finance' }, above: at.here, here: { models: null, connections: { only: null, not: [] }, budget: null, approverOf: null, content: [], limits: [] },
      sets: [{ layer: 'given', number: 0, rules: NOTHING, by: null, at: null }, { layer: 'own', number: 0, rules: NOTHING, by: null, at: null }],
      writes: { layer: 'own', budgetOnly: false }, costUsd: '0', modelsKnown: [], approvers: { now: 2, ofUnit: 0 }, runtimes: { all: 0, take: 0, divides: 0 }, limitsNow: [],
    })
    expect(await look(victor, 'company')).toMatchObject({ unit: null, writes: null, sets: [{ layer: 'own', number: 0 }], approvers: { now: 2, ofUnit: 2 } })
  })

  test('the company, Europe and Finance: each adds something, and what is strictest holds', async () => {
    await write(olivia, 'company', { models: ['small', 'large', 'open'], monthUsd: '10000' })
    const given = await write(adam, europe, { models: ['small', 'large'], monthUsd: '4000.50', approverOfUnit: true, content: [CARDS] })
    expect(given.writes).toEqual({ layer: 'given', budgetOnly: false })
    expect(given.above).toMatchObject({ models: ['large', 'open', 'small'], budget: { of: null, monthUsd: '10000' }, approverOf: null })
    expect(given.here).toEqual({ models: ['large', 'small'], connections: { only: null, not: [] }, budget: { of: { id: europe, name: 'Europe' }, monthUsd: '4000.5' }, approverOf: { id: europe, name: 'Europe' }, content: [CARDS], limits: [] })
    // Erik manages Europe: what it was given is above what he writes
    const own = await write(erik, europe, { connections: { not: ['todoist'] }, content: [{ ...CARDS, rule: 'refuse' }] })
    expect(own.above).toEqual(given.here)
    expect(own.here).toMatchObject({ models: ['large', 'small'], connections: { only: null, not: ['todoist'] }, content: [{ ...CARDS, rule: 'refuse' }] })
    expect(own.sets).toEqual([
      { layer: 'given', number: 1, rules: { ...NOTHING, models: ['large', 'small'], monthUsd: '4000.5', approverOfUnit: true, content: [CARDS] }, by: expect.objectContaining({ id: adam.userId }), at: expect.any(String) },
      { layer: 'own', number: 1, rules: { ...NOTHING, connections: { not: ['todoist'] }, content: [{ ...CARDS, rule: 'refuse' }] }, by: expect.objectContaining({ id: erik.userId }), at: expect.any(String) },
    ])
    // Finance says nothing and has all of it; its own rule comes on top
    expect((await look(fiona, finance)).here).toEqual(own.here)
    const below = await write(fiona, finance, { models: ['small'], monthUsd: '500', approverOfUnit: true })
    expect(below.here).toEqual({ ...own.here, models: ['small'], budget: { of: { id: finance, name: 'Finance' }, monthUsd: '500' }, approverOf: { id: finance, name: 'Finance' } })
    // and nothing of it reaches a unit beside, or the company
    expect((await look(amir, asia)).here).toMatchObject({ models: ['large', 'open', 'small'], budget: { of: null, monthUsd: '10000' }, approverOf: null, content: [] })
    expect((await look(victor, 'company')).here).toMatchObject({ models: ['large', 'open', 'small'], budget: { of: null, monthUsd: '10000' } })
    expect((await audit()).map(({ action, id, details }) => [action, id, details])).toEqual([
      ['studio.company.rules_written', s.A, { number: 1, changed: ['models', 'monthUsd'], budgetWas: null, budget: '10000' }],
      ['studio.unit.rules_written', europe, { layer: 'given', number: 1, changed: ['models', 'monthUsd', 'approverOfUnit', 'content'], budgetWas: null, budget: '4000.5' }],
      ['studio.unit.rules_written', europe, { layer: 'own', number: 1, changed: ['connections', 'content'] }],
      ['studio.unit.rules_written', finance, { layer: 'own', number: 1, changed: ['models', 'monthUsd', 'approverOfUnit'], budgetWas: null, budget: '500' }],
    ])
  })

  test('who made a budget larger, when, from what, and for what reason', async () => {
    const say = async (who: Person, rules: Partial<StudioUnitRuleSet>, was: number, reason?: string) => s.call(who, 'PUT', `/units/${europe}/rules`, { rules: { ...NOTHING, ...rules }, was, ...(reason !== undefined && { reason }) })
    const given = (body: any) => StudioUnitRules.parse(body).sets.find(({ layer }) => layer === 'given')!
    expect(given((await say(olivia, { monthUsd: '50' }, 0, '  ')).body)).not.toHaveProperty('reason')
    const why = 'The help desk works on Saturdays from January.\n„Ja“ <b>🙂</b>'
    const larger = await say(adam, { monthUsd: '80' }, 1, ` ${why}\n`)
    expect(given(larger.body)).toMatchObject({ number: 2, rules: { monthUsd: '80' }, by: { id: adam.userId }, reason: why })
    // whoever sees the unit reads it
    expect(given(await s.ok(erik, 'GET', `/units/${europe}/rules`)).reason).toBe(why)
    // nothing changes, so nothing is written, and the reason stays
    expect(given((await say(olivia, { monthUsd: '80.00' }, 2, 'Again')).body)).toMatchObject({ number: 2, reason: why })
    // the next change without a word has none, and the audit log keeps the one before
    expect(given((await say(olivia, { monthUsd: '80', models: ['small'] }, 2)).body)).not.toHaveProperty('reason')
    expect((await say(olivia, {}, 3, 'x'.repeat(201))).status).toBe(400)
    expect((await say(olivia, {}, 3, 'x'.repeat(200))).status).toBe(200)
    expect((await audit()).map(({ details }) => details)).toEqual([
      { layer: 'given', number: 1, changed: ['monthUsd'], budgetWas: null, budget: '50' },
      { layer: 'given', number: 2, changed: ['monthUsd'], budgetWas: '50', budget: '80', reason: why },
      { layer: 'given', number: 3, changed: ['models'] },
      { layer: 'given', number: 4, changed: ['models', 'monthUsd'], budgetWas: '80', budget: null, reason: 'x'.repeat(200) },
    ])
  })

  test('a looser value is refused with its reason, whatever the rule', async () => {
    await write(olivia, 'company', { models: ['small', 'large'], connections: { not: ['todoist'] }, monthUsd: '4000' })
    await write(olivia, europe, { content: [CARDS] })
    for (const [rules, field, names, words] of [
      [{ models: ['small', 'huge', 'vast'] }, 'models', ['huge', 'vast'], 'do not allow the models huge, vast.'],
      [{ connections: { only: ['todoist'] } }, 'connections', ['todoist'], 'do not allow the connection Todoist.'],
      [{ monthUsd: '4000.01' }, 'monthUsd', ['4000'], 'The budget above is 4000 USD a month'],
      [{ content: [{ ...CARDS, rule: 'note' }] }, 'content', ['card to_model'], 'stricter about this kind of data'],
    ] as const) {
      const answer = await put(erik, europe, rules as unknown as Partial<StudioUnitRuleSet>)
      expect([answer.status, answer.body.error.details]).toEqual([400, { reason: 'looser', field: `rules.${field}`, names: [...names] }])
      expect(answer.body.error.message).toContain(words)
      expect(answer.body.error.message).toContain('never looser')
    }
    // as strict as above is no mistake, and neither is another kind of data
    await write(erik, europe, { models: ['large', 'small'], connections: { only: [] }, monthUsd: '4000', content: [CARDS, { kind: 'iban', place: 'to_model', rule: 'note' }] })
  })

  test('when something above becomes stricter later it holds below at once, and the unit can still change its other rules', async () => {
    await write(olivia, europe, { monthUsd: '4000' })
    await write(erik, europe, { models: ['small', 'large'], monthUsd: '3000' })
    await write(olivia, 'company', { models: ['small'], monthUsd: '1000' })
    expect((await look(erik, europe)).here).toMatchObject({ models: ['small'], budget: { of: null, monthUsd: '1000' } })
    expect((await look(fiona, finance)).here).toMatchObject({ models: ['small'], budget: { of: null, monthUsd: '1000' } })
    await write(erik, europe, { models: ['small', 'large'], monthUsd: '3000', content: [CARDS] }, 1)
    // what they change now is asked for
    expect(reasonOf(await put(erik, europe, { models: ['small', 'large'], monthUsd: '2000', content: [CARDS] }, 2))).toEqual([400, 'looser'])
    // taken away above, the unit has its own again
    await write(olivia, 'company', {}, 1)
    expect((await look(erik, europe)).here).toMatchObject({ models: ['large', 'small'], budget: { of: { id: europe }, monthUsd: '3000' } })
  })

  test('no model or connection at all, when two places name different ones', async () => {
    await write(olivia, europe, { models: ['small'], connections: { only: ['todoist'] } })
    await write(erik, europe, { connections: { only: [] } })
    await write(olivia, 'company', { models: ['large'] })
    expect((await look(erik, europe)).here).toMatchObject({ models: [], connections: { only: [], not: [] } })
  })
})

describe('who writes them', () => {
  test('whoever manages the unit above writes what it is given, whoever manages the unit its own, and who looks after people the budget', async () => {
    const writes = async (who: Person, place: string) => (await look(who, place)).writes
    const [all, own] = [{ layer: 'given', budgetOnly: false }, { layer: 'own', budgetOnly: false }] as const
    expect([await writes(olivia, europe), await writes(adam, finance), await writes(erik, europe), await writes(erik, finance), await writes(fiona, finance)]).toEqual([all, all, own, all, own])
    expect([await writes(petra, europe), await writes(petra, finance), await writes(fiona, europe)]).toEqual([{ layer: 'own', budgetOnly: true }, { layer: 'given', budgetOnly: true }, null])
    expect([await writes(olivia, 'company'), await writes(adam, 'company'), await writes(erik, 'company')]).toEqual([{ layer: 'own', budgetOnly: false }, { layer: 'own', budgetOnly: false }, null])

    await write(erik, europe, { models: ['small'], monthUsd: '3000' })
    await write(petra, europe, { models: ['small'], monthUsd: '2500' }, 1)
    expect(reasonOf(await put(petra, europe, { models: null, monthUsd: '2000' }, 2))).toEqual([403, 'budget_only'])
    expect(reasonOf(await put(petra, finance, { approverOfUnit: true, monthUsd: '100' }))).toEqual([403, 'budget_only'])
    await write(petra, finance, { monthUsd: '100' })
    expect((await look(fiona, finance)).above.budget).toEqual({ of: { id: finance, name: 'Finance' }, monthUsd: '100' })
    // Finance cannot give itself more than it was given
    expect(reasonOf(await put(fiona, finance, { monthUsd: '200' }))).toEqual([400, 'looser'])
  })

  test('nobody else: not from beside, not from another organisation, not a member without a place, and not the role alone', async () => {
    for (const who of [amir, victor, eddie]) {
      expect((await s.call(who, 'GET', `/units/${europe}/rules`)).status).toBe(404)
    }
    expect((await put(amir, europe, { monthUsd: '1' })).status).toBe(404)
    expect((await put(eddie, europe, { monthUsd: '1' })).status).toBe(404)
    expect(reasonOf(await put(erik, 'company', { monthUsd: '1' }))).toEqual([403, 'unit_right'])
    expect(reasonOf(await put(fiona, europe, { monthUsd: '1' }))).toEqual([403, 'unit_right'])
    expect(reasonOf(await put(victor, 'company', { monthUsd: '1' }))).toEqual([403, 'forbidden'])
    // the role is the ceiling: who only looks in the organisation manages nothing
    await s.give(asia, victor, 'manage')
    expect((await look(victor, asia)).writes).toBeNull()
    expect(reasonOf(await put(victor, asia, { monthUsd: '1' }))).toEqual([403, 'forbidden'])
    const outside = await s.w.call(grace, 'GET', `/api/v1/orgs/${s.A}/studio/units/${europe}/rules`)
    expect(outside.status).toBe(404)
    expect((await s.w.t.admin`select 1 from org_unit_rules where org_id = ${s.A}`).length).toBe(0)
  })
})

describe('what is refused, and two at the same time', () => {
  test('names that do not exist, a kind twice, and what the whole organisation cannot have', async () => {
    const company = (rules: Partial<StudioUnitRuleSet>) => put(olivia, 'company', rules).then(reasonOf)
    const ofEurope = (rules: Record<string, unknown>) => put(olivia, europe, rules as Partial<StudioUnitRuleSet>).then(reasonOf)
    expect(await company({ approverOfUnit: true })).toEqual([400, 'not_for_all'])
    expect(await company({ content: [CARDS] })).toEqual([400, 'not_for_all'])
    expect(await ofEurope({ connections: { not: ['no-such-system'] } })).toEqual([400, 'unknown_connection'])
    expect(await ofEurope({ content: [{ ...CARDS, kind: 'shoe_size' }] })).toEqual([400, 'unknown_content'])
    expect(await ofEurope({ content: [{ ...CARDS, rule: 'let_through' }] })).toEqual([400, 'unknown_content'])
    expect(await ofEurope({ content: [CARDS, { ...CARDS, rule: 'ask' }] })).toEqual([400, 'named_twice'])
    for (const wrong of [
      { models: [] }, { models: ['a', 'a'] }, { models: ['two words'] }, { models: [''] }, { models: Array.from({ length: L.models + 1 }, (_, n) => `m-${n}`) }, { monthUsd: '-1' }, { monthUsd: '1.234' }, { monthUsd: 'NaN' },
      { monthUsd: '12345678' }, { monthUsd: 4000 }, { connections: { only: ['todoist'], not: ['todoist'] } }, { connections: { not: [] } }, { more: true },
    ]) expect(await ofEurope(wrong)).toEqual([400, 'validation_failed'])
    expect((await s.call(olivia, 'GET', `/units/${crypto.randomUUID()}/rules`)).status).toBe(404)
    expect((await s.call(olivia, 'GET', '/units/everything/rules')).status).toBe(400)
  })

  test('no budget at all is a budget too, and the same rules again are no change', async () => {
    const at = await write(olivia, europe, { monthUsd: '0', models: ['b', 'a'] })
    expect([at.here.budget?.monthUsd, at.sets[0]!.number]).toEqual(['0', 1])
    expect((await write(olivia, europe, { monthUsd: '0.00', models: ['a', 'b'] }, 1)).sets[0]!.number).toBe(1)
    // also with the number of an older page, because nothing would change
    expect((await write(olivia, europe, { monthUsd: '0', models: ['a', 'b'] }, 0)).sets[0]!.number).toBe(1)
    expect((await audit()).length).toBe(1)
  })

  test('the same rules about data again are no change either, whatever order the database gives them back in', async () => {
    const rules = { content: [{ kind: 'iban', place: 'to_model', rule: 'refuse' }, CARDS], connections: { not: ['todoist'] } }
    const first = await write(olivia, europe, rules)
    // the answer of the first press got lost, and the page still names the set from before
    expect((await write(olivia, europe, rules)).sets).toEqual(first.sets)
    expect((await write(olivia, europe, { ...rules, content: rules.content.toReversed() })).sets[0]!.number).toBe(1)
    expect(reasonOf(await put(olivia, europe, { ...rules, content: [CARDS] }))).toEqual([409, 'changed_meanwhile'])
    expect((await audit()).length).toBe(1)
  })

  test('whoever writes only the budget can do so beside rules about data', async () => {
    await write(erik, europe, { monthUsd: '3000', content: [CARDS] })
    const now = await write(petra, europe, { monthUsd: '2500', content: [CARDS] }, 1)
    expect(now.sets.find(({ layer }) => layer === 'own')).toMatchObject({ number: 2, rules: { monthUsd: '2500', content: [CARDS] } })
    expect(reasonOf(await put(petra, europe, { monthUsd: '2500' }, 2))).toEqual([403, 'budget_only'])
  })

  test('of two who write at the same time one is told, and nothing of theirs is there', async () => {
    const answers = await Promise.all([put(olivia, europe, { monthUsd: '1000' }), put(adam, europe, { monthUsd: '2000' })])
    expect(answers.map(reasonOf).sort()).toEqual([[200, undefined], [409, 'changed_meanwhile']])
    const won = answers.find(({ status }) => status === 200)!
    expect((await look(olivia, europe)).here.budget?.monthUsd).toBe(won.body.here.budget.monthUsd)
    // above and below at once: whichever comes second sees the other one
    for (let n = 0; n < 5; n++) {
      await s.w.t.admin`delete from org_unit_rules where org_id = ${s.A}`
      await Promise.all([put(olivia, 'company', { monthUsd: '500' }), put(olivia, europe, { monthUsd: '900' })])
      expect((await look(olivia, europe)).here.budget?.monthUsd).toBe('500')
    }
  })

  test('the newest set holds, the older ones are kept up to a number', async () => {
    await write(olivia, europe, { monthUsd: '1' })
    await s.w.t.admin`insert into org_unit_rules (org_id, unit_id, layer, number, month_usd) select ${s.A}, ${europe}, 'given', n, n from generate_series(2, ${L.kept}) n`
    expect((await look(olivia, europe)).here.budget?.monthUsd).toBe(String(L.kept))
    expect((await write(olivia, europe, { monthUsd: '7' }, L.kept)).here.budget?.monthUsd).toBe('7')
    const [row] = await s.w.t.admin`select count(*)::int as n, min(number) as first, max(number) as last from org_unit_rules where org_id = ${s.A}`
    expect({ ...row }).toEqual({ n: L.kept, first: 2, last: L.kept + 1 })
  })
})

describe('with the rest of a unit', () => {
  test('a unit that moves gets the rules of its new place, and one that closes takes its own with it', async () => {
    await write(olivia, europe, { models: ['small'] })
    await write(olivia, asia, { models: ['large'], monthUsd: '50' })
    await write(erik, finance, { content: [CARDS] })
    await s.ok(olivia, 'POST', `/units/${finance}/move`, { to: asia, was: europe })
    expect((await look(fiona, finance)).here).toMatchObject({ models: ['large'], budget: { of: { id: asia, name: 'Asia' }, monthUsd: '50' }, content: [CARDS] })
    expect((await s.call(olivia, 'POST', `/units/${finance}/close`, { projects: [], delete: [], was: asia })).status).toBeLessThan(500)
    await s.w.t.admin`delete from org_units where org_id = ${s.A} and id = ${finance}`
    expect((await s.w.t.admin`select 1 from org_unit_rules where org_id = ${s.A} and unit_id = ${finance}`).length).toBe(0)
  })

  test('who writes them sees what the unit costs, which models Runtimes have, and how many of those take rules', async () => {
    const made = async (name: string, unitId: string | null, takes: string[]) => {
      const { pairing } = (await s.ok(adam, 'POST', '/runtimes', { name, unitId })) as { pairing: { code: string } }
      const program = new MadeUpRuntime(s.w, s.w.clock)
      await program.pair(pairing.code)
      await program.news({ takes, areas: [{ id: 'finance', isTest: true, open: 0, active: [], models: [{ role: 'main', model: `model-of-${name.toLowerCase()}` }] }] })
      await program.numbers({ package: 'refunds', started: 3, done: 3, costUsd: '1.25' })
    }
    await made('Ours', null, ['releases'])
    await made('Theirs', finance, ['releases', 'rules'])
    await made('Asian', asia, ['releases', 'rules'])
    expect(await look(erik, europe)).toMatchObject({ costUsd: '1.25', modelsKnown: ['model-of-ours', 'model-of-theirs'], runtimes: { all: 1, take: 1 } })
    expect(await look(olivia, 'company')).toMatchObject({ costUsd: '3.75', modelsKnown: ['model-of-asian', 'model-of-ours', 'model-of-theirs'], runtimes: { all: 3, take: 2 } })
  })

  test('how many could approve a release: now, and when it has to be somebody of the unit', async () => {
    await s.w.t.admin`update memberships set studio_approver = true where org_id = ${s.A} and user_id in (${fiona.userId}, ${amir.userId})`
    try {
      // Fiona may only look at what belongs to Europe itself
      expect((await look(erik, europe)).approvers).toEqual({ now: 2, ofUnit: 0 })
      expect((await look(erik, finance)).approvers).toEqual({ now: 3, ofUnit: 1 })
      await write(olivia, europe, { approverOfUnit: true })
      expect((await look(erik, finance)).approvers).toEqual({ now: 1, ofUnit: 1 })
      expect((await look(erik, europe)).approvers).toEqual({ now: 0, ofUnit: 0 })
    } finally {
      await s.w.t.admin`update memberships set studio_approver = false where org_id = ${s.A} and user_id in (${fiona.userId}, ${amir.userId})`
    }
  })
})
