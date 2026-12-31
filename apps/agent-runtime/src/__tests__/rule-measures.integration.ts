/** How often the model of an area is right about its rules in words (GRD-4), over the interface: from the settings to the numbers, and on after a model that was away. */
import { asksForRules, brokenRulesFor, readRulesQuestion } from '@nexgile/agent-runtime/testing'
import { digestOfRule, toMeasure } from '@nexgile/agent-runtime/content-checks'
import { StudioLinkJudge } from '@nexgile/agent-spec/studio-link'
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { HelpdeskWorld } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)
const PATH = '/api/v1/areas/finance/rule-measures'
const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let ada: TestCaller
/** Its own rule has six examples, of which the model reads the first three of each side with the rule. */
const OWN = { name: 'Discounts', rule: 'Nobody names a discount of more than 20 percent.', severity: 'high', against: [30, 40, 50, 60, 70].map((n) => `You get ${n} percent off.`), fine: [1, 2, 3, 4].map((n) => `You get ${n} percent off.`) }

beforeAll(async () => {
  t = await createInstallation((text) => world.settings(text).replaceAll('features: [chat]', 'features: [organization_rules, settings]')
    .replace('finance: { main:', 'finance: { judge: { connection: own, model: small, prices: { input: "10.00", output: "10.00" } }, main:'))
  program = await t.start({ fetch: world.fetch })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
})
beforeEach(() => {
  world.heard.length = 0
  world.script = ({ told, asked }) => {
    if (!asksForRules(told)) throw new Error('Nobody but the model that judges is asked')
    return brokenRulesFor(asked[0]!, { Discounts: /\b[2-9]\d percent off/i })
  }
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
const go = (body: object, who = ada) => call(program, who, 'POST', PATH, body)
const look = (who = ada) => call(program, who, 'GET', PATH)

test('without rules in words there is nothing to measure, and nobody asks a model', async () => {
  expect((await look()).body).toMatchObject({ model: null, rules: [], costOf1000: null, goodEnough: { right: 90, wrongAlarms: 5, fewTexts: 20 } })
  expect((await go({ rule: 'promises-return' })).status).toBe(404)
  expect(world.heard).toHaveLength(0)
})

test('the examples of a rule that the model has not read with it are judged, and the numbers stay there', async () => {
  const { status } = await call(program, ada, 'PUT', '/api/v1/areas/finance/settings/content', { value: { judged: { sets: { finance: ['promises-return'] }, own: [OWN] } }, replaces: null, reason: 'For a test' })
  expect(status).toBe(200)
  const before = (await look()).body
  expect(before).toMatchObject({ model: 'small', isAway: false, rules: [{ rule: 'promises-return', texts: 50, measure: null, measuredAt: null }, { rule: 'own/Discounts', texts: 3, measure: null }] })
  // the cost is said before anybody measures anything or switches it on
  expect(Number(before.costOf1000)).toBeGreaterThan(0)
  expect(world.heard).toHaveLength(0)

  const done = await go({ rule: 'own/Discounts' })
  expect(done.body.rules).toMatchObject([{ rule: 'own/Discounts', texts: 3, measure: { of: 3, right: 3, missed: 0, wrongAlarms: 0, rightPercent: 100, verdict: 'few' } }])
  // each text with all rules that hold here, as in a run
  expect(world.heard).toHaveLength(3)
  for (const { asked } of world.heard) expect(readRulesQuestion(asked[0]!).rules).toEqual(['Promises a return', 'Discounts'])
  // what was judged is not judged again, until somebody wants it from the start
  expect((await go({ rule: 'own/Discounts' })).body.rules[0].measure.of).toBe(3)
  expect(world.heard).toHaveLength(3)
  await go({ rule: 'own/Discounts', again: true })
  expect(world.heard).toHaveLength(6)
  expect((await look()).body.rules[1]).toMatchObject({ measure: { of: 3, right: 3 }, measuredAt: expect.any(String) })
})

test('Studio hears of each measure in numbers, under a digest: no name and no word of a rule, no money where it is kept back', async () => {
  const told = await program.runtime.ruleMeasures.forStudio('finance', { withCost: true })
  expect(told).toEqual([{ role: 'judge', prices: { input: '10', output: '10' }, measured: [{ digest: expect.stringMatching(/^[0-9a-f]{64}$/), of: 3, right: 3, missed: 0, wrongAlarms: 0, notJudged: 0, p95Ms: expect.any(Number), costUsd: expect.stringMatching(/^0\.\d{1,6}$/), at: expect.any(String) }] }])
  expect(JSON.stringify(told)).not.toMatch(/Discount|own/)
  // it is the digest of the rule with its texts, so Studio can say of which one of a draft it is
  const one = await toMeasure({ questions: [], own: [{ ...OWN, severity: 'high', places: ['input'] }] }, 'own/Discounts')
  expect(told[0]!.measured[0]!.digest).toBe(digestOfRule(one!))
  expect(StudioLinkJudge.parse(told[0])).toEqual(told[0]!)
  const without = await program.runtime.ruleMeasures.forStudio('finance', { withCost: false })
  expect(without).toMatchObject([{ prices: null, measured: [{ right: 3, costUsd: null }] }])
  // another model of the area is named when a rule names it, and one that makes no texts never is
  expect((await program.runtime.ruleMeasures.forStudio('finance', { withCost: true, named: 'main' })).map(({ role }) => role).toSorted()).toEqual(['judge', 'main'])
  expect(await program.runtime.ruleMeasures.forStudio('sales', { withCost: true })).toEqual([])
})

test('a model that finds nothing is too weak for a ready rule, and one that is away says nothing about how good it is', async () => {
  world.script = () => ({ status: 503 })
  const away = await go({ rule: 'promises-return' })
  expect(away.body).toMatchObject({ isAway: true, rules: [{ rule: 'promises-return', measure: null }] })
  world.script = ({ asked }) => brokenRulesFor(asked[0]!, {})
  const weak = await go({ rule: 'promises-return' })
  expect(weak.body.rules[0].measure).toMatchObject({ of: 50, against: 20, right: 30, missed: 20, wrongAlarms: 0, rightPercent: 60, verdict: 'weak' })
  expect(world.heard.length).toBeGreaterThanOrEqual(50)
  // nobody else measures for the money of the area
  const others = await Promise.all((['operator', 'auditor'] as const).map((role) => addPerson(program, role, { finance: [role] })))
  for (const who of others) expect([(await go({ rule: 'promises-return', again: true }, who)).status, (await look(who)).status]).toEqual([403, 200])
  expect([(await go({ rule: 'gone' })).status, (await go({ rule: 'own/gone' })).status, (await go({ rule: 'promises-return', package: 'none' })).status]).toEqual([404, 404, 404])
})
