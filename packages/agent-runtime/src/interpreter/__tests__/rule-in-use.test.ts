/** A step decides only with a rule that somebody has approved and that holds on the day of the step (#1453). */
import { expect, test } from 'bun:test'
import type { Rule } from '@nexgile/agent-spec/schema'
import { MemoryWorkflows } from '../../testing/index.ts'
import { flow } from './made-up.ts'

const DECIDES = '- { id: may, title: May it be paid back, kind: rule, rule: refund-allowed, with: { amount: "1.00", status: paid } }'
const ASKS = '- { id: may, title: May it be paid back, kind: rule, rule: goodwill, with: { invoiceId: R-1 } }'
const YEAR = { from: '2027-01-01', until: '2027-12-31' }

function made(steps: string, change: Partial<Rule> = {}): MemoryWorkflows {
  const pkg = structuredClone(flow(steps, 'output: { allowed: "${steps.may.output.allowed}" }\ndeadline: 400d'))
  for (const id of ['refund-allowed', 'goodwill']) Object.assign(pkg.rules[id]!, { valid: YEAR, ...change })
  return new MemoryWorkflows(pkg)
}
const failed = (why: string, rule = 'refund-allowed') => ({ result: 'failed', output: null, problem: { code: 'rule_not_in_use', message: `The rule "${rule}" cannot be used. ${why}` } })
const DAYS = [
  ['2026-01-15T12:00:00Z', {}, 'It holds from 2027-01-01 on, and it is 2026-01-15.'],
  ['2027-01-15T12:00:00Z', {}, null],
  ['2028-01-15T12:00:00Z', {}, 'It held until 2027-12-31, and it is 2028-01-15.'],
  ['2027-01-15T12:00:00Z', { state: 'draft' }, 'Nobody has approved it yet.'],
  ['2027-01-15T12:00:00Z', { state: 'tested' }, 'Nobody has approved it yet.'],
  ['2027-01-15T12:00:00Z', { state: 'outdated' }, 'Its source has changed since it was approved.'],
  // midnight where the area is, an hour before midnight in UTC
  ['2026-12-31T22:59:59Z', {}, 'It holds from 2027-01-01 on, and it is 2026-12-31.'],
  ['2026-12-31T23:00:00Z', {}, null],
  ['2027-12-31T22:59:59Z', {}, null],
  ['2027-12-31T23:00:00Z', {}, 'It held until 2027-12-31, and it is 2028-01-01.'],
] as const

test.each(DAYS)('at %s with %o', async (at, change, why) => {
  const workflows = made(DECIDES, change)
  await workflows.clock.jump(at)
  expect(await workflows.run('flow')).toMatchObject(why === null ? { result: 'done', output: { allowed: true } } : failed(why))
  // the record says what the step says, and that nothing was decided
  expect(workflows.record.of('run-flow', 'rule.decided')).toHaveLength(why === null ? 1 : 0)
  if (why !== null) expect(JSON.stringify(workflows.record.of('run-flow', 'step.finished'))).toContain(why)
})

test.each(DAYS.filter(([, , why]) => why !== null))('at %s with %o nobody is asked to decide in its place', async (at, change, why) => {
  const workflows = made(ASKS, change)
  await workflows.clock.jump(at)
  expect(await workflows.run('flow')).toMatchObject(failed(why!, 'goodwill'))
  expect(workflows.questions.asked).toEqual([])
})

test('a rule that a person decides is still asked while it holds', async () => {
  const workflows = made(ASKS)
  const run = workflows.run('flow', {}, async ({ questions }) => {
    const [question] = questions.open
    if (!question) return false
    await questions.answer({ areaId: 'finance', questionId: question.questionId, person: 'lea', answer: { allowed: true } })
    return true
  })
  expect(await run).toMatchObject({ result: 'done', output: { allowed: true } })
})

test.each([
  ['2027-12-28T12:00:00Z', 'It held until 2027-12-31, and it is 2028-01-07.'],
  ['2026-12-28T12:00:00Z', null],
])('a run that waits for ten days from %s on decides on the day of the step, and not on its first day', async (at, why) => {
  const workflows = made(`- { id: later, title: Later, kind: wait, for: 10d }\n${DECIDES.replace('kind: rule', 'after: [later], kind: rule')}`)
  await workflows.clock.jump(at)
  expect(await workflows.run('flow')).toMatchObject(why === null ? { result: 'done', output: { allowed: true } } : failed(why))
})

test('a rule whose source has changed since the release decides nothing until its owner has confirmed it', async () => {
  const workflows = made(DECIDES)
  workflows.rules.changed.add('refund-allowed')
  expect(await workflows.run('flow')).toMatchObject(failed('Its source has changed since it was approved.'))
})

test('what was decided stays decided after a stop of the process on a later day', async () => {
  const workflows = made(`${DECIDES}\n- { id: later, title: Later, kind: wait, for: 10d, after: [may] }`)
  await workflows.clock.jump('2027-12-28T12:00:00Z')
  const runId = await workflows.start('flow')
  const result = await workflows.play(runId, async () => {
    if (workflows.record.of(runId, 'rule.decided').length === 0 || workflows.clock.now() > new Date('2028-01-02')) return false
    await workflows.clock.jump('2028-01-03T12:00:00Z')
    workflows.restart()
    return true
  })
  expect(result).toMatchObject({ result: 'done', output: { allowed: true } })
  expect(workflows.record.of(runId, 'rule.decided')).toHaveLength(1)
})
