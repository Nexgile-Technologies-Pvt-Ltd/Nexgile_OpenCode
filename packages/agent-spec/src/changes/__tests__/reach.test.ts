/**
 * What a step decides from, and what it keeps from being done. The person who approves a release reads the weight of each change, so nothing
 * that leads to an action may be called neutral. That the engine agrees was tried with every template (#1605).
 */
import { describe, expect, test } from 'bun:test'
import { example } from '../../files/__tests__/helpers.ts'
import { readPackage } from '../../files/index.ts'
import type { AgentPackage, Step, Workflow } from '../../schema/index.ts'
import { describeChanges, type Change, type Risk, type Version } from '../index.ts'

const model = readPackage(example('v1/refund')).package.model
const flow = model.workflows.refund!
const version = (over: Partial<AgentPackage>): Version => ({ model: { ...model, ...over }, files: new Map(), broken: new Set() })
const line = ({ risk, key, kind, inside }: Change) => [risk, key, kind, ...inside.map(({ what, id }) => id ?? what)].join(' ')
const opposite: Record<Risk, Risk> = { riskier: 'safer', safer: 'riskier', neutral: 'neutral', unclear: 'unclear' }
/** What is said about this change. The way back has to say the opposite. */
function between(before: Version, after: Version): string[] {
  const there = describeChanges(before, after).changes
  expect(describeChanges(after, before).changes.map(({ risk }) => opposite[risk]).sort()).toEqual(there.map(({ risk }) => risk).sort())
  return there.map(line)
}
const steps = (...list: object[]): Workflow => ({ ...flow, steps: list as Step[], output: {} })
const says = (before: Workflow, after: Workflow, more: Record<string, Workflow> = {}) => between(version({ workflows: { refund: before, ...more } }), version({ workflows: { refund: after, ...more } }))

const read = (id: string, invoiceId: string, more: object = {}) => ({ id, title: id, kind: 'read', read: 'get-invoice', with: { invoiceId }, ...more })
const rule = (id: string, status: string, more: object = {}) => ({ id, title: id, kind: 'rule', rule: 'refund-allowed', with: { status }, ...more })
const book = (id: string, more: object = {}) => ({ id, title: id, kind: 'action', action: 'book-refund', with: { invoiceId: '${input.invoiceId}' }, ...more })
const end = (id: string, more: object = {}) => ({ id, title: id, kind: 'end', result: id, ...more })
const wait = (id: string, more: object) => ({ id, title: id, kind: 'wait', ...more })
const choose = (id: string, when: string, inside: object[], otherwise: object[] = []) => ({ id, title: id, kind: 'choose', branches: [{ id: 'one', title: 'One', when, steps: inside }], otherwise: { steps: otherwise } })
const ask = (id: string, more: object = {}) => ({ id, title: id, kind: 'ask', to: 'role:finance-lead', question: 'May it be paid?', form: [{ id: 'ok', label: 'May it?', kind: 'choice', options: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] }], deadline: '1d', ...more })

describe('what a rule and a person decide from', () => {
  test('the input of a rule, also in a workflow where the rule stands alone', () => {
    expect(says(steps(rule('decide', '${steps.look.output.status}')), steps(rule('decide', 'paid')))).toEqual(['unclear step.with changed decide status'])
  })

  test('the question, its choices and their labels', () => {
    const after = (more: object) => steps(ask('person', more), book('pay', { when: "${steps.person.output.ok} == 'yes'" }))
    const before = after({})
    expect(says(before, after({ question: 'Is it a nice day?' }))).toEqual(['unclear step.question changed person'])
    const turned = [{ id: 'ok', label: 'May it?', kind: 'choice', options: [{ value: 'yes', label: 'No' }, { value: 'no', label: 'Yes' }] }]
    expect(says(before, after({ form: turned }))).toEqual(['unclear form_field.options changed person ok'])
    // nobody uses this answer
    expect(says(steps(ask('person')), steps(ask('person', { form: turned })))).toEqual(['neutral form_field.options changed person ok'])
  })

  test('the columns that a table is read with', () => {
    const table = (columns: Record<string, string>) => version({ reads: { ...model.reads, 'get-invoice': { ...model.reads['get-invoice']!, call: { table: 'invoices', columns, limit: 1 } } } })
    expect(between(table({ status: 'STATE' }), table({ status: 'OLD_STATE' }))).toEqual(['unclear call.columns changed status'])
  })
})

describe('what a step hands on', () => {
  const [mine, other] = ['${input.invoiceId}', 'inv-1']
  const asked = (...behind: object[]) => says(steps(read('look', mine), ...behind), steps(read('look', other), ...behind))

  test('is neutral when nobody acts or decides with it', () => {
    expect(asked()).toEqual(['neutral step.with changed look invoiceId'])
    expect(asked(read('next', '${steps.look.output.invoiceId}'))).toEqual(['neutral step.with changed look invoiceId'])
    // the action takes nothing of it, and the message at the end is only read
    expect(asked(book('pay'), end('done', { message: 'Paid: ${steps.look.output.invoiceId}' }))).toEqual(['neutral step.with changed look invoiceId'])
  })

  test('is unclear when it reaches an action, a rule, a question or a condition', () => {
    const use = '${steps.look.output.status}'
    for (const behind of [
      [book('pay', { with: { invoiceId: use } })],
      [rule('decide', use)],
      [ask('person', { question: `The invoice is ${use}. May it be paid?` })],
      [book('pay', { when: `${use} == 'open'` })],
      [choose('which', `${use} == 'open'`, [book('pay')])],
      [{ id: 'all', title: 'All', kind: 'each', items: use, at_once: 1, max: 5, steps: [book('pay')] }],
      // through another read, and through the result of a loop
      [read('next', use), book('pay', { with: { invoiceId: '${steps.next.output.invoiceId}' } })],
      [{ id: 'all', title: 'All', kind: 'each', items: '${input.list}', at_once: 1, max: 5, steps: [read('one', 'x')], output: { status: use } }, rule('decide', '${steps.all.output}')],
    ]) expect(asked(...behind)).toEqual(['unclear step.with changed look invoiceId'])
  })

  test('the result of a loop counts when somebody uses it', () => {
    const loop = (status: string) => ({ id: 'all', title: 'All', kind: 'each', items: '${input.list}', at_once: 1, max: 5, steps: [rule('check', '${item.status}')], output: { allowed: status } })
    const pay = { id: 'pay-all', title: 'Pay', kind: 'each', items: '${steps.all.output}', at_once: 1, max: 5, steps: [book('pay', { when: '${item.allowed}' })] }
    expect(says(steps(loop('${steps.check.output.allowed}'), pay), steps(loop('true'), pay))).toEqual(['unclear step.output changed all allowed'])
    expect(says(steps(loop('${steps.check.output.allowed}')), steps(loop('true')))).toEqual(['neutral step.output changed all allowed'])
  })

  test('the output of a workflow counts when another one starts it, and with it what leads there', () => {
    const inner = (status: string, invoiceId = mine): Workflow => ({ ...steps(read('look', invoiceId)), output: { status } })
    const outer: Workflow = { ...steps({ id: 'ask-it', title: 'Ask', kind: 'workflow', workflow: 'refund', with: {} }, book('pay', { when: "${steps.ask-it.output.status} == 'open'" })), id: 'outer' }
    expect(says(inner('${steps.look.output.status}'), inner('open'), { outer })).toEqual(['unclear workflow.output changed status'])
    expect(says(inner('${steps.look.output.status}'), inner('${steps.look.output.status}', other), { outer })).toEqual(['unclear step.with changed look invoiceId'])
    expect(says(inner('${steps.look.output.status}'), inner('open'))).toEqual(['neutral workflow.output changed status'])
  })

  test('which of two reads is asked, and whether it is done at all', () => {
    const behind = rule('decide', '${steps.look.output.status}')
    expect(says(steps(read('look', mine), behind), steps(read('look', mine, { read: 'get-refund' }), behind))).toEqual(['unclear step.read changed look'])
    expect(says(steps(read('look', mine), behind), steps(read('look', mine, { when: '${input.isLarge}' }), behind))).toEqual(['unclear step.when added look'])
    expect(says(steps(read('look', mine)), steps(read('look', mine, { when: '${input.isLarge}' })))).toEqual(['neutral step.when added look'])
  })

  test('two steps that name each other end as well', () => {
    expect(says(steps(read('a', '${steps.b.output.invoiceId}'), read('b', '${steps.a.output.invoiceId}')), steps(read('a', 'x'), read('b', '${steps.a.output.invoiceId}')))).toEqual(['neutral step.with changed a invoiceId'])
  })
})

describe('what keeps an action from being done', () => {
  const [often, seldom] = ['${input.amount} > 100', '${input.amount} > 900']

  test('an end in a branch before it', () => {
    expect(says(steps(choose('clear', often, [end('no')]), book('pay')), steps(choose('clear', seldom, [end('no')]), book('pay')))).toEqual(['riskier branch.when changed clear one'])
    expect(says(steps(choose('clear', often, [end('no')]), book('pay')), steps(choose('clear', often, []), book('pay')))).toEqual(['riskier step removed no'])
    // deep inside, with the action behind the outermost step
    const deep = (when: string) => steps(choose('outer', '${input.isLarge}', [choose('clear', when, [end('no')])]), book('pay'))
    expect(says(deep(often), deep(seldom))).toEqual(['riskier branch.when changed clear one'])
  })

  test('an end behind which nothing is done', () => {
    expect(says(steps(book('pay'), choose('clear', often, [end('no')])), steps(book('pay'), choose('clear', seldom, [end('no')])))).toEqual(['neutral branch.when changed clear one'])
    // the one beside the action in its own branch does not make the branch a guard
    const inBranch = (when: string) => steps(choose('clear', when, [book('pay'), end('paid')], [end('not')]))
    expect(says(inBranch(seldom), inBranch(often))).toEqual(['riskier branch.when changed clear one'])
    // the run stops after a failure in any case
    const failing = (message: string) => steps(read('look', 'x', { on_failure: { steps: [end('no', { message })], then: 'stop' } }), book('pay'))
    expect(says(failing('No.'), failing('Not found.'))).toEqual(['neutral step.message changed no'])
  })

  test('a wait before it: for a day, and for an event', () => {
    const order = (...first: object[]) => steps(...first, book('pay'))
    const event = (more: object = {}) => wait('back', { event: 'goods-are-back', key: '${input.invoiceId}', deadline: '9d', ...more })
    expect(says(order(event()), order())).toEqual(['riskier step removed back'])
    expect(says(order(event()), order(event({ event: 'letter-came' })))).toEqual(['unclear step.event changed back'])
    expect(says(order(event()), order(event({ key: 'x' })))).toEqual(['unclear step.key changed back'])
    expect(says(order(wait('rest', { for: '14d' })), order(wait('rest', { for: '1h' })))).toEqual(['riskier step.for changed rest'])
    expect(says(order(wait('rest', { until: '${input.day}' })), order(wait('rest', { until: '${input.other}' })))).toEqual(['unclear step.until changed rest'])
  })

  test('a wait that no action waits for', () => {
    const [long, short] = [wait('rest', { for: '14d' }), wait('rest', { for: '1h' })]
    expect(says(steps(book('pay'), long), steps(book('pay'), short))).toEqual(['neutral step.for changed rest'])
    expect(says(steps(long, book('pay', { after: [] })), steps(short, book('pay', { after: [] })))).toEqual(['neutral step.for changed rest'])
    expect(says(steps(long), steps())).toEqual(['neutral step removed rest'])
  })
})

describe('the shape of a value on its way to an action', () => {
  const shape = (amount: object) => ({ type: 'object', properties: { amount: { type: 'string', format: 'decimal', ...amount } } }) as never
  const [low, high] = [{ maximum: '100' }, { maximum: '9000' }]
  const pkg = (over: Partial<AgentPackage>, ...list: object[]) => version({ workflows: { refund: steps(...list) }, ...over })
  const looking = (amount: object, ...list: object[]) => pkg({ reads: { ...model.reads, 'get-invoice': { ...model.reads['get-invoice']!, output: shape(amount) } } }, ...list)

  test('a larger number in what a read gives, when a rule decides with it', () => {
    const list = [read('look', 'x'), rule('decide', '${steps.look.output.status}')]
    expect(between(looking(low, ...list), looking(high, ...list))).toEqual(['unclear data.maximum changed output amount'])
    expect(between(looking(low, ...list), looking({}, ...list))).toEqual(['unclear data.maximum removed output amount'])
    // only the letter at the end shows it
    expect(between(looking(low, read('look', 'x')), looking(high, read('look', 'x')))).toEqual(['neutral data.maximum changed output amount'])
    expect(between(looking({}, ...list), looking({ title: 'The amount' }, ...list))).toEqual(['neutral data.title added output amount'])
    // a longer one was refused before, and the run stopped there
    expect(between(looking({ maxLength: 5 }, ...list), looking({ maxLength: 50 }, ...list))).toEqual(['unclear data.maxLength changed output amount'])
  })

  test('a value that may be missing or empty, but not one that is there or gone: what uses it changes too, or the check finds it', () => {
    const list = [read('look', 'x'), rule('decide', '${steps.look.output.status}')]
    const free = { ...shape({}) as object, required: ['amount'] }
    const strict = pkg({ reads: { ...model.reads, 'get-invoice': { ...model.reads['get-invoice']!, output: free as never } } }, ...list)
    expect(between(strict, looking({}, ...list))).toEqual(['unclear data.required removed output amount'])
    expect(between(looking({}, ...list), looking({ nullable: true }, ...list))).toEqual(['unclear data.nullable changed output amount'])
    const empty = pkg({ reads: { ...model.reads, 'get-invoice': { ...model.reads['get-invoice']!, output: { type: 'object', properties: {} } } } }, ...list)
    expect(between(looking({}, ...list), empty)).toEqual(['neutral data.field removed output amount'])
  })

  test('in the input of a rule, in the input of a workflow that acts, and in what an agent says to one who decides', () => {
    const ofRule = (amount: object, ...list: object[]) => pkg({ rules: { 'refund-allowed': { ...model.rules['refund-allowed']!, input: shape(amount) } } }, ...list)
    expect(between(ofRule(low, rule('decide', 'x')), ofRule(high, rule('decide', 'x')))).toEqual(['unclear data.maximum changed input amount'])
    const ofFlow = (amount: object, ...list: object[]) => version({ workflows: { refund: { ...steps(...list), input: shape(amount) } } })
    expect(between(ofFlow(low, book('pay')), ofFlow(high, book('pay')))).toEqual(['unclear data.maximum changed input amount'])
    expect(between(ofFlow(low, read('look', 'x')), ofFlow(high, read('look', 'x')))).toEqual(['neutral data.maximum changed input amount'])
    const letter = { id: 'letter', title: 'Letter', kind: 'agent', agent: 'letter-reader', with: {} }
    const ofAgent = (amount: object, ...list: object[]) => pkg({ agents: { 'letter-reader': { ...model.agents['letter-reader']!, output: shape(amount) } } }, letter, ...list)
    const use = rule('decide', '${steps.letter.output.amount}')
    expect(between(ofAgent(low, use), ofAgent(high, use))).toEqual(['unclear data.maximum changed output amount'])
    expect(between(ofAgent(low), ofAgent(high))).toEqual(['neutral data.maximum changed output amount'])
  })

  test('of a read that only an agent uses, or its helper, or the check of an action', () => {
    const letter = { id: 'letter', title: 'Letter', kind: 'agent', agent: 'letter-reader', with: {} }
    const use = rule('decide', '${steps.letter.output.amount}')
    const agent = model.agents['letter-reader']!
    const by = (amount: object, agents: AgentPackage['agents'], ...list: object[]) => version({ ...looking(amount, letter, ...list).model, agents })
    const helped = { 'letter-reader': { ...agent, tools: [], team: { helpers: [{ agent: 'helper' }] } }, helper: { ...agent, id: 'helper', tools: ['read:get-invoice'] } } as unknown as AgentPackage['agents']
    for (const agents of [{ 'letter-reader': { ...agent, tools: ['read:get-invoice'] } }, helped]) {
      expect(between(by(low, agents, use), by(high, agents, use))).toEqual(['unclear data.maximum changed output amount'])
      expect(between(by(low, agents), by(high, agents))).toEqual(['neutral data.maximum changed output amount'])
    }
    const checked = (amount: object) => version({ reads: { ...model.reads, 'get-refund': { ...model.reads['get-refund']!, output: shape(amount) } } })
    expect(between(checked(low), checked(high))).toEqual(['unclear data.maximum changed output amount'])
  })
})

describe('the rest of a package', () => {
  test('a rule, a read and an object hold longer, as an action does', () => {
    const until = (day: string | null) => ({ valid: { from: '2027-01-01', until: day } })
    for (const [part, id, name] of [['rules', 'refund-allowed', 'entry.valid.until'], ['reads', 'get-invoice', 'entry.valid.until'], ['objects', 'invoice', 'entry.valid.until'], ['actions', 'book-refund', 'entry.valid.until']] as const) {
      const holding = (day: string | null) => version({ [part]: { ...model[part], [id]: { ...model[part][id]!, ...until(day) } } })
      expect([part, between(holding('2027-12-31'), holding(null))]).toEqual([part, [`riskier ${name} changed`]])
      expect([part, between(holding('2027-12-31'), holding('2027-06-30'))]).toEqual([part, [`safer ${name} changed`]])
    }
  })

  test('what a schedule starts, and how often', () => {
    const at = (cron: string, input: object, ...list: object[]): Workflow => ({ ...steps(...list), triggers: [{ id: 'night', kind: 'schedule', cron, input }] as Workflow['triggers'] })
    expect(says(at('0 6 * * *', { list: 'a' }, book('pay')), at('* * * * *', { list: 'b' }, book('pay')))).toEqual(['unclear trigger.cron changed night', 'unclear trigger.input changed night list'])
    expect(says(at('0 6 * * *', { list: 'a' }, read('look', 'x')), at('* * * * *', { list: 'b' }, read('look', 'x')))).toEqual(['neutral trigger.cron changed night', 'neutral trigger.input changed night list'])
  })
})

describe('the working days of a word of the map', () => {
  const word = { id: 'working-day', title: 'Working day', description: 'D', state: 'approved', source: { kind: 'person', ref: 'P' }, owner: 'role:o' }
  const days = (working_days: object) => version({ words: { [word.id]: { ...word, working_days } } as unknown as AgentPackage['words'] })
  const week = ['mon', 'tue', 'wed', 'thu', 'fri']

  test('are the same when somebody only writes them in another way', () => {
    expect(between(days({}), days({ week }))).toEqual([])
    expect(between(days({ week, holidays: 'de-be' }), days({ week: week.toReversed(), holidays: 'de-be' }))).toEqual([])
    expect(between(days({ days_off: ['2026-12-24', '2026-12-31'] }), days({ days_off: ['2026-12-31', '2026-12-24'] }))).toEqual([])
  })
  test('are other ones with a day, a place or a day off more', () => {
    for (const more of [{ week: [...week, 'sat'] }, { holidays: 'de-be' }, { days_off: ['2026-12-24'] }]) expect(between(days({}), days(more))).toEqual(['unclear map_word.working_days changed'])
  })
})
