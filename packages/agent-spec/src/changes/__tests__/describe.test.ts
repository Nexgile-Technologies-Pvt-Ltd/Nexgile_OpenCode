/** Changes in the files of the refund package, as a person makes them, and what is said about each one. */
import { describe, expect, test } from 'bun:test'
import { bytes, example, textOf } from '../../files/__tests__/helpers.ts'
import { placeIn, readPackage } from '../../files/index.ts'
import { partOfPath, type Step } from '../../schema/index.ts'
import { changedWords, describeChanges, type Change, type PackageChanges, type Risk, type Version } from '../index.ts'

const refund = example('v1/refund')
const credit = example('v1/credit')
const [ACTION, WORKFLOW, AGENT, RULE, CONNECTIONS] = ['ontology/actions/book-refund.yaml', 'workflows/refund.yaml', 'agents/letter-reader.yaml', 'ontology/rules/refund-allowed.yaml', 'connections.yaml']
type Files = Map<string, Uint8Array>
type Edit = [from: string, to: string]

/** The package with other words in one file. Each one has to be there. */
function edited(path: string, edits: Edit[], files: Files = refund): Files {
  let text = textOf(files, path)
  for (const [from, to] of edits) {
    if (!text.includes(from)) throw new Error(`"${from}" is not in ${path}`)
    text = text.replaceAll(from, to)
  }
  return new Map(files).set(path, bytes(text))
}
function read(files: Files) {
  const result = readPackage(files)
  if (!result.ok) throw new Error(JSON.stringify(result.problems, null, 2))
  return result.package
}
const between = (before: Files, after: Files): PackageChanges => describeChanges(read(before), read(after))
const line = ({ risk, key, kind, inside }: Change) => [risk, key, kind, ...inside.map(({ what, id }) => id ?? what)].join(' ')
const opposite: Record<Risk, Risk> = { riskier: 'safer', safer: 'riskier', neutral: 'neutral', unclear: 'unclear' }

/** What is said about this edit; the way back has to say the opposite. */
function says(path: string, edits: Edit[], expected: string[], files: Files = refund): Change[] {
  const after = edited(path, edits, files)
  const there = between(files, after)
  expect(there.changes.map(line)).toEqual(expected)
  const back = between(after, files).changes.map(({ risk }) => opposite[risk])
  expect(back.sort()).toEqual(there.changes.map(({ risk }) => risk).sort())
  expect([there.form, there.unreadable]).toEqual([[], []])
  return there.changes
}
const only = (changes: Change[]): Change => {
  expect(changes).toHaveLength(1)
  return changes[0]!
}

const NOTHING = { riskier: 0, unclear: 0, neutral: 0, safer: 0 }

describe('one change is told once', () => {
  test('a word has its own sentence for what it means, and the rest of what every entry has', () => {
    const path = 'ontology/words/takings.yaml'
    const files = new Map(refund).set(path, bytes('id: takings\ntitle: Takings\ndescription: What the shop takes.\nsource: { kind: person, ref: Olivia }\nowner: role:sales-head\nstate: draft\nvalid: { from: "2027-01-01", until: null }\n'))
    says(path, [['What the shop takes.', 'What the shop takes, without tax.']], ['neutral map_word.description changed'], files)
    says(path, [['title: Takings', 'title: Income']], ['neutral entry.title changed'], files)
  })
})

describe('more is riskier, less is safer', () => {
  test('a limit', () => {
    const change = only(says(ACTION, [['max: "5000.00"', 'max: "8000.00"']], ['riskier action.limit changed']))
    expect(change).toEqual({
      key: 'action.limit', kind: 'changed', risk: 'riskier', file: ACTION, part: 'actions', id: 'book-refund', title: 'Book a refund', inside: [], path: { before: ['limit'], after: ['limit'] },
      before: { sum_of: '${input.amount}', currency: 'EUR', max: '5000.00', per: 'day', for: 'agent' },
      after: { sum_of: '${input.amount}', currency: 'EUR', max: '8000.00', per: 'day', for: 'agent' },
    })
    says(ACTION, [['max: "5000.00"', 'max: "4999.999999"']], ['safer action.limit changed'])
    says(ACTION, [['limit: { sum_of: "${input.amount}", currency: EUR, max: "5000.00", per: day, for: agent }', 'limit: { max: none, reason: Trust. }']], ['riskier action.limit.kind changed'])
  })

  test('a limit with the same number and another currency, period or owner', () => {
    says(ACTION, [['currency: EUR, max', 'currency: JPY, max']], ['unclear action.limit changed'])
    says(ACTION, [['per: day', 'per: hour']], ['riskier action.limit changed'])
    says(ACTION, [['per: day', 'per: month']], ['safer action.limit changed'])
    says(ACTION, [['per: day', 'per: case']], ['unclear action.limit changed'])
    says(ACTION, [['for: agent', 'for: area']], ['safer action.limit changed'])
    says(ACTION, [['for: agent', 'for: person']], ['unclear action.limit changed'])
    // 8,000 a month is less than 5,000 a day, and 8,000 a week is not surely more
    says(ACTION, [['max: "5000.00", per: day', 'max: "8000.00", per: month']], ['unclear action.limit changed'])
    says(ACTION, [['max: "5000.00", per: day', 'max: "4000.00", per: month']], ['safer action.limit changed'])
  })

  test('a second limit beside the first one', () => {
    const one = 'limit: { sum_of: "${input.amount}", currency: EUR, max: "5000.00", per: day, for: agent }'
    const two = 'limit: [{ sum_of: "${input.amount}", currency: EUR, max: "5000.00", per: day, for: agent }, { count_of: actions, max: 20, per: day, for: area }]'
    const change = only(says(ACTION, [[one, two]], ['safer action.limit added']))
    expect(change.path).toEqual({ after: ['limit', 1] })
    const files = edited(ACTION, [[one, two]])
    const [more, less] = [edited(ACTION, [['max: 20', 'max: 30']], files), edited(ACTION, [['max: 20', 'max: 10'], ['"5000.00"', '"6000.00"']], files)]
    expect(between(files, more).changes.map(line)).toEqual(['riskier action.limit changed'])
    expect(between(files, less).changes.map(line)).toEqual(['riskier action.limit changed', 'safer action.limit changed'])
  })

  test('an approval', () => {
    says(ACTION, [['> 500"', '> 800"']], ['riskier approval.when changed'])
    says(ACTION, [['"decimal(${input.amount}) > 500"', 'always']], ['safer approval.when changed'])
    says(ACTION, [['"decimal(${input.amount}) > 500"', '"${input.invoiceId} == \'x\'"']], ['unclear approval.when changed'])
    const never: Edit = ['approval: { when: "decimal(${input.amount}) > 500", by: role:finance-lead, deadline: 48h, stand_in: role:finance-head }', 'approval: { when: never, reason: Trust. }']
    const change = only(says(ACTION, [never], ['riskier approval.kind changed']))
    expect(change.after).toEqual({ when: 'never', reason: 'Trust.' })
    says(ACTION, [['deadline: 48h', 'deadline: 72h']], ['riskier approval.deadline changed'])
    says(ACTION, [['deadline: 48h', 'deadline: 48h, people: 2']], ['safer approval.people changed'])
    says(ACTION, [['deadline: 48h', 'deadline: 48h, own: { reason: Few people. }']], ['riskier approval.own added'])
    const place = (more = '', within = '366d', to = '${input.invoiceId}') => `deadline: 48h, as_before: { to: ["${to}"], for: ["\${run.caseId}"], within: ${within}${more} }`
    const from = (text: string) => edited(ACTION, [['deadline: 48h', text]])
    says(ACTION, [['deadline: 48h', place()]], ['safer approval.as_before added'])
    says(ACTION, [['deadline: 48h', 'deadline: 48h, as_before: { to: anywhere, reason: Why not. }']], ['neutral approval.as_before added'])
    says(ACTION, [[place(), 'deadline: 48h']], ['riskier approval.as_before removed'], from(place()))
    says(ACTION, [[place(), place(', first: fine')]], ['riskier approval.as_before changed'], from(place()))
    says(ACTION, [[place(), place(', first: ask')]], ['neutral approval.as_before changed'], from(place()))
    says(ACTION, [[place(), place('', '30d')]], ['safer approval.as_before changed'], from(place()))
    says(ACTION, [[place('', '30d'), place()]], ['riskier approval.as_before changed'], from(place('', '30d')))
    says(ACTION, [[place(), place(', first: fine', '30d')]], ['unclear approval.as_before changed'], from(place()))
    says(ACTION, [[place(), place('', '366d', '${input.amount}')]], ['unclear approval.as_before changed'], from(place()))
    const keepsOut = 'deadline: 48h, never_by: ["${input.invoiceId}"]'
    says(ACTION, [['deadline: 48h', keepsOut]], ['safer approval.never_by added'])
    says(ACTION, [[keepsOut, 'deadline: 48h']], ['riskier approval.never_by removed'], edited(ACTION, [['deadline: 48h', keepsOut]]))
    // whoever asks decides alone: nobody else looks at it, and nobody else reads it
    const [few, alone] = ['deadline: 48h, own: { reason: Few people. }', 'deadline: 48h, own: { reason: Few people., only: true }']
    says(ACTION, [['deadline: 48h', alone]], ['riskier approval.own added'])
    says(ACTION, [[few, alone]], ['unclear approval.own changed'], edited(ACTION, [['deadline: 48h', few]]))
    says(ACTION, [[few, few.replace('Few', 'So few')]], ['neutral approval.own changed'], edited(ACTION, [['deadline: 48h', few]]))
    // who gives up after four days says what holds without it
    says(ACTION, [['deadline: 48h', 'deadline: 48h, give_up: 5d']], ['riskier approval.give_up changed'])
    // only working days count: the same 48 hours take longer
    const [days, hours] = ['deadline: 48h, clock: working_days', 'deadline: 48h, clock: working_hours']
    says(ACTION, [['deadline: 48h', days]], ['riskier approval.clock changed'])
    says(ACTION, [[hours, days]], ['safer approval.clock changed'], edited(ACTION, [['deadline: 48h', hours]]))
  })

  test('what a workflow says to the person about whom it decides', () => {
    const mark = '\ndecides_about:\n  person: the customer who wrote the letter\n  review:\n    by: role:finance-head\n    how: Write to the finance department of the shop within 30 days. Say why you think that the decision is wrong.'
    says('workflows/refund.yaml', [[mark, '']], ['riskier workflow.decides_about removed'])
    says('workflows/refund.yaml', [['within 30 days', 'within 3 days']], ['unclear workflow.decides_about changed'])
  })

  test('an approval by another role is not clear, and one by a person cannot be written', () => {
    says(ACTION, [['by: role:finance-lead', 'by: role:shop-lead']], ['unclear approval.by changed'])
    const person = edited(ACTION, [['by: role:finance-lead', 'by: person:mia@acme.test']])
    const result = readPackage(person)
    expect(result.ok).toBe(false)
    const { changes, unreadable } = describeChanges(read(refund), result.package)
    expect(changes).toEqual([])
    expect(unreadable).toEqual([{ file: ACTION, before: false, after: true }])
    // the role with one person less in it, and the owner of the entry, can
    says(ACTION, [['owner: role:finance-head', 'owner: person:mia@acme.test']], ['neutral entry.owner changed'])
  })

  test('a new agent is riskier when it may act, and when people without an account can talk with it (#2211)', () => {
    const lamps = example('v1/lamp-help')
    const help = 'agents/help.yaml'
    const added = (text: string) => between(refund, new Map(refund).set('agents/second.yaml', bytes(text.replace(/^id: .*$/m, 'id: second')))).changes.filter(({ key }) => key === 'agent').map(line)
    const reads = textOf(lamps, help)
    expect(reads).toMatch(/^mode: read$/m)
    expect(added(reads)).toEqual(['riskier agent added'])
    expect(added(textOf(refund, AGENT))).toEqual(['neutral agent added'])
    expect(added(textOf(refund, AGENT).replace('mode: read', 'mode: act'))).toEqual(['riskier agent added'])
  })

  test('a new workflow that only asks somebody is not called safer, and one that is gone took its question along (#2211)', () => {
    const with_ = new Map(refund).set('workflows/service.yaml', bytes(textOf(example('v1/lamp-help'), 'workflows/service.yaml')))
    const ofWorkflows = ({ changes }: ReturnType<typeof between>) => changes.filter(({ key }) => key === 'workflow').map(line)
    expect(ofWorkflows(between(refund, with_))).toEqual(['neutral workflow added'])
    expect(ofWorkflows(between(with_, refund))).toEqual(['riskier workflow removed'])
  })

  test('an agent that may act, and a tool that writes', () => {
    says(AGENT, [['mode: read', 'mode: act']], ['riskier agent.mode changed'])
    says(AGENT, [['  - read:get-invoice\nknows', '  - read:get-invoice\n  - action:book-refund\n  - read:get-refund\nknows']], ['riskier agent.tools added', 'neutral agent.tools added'])
    says(AGENT, [['max_model_calls: 8', 'max_model_calls: 9'], ['max_tool_calls: 5\n', ''], ['timeout: 5m', 'timeout: 4m'], ['amount: "0.20"', 'amount: "0.10"']], [
      'safer agent.budget.money changed', 'riskier agent.max_model_calls changed', 'riskier agent.max_tool_calls changed', 'safer agent.timeout changed',
    ])
  })

  test('a team: who is asked, what a helper may change, and one budget for the case', () => {
    const [LEAD, FLOW] = ['agents/lead.yaml', 'workflows/credit.yaml']
    const team = (edits: Edit[], expected: string[], path = LEAD) => says(path, edits, expected, credit)
    team([['    - { agent: letters }\n', '']], ['neutral agent.team.helpers removed'])
    team([['{ agent: letters }', '{ agent: letters, hands_over: [customer] }']], ['riskier agent.team.helpers changed'])
    team([['hands_over: [customer] }', 'hands_over: [letter] }']], ['unclear agent.team.helpers changed'])
    team([[', hands_over: [customer] }', ' }'], [', action:write-note]', ']']], ['safer agent.team.helpers changed', 'safer agent.team.tools removed'])
    team([['  at_once: 3\n', '']], ['riskier agent.team.at_once changed'])
    const whole = /team:\n(?: .*\n)+/.exec(textOf(credit, LEAD))![0]
    team([[whole, '']], ['safer agent.team removed'])
    team([['budget: { money: { amount: "3.00", currency: USD }, tokens: 5000000 }\n', '']], ['riskier workflow.budget removed'], FLOW)
    team([['"3.00"', '"4.00"'], [', tokens: 5000000', '']], ['riskier workflow.budget.money changed', 'riskier workflow.budget.tokens removed'], FLOW)
    // a step whose helper may act does something, whatever the agent says about itself
    says(FLOW, [['    kind: agent\n    agent: lead', `    when: \${input.customerId} != 'C-1'\n    kind: agent\n    agent: lead`]], ['safer step.when added assess'], edited(LEAD, [['mode: act', 'mode: read']], credit))
  })

  test('a connection, its account, and a test', () => {
    says(CONNECTIONS, [['connections:\n', 'connections:\n  warehouse: { kind: sql, access: person }\n']], ['riskier connection added warehouse'])
    says(CONNECTIONS, [['access: itself', 'access: person']], ['safer connection.access changed ledgerly'])
    const without = new Map(refund)
    without.delete('tests/small-refund.yaml')
    expect(between(refund, without).changes.map(line)).toEqual(['riskier test removed'])
    says('tests/small-refund.yaml', [['title:', 'must: false\ntitle:']], ['riskier test.must changed'])
    says('tests/small-refund.yaml', [["== 'booked'", "!= ''"]], ['unclear test.expect.systems changed'])
  })

  test('what a test expects, written in another way, is no change', () => {
    const TEST = 'tests/small-refund.yaml'
    const [READ, EXPECT] = ['    - read: get-refund\n      with: { invoiceId: INV-1 }\n', `      expect: "\${output.status} == 'booked'"`]
    const changes = (before: Edit[], after: Edit[]) => {
      const { changes, form } = between(edited(TEST, before), edited(TEST, after))
      expect(form).toEqual(changes.length === 0 ? [TEST] : [])
      return changes.map(line)
    }
    const other = '      expect: ${output.status}  ==  "booked"'
    expect(changes([], [[EXPECT, other]])).toEqual([])
    expect(changes([], [[EXPECT, `${other}\n      within: 1m`]])).toEqual(['unclear test.expect.systems changed'])
    // two that look at the same thing: only the other one has changed
    const and = (id: string): string => `\n${READ}      expect: \${output.refundId} == "${id}"`
    expect(changes([[EXPECT, EXPECT + and('R-1')]], [[EXPECT, other + and('R-2')]])).toEqual(['unclear test.expect.systems changed'])
    const output = (text: string): Edit[] => [['  result: booked', `  result: booked\n  output:\n    - ${text}`]]
    expect(changes(output('${output.refundId} != ""'), output("${output.refundId}!=''"))).toEqual([])
    expect(changes(output('${output.refundId} != ""'), output('${output.refundId} != "R"'))).toEqual(['riskier test.expect.output removed', 'safer test.expect.output added'])
  })

  test('what an action takes', () => {
    says(ACTION, [['minimum: "0.01"', 'maximum: "900.00"']], ['riskier data.minimum removed input amount', 'safer data.maximum added input amount'])
    says(ACTION, [['required: [invoiceId, amount]', 'required: [invoiceId]']], ['riskier data.required removed input amount'])
    says(ACTION, [['  required: [invoiceId, amount]', '    note: { type: string }\n  required: [invoiceId, amount]']], ['riskier data.field added input note'])
    // an agent does nothing with it, but a case without a letter now goes on to the refund (reach.test.ts has one that nothing follows)
    says(AGENT, [['required: [invoiceId, letter]', 'required: [invoiceId]']], ['unclear data.required removed input letter'])
  })

  test('the other safety fields of an action', () => {
    says(ACTION, [['effect: final ', 'effect: reversible '], ['undo: null', 'undo: take-back']], ['safer action.effect changed', 'safer action.undo changed'])
    says(ACTION, [['key: ["${input.invoiceId}"]', 'key: ["${run.caseId}", "${input.invoiceId}"]']], ['riskier action.key changed'])
    says(ACTION, [['key: ["${input.invoiceId}"]', 'key: ["${run.caseId}", "${input.amount}"]']], ['unclear action.key changed'])
    says(ACTION, [['key_sent_as: { header: Idempotency-Key }', 'key_sent_as: none']], ['riskier action.key_sent_as changed'])
    says(ACTION, [["== 'booked'\"", "== 'booked' or ${output.status} == 'open'\", late: 1h"]], ['riskier check.expect changed', 'riskier check.late changed'])
    says(ACTION, [["== 'booked'\"", "== 'booked'\", times: \"1\""]], ['safer check.times added'])
    says(ACTION, [["== 'booked'\"", "== 'booked'\", changed_since: { then: ask }"]], ['safer check.changed_since added'])
    says(ACTION, [["== 'booked'\"", "== 'booked'\", changed_since: { then: do_it, reason: It changes all day. }"]], ['riskier check.changed_since added'])
    says(ACTION, [["== 'booked'\"", "== 'booked'\", same: { amount: \"${output.total}\" }"]], ['safer check.same added'])
    says(ACTION, [["== 'booked'\"", "== 'booked'\", may_differ: { amount: It rounds. }"]], ['riskier check.may_differ added'])
    says(ACTION, [['state: approved', 'depends_on: [status]\nstate: draft']], ['riskier action.depends_on added', 'safer entry.state changed'])
    // somebody looks each time before it goes to whoever waits for an answer, or nobody ever does
    says(ACTION, [['state: approved', 'unanswered_letter: ask\nstate: approved']], ['safer action.unanswered_letter added'])
    says(ACTION, [['state: approved', 'unanswered_letter: send\nstate: approved']], ['riskier action.unanswered_letter added'])
    says(ACTION, [['valid: { from: 2027-01-01, until: null }', 'valid: { from: 2026-12-01, until: 2027-06-30 }']], ['riskier entry.valid.from changed', 'safer entry.valid.until changed'])
    says(ACTION, [['connection: ledgerly', 'connection: other-ledger'], ['path: /refunds', 'path: /payments']], ['unclear action.connection changed', 'unclear call.path changed'])
  })

  test('a start, its limit, and the time of a workflow', () => {
    says(WORKFLOW, [['  - id: by-hand\n', '  - id: each-morning\n    kind: schedule\n    cron: 0 6 * * 1-5\n    input: { invoiceId: a, letter: b }\n  - id: by-hand\n']], ['riskier trigger added each-morning'])
    says(WORKFLOW, [['at_once: 10', 'at_once: 20']], ['riskier trigger.limit.at_once changed from-mailbox'])
    says(WORKFLOW, [['    kind: manual\n', '    kind: manual\n    open_to: [role:employee]\n']], ['riskier trigger.open_to added by-hand'])
    says(WORKFLOW, [['    limit: { at_once: 10 }\n', '']], ['riskier trigger.limit.at_once removed from-mailbox'])
    // how often programs may answer each other before a person looks: 20 when nothing is written
    says(WORKFLOW, [['at_once: 10', 'at_once: 10, in_a_row: 50']], ['riskier trigger.limit.in_a_row changed from-mailbox'])
    expect(between(refund, edited(WORKFLOW, [['at_once: 10', 'at_once: 10, in_a_row: 20']])).changes).toEqual([])
    // how often one sender may begin it in an hour before a person looks: no limit when nothing is written
    says(WORKFLOW, [['limit: { at_once: 10 }', 'limit: { at_once: 10, per_sender: 30 }\n    from: ${input.invoiceNumber}']], ['safer trigger.limit.per_sender added from-mailbox', 'unclear trigger.from added from-mailbox'])
    // what becomes of a letter that says nothing but thanks: it begins a run when nothing is written
    const byEvent = (more = '') => edited(WORKFLOW, [['kind: api\n', `kind: event\n    proof: signature\n${more}`]])
    expect(between(byEvent(), byEvent('    thanks: begin\n')).changes).toEqual([])
    expect(between(byEvent(), byEvent('    thanks: nothing\n')).changes).toMatchObject([{ risk: 'neutral', key: 'trigger.thanks', kind: 'changed', before: 'begin', after: 'nothing' }])
    // and of one that came to another address as well: it stands with the run that is there when nothing is written
    expect(between(byEvent(), byEvent('    same_letter: join\n')).changes).toEqual([])
    expect(between(byEvent(), byEvent('    same_letter: begin\n')).changes).toMatchObject([{ risk: 'neutral', key: 'trigger.same_letter', kind: 'changed', before: 'join', after: 'begin' }])
    // a start of another kind, and its limit is still a change of its own
    says(WORKFLOW, [['kind: api\n    limit: { at_once: 10 }', 'kind: manual\n    limit: { at_once: 20 }']], ['unclear trigger.kind changed from-mailbox', 'riskier trigger.limit.at_once changed from-mailbox'])
    says(WORKFLOW, [['deadline: 10d', 'deadline: 240h'], ['keep: 30d', 'keep: 7d']], ['riskier workflow.case.keep changed'])
    says(WORKFLOW, [['deadline: 10d', 'deadline: 11d']], ['riskier workflow.deadline changed'])
  })

  test('a rule and its table', () => {
    const change = only(says(RULE, [['when: { status: paid, amount: { at_most: "5000.00" } }', 'when: { status: paid, amount: { at_most: "8000.00" } }']], ['unclear row.when changed paid amount']))
    expect([change.before, change.after]).toEqual([{ at_most: '5000.00' }, { at_most: '8000.00' }])
    says(RULE, [['id: not-paid', 'id: unpaid']], ['neutral row renamed unpaid'])
  })

  test('a table that is read in another way, and another order of what is more important', () => {
    const rule = (name: string) => `ontology/rules/delay-${name}.yaml`
    const delays = example('v1/delays')
    const fits = only(says(rule('points'), [['fits: sum', 'fits: largest']], ['unclear table.fits changed'], delays))
    expect([fits.before, fits.after]).toEqual(['sum', 'largest'])
    const order = only(says(rule('reasons'), [['order: { weight: [high, middle, low] }', 'order: { weight: [middle, high, low] }']], ['unclear table.order changed'], delays))
    expect([order.before, order.after]).toEqual([{ weight: ['high', 'middle', 'low'] }, { weight: ['middle', 'high', 'low'] }])
    says(rule('reasons'), [['fits: list_by_priority\n  order: { weight: [high, middle, low] }', 'fits: list_by_row']], ['unclear table.fits changed', 'unclear table.order removed'], delays)
    // the rows of a list count from top to bottom, and those of a sum in any order
    const people = textOf(delays, rule('people')).split(/(?=^    - id: )/m)
    const [head, first, second, ...rest] = people as [string, string, string, ...string[]]
    const turned = new Map(delays).set(rule('people'), bytes([head, second, first, ...rest].join('')))
    expect(between(delays, turned).changes.map(line)).toHaveLength(1)
  })
})

describe('steps', () => {
  const invoice = `  - id: invoice
    title: Look at the invoice
    kind: read
    read: get-invoice
    with:
      invoiceId: \${input.invoiceId}

`
  const decide = `  - id: decide
    title: Is the refund allowed?
    kind: rule
    rule: refund-allowed
    with:
      amount: \${steps.read-letter.output.amount}
      status: \${steps.invoice.output.status}

`
  test('two changes in one step', () => {
    says(WORKFLOW, [['title: Ask finance what to do', 'title: Ask finance'], ['deadline: 48h', 'deadline: 24h']], ['neutral step.title changed ask-finance', 'safer step.deadline changed ask-finance'])
  })

  test('one that moved is moved, not deleted and added', () => {
    const change = only(says(WORKFLOW, [[invoice, ''], ['steps:\n  - id: read-letter', `steps:\n${invoice.trimEnd()}\n  - id: read-letter`]], ['neutral step moved invoice']))
    expect(change.path).toEqual({ before: ['steps', 1], after: ['steps', 0] })
    expect([change.before, change.after]).toEqual([{ behind: { what: 'step', id: 'read-letter', title: 'Read the letter' } }, {}])
  })

  test('one that moved and changed at once', () => {
    const later = invoice.replace('title: Look at the invoice', 'title: See the invoice')
    says(WORKFLOW, [[invoice, ''], ['steps:\n  - id: read-letter', `steps:\n${later.trimEnd()}\n  - id: read-letter`]], ['neutral step moved invoice', 'neutral step.title changed invoice'])
  })

  test('a rule that went behind the action is not clear', () => {
    const [change] = says(WORKFLOW, [[decide, ''], ['output:\n  refundId', `${decide}output:\n  refundId`]], ['unclear step moved allowed'])
    // one of the two changed its place: the names decide which one is said
    expect(change!.after).toEqual({ behind: { what: 'step', id: 'invoice', title: 'Look at the invoice' } })
  })

  test('one that went into a branch', () => {
    const inside = invoice.trimEnd().split('\n').map((text) => `      ${text}`).join('\n')
    const [change] = says(WORKFLOW, [[invoice, ''], ['steps:\n        - id: refused', `steps:\n${inside}\n        - id: refused`]], ['neutral step moved invoice'])
    expect(change!.after).toEqual({ in: { what: 'step', id: 'allowed', title: 'Allowed or not' }, list: 'otherwise' })
  })

  test('another name, also where it is used', () => {
    const change = only(says(WORKFLOW, [['id: decide', 'id: check-it'], ['${steps.decide.', '${steps.check-it.']], ['neutral step renamed check-it']))
    expect([change.before, change.after]).toEqual(['decide', 'check-it'])
    // two at once, and one names the other
    says(WORKFLOW, [['id: decide', 'id: check-it'], ['${steps.decide.', '${steps.check-it.'], ['id: read-letter', 'id: letter'], ['${steps.read-letter.', '${steps.letter.']], ['neutral step renamed letter', 'neutral step renamed check-it'])
    // a name that is used no more, where it still stood before
    says(WORKFLOW, [['id: decide', 'id: check-it']], ['neutral step renamed check-it'])
    // only one of two places has the new name: the other one names nothing now
    says(WORKFLOW, [['id: decide', 'id: check-it'], ['${steps.decide.output.allowed}', '${steps.check-it.output.allowed}']], ['neutral step renamed check-it', 'unclear branch.when changed allowed yes-book'])
    // a branch
    says(WORKFLOW, [['id: yes-book', 'id: book-it']], ['neutral branch renamed allowed book-it'])
    // another title makes another step of it
    says(WORKFLOW, [['id: refused', 'id: no'], ['title: No refund', 'title: Refused']], ['neutral step removed refused', 'neutral step added no'])
  })

  test('new and gone, by what they do', () => {
    const ask = `  - id: ask-first
    title: Ask first
    kind: ask
    to: role:finance-lead
    question: Is it fine?
    form: [{ id: ok, label: Fine?, kind: text }]
    deadline: 1d

`
    says(WORKFLOW, [[invoice, invoice + ask]], ['safer step added ask-first'])
    says(WORKFLOW, [[decide, '']], ['riskier step removed decide'])
    const [change] = says(WORKFLOW, [['        steps:\n          - id: book\n', '        steps:\n          - { id: book-again, title: Again, kind: action, action: book-refund }\n          - id: book\n']], ['riskier step added book-again'])
    expect(change!.after).toEqual({ id: 'book-again', title: 'Again', kind: 'action', action: 'book-refund' })
  })

  test('an action that is done more often, and a question that is asked less often', () => {
    says(WORKFLOW, [['when: ${steps.decide.output.allowed}', 'when: ${steps.decide.output.allowed} or ${input.urgent}']], ['riskier branch.when changed allowed yes-book'])
    says(WORKFLOW, [['            kind: action\n', '            kind: action\n            when: decimal(${steps.read-letter.output.amount}) < 100\n']], ['safer step.when added book'])
    says(WORKFLOW, [['              then: stop', '              then: continue']], ['riskier step.on_failure changed book'])
    says(WORKFLOW, [['stand_in: role:finance-head', 'when: decimal(${steps.read-letter.output.amount}) > 100']], ['riskier step.when added ask-finance', 'riskier step.stand_in removed ask-finance'])
  })

  test('the order that "after" says', () => {
    says(WORKFLOW, [['    title: Is the refund allowed?', '    title: Is the refund allowed?\n    after: [invoice, read-letter]']], ['neutral step.after changed decide'])
    says(WORKFLOW, [['    title: Allowed or not', '    title: Allowed or not\n    after: []']], ['riskier step.after changed allowed'])
    // what the place in the file says already
    const { changes, form } = between(refund, edited(WORKFLOW, [['    title: Is the refund allowed?', '    title: Is the refund allowed?\n    after: [invoice]']]))
    expect([changes, form]).toEqual([[], [WORKFLOW]])
  })
})

describe('large packages', () => {
  const model = read(refund).model
  const version = (steps: unknown[]): Version => ({ model: { ...model, workflows: { refund: { ...model.workflows.refund!, steps: steps as Step[] } } }, files: new Map(), broken: new Set() })
  /** 200 steps, each with the answer of the one before it. */
  const steps = (name: string) => Array.from({ length: 200 }, (_, index) => ({ id: `${name}${index}`, title: `Step ${index}`, kind: 'read', read: 'get-invoice', with: { invoiceId: index === 0 ? '${input.invoiceId}' : `\${steps.${name}${index - 1}.output.invoiceId}` } }))
  function timed<T>(work: () => T): { result: T; ms: number } {
    // the first runs are those of a program that has just started
    for (let round = 0; round < 3; round++) work()
    const start = performance.now()
    return { result: work(), ms: performance.now() - start }
  }

  test('200 steps with 20 changes in less than 200 milliseconds', () => {
    const [before, after] = [steps('s'), structuredClone(steps('s'))]
    for (let index = 0; index < 16; index++) after[index * 12]!.title += ', again'
    after.push({ ...after[0]!, id: 'new', title: 'New' })
    after.splice(100, 0, ...after.splice(20, 1))
    after.splice(150, 2)
    const { result, ms } = timed(() => describeChanges(version(before), version(after)))
    expect(result.changes).toHaveLength(20)
    expect(ms).toBeLessThan(200)
  })

  test('200 steps with other names, each named by the next one', () => {
    const { result, ms } = timed(() => describeChanges(version(steps('s')), version(steps('t'))))
    expect(result.changes.map(({ kind }) => kind)).toEqual(Array.from({ length: 200 }, () => 'renamed'))
    expect(ms).toBeLessThan(200)
  })
})

describe('the whole package', () => {
  test('the first version, and the last one', () => {
    const [first, last] = [describeChanges(null, read(refund)), describeChanges(read(refund), null)]
    expect(first.changes.map(({ kind }) => kind)).toEqual(first.changes.map(() => 'added'))
    expect(last.changes.map(({ kind }) => kind)).toEqual(first.changes.map(() => 'removed'))
    expect(last.changes.map(({ risk }) => risk)).toEqual(first.changes.map(({ risk }) => opposite[risk]))
    // each file once, and each connection and model
    expect(first.changes.map(({ key, id, inside }) => `${key} ${id ?? inside[0]?.id ?? ''}`.trim())).toEqual([
      'manifest', 'agent letter-reader', 'workflow refund', 'object invoice', 'read get-invoice', 'read get-refund', 'rule refund-allowed', 'action book-refund', 'policy refund', 'connection ledgerly',
      'model main', 'model reserve', 'skill refund-letters', 'test large-refund-refused', 'test small-refund',
    ])
    expect(first.form).toEqual([])
    expect(describeChanges(null, null)).toEqual({ changes: [], total: NOTHING, form: [], unreadable: [] })
  })

  test('the same package says nothing', () => {
    for (const name of ['v1/refund', 'v1/everything', 'v1/smallest']) expect(between(example(name), example(name))).toEqual({ changes: [], total: NOTHING, form: [], unreadable: [] })
  })

  test('comments, spaces, quotes and the order of fields are only the form', () => {
    let files = edited(ACTION, [['effect: final            # money that is gone does not come back by itself\nundo: null\n', '# no way back\nundo: null\neffect: "final"\n'], ['> 500"', '  >  500.00"'], ['deadline: 48h', 'people: 1, deadline: 2d']])
    files = edited('policies/refund.cedar', [['// The agent may look at invoices.', '// It reads.']], files)
    files = edited(AGENT, [['id: letter-reader\n', 'id: letter-reader\r\n']], files)
    expect(between(refund, files)).toEqual({ changes: [], total: NOTHING, form: [AGENT, ACTION, 'policies/refund.cedar'], unreadable: [] })
  })

  test('a rule with another name, in every file that names it', () => {
    let files = edited(RULE, [['id: refund-allowed', 'id: may-refund']])
    files.set('ontology/rules/may-refund.yaml', files.get(RULE)!)
    files.delete(RULE)
    files = edited(WORKFLOW, [['rule: refund-allowed', 'rule: may-refund']], files)
    const change = only(between(refund, files).changes)
    expect(line(change)).toBe('neutral rule renamed')
    expect([change.file, change.before, change.after]).toEqual(['ontology/rules/may-refund.yaml', 'refund-allowed', 'may-refund'])
    // the read, the check of the action that names it, and the test that names both
    const names = (text: string) => text.replaceAll('get-refund', 'see-refund').replaceAll('book-refund', 'pay-back')
    const other = new Map([...refund].map(([path]) => [names(path), bytes(names(textOf(refund, path)))]))
    expect(between(refund, other).changes.map(line)).toEqual(['neutral read renamed', 'unclear action renamed', 'unclear policy.statement changed statement'])
  })

  test('an action, an agent and a workflow with another name are new ones for the Runtime, in both directions; nothing else is', () => {
    const everything = example('v1/everything')
    const risks: Record<string, Set<string>> = {}
    for (const files of [refund, everything]) {
      for (const [path] of files) {
        const { part, id } = partOfPath(path) ?? {}
        if (part === undefined || id === undefined || part === 'policies' || part === 'templates') continue
        const text = textOf(files, path)
        const [other, to] = [new Map(files), path.replace(`${id}.`, `${id}-anew.`).replace(`${id}/`, `${id}-anew/`)]
        other.delete(path)
        // the file alone: what names it still names the old one, which is another change
        other.set(to, bytes(text.replace(new RegExp(`^(id|name): ${id}$`, 'm'), `$1: ${id}-anew`)))
        for (const [before, after] of [[files, other], [other, files]] as const) {
          const own = between(before, after).changes.filter(({ kind, inside, key }) => kind === 'renamed' && inside.length === 0 && !key.includes('.'))
          expect([path, own.length]).toEqual([path, 1])
          ;(risks[part] ??= new Set()).add(own[0]!.risk)
        }
      }
    }
    expect(Object.fromEntries(Object.entries(risks).map(([part, found]) => [part, [...found].join()]))).toEqual({
      actions: 'unclear', agents: 'unclear', workflows: 'unclear', links: 'neutral', objects: 'neutral', reads: 'neutral', rules: 'neutral', skills: 'neutral', documents: 'neutral', facts: 'neutral', tests: 'neutral', python: 'neutral', javascript: 'neutral',
    })
    // two packages are compared for each of their files, twice
  }, 60_000)

  test('a template: another name in every step that names it, another content by its size, one more and one less', () => {
    const claims = example('v1/supplier-claims')
    const [FLOW, LETTER] = ['workflows/claim-delivery.yaml', 'templates/claim.docx']
    const letter = claims.get(LETTER)!
    const renamed = edited(FLOW, [['template: claim.docx', 'template: letter.docx']], claims)
    renamed.delete(LETTER)
    const change = only(between(claims, renamed.set('templates/letter.docx', letter)).changes)
    expect([line(change), change.file, change.before, change.after]).toEqual(['neutral template renamed', 'templates/letter.docx', 'claim.docx', 'letter.docx'])
    // somebody has to look at the letter itself: the change does not say what is another one in it
    const other = only(between(claims, new Map(claims).set(LETTER, new Uint8Array([...letter, 0]))).changes)
    expect([line(other), other.before, other.after]).toEqual(['unclear template changed', { bytes: letter.length }, { bytes: letter.length + 1 }])
    const more = new Map(claims).set('templates/order.docx', letter)
    expect([between(claims, more), between(more, claims)].map(({ changes }) => line(only(changes)))).toEqual(['neutral template added', 'neutral template removed'])
  })

  test('one other word in 20,000 characters', () => {
    const words = (word: string) => `instructions: |\n  ${Array.from({ length: 2_900 }, (_, index) => (index === 1_500 ? word : `word${index % 97}`)).join(' ')}\n`
    const instructions = /instructions: \|\n(?: .*\n|\n)+/.exec(textOf(refund, AGENT))![0]
    const [before, after] = [edited(AGENT, [[instructions, words('always')]]), edited(AGENT, [[instructions, words('never')]])]
    const change = only(between(before, after).changes)
    expect(line(change)).toBe('neutral agent.instructions changed')
    expect((change.before as string).length).toBeGreaterThan(18_000)
    expect(changedWords(change.before as string, change.after as string).filter(({ kind }) => kind !== 'same')).toEqual([{ kind: 'removed', text: 'always' }, { kind: 'added', text: 'never' }])
  })

  test('each change has its line in both files', () => {
    const after = edited(WORKFLOW, [['deadline: 48h', 'deadline: 24h'], ['id: read-letter\n', 'id: read-letter\n    description: First.\n']])
    const { changes } = between(refund, after)
    const lines = changes.map(({ file, path, key }) => [key, path.before && placeIn(refund, { file, path: path.before, code: 'wrong_value' })?.line, path.after && placeIn(after, { file, path: path.after, code: 'wrong_value' })?.line])
    const number = (files: Files, words: string) => textOf(files, WORKFLOW).split('\n').findIndex((text) => text.includes(words)) + 1
    expect(lines).toEqual([['step.description', undefined, number(after, 'First.')], ['step.deadline', number(refund, 'deadline: 48h'), number(after, 'deadline: 24h')]])
  })

  test('a file that cannot be read is not said to be gone', () => {
    const broken = readPackage(new Map(refund).set(RULE, bytes('id: [')))
    expect(broken.ok).toBe(false)
    expect(describeChanges(read(refund), broken.package)).toEqual({ changes: [], total: NOTHING, form: [], unreadable: [{ file: RULE, before: false, after: true }] })
    expect(describeChanges(broken.package, read(refund)).unreadable).toEqual([{ file: RULE, before: true, after: false }])
    expect(describeChanges(broken.package, broken.package).unreadable).toEqual([])
  })
})

describe('what agents may ask about', () => {
  const sales = example('v1/sales')
  const [ORDER, TURNOVER] = ['ontology/objects/order.yaml', 'ontology/numbers/turnover.yaml']
  const saysOf = (path: string, edits: Edit[], expected: string[]) => says(path, edits, expected, sales)

  test('more rows for a role is riskier, and fewer is safer', () => {
    saysOf(ORDER, [['where: region == "DE"', 'where: "one_of(region, \'DE\', \'AT\')"']], ['unclear object.questions.rows changed'])
    saysOf(ORDER, [['where: region == "DE"', 'where: region == "DE" and pieces > 3']], ['safer object.questions.rows changed'])
    saysOf(ORDER, [['where: region == "DE"', 'all: true']], ['riskier object.questions.rows changed'])
    saysOf(ORDER, [['    - { who: role:finance-lead, all: true }\n', '']], ['safer object.questions.rows removed'])
    saysOf(ORDER, [['who: role:finance-lead', 'who: role:employee']], ['safer object.questions.rows removed', 'riskier object.questions.rows added'])
  })
  test('a condition that is written in another way is no change', () => {
    const after = edited(ORDER, [['where: region == "DE"', "where: region   ==  'DE'"]], sales)
    expect(between(sales, after)).toMatchObject({ changes: [], form: [ORDER] })
    expect(between(sales, edited(TURNOVER, [['formula: sum(net_amount)', 'formula: sum( net_amount )']], sales))).toMatchObject({ changes: [], form: [TURNOVER] })
  })
  test('what agents may do with a column', () => {
    saysOf(ORDER, [['column: qty, also: [quantity], agents_may: [show, add_up]', 'column: qty, also: [quantity], agents_may: [show, add_up, group]']], ['riskier object_field.agents_may changed pieces'])
    const turned = edited(ORDER, [['column: qty, also: [quantity], agents_may: [show, add_up]', 'column: qty, also: [quantity], agents_may: [add_up, show]']], sales)
    expect(between(sales, turned)).toMatchObject({ changes: [], form: [ORDER] })
    saysOf(ORDER, [['column: net_amt, agents_may: [show, add_up]', 'column: net_amt, agents_may: [group]']], ['unclear object_field.agents_may changed net_amount'])
    saysOf(ORDER, [['column: iban, personal: true, agents_may: never', 'column: iban, agents_may: [show]']], ['riskier object_field.personal changed bank_account', 'riskier object_field.agents_may changed bank_account'])
    expect(between(sales, edited(ORDER, [['column: iban, personal: true, agents_may: never', 'column: iban, personal: true']], sales)).changes).toEqual([])
    saysOf(ORDER, [['also: [country, market]', 'also: [country, sales area]'], ['examples: [DE, AT, CH, FR]', 'examples: [DE, AT, CH]'], ['word: Germany, values: [DE]', 'word: Germany, values: [DE, AT]']],
      ['neutral object_field.also removed region', 'neutral object_field.also added region', 'neutral object_field.examples removed region', 'unclear object_field.value_words changed region'])
  })
  test('a table that agents could not ask before', () => {
    const text = textOf(sales, ORDER)
    const without = new Map(sales).set(ORDER, bytes(text.replace(/questions:\n(?: .*\n)+/, ''))).set(TURNOVER, bytes(textOf(sales, TURNOVER).replace('object: order', 'object: customer')))
    expect(between(without, sales).changes.map(line)).toEqual(['riskier object.questions added', 'unclear number.object changed'])
    expect(between(sales, without).changes.map(line)).toEqual(['safer object.questions removed', 'unclear number.object changed'])
    const absent = new Map([...sales].filter(([file]) => file !== ORDER))
    expect(between(absent, sales).changes.map(line)).toEqual(['riskier object added'])
  })
  test('each part of a number', () => {
    saysOf(TURNOVER, [['sum(net_amount)', 'sum(pieces)'], ['state != "cancelled"', 'state == "shipped"'], ['unit: EUR', 'unit: pieces'], ['day: order_day', 'day: shipped_day'], ['[sales, revenue]', '[sales]'], ['"4812330.10"', '"5.00"']],
      ['unclear number.formula changed', 'unclear number.where changed', 'unclear number.unit changed', 'unclear number.day changed', 'neutral number.also removed', 'unclear number.known changed'])
    saysOf(TURNOVER, [['known: { from: 2025-01-01, to: 2025-12-31, is: "4812330.10" }\n', '']], ['riskier number.known removed'])
  })
  test('a new name of an object goes along to its numbers', () => {
    const renamed = new Map([...sales].map(([file, content]) => (file === ORDER ? ['ontology/objects/sale.yaml', bytes(textOf(sales, ORDER).replace('id: order', 'id: sale'))] : [file, bytes(textOf(sales, file).replaceAll('object: order,', 'object: sale,').replace('object: order\n', 'object: sale\n'))]) as [string, Uint8Array]))
    expect(between(sales, renamed).changes.map(line)).toEqual(['neutral object renamed'])
  })
})

describe('a workbench', () => {
  const delivery = example('v1/data-delivery')
  const FLOW = 'workflows/check-delivery.yaml'
  const changes = (from: string, to: string) => between(delivery, edited(FLOW, [[from, to]], delivery)).changes.map(line)
  test('more that it reaches is riskier, and more time or memory is not', () => {
    expect(changes('pypi: [charset-normalizer]', 'pypi: [charset-normalizer, pandas]')).toEqual(['riskier workbench.packages.pypi added repair'])
    expect(changes('packages: { pypi: [charset-normalizer] }', 'packages: { pypi: [charset-normalizer], npm: ["*"] }')).toEqual(['riskier workbench.packages.npm added repair'])
    expect(changes('connection: computers\n', 'connection: computers\n        sites: [files.example.test]\n')).toEqual(['riskier workbench.network.sites added repair'])
    expect(changes('memory_mb: 2048', 'memory_mb: 4096')).toEqual(['neutral workbench.memory_mb changed repair'])
    expect(changes('keep: 14d', 'keep: 30d')).toEqual(['riskier workbench.keep changed repair'])
    // left out, it is the usual number
    expect(changes('      commands: 200\n', '')).toEqual([])
    expect(changes('      command_seconds: 300\n', '')).toEqual(['neutral workbench.command_seconds changed repair'])
  })
  test('without the question nobody can allow a package any more', () => {
    expect(changes('      ask: { to: role:data-team, deadline: 4h, stand_in: role:data-head }\n', '')).toEqual(['safer workbench.ask removed repair'])
  })
})

test('a computer that may open one more site, or press one more button without a question, is riskier', () => {
  const portal = example('v1/supplier-portal')
  const changes = (from: string, to: string) => between(portal, edited('workflows/prices.yaml', [[from, to]], portal)).changes.map(line)
  expect(changes('sites: [portal.example.test]', 'sites: [portal.example.test, "*.portal.example.test"]')).toEqual(['riskier step.browser.sites added fetch'])
  expect(changes('without_asking: [Search]', 'without_asking: [Search, Show more]')).toEqual(['riskier step.browser.without_asking added fetch'])
  expect(changes('      without_asking: [Search]\n', '')).toEqual(['safer step.browser.without_asking removed fetch'])
  expect(changes('      sign_in: vault\n', '')).toEqual(['safer step.browser.sign_in removed fetch'])
  // what needs no question belongs to a question
  const quiet = edited('workflows/prices.yaml', [['      without_asking: [Search]\n', '']], portal)
  const alone = edited('workflows/prices.yaml', [['    ask: { to: role:purchasing, deadline: 4h, stand_in: role:purchasing-head }\n', '']], quiet)
  expect(between(quiet, alone).changes.map(line)).toEqual(['safer step.ask removed fetch'])
})
