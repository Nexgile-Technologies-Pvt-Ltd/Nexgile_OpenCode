/** Which rules may decide in a run (#1453), with the area, the release and the states of its entries in PostgreSQL. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { flow } from '../../interpreter/__tests__/made-up.ts'
import { setEntryState, sha256 } from '../../store/index.ts'
import { ScriptedModel } from '../../testing/index.ts'
import { RunsWorld } from './world.ts'

const DECIDES = '- { id: may, title: May it be paid back, kind: rule, rule: refund-allowed, with: { amount: "1.00", status: paid } }'
const ASKS = '- { id: may, title: May it be paid back, kind: rule, rule: goodwill, with: { invoiceId: R-1 } }'
const AGENT = '- { id: may, title: May it be paid back, kind: agent, agent: letter-reader, with: { invoiceId: R-1, letter: Please. } }'
const APPROVED = sha256('the rule as it was approved')
const LAST_DAY = { from: '2027-01-01', until: '2027-12-31' }
const OVER = 'It held until 2027-12-31, and it is 2028-01-01.'
const NEXT = `${OVER} Its owner has to name a later day in a new version. When that one is active, this step can be tried again.`
let w: RunsWorld
/** The clock goes forwards only, as for the engine. */
const isNow = (day: string) => w.clock.forward(Math.max(0, new Date(day).getTime() - w.clock.now().getTime()))

beforeAll(async () => {
  w = await RunsWorld.open()
}, 30_000)
afterAll(() => w?.drop())

/** The workflow is in Auckland, where the day begins twelve hours before the one of the area. */
function made(steps: string): AgentPackage {
  const pkg = structuredClone(flow(steps))
  pkg.workflows.flow!.time_zone = 'Pacific/Auckland'
  pkg.agents['letter-reader']!.tools = ['rule:refund-allowed']
  for (const id of ['refund-allowed', 'goodwill']) Object.assign(pkg.rules[id]!, { valid: LAST_DAY, approved: { by: 'person:lea', at: '2027-01-01T08:00:00Z', digest: APPROVED } })
  return pkg
}
const says = (why: string, rule = 'refund-allowed') => ({ result: 'failed', problem: { code: 'rule_not_in_use', message: `The rule "${rule}" cannot be used. ${why}` } })
const run = async (steps: string) => {
  const runId = await w.start(made(steps))
  return { runId, end: await w.over(runId) }
}
const state = (entry: string, digest: string, to: 'outdated' | 'draft' | 'approved') =>
  w.t.store.inArea('finance', (tx) => setEntryState(tx, { package: 'refund', entry, digest, state: to, reason: 'its document is another one now', at: w.clock.now() }))

async function agentAsks(why: string | null) {
  const model = (w.outside.models = new ScriptedModel([{ calls: [{ name: 'refund-allowed', input: { amount: '1.00', status: 'paid' } }] }, '{"amount":"1.00","reason":"late"}']))
  const { runId, end } = await run(AGENT)
  expect(end).toMatchObject({ result: 'done' })
  const [answer] = model.requests[1]!.messages.filter(({ role }) => role === 'tool')
  if (why === null) expect(answer).toMatchObject({ isError: false })
  else expect(answer).toMatchObject({ isError: true, text: `The rule "refund-allowed" cannot be used. ${why} Never decide it yourself: say in your answer that this is not decided.` })
  expect(await w.events(runId, 'rule.decided')).toHaveLength(why === null ? 1 : 0)
}

test('a rule that became outdated after the release decides nothing, and nobody is asked, until its owner has confirmed it', async () => {
  isNow('2027-06-01T08:00:00Z')
  for (const [rule, steps] of [['refund-allowed', DECIDES], ['goodwill', ASKS]] as const) {
    await state(`rule/${rule}`, sha256('any content'), 'outdated')
    const { runId, end } = await run(steps)
    expect(end).toMatchObject(says('Its source has changed since it was approved.', rule))
    expect(await w.events(runId, 'rule.decided')).toEqual([])
    expect(await w.openQuestion(runId)).toBeNull()
    await state(`rule/${rule}`, APPROVED, 'approved')
  }
  expect((await run(DECIDES)).end).toMatchObject({ result: 'done' })
})

test('while a new version of the rule is a draft, the approved one of the release decides', async () => {
  isNow('2027-06-01T08:00:00Z')
  await state('rule/refund-allowed', sha256('the next version'), 'draft')
  expect((await run(DECIDES)).end).toMatchObject({ result: 'done' })
  await agentAsks(null)
  await state('rule/refund-allowed', APPROVED, 'draft')
  expect((await run(DECIDES)).end).toMatchObject(says('Nobody has approved it yet.'))
  await agentAsks('Nobody has approved it yet.')
  await state('rule/refund-allowed', APPROVED, 'approved')
})

test('an agent hears the same about a rule that it may ask', async () => {
  isNow('2027-06-01T08:00:00Z')
  await agentAsks(null)
  await state('rule/refund-allowed', APPROVED, 'outdated')
  await agentAsks('Its source has changed since it was approved.')
  await state('rule/refund-allowed', APPROVED, 'approved')
})

test('the day of the area decides, and not the one of the workflow', async () => {
  // In Berlin it is still the last day, and in Auckland the next year has begun
  isNow('2027-12-31T22:30:00Z')
  expect((await run(DECIDES)).end).toMatchObject({ result: 'done' })
  isNow('2027-12-31T23:30:00Z')
  const { runId, end } = await run(DECIDES)
  expect(end).toMatchObject(says(NEXT))
  expect((await w.events(runId)).map(({ type }) => type)).toEqual(['run.started', 'step.started', 'step.finished', 'run.finished'])
  expect((await w.events(runId, 'step.finished'))[0]).toMatchObject({ result: 'failed', problem: says(NEXT).problem })
  await agentAsks(NEXT)
})

test('a run that began with an older release decides on when the active one gives the same rule a later day', async () => {
  isNow('2028-01-01T08:00:00Z')
  const next = (edit: (rule: AgentPackage['rules'][string]) => void) => {
    const pkg = made(DECIDES)
    for (const rule of Object.values(pkg.rules)) edit(Object.assign(rule, { valid: { from: LAST_DAY.from, until: '2028-12-31' } }))
    w.active.set('refund', pkg)
  }
  const OTHER = `${OVER} The version that is active now has it with a later day, but it says something else there too, so it does not count for a run that began before. A new run takes it.`
  try {
    next((rule) => (rule.state = 'draft'))
    expect((await run(DECIDES)).end).toMatchObject(says(NEXT))
    next((rule) => (rule.description = 'Only for customers that have been with us for two years.'))
    expect((await run(DECIDES)).end).toMatchObject(says(OTHER))
    // a question to a person is not asked either, and an agent hears the same
    const { runId, end } = await run(ASKS)
    expect([end, await w.openQuestion(runId)]).toMatchObject([says(OTHER, 'goodwill'), null])
    await agentAsks(OTHER)
    next(() => {})
    expect((await run(DECIDES)).end).toMatchObject({ result: 'done' })
    await agentAsks(null)
    // its source has changed as well: more time does not help there
    await state('rule/refund-allowed', APPROVED, 'outdated')
    expect((await run(DECIDES)).end).toMatchObject(says('Its source has changed since it was approved.'))
  } finally {
    await state('rule/refund-allowed', APPROVED, 'approved')
    w.active.clear()
  }
})

test('about a run that is not known, nobody is told that the rule may decide', async () => {
  const scope = { areaId: 'finance', runId: Bun.randomUUIDv7(), caseId: 'c-1', releaseDigest: sha256('a release') }
  await expect(w.services.rules.whyNot(scope, made(DECIDES).rules['refund-allowed']!)).rejects.toThrow(`The run ${scope.runId} is not known here.`)
})
