/** NO_TIME_LEFT: a person, an event or a wait has as much time as the whole case. */
import { describe, expect, test } from 'bun:test'
import { copy, swap, write, type Change } from '../examples/index.ts'
import { found } from './helpers.ts'

const REFUND = 'workflows/refund.yaml'
const BOOK = 'ontology/actions/book-refund.yaml'
const COMPLAINT = 'workflows/complaint.yaml'
const said = (base: 'refund' | 'complaints', ...changes: [Change, ...Change[]]) => found(base, ...changes).map(({ code, severity, file, line, path, message, fix }) => ({ code, severity, file, line, path: path.join('.'), message, fix }))
/** The finding of each place, short. */
const times = (base: 'refund' | 'complaints', ...changes: [Change, ...Change[]]) => said(base, ...changes).map(({ code, path, message }) => `${code} ${path}: ${message}`)
const caseHas = (time: string) => swap(REFUND, 'deadline: 10d', `deadline: ${time}`)

/** A workflow of its own beside the others, with these steps. */
const flow = (deadline: string, steps: string, more = '') => write('workflows/other.yaml', `id: other
title: Another case
time_zone: Europe/Berlin
case: { key: "\${input.invoiceId}" }
triggers: [{ id: by-hand, kind: manual }]
input:
  type: object
  properties:
    invoiceId: { type: string, minLength: 1, maxLength: 40 }
    isLarge: { type: boolean }
    lines: { type: array, maxItems: 5, items: { type: string } }
  required: [invoiceId, isLarge, lines]
steps:
${steps}
  - { id: over, title: It is over, kind: end, result: over }
${more}deadline: ${deadline}
`)
/** No policy allows this workflow anything, and nobody asks about that here. */
const other = (deadline: string, steps: string, more?: string) => times('refund', flow(deadline, steps, more)).filter((one) => !/^(?:READ|WRITE)_WITHOUT_RULE /.test(one))
const wait = (id: string, time: string, more = '') => `- { id: ${id}, title: Wait, kind: wait, for: ${time}${more} }`
const ask = (id: string, time: string, more = '') => `- { id: ${id}, title: Ask, kind: ask, to: role:finance-lead, question: What now?, form: [{ id: note, label: Note, kind: text }], deadline: ${time}${more} }`
const read = (id: string) => `- { id: ${id}, title: Look at the invoice, kind: read, read: get-invoice, with: { invoiceId: "\${input.invoiceId}" } }`

describe('an approval', () => {
  test('the stand-in would be asked when the case is over: the step, both times, and what to write', () => {
    expect(said('refund', caseHas('2d'))).toEqual([
      {
        code: 'NO_TIME_LEFT', severity: 'warning', file: REFUND, line: 56, path: 'steps.3.branches.0.steps.0.action',
        message: 'The step "book" needs an approval for "book-refund". It asks "role:finance-head" when nobody has answered after 48h. The whole case has 2d, so it is over first. The stand-in is never asked.',
        fix: `Write a shorter "deadline" into "approval" in ${BOOK}, or a longer "deadline" for the workflow.`,
      },
      {
        code: 'NO_TIME_LEFT', severity: 'warning', file: REFUND, line: 69, path: 'steps.3.branches.0.steps.0.on_failure.steps.0.deadline',
        message: 'The step "ask-finance" asks "role:finance-head" when nobody has answered after 48h. The whole case has 2d, so it is over first. The stand-in is never asked.',
        fix: `Write a shorter "deadline" in line 69 of ${REFUND}, or a longer "deadline" for the workflow.`,
      },
    ])
  })

  test('the last end comes after the case, and the step says what is done then', () => {
    expect(times('refund', caseHas('4d'))).toEqual(['NO_TIME_LEFT steps.3.branches.0.steps.0.action: The step "book" needs an approval for "book-refund". It gives up after 4d without an answer, twice the "deadline". The whole case has 4d, so it is over first. What "on_failure" says for a case without an answer is never done.'])
    expect(said('refund', caseHas('4d'), swap(BOOK, 'deadline: 48h, ', 'deadline: 48h, give_up: 100h, ')).map(({ message, fix }) => [message.split('. ')[1], fix])).toEqual([['It gives up after 100h', `Write a shorter "give_up" into "approval" in ${BOOK}, or a longer "deadline" for the workflow.`]])
  })

  test('only working days count: a weekend is in between', () => {
    const clock = (is: string, more = '') => swap(BOOK, 'deadline: 48h, ', `deadline: 48h, clock: ${is}, ${more}`)
    expect(times('refund', clock('working_days'))).toEqual([])
    // four days of work from Friday evening on are over on the sixth day, and the case too
    expect(said('refund', caseHas('6d'), clock('working_days')).map(({ path, message }) => `${path}: ${message}`)).toEqual([
      'steps.3.branches.0.steps.0.action: The step "book" needs an approval for "book-refund". It gives up after 4d without an answer, twice the "deadline". Only working days count, so with a weekend in between it takes 6d. The whole case has 6d, so it is over first. What "on_failure" says for a case without an answer is never done.',
    ])
    expect(times('refund', caseHas('145h'), clock('working_days'))).toEqual([])
    // 48 hours of work are six days
    expect(said('refund', clock('working_hours')).map(({ message }) => message)).toEqual([expect.stringContaining('Only working hours count, so with a weekend in between it takes 10d. The whole case has 10d')])
    // what is over in any case says it as before
    expect(said('refund', caseHas('2d'), clock('working_days'))[0]!.message).toBe('The step "book" needs an approval for "book-refund". It asks "role:finance-head" when nobody has answered after 48h. The whole case has 2d, so it is over first. The stand-in is never asked.')
  })

  test('nothing is said with a moment left', () => {
    expect(times('refund', caseHas('97h'))).toEqual([])
    expect(times('refund', caseHas('4d'), swap(BOOK, 'deadline: 48h, ', 'deadline: 48h, give_up: 95h, '))).toEqual([])
  })

  test('nothing is said when the step only stops: the case ends either way', () => {
    const BOOKED = `  - { id: book, title: Book the refund, kind: action, action: book-refund, with: { invoiceId: "\${input.invoiceId}", amount: "20.00" }`
    expect(other('4d', `${BOOKED}, on_failure: stop }`)).toEqual([])
    expect(other('4d', `${BOOKED}, on_failure: continue }`).map((one) => one.split(':')[0])).toEqual(['NO_TIME_LEFT steps.0.action'])
  })

  test('nothing is said of an action without one', () => {
    const approval = 'approval: { when: "decimal(${input.amount}) > 500", by: role:finance-lead, deadline: 48h, stand_in: role:finance-head }'
    const left = times('refund', caseHas('2d'), swap(BOOK, approval, 'approval: { when: never, reason: The rule allows only small ones. }'))
    expect(left.filter((one) => one.startsWith('NO_TIME_LEFT') && one.includes('approval'))).toEqual([])
  })

  test('that an agent or its helper needs', () => {
    const AGENT = 'agents/letter-reader.yaml'
    const ofTheAgent = (...changes: [Change, ...Change[]]) => times('refund', caseHas('2d'), ...changes).filter((one) => one.startsWith('NO_TIME_LEFT steps.0'))
    const same = 'NO_TIME_LEFT steps.0.agent: The agent of the step "read-letter" needs an approval for "book-refund". It asks "role:finance-head" when nobody has answered after 48h. The whole case has 2d, so it is over first. The stand-in is never asked.'
    expect(ofTheAgent(swap(AGENT, 'mode: read', 'mode: act'), swap(AGENT, '  - read:get-invoice', '  - read:get-invoice\n  - action:book-refund'))).toEqual([same])
    const helper = copy(AGENT, 'agents/booker.yaml', ['id: letter-reader', 'id: booker'], ['mode: read', 'mode: act'], ['  - read:get-invoice', '  - action:book-refund'])
    expect(ofTheAgent(helper)).toEqual([])
    expect(ofTheAgent(helper, swap(AGENT, 'mode: read', 'mode: read\nteam: { helpers: [{ agent: booker }] }'))).toEqual([same])
  })
})

describe('a question', () => {
  const question = (time: string, more = '') => other('10d', `  ${ask('ask', time, more)}`)

  test('without a stand-in and without steps for the failure, the case may end first', () => {
    expect(question('10d')).toEqual([])
    expect(question('20d', ', on_failure: stop')).toEqual([])
  })

  test('that goes on without an answer never does', () => {
    expect(question('5d', ', on_failure: continue')).toEqual(['NO_TIME_LEFT steps.0.deadline: The step "ask" gives up after 10d without an answer, twice the "deadline". The whole case has 10d, so it is over first. What "on_failure" says for a case without an answer is never done.'])
    expect(question('5d', ', give_up: 11d, on_failure: continue')[0]).toStartWith('NO_TIME_LEFT steps.0.give_up: The step "ask" gives up after 11d. ')
    expect(question('5d', ', give_up: 239h, on_failure: continue')).toEqual([])
    expect(question('4d', ', on_failure: continue')).toEqual([])
  })

  test('in a case of another length than whole days, the sum is written out', () => {
    expect(other('90h', `  ${ask('ask', '45h', ', on_failure: continue')}`)[0]).toContain('gives up after 3d 18h without an answer')
  })
})

describe('an event and a wait', () => {
  const event = (deadline: string, more = '') => other('10d', `  - { id: paid, title: Wait for the payment, kind: wait, event: invoice-paid, key: "\${input.invoiceId}", deadline: ${deadline}${more} }`)

  test('an event that comes too late for the steps after it', () => {
    expect(event('10d', ', on_failure: continue')).toEqual(['NO_TIME_LEFT steps.0.deadline: The step "paid" waits 10d for its event. The whole case has 10d, so it is over first. What "on_failure" says for a case without the event is never done.'])
    for (const [time, more] of [['239h', ', on_failure: continue'], ['10d', ''], ['10d', ', on_failure: stop']] as const) expect([time, more, event(time, more)]).toEqual([time, more, []])
  })

  test('a wait as long as the case, and one that is a moment shorter', () => {
    expect(said('refund', flow('10d', `  ${wait('rest', '10d')}`))).toEqual([{
      code: 'NO_TIME_LEFT', severity: 'warning', file: 'workflows/other.yaml', line: 14, path: 'steps.0.for',
      message: 'The step "rest" waits 10d. The whole case has 10d, so it is over first. Nothing that comes after it is ever done.',
      fix: 'Write a shorter time in line 14 of workflows/other.yaml, or a longer "deadline" for the workflow.',
    }])
    expect(other('10d', `  ${wait('rest', '239h')}`)).toEqual([])
  })
})

describe('when a step begins at the earliest', () => {
  /** The place of each finding, and the time after which its step begins. Whole when it is another one. */
  const places = (deadline: string, steps: string, more?: string) => other(deadline, steps, more).map((one) => /^NO_TIME_LEFT (\S+): .*?(?:, and begins after (.+?) at the earliest)?\. The whole/.exec(one)?.slice(1).map((part) => part ?? '') ?? one)

  test('the waits of one way count together, and only the first that is too long is named', () => {
    expect(places('10d', [wait('a', '4d'), wait('b', '4d'), wait('c', '2d'), wait('d', '9d')].map((one) => `  ${one}`).join('\n'))).toEqual([['steps.2.for', '8d']])
  })

  test('a person after a wait', () => {
    expect(places('10d', `  ${wait('a', '8d')}\n  ${ask('b', '2d', ', stand_in: role:finance-head')}`)).toEqual([['steps.1.deadline', '8d']])
    expect(places('10d', `  ${wait('a', '8d')}\n  ${ask('b', '47h', ', stand_in: role:finance-head')}`)).toEqual([])
  })

  test('steps side by side: the longest counts, each only for what comes after it', () => {
    const side = (first: string, second: string, last: string) => `  - id: side
    title: Side by side
    kind: parallel
    branches:
      - { id: one, title: One, steps: [${wait('a', first).slice(2)}] }
      - { id: two, title: Two, steps: [${wait('b', second).slice(2)}] }
  ${wait('c', last)}`
    expect(places('10d', side('9d', '9d', '1h'))).toEqual([])
    expect(places('10d', side('1d', '9d', '1d'))).toEqual([['steps.1.for', '9d']])
  })

  test('of the ways of a choice the shortest counts, and none when no way has to be taken', () => {
    const choice = (first: string, otherwise: string) => `  - id: choice
    title: Which way?
    kind: choose
    branches:
      - { id: one, title: One, when: "\${input.isLarge}", steps: [${wait('a', first).slice(2)}] }
${otherwise}  ${wait('c', '5d')}`
    const or = (time: string) => `    otherwise: { steps: [${wait('b', time).slice(2)}] }\n`
    expect(places('10d', choice('9d', or('5d')))).toEqual([['steps.1.for', '5d']])
    expect(places('10d', choice('9d', or('119h')))).toEqual([])
    const none = ['CHOOSE_WITHOUT_OTHERWISE steps.0: The choice "choice" does not say what happens when no branch fits.']
    expect(places('10d', choice('9d', ''))).toEqual(none)
    // the way itself has to have time all the same
    expect(places('10d', choice('10d', or('1h')))).toEqual([['steps.0.branches.0.steps.0.for', '']])
  })

  test('a step with a condition can be left out', () => {
    expect(places('10d', `  ${wait('a', '9d', ', when: "${input.isLarge}"')}\n  ${wait('b', '9d')}`)).toEqual([])
    expect(places('10d', `  ${wait('a', '10d', ', when: "${input.isLarge}"')}`)).toEqual([['steps.0.for', '']])
  })

  test('a list can be empty, and a round is done once at least', () => {
    const each = `  - { id: all, title: Each, kind: each, items: "\${input.lines}", at_once: 1, max: 5, steps: [${wait('a', '9d').slice(2)}] }\n  ${wait('b', '9d')}`
    expect(places('10d', each)).toEqual([])
    const repeat = (time: string) => `  - { id: again, title: Again, kind: repeat, until: "\${steps.look.output.status} == 'paid'", max: 5, steps: [${wait('a', time).slice(2)}, ${read('look').slice(2)}] }\n  ${wait('b', '5d')}`
    expect(places('10d', repeat('5d'))).toEqual([['steps.1.for', '5d']])
    expect(places('10d', repeat('4d'))).toEqual([])
  })

  test('steps in another order than that of the file', () => {
    expect(places('10d', `  ${wait('a', '9d')}\n  ${wait('b', '9d', ', after: []')}`)).toEqual([])
    expect(places('10d', `  ${wait('b', '2d', ', after: [a]')}\n  ${wait('a', '9d', ', after: []')}`)).toEqual([['steps.0.for', '9d']])
  })

  test('steps after the end of the case have all the time they need', () => {
    expect(places('10d', `  ${read('look')}`, `on_failure:\n  steps:\n    ${wait('a', '20d')}\n    ${ask('b', '20d', ', stand_in: role:finance-head')}\n`)).toEqual([])
  })

  test('steps that wait for each other are only said to do so', () => {
    expect(other('10d', `  ${wait('a', '20d', ', after: [b]')}\n  ${wait('b', '20d', ', after: [a]')}`).map((one) => one.split(' ')[0])).not.toContain('NO_TIME_LEFT')
  })
})

describe('a test names what the action and the form have', () => {
  const SMALL = 'tests/small-refund.yaml'
  const LARGE = 'tests/large-refund-refused.yaml'
  const only = (fields: string) => said('refund', swap(SMALL, '{ action: book-refund, times: 1 }', `{ action: book-refund, times: 1, with: { ${fields} } }`)).map(({ code, path, message }) => [code, path, message])
  const filled = (fields: string) => said('refund', swap(LARGE, 'value: { note: We told the customer why. }', `value: { ${fields} }`)).map(({ code, path, message }) => [code, path, message])

  test('a field that the action does not have, and one of another kind', () => {
    expect(only('invoiceNumber: INV-1')).toEqual([['unknown_field', 'expect.actions.0.with.invoiceNumber', expect.stringContaining('"invoiceNumber"')]])
    expect(only('amount: 120').map(([, path]) => path)).toEqual(['expect.actions.0.with.amount'])
  })

  test('nothing has to be named, and a value may be one that the action refuses', () => {
    expect(only('invoiceId: INV-1')).toEqual([])
    expect(only('amount: "120.00"')).toEqual([])
    expect(only('invoiceId: ""')).toEqual([])
  })

  test('the answer to a question has to fit its form', () => {
    expect(filled('note: Told.')).toEqual([])
    expect(filled('noted: Told.').map(([, path]) => path)).toEqual(['answers.1.value', 'answers.1.value.noted'])
    expect(filled('note: 5').map(([, path]) => path)).toEqual(['answers.1.value.note'])
  })
})
