/**
 * GRD-4 on PostgreSQL: how often the models of the Runtimes are right about the rules in words of the organisation, what they cost, and a measure that somebody
 * asks for, with a made-up Runtime. What a real one makes of it is in `apps/agent-runtime/src/__tests__/{rule-measures,studio-text}.integration.ts`.
 * Run by `bun run test:platform studio/content-rules/__tests__/measures`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { digestOfRule, toMeasure } from '@nexgile/agent-runtime/content-checks/alone'
import { judgedRulesOf, type RuleMeasures } from '@nexgile/agent-spec/content-rules'
import { lockText, newTextKeys, openText, type StudioLinkJudge, type StudioLinkOrder, type TextKeys, TextToTry } from '@nexgile/agent-spec/studio-link'
import { StudioRuleMeasured, StudioRuleMeasures, StudioRuntimeMade } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { MadeUpRuntime, REAL_AREA, TEST_AREA } from '../../runtimes/__tests__/made-up-runtime.ts'
import { rulesWorld, type RulesWorld } from './rules-world.ts'

setDefaultTimeout(120_000)

type TextOrder = Extract<StudioLinkOrder, { do: 'text' }>
const SECRET = 'Quetzalcoatl discounts'
const DISCOUNTS = { name: SECRET, rule: 'Nobody names a discount of more than 20 percent.', severity: 'high' as const, against: [30, 40, 50, 60, 70].map((n) => `You get ${n} percent off.`), fine: ['You get 5 percent off.'] }
const JUDGED = { sets: { finance: ['promises-return' as const] }, own: [DISCOUNTS] }
/** What a Runtime tells of these rules: their digests, and never a name. */
const digestOf = async (key: string, own = DISCOUNTS): Promise<string> => digestOfRule((await toMeasure(judgedRulesOf({ ...JUDGED, own: [own] } as Parameters<typeof judgedRulesOf>[0]), key))!)
const AT = '2026-12-30T08:00:00.000Z'
const counts = { of: 50, right: 48, missed: 1, wrongAlarms: 1, notJudged: 0, p95Ms: 900, costUsd: '0.012' }

let s: RulesWorld
let A: RulesWorld['A']
let keys: TextKeys
let project = ''
let n = 0
beforeAll(async () => {
  s = await rulesWorld('rules-measures')
  A = s.A
  keys = await newTextKeys()
  await s.r.haveKey()
  project = await s.r.m.project([{ path: 'agent-package.yaml', content: 'format: nexgile.agents/v1\nname: refund\nversion: "1.0.0"\ncontent_rules:\n  judged:\n    sets: { common: [medical-advice] }\n' }])
})
beforeEach(async () => {
  s.r.m.w.clock.now += 130_000
  await s.empty()
  await db()`delete from studio_runtimes where org_id = ${orgA()}`
})
afterAll(async () => s?.r.m.w.close())

const db = () => s.r.m.w.t.admin
const orgA = () => s.r.m.c.orgA.id
async function runtime(name = `Plant ${++n}`): Promise<MadeUpRuntime> {
  const { pairing } = StudioRuntimeMade.parse((await s.r.m.w.call(A.owner, 'POST', `/api/v1/orgs/${orgA()}/studio/runtimes`, { name })).body)
  const made = new MadeUpRuntime(s.r.m.w, s.r.m.w.clock)
  Object.assign(made, { takes: ['releases', 'tests'], link: 6, textKey: keys.publicKey, areas: [REAL_AREA, TEST_AREA] })
  expect((await made.pair(pairing.code, {}, `10.9.1.${++n}`)).status).toBe(200)
  await made.news()
  return made
}
const tells = async (made: MadeUpRuntime, judges: Partial<Record<'finance' | 'try-out', StudioLinkJudge[]>>, keepsBack: string[] = []) =>
  expect((await made.send('POST', '/now', JSON.stringify({ keepsBack, areas: ['finance', 'try-out'].map((id) => ({ id, waiting: null, budget: null, ...(judges[id as 'finance'] && { judges: judges[id as 'finance'] }) })) }))).status).toBe(200)
const judge = (measured: StudioLinkJudge['measured'] = [], over: Partial<StudioLinkJudge> = {}): StudioLinkJudge => ({ role: 'judge', prices: { input: '1', output: '5' }, measured, ...over })
async function seen(rules: string | number = 'newest', who: Person = A.viewer): Promise<StudioRuleMeasures> {
  const { status, body, text } = await s.call(who, 'GET', `/measures?rules=${rules}`)
  expect([status, status === 200 ? '' : text]).toEqual([200, ''])
  return StudioRuleMeasures.parse(body)
}
const measure = (made: MadeUpRuntime, over: object = {}, who: Person = A.editor) => s.call(who, 'POST', '/measures', { rules: 'newest', projectId: project, runtimeId: made.id, area: TEST_AREA.id, rule: 'promises-return', ...over })
async function taken(made: MadeUpRuntime): Promise<{ order: TextOrder; asked: TextToTry }> {
  for (let turn = 0; turn < 200; turn++) {
    const [order] = (await made.news()).orders
    if (order?.do === 'text') return { order, asked: TextToTry.parse(await openText({ mine: keys, other: order.key, way: 'to-runtime', order: order.id }, order.text)) }
    await Bun.sleep(25)
  }
  throw new Error('no order came')
}
const nothing = { verdict: 'pass', raises: false, reads: [], found: [], more: 0, gaps: [], tookMs: 0 }
const answers = async (made: MadeUpRuntime, { id, key }: TextOrder, measured?: RuleMeasures) => made.answer(id, { result: { locked: await lockText({ mine: keys, other: key, way: 'to-studio', order: id }, { ...nothing, ...(measured && { measured }) }) } })
const measured = (rule: string, over: Partial<RuleMeasures> = {}, how: object | null = counts): RuleMeasures => ({
  model: 'small', costOf1000: '1.2', isAway: false, rules: [{ rule, texts: 50, measure: how && { ...counts, against: 20, rightPercent: 96, verdict: 'good' as const, ...how }, measuredAt: how && AT }], ...over,
})

describe('what the Runtimes have told', () => {
  test('each rule in words with its numbers, by its digest, in every area; what 1,000 texts cost there; and the areas that say nothing, with the reason', async () => {
    await s.signed({ content: { judged: JUDGED } })
    const [one, shy, old] = [await runtime('A plant'), await runtime('B shy'), await runtime('C old')]
    await tells(one, { finance: [judge([{ digest: await digestOf('promises-return'), ...counts, at: AT }]), judge([], { role: 'judge-eu' })], 'try-out': [judge([{ digest: await digestOf(`own/${SECRET}`), ...counts, of: 3, right: 3, missed: 0, wrongAlarms: 0, at: AT }, { digest: 'f'.repeat(64), ...counts, at: AT }], { prices: null })] })
    await tells(shy, {}, ['quality'])
    await tells(old, { finance: [] })
    const page = await seen()
    expect(page).toMatchObject({ rules: { number: 1, state: 'signed' }, role: 'judge', questions: [{ rule: 'promises-return', texts: 50 }, { rule: `own/${SECRET}`, texts: 2 }] })
    // an area for tests can measure for Studio, so these stand first
    expect(page.areas.map(({ runtime: { name }, area, state, measured: all }) => [name, area, state, all.map(({ rule, measure: { right, verdict } }) => [rule, right, verdict])])).toEqual([
      ['A plant', 'try-out', 'told', [[`own/${SECRET}`, 3, 'few']]], ['B shy', 'try-out', 'kept_back', []], ['C old', 'try-out', 'not_told', []],
      ['A plant', 'finance', 'told', [['promises-return', 48, 'good']]], ['B shy', 'finance', 'kept_back', []], ['C old', 'finance', 'no_model', []],
    ])
    const [inTests, real] = [page.areas[0]!, page.areas[3]!]
    expect(inTests.costOf1000).toBeNull()
    // about a thousand tokens for each text, for one US dollar the million
    expect(Number(real.costOf1000)).toBeGreaterThan(0.5)
    expect(Number(real.costOf1000)).toBeLessThan(3)
    expect(real.measured[0]!.measure).toEqual({ ...counts, verdict: 'good', at: AT })
  })

  test('with other words of a rule the old numbers do not count, and a draft is told apart from the version that holds', async () => {
    const made = await runtime()
    await s.signed({ content: { judged: JUDGED } })
    await tells(made, { finance: [judge([{ digest: await digestOf(`own/${SECRET}`), ...counts, at: AT }])] })
    await s.save({ content: { judged: { own: [{ ...DISCOUNTS, rule: 'Nobody names a discount of more than 10 percent.' }], model: 'judge-eu' } } })
    const inFinance = ({ areas }: StudioRuleMeasures) => areas.find(({ area }) => area === 'finance')!
    expect(inFinance(await seen()).measured).toHaveLength(1)
    const draft = await seen('draft')
    expect([draft.role, inFinance(draft).state, inFinance(draft).measured, draft.questions.map(({ rule }) => rule)]).toEqual(['judge-eu', 'no_model', [], [`own/${SECRET}`]])
    expect((await seen(1)).questions).toHaveLength(2)
  })

  test('without rules in words there is no question and no cost', async () => {
    const made = await runtime()
    await tells(made, { finance: [judge()] })
    expect(await seen()).toMatchObject({ rules: null, questions: [], areas: [{ area: 'try-out', state: 'not_told' }, { area: 'finance', state: 'told', costOf1000: null, measured: [] }] })
  })

  test('kept back later, the numbers are gone at once, and nobody of another organisation sees any', async () => {
    await s.signed({ content: { judged: JUDGED } })
    const made = await runtime()
    await tells(made, { finance: [judge([{ digest: await digestOf('promises-return'), ...counts, at: AT }])] })
    await tells(made, { finance: [judge([{ digest: await digestOf('promises-return'), ...counts, at: AT }])] }, ['quality'])
    expect((await seen()).areas.map(({ state, measured: all }) => [state, all.length])).toEqual([['kept_back', 0], ['kept_back', 0]])
    expect(Array.from(await db()`select judges from studio_runtime_areas where runtime_id = ${made.id} and judges is not null`)).toEqual([])
  })

  test('a number that is no number, or a name in the place of a digest, is refused', async () => {
    const made = await runtime()
    for (const wrong of [{ digest: SECRET }, { right: -1 }, { costUsd: 'much' }]) {
      const { status } = await made.send('POST', '/now', JSON.stringify({ keepsBack: [], areas: [{ id: 'finance', waiting: null, budget: null, judges: [judge([{ digest: 'a'.repeat(64), ...counts, at: AT, ...wrong } as StudioLinkJudge['measured'][number]])] }] }))
      expect([wrong, status]).toEqual([wrong, 400])
    }
  })
})

describe('somebody lets a Runtime measure a rule', () => {
  test('the rules of the version go there locked, without those of the project; the numbers come back, and everybody sees them at once', async () => {
    await s.save({ content: { judged: JUDGED } })
    const made = await runtime()
    await tells(made, { 'try-out': [judge()] })
    const page = measure(made, { rules: 'draft', rule: `own/${SECRET}` })
    const { order, asked } = await taken(made)
    expect(asked).toMatchObject({ text: '', measure: { rule: `own/${SECRET}` }, organization: { content: { judged: { sets: { finance: ['promises-return'] } } } }, ofPackage: null })
    expect(asked.measure).not.toHaveProperty('again')
    await answers(made, order, measured(`own/${SECRET}`, {}, { of: 2, right: 1, missed: 1, wrongAlarms: 0 }))
    const { status, body: said, text } = await page
    expect([status, status === 200 ? '' : text]).toEqual([200, ''])
    expect(StudioRuleMeasured.parse(said)).toEqual({ rules: { number: 1, state: 'draft' }, rule: `own/${SECRET}`, texts: 2, problem: null, measure: { ...counts, of: 2, right: 1, missed: 1, wrongAlarms: 0, verdict: 'few', at: AT } })
    // whoever approves the draft reads it without a word from the Runtime
    expect((await seen('draft')).areas[0]).toMatchObject({ area: 'try-out', measured: [{ rule: `own/${SECRET}`, measure: { right: 1 } }] })
    expect(Array.from(await db()`select 1 from studio_runtime_orders where org_id = ${orgA()} and kind = 'text'`)).toEqual([])
    // measured again, the new numbers take the place of the old ones
    const again = measure(made, { rules: 'draft', rule: `own/${SECRET}`, again: true })
    const next = await taken(made)
    expect(next.asked.measure).toEqual({ rule: `own/${SECRET}`, again: true })
    await answers(made, next.order, measured(`own/${SECRET}`, {}, { of: 2, right: 2, missed: 0, wrongAlarms: 0 }))
    expect((await again).status).toBe(200)
    expect((await seen('draft')).areas[0]!.measured.map(({ measure: { right } }) => right)).toEqual([2])
  })

  test('no word of the rule is in the record, in the log or in a table', async () => {
    await s.save({ content: { judged: JUDGED } })
    const made = await runtime()
    await tells(made, { 'try-out': [judge()] })
    const page = measure(made, { rules: 'draft', rule: `own/${SECRET}` })
    await answers(made, (await taken(made)).order, measured(`own/${SECRET}`))
    expect((await page).status).toBe(200)
    const tables: Array<{ name: string }> = await db()`select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'p') and (c.relname like 'studio%' or c.relname like 'audit%')`
    for (const { name } of tables) expect([name, (await db().unsafe(`select 1 from "${name}" t where t::text like '%Quetzalcoatl%' limit 1`)).length]).toEqual([name, 0])
  })

  test('a model that is away, an area without one, and a Runtime that keeps the numbers back: each says so, and no number is kept', async () => {
    await s.signed({ content: { judged: JUDGED } })
    const made = await runtime()
    await tells(made, { 'try-out': [judge()] })
    const ends: Array<[RuleMeasures, object]> = [
      [measured('promises-return', { isAway: true }, null), { measure: null, problem: 'away' }], [measured('promises-return', { model: null }, null), { measure: null, problem: 'no_model' }],
      // some texts were judged before it went away
      [measured('promises-return', { isAway: true }, { of: 8, right: 8, missed: 0, wrongAlarms: 0 }), { measure: { of: 8 }, problem: 'away' }],
    ]
    for (const [answer, says] of ends) {
      const page = measure(made)
      await answers(made, (await taken(made)).order, answer)
      expect((await page).body).toMatchObject(says)
    }
    await tells(made, {}, ['quality'])
    const page = measure(made)
    await answers(made, (await taken(made)).order, measured('promises-return'))
    expect((await page).body).toMatchObject({ measure: { right: 48 } })
    expect((await seen()).areas.map(({ state, measured: all }) => [state, all.length])).toEqual([['kept_back', 0], ['kept_back', 0]])
  })

  test('the money of a Runtime that keeps back what its models cost is shown to whoever asked, and kept nowhere', async () => {
    await s.signed({ content: { judged: JUDGED } })
    const made = await runtime()
    await tells(made, { 'try-out': [judge([], { prices: null })] }, ['cost'])
    const page = measure(made)
    await answers(made, (await taken(made)).order, measured('promises-return'))
    expect((await page).body.measure.costUsd).toBe('0.012')
    expect((await seen()).areas[0]!.measured[0]!.measure).toMatchObject({ right: 48, costUsd: null })
  })

  test('what cannot be measured says why, and no order goes out: a rule that is not there, one without texts, an area for real work, a project of nobody, somebody who may not', async () => {
    await s.signed({ content: { judged: { ...JUDGED, own: [{ ...DISCOUNTS, against: DISCOUNTS.against.slice(0, 3) }] } } })
    const made = await runtime()
    await tells(made, { 'try-out': [judge()] })
    const refused = async (over: object, who?: Person) => {
      const { status, body } = await measure(made, over, who)
      return [status, body.error.details?.reason ?? body.error.code]
    }
    expect(await refused({ rule: 'medical-advice' })).toEqual([409, 'changed'])
    expect(await refused({ rule: `own/${SECRET}` })).toEqual([400, 'no_texts'])
    expect(await refused({ area: REAL_AREA.id })).toEqual([409, 'area_not_for_tests'])
    expect(await refused({ projectId: crypto.randomUUID() })).toEqual([404, 'not_found'])
    expect((await refused({}, A.viewer))[0]).toBe(403)
    expect(Array.from(await db()`select 1 from studio_runtime_orders where org_id = ${orgA()}`)).toEqual([])
    // a Runtime of before looks at the empty text, and says nothing of a measure
    const page = measure(made)
    await answers(made, (await taken(made)).order)
    expect((await page).body.error).toMatchObject({ code: 'conflict', details: { reason: 'runtime_too_old' } })
  })
})
