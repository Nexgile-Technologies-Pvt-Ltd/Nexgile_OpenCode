/** The story of whole runs: what is told, what stands together, and what a person reads while a run goes on, waits, hangs or was stopped. */
import { describe, expect, test } from 'bun:test'
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { decimalOf, indexRun, unitsOf } from '../run-index.ts'
import { stepLines } from '../steps.ts'
import { keyOf, lineAbout, storyOf, type StoryItem, type StoryLine } from '../story.ts'
import { NO_NAMES, type RunEventView, type RunNames } from '../types.ts'
import { placeOf } from '../words.ts'
import { begin, end, finished, lines, minutes, NAMES, started, views, wordsFor } from './made-up.ts'

const deadline = '2026-12-06T09:00:00.000Z'
const asked = (requestKey: string, step: string, tool = 'action:book-refund', agentId: string | null = null): RunEvent => {
  const [kind, id] = tool.split(':') as ['read' | 'action', string]
  return { type: 'action.asked', v: 1, requestKey, step, tool: { kind, id }, agentId, forPerson: null, input: { invoiceId: 'INV-1' }, undoes: null }
}
const done = (requestKey: string, receipt = 'R-1'): RunEvent => ({ type: 'action.done', v: 1, requestKey, receipt, output: { status: 'open' }, allowedBy: ['small-refund'], saw: null })
const failed = (requestKey: string): RunEvent => ({ type: 'action.failed', v: 1, requestKey, attemptId: null, problem: { code: 'no_answer', message: 'The system did not answer.' }, saw: null })
const model = (step: string, costUsd: string | null = '0.0041'): RunEvent => ({ type: 'model.called', v: 1, step, role: 'reasoning', model: { connection: 'm', model: 'model-a', version: null }, usage: null, costUsd, failure: null })
const rule: RunEvent = { type: 'rule.decided', v: 1, step: 'decide', rule: 'refund-allowed', by: 'table', row: 'over-250', person: null, input: { amount: '300.00' }, output: { allowed: true } }
const approvalAsked: RunEvent = { type: 'approval.asked', v: 1, approvalId: 'approval-1', requestKey: 'book', title: 'Pay back 300 EUR', digest: 'c'.repeat(64), role: 'role:finance-lead', deadline, askedBy: 'refund-allowed' }
const approvalGiven: RunEvent = { type: 'approval.decided', v: 1, approvalId: 'approval-1', requestKey: 'book', result: 'given', people: ['person-2'], reason: null, askedBy: 'refund-allowed', decisions: [{ person: 'person-2', answer: 'yes', reason: null, wanted: null, at: deadline }], saw: 'Pay back 300 EUR' }
const question = (step: string): RunEvent => ({ type: 'question.asked', v: 1, questionId: `question ${step}`, step, title: 'Is it right?', role: 'sales', deadline })
const answer = (step: string): RunEvent => ({ type: 'question.answered', v: 1, questionId: `question ${step}`, result: 'answered', answer: { yes: true }, person: 'person-3' })

const tell = (events: readonly RunEventView[], names: RunNames = NAMES): string[] => lines(storyOf(events, wordsFor('en', events, names)))

const inPlaceOf = (step: string, before: string[], name = 'model-b', more: object = {}): RunEvent =>
  ({ ...model(step), v: 2, model: { connection: 'm', model: name, version: null }, passedOver: before.map((one) => ({ connection: 'm', model: one, reason: 'away', since: '2026-12-04T08:58:00.000Z' })), ...more }) as RunEvent

const REFUND: RunEvent[] = [
  started,
  begin('read-letter', 'agent'), model('read-letter'), model('read-letter'), end('read-letter'),
  begin('invoice', 'read'), asked('invoice', 'invoice', 'read:get-invoice'), done('invoice', 'O-1'), end('invoice'),
  begin('decide', 'rule'), rule, end('decide'),
  begin('allowed', 'choose'),
  begin('book', 'action'), asked('book', 'book'), approvalAsked, approvalGiven, done('book'), end('book'),
  begin('booked', 'end'), end('booked'), end('allowed'),
  finished,
]

test('at every moment of a run each line of its story has a key of its own, also the branch that was taken beside its first step', () => {
  const keysOf = (items: readonly StoryItem[]): string[][] => [items.map(keyOf), ...items.flatMap((item) => (item.kind === 'group' ? keysOf(item.items) : []))]
  const events = views(REFUND)
  const twice = events.flatMap((_, at) => keysOf(storyOf(events.slice(0, at + 1), wordsFor('en', events))).filter((keys) => new Set(keys).size < keys.length))
  expect(twice).toEqual([])
  // both stand there while the first step of the branch is under way, with the number of the same event
  const now = events.slice(0, REFUND.findIndex((event) => event.type === 'step.started' && event.step === 'book') + 1)
  expect(tell(now).slice(-2)).toEqual(['  Allowed or not: The refund is allowed.', '… “Book the refund” is under way.'])
})

describe('the line about an event, to which the reason of a judge leads (EVA-1)', () => {
  const at = (events: readonly RunEventView[], number: number) => {
    const found = lineAbout(storyOf(events, wordsFor('en', events)), events, number)
    return found && [...found.inside.map(({ text }) => text), found.line.text]
  }
  const numberOf = (events: readonly RunEventView[], is: (event: RunEvent) => boolean): number => events.find(({ event }) => event.type !== 'newer' && is(event))!.number
  const events = views(REFUND)

  test('is the one that says what came of the call, although the judge names the one that asked for it', () => {
    const told = tell(events)
    const [invoice, book] = ['invoice', 'book'].map((key) => at(events, numberOf(events, (event) => event.type === 'action.asked' && event.requestKey === key)))
    expect([invoice, book].map((one) => one!.length)).toEqual([1, 1])
    expect(invoice![0]).toBe(at(events, numberOf(events, (event) => event.type === 'action.done' && event.requestKey === 'invoice'))![0]!)
    expect(book![0]).toBe(at(events, numberOf(events, (event) => event.type === 'action.done' && event.requestKey === 'book'))![0]!)
    expect(told.map((line) => line.slice(2))).toEqual(expect.arrayContaining(['“Invoice” was read.', '“Refund to the customer” was done. Receipt: R-1.']))
    expect([invoice, book]).toEqual([['“Invoice” was read.'], ['“Refund to the customer” was done. Receipt: R-1.']])
  })
  test('of an answer is the one that says that the agent is done, and an approval keeps its own', () => {
    expect(at(events, numberOf(events, (event) => event.type === 'step.finished' && event.step === 'read-letter'))).toHaveLength(1)
    const approval = numberOf(events, (event) => event.type === 'approval.decided')
    expect(lineAbout(storyOf(events, wordsFor('en', events)), events, approval)?.line.number).toBe(approval)
  })
  test('comes with the groups around it, so that they can be opened', () => {
    const all = views([started, begin('orders', 'each'), begin('check/1', 'read'), asked('one', 'check/1', 'read:get-invoice'), done('one'), end('check/1'), begin('check/2', 'read'), asked('two', 'check/2', 'read:get-invoice'), done('two')])
    expect(at(all, numberOf(all, (event) => event.type === 'action.asked' && event.requestKey === 'two'))).toHaveLength(3)
  })
  test('is not there for what the story leaves out, or for a number that no event has', () => {
    expect([at(events, numberOf(events, (event) => event.type === 'step.started')), at(events, 9_999), lineAbout([], [], 1)]).toEqual([null, null, null])
  })
})

describe('somebody outside the company is asked', () => {
  const invited = (id: string, about: 'question' | 'approval', askedId: string): RunEvent => ({ type: 'outside.asked', v: 1, outsideId: id, about, askedId, address: 'jonas@weber.test', name: 'Jonas Weber', language: 'en', until: deadline, link: 1, by: null, refused: null })
  const sent = (id: string): RunEvent => ({ type: 'outside.sent', v: 1, outsideId: id, kind: 'asked', link: 1, address: 'jonas@weber.test', subject: 'Your offer', text: 'Please look at it.' })
  const opened: RunEvent = { type: 'outside.opened', v: 1, outsideId: 'jonas', codeSentAt: deadline }
  const answered: RunEvent = { type: 'outside.answered', v: 1, outsideId: 'jonas', address: 'jonas@weber.test', openedAt: deadline, saw: 'Is it right?' }
  const all = [
    started, begin('ask', 'question'), question('ask'), invited('jonas', 'question', 'question ask'), sent('jonas'), opened, answered, answer('ask'), end('ask'),
    begin('book', 'action'), asked('book', 'book'), approvalAsked, invited('mia', 'approval', 'approval-1'), sent('mia'),
  ]

  test('the story says that they were asked, each email and each opened page stands only under everything, and each belongs to the step that asks', () => {
    const events = views(all)
    const told = tell(events)
    expect(told.filter((line) => /was asked by email/.test(line))).toHaveLength(2)
    expect(told.join('\n')).not.toMatch(/Your offer|code/)
    const index = indexRun(events, NAMES)
    const stepsOf = (type: string) => events.flatMap(({ event }) => (event.type === type ? [index.stepOf(event)] : []))
    expect([stepsOf('outside.asked'), stepsOf('outside.sent'), stepsOf('outside.answered')]).toEqual([['ask', 'book'], ['ask', 'book'], ['ask']])
  })
})

test('when another model steps in, the story says it once with the reason, and once when the first one answers again', () => {
  const said = tell(views([
    started, begin('read-letter', 'agent'), model('read-letter'), inPlaceOf('read-letter', ['model-a']), inPlaceOf('read-letter', ['model-a']),
    inPlaceOf('read-letter', ['model-a', 'model-b'], 'model-c'), inPlaceOf('read-letter', ['model-a', 'model-b'], 'model-d', { failure: 'timeout' }), inPlaceOf('read-letter', ['model-a', 'model-b'], 'model-c'),
    model('read-letter'), model('read-letter'), end('read-letter'), finished,
  ])).filter((line) => line.includes('model'))
  expect(said).toEqual([
    '  The model model-b answered, because model-a has not answered since 4 Dec 2026, 09:58.',
    '  The model model-c answered, because model-a has not answered since 4 Dec 2026, 09:58 and model-b has not answered since 4 Dec 2026, 09:58.',
    '  The model model-a answered again.',
  ])
  // another role is another list, and a run in which the first one always answers says nothing
  expect(tell(views([started, begin('read-letter', 'agent'), inPlaceOf('read-letter', ['model-a']), model('read-letter'), { ...model('read-letter'), role: 'judge' } as RunEvent, end('read-letter'), finished])).filter((line) => line.includes('again'))).toHaveLength(1)
  expect(tell(views([started, begin('read-letter', 'agent'), model('read-letter'), end('read-letter'), finished])).join()).not.toContain('model')
})

test('with models for easy and hard requests, the story says which one works on each step and why, and that the other one goes on', () => {
  const level = (step: string, more: object): RunEvent => ({ type: 'model.level', v: 1, step, role: 'reasoning', level: 'easy', by: 'model', why: 'one_fact', sure: '0.92', lostUsd: null, ...more }) as RunEvent
  const small = (step: string, of: 'easy' | 'decides', more: object = {}): RunEvent => ({ ...model(step), v: 3, level: of, normalUsd: '0.04', ...more }) as RunEvent
  const events = views([
    started, begin('read-letter', 'agent'), small('read-letter', 'decides'), level('read-letter', {}), small('read-letter', 'easy'), level('read-letter', { by: 'again', why: 'shape', sure: null }), small('read-letter', 'easy'),
    level('read-letter', { level: 'normal', by: 'moved', why: 'shape', sure: null }), model('read-letter'), end('read-letter'), finished,
  ])
  expect(tell(events).filter((line) => line.includes('model'))).toEqual([
    '  “refund” works with the model for easy requests, because one fact is asked for (92% sure).',
    '  “refund” goes on with the model of its role, because the model for easy requests gave an answer of the wrong shape twice.',
  ])
  // every one of its calls is counted
  expect(stepLines(events, wordsFor('en', events))[0]).toMatchObject({ modelCalls: 4 })
})

describe('a run from its start to its end', () => {
  test('is told in the order in which it happened, and nothing is told twice', () => {
    expect(tell(views(REFUND))).toEqual([
      '  Mia Member started “Refund a customer”.',
      '+ “Read the letter” is done.',
      '  “Invoice” was read.',
      '  The rule “When a refund is allowed” decided by its row “over-250”: Finance has to approve more than 250.',
      '  Allowed or not: The refund is allowed.',
      '  “Refund to the customer” needed an approval, because “When a refund is allowed” asks for one. “finance lead” had until 6 Dec 2026, 10:00 to answer.',
      '+ Olivia Owner approved “Refund to the customer”.',
      '+ “Refund to the customer” was done. Receipt: R-1.',
      '+ “The refund is booked” is done.',
      '+ The run is done.',
    ])
  })

  test('what somebody took back has its name and its receipt, and only the receipt where nobody can say what it was', () => {
    const told = (events: readonly RunEvent[]) => tell(views(events)).filter((line) => line.includes('took back')).map((line) => line.trim())
    const back = [{ ...asked('undo:R-1', 'book', 'action:cancel-refund'), undoes: 'R-1' } as RunEvent, done('undo:R-1', 'R-2')]
    expect(told([...REFUND, ...back])).toEqual([expect.stringContaining('took back “Refund to the customer” (R-1)')])
    expect(told(back)).toEqual([expect.stringContaining('took back “R-1”')])
  })
  test('an action that the package can take back says its receipt, until somebody has taken it back', () => {
    const receiptOf = (more: readonly RunEvent[], undo = ['book-refund']) => storyOf(views([...REFUND, ...more]), wordsFor('en', views(REFUND), { ...NAMES, undo })).flatMap((item) => (item.kind === 'line' && item.receipt !== undefined ? [[item.text, item.receipt]] : []))
    const booked = ['“Refund to the customer” was done. Receipt: R-1.', 'R-1']
    expect(receiptOf([])).toEqual([booked])
    expect(receiptOf([], [])).toEqual([])
    // a read with the same name, and the undo itself, have none
    expect(receiptOf([], ['get-invoice'])).toEqual([])
    const undo = (key: string): RunEvent => ({ ...asked(key, 'book', 'action:cancel-refund'), undoes: 'R-1' }) as RunEvent
    expect(receiptOf([undo('undo:R-1')], ['book-refund', 'cancel-refund'])).toEqual([booked])
    expect(receiptOf([undo('undo:R-1'), failed('undo:R-1')], ['book-refund', 'cancel-refund'])).toEqual([booked])
    expect(receiptOf([undo('undo:R-1'), done('undo:R-1', 'R-2')], ['book-refund', 'cancel-refund'])).toEqual([])
  })

  test('of two people the first yes is told, and the last word is not told twice', () => {
    const askedOfTwo: RunEvent = { ...approvalAsked, v: 3, peopleNeeded: 2 }
    const said = (person: string, answer: 'yes' | 'no', moreNeeded: number): RunEvent => ({ type: 'approval.said', v: 1, approvalId: 'approval-1', requestKey: 'book', person, answer, role: 'finance-lead', moreNeeded, reason: null, saw: 'Pay back 300 EUR' })
    const ofTwo = (...last: RunEvent[]) => tell(views([started, begin('book', 'action'), asked('book', 'book'), askedOfTwo, ...last])).slice(2)
    const wanted = '  “Refund to the customer” needed an approval by 2 people, because “When a refund is allowed” asks for one. “finance lead” had until 6 Dec 2026, 10:00 to answer.'
    const first = '  Olivia Owner said yes to “Refund to the customer”. 1 more person has to say yes.'
    expect(ofTwo(said('person-2', 'yes', 1))).toEqual([wanted.replace('  ', '… '), first])
    expect(ofTwo(said('person-2', 'yes', 1), said('person-3', 'yes', 0), { ...approvalGiven, v: 2, people: ['person-2', 'person-3'] } as RunEvent)).toEqual([wanted, first, expect.stringMatching(/^\+ Olivia Owner and .+ approved “Refund to the customer”\.$/)])
    expect(ofTwo(said('person-2', 'yes', 1), said('person-3', 'no', 0), { ...approvalGiven, v: 2, result: 'refused', people: ['person-2', 'person-3'] } as RunEvent)).toEqual([wanted, first, expect.stringContaining('said no to')])
  })

  test('a yes for a later time is told when it was said, and once more when its time has come', () => {
    const said = (goesAt: string | null, moreNeeded = 0): RunEvent => ({ type: 'approval.said', v: 3, approvalId: 'approval-1', requestKey: 'book', person: 'person-2', answer: 'yes', role: 'finance-lead', moreNeeded, reason: null, saw: 'Pay back 300 EUR', channel: null, goesAt })
    const told = (...last: RunEvent[]) => tell(views([started, begin('book', 'action'), asked('book', 'book'), approvalAsked, ...last])).slice(3)
    const yes = '+ Olivia Owner said yes to “Refund to the customer”. It goes out on 8 Dec 2026, 09:00.'
    expect(told(said('2026-12-08T08:00:00.000Z'))).toEqual([yes])
    expect(told(said('2026-12-08T08:00:00.000Z'), said('2026-12-09T08:00:00.000Z'), { ...approvalGiven, v: 2 } as RunEvent)).toEqual([yes, yes.replace('8 Dec', '9 Dec'), expect.stringMatching(/ approved “Refund to the customer”\.$/)])
    // whoever says "now" after that says the last word, which the next line tells
    expect(told(said('2026-12-08T08:00:00.000Z'), said(null), { ...approvalGiven, v: 2 } as RunEvent)).toHaveLength(2)
  })

  test('a yes that was taken back is told, and that it was, and then the one that counted', () => {
    const said = (person: string, answer: 'yes' | 'no' = 'yes'): RunEvent => ({ type: 'approval.said', v: 3, approvalId: 'approval-1', requestKey: 'book', person, answer, role: 'finance-lead', moreNeeded: 0, reason: null, saw: 'Pay back 300 EUR', channel: null, goesAt: null })
    const back = (person: string, of: 'yes' | 'no' = 'yes'): RunEvent => ({ type: 'approval.taken_back', v: 1, approvalId: 'approval-1', requestKey: 'book', person, said: of, channel: null })
    const told = (...last: RunEvent[]) => tell(views([started, begin('book', 'action'), asked('book', 'book'), approvalAsked, ...last])).slice(3)
    const [yes, taken] = ['+ Olivia Owner said yes to “Refund to the customer”.', '  Olivia Owner took their yes to “Refund to the customer” back.']
    // until it counts, this is all that there is
    expect(told(said('person-2'))).toEqual([yes])
    expect(told(said('person-2'), back('person-2'))).toEqual([yes, taken])
    expect(told(said('person-2'), back('person-2'), said('person-2'), { ...approvalGiven, v: 2 } as RunEvent)).toEqual([yes, taken, expect.stringMatching(/ approved “Refund to the customer”\.$/)])
    // the no of somebody else ends it all the same
    expect(told(said('person-2'), said('person-3', 'no'), back('person-2'), { ...approvalGiven, v: 2, result: 'refused', people: ['person-3'] } as RunEvent)).toEqual([yes, taken, expect.stringContaining('said no to')])
    expect(told(said('person-2', 'no'), back('person-2', 'no'))[1]).toBe('  Olivia Owner took their no to “Refund to the customer” back.')
  })

  test('what was decided says in which chat programs people did that, each once, and nothing of the Console', () => {
    const said = (person: string, channel: string | null, approvalId = 'approval-1'): RunEvent => ({ type: 'approval.said', v: 2, approvalId, requestKey: 'book', person, answer: 'yes', role: 'finance-lead', moreNeeded: 0, reason: null, saw: 'Pay back 300 EUR', channel })
    const where = (...events: RunEvent[]) => {
      const seen = views([started, begin('book', 'action'), asked('book', 'book'), approvalAsked, ...events, { ...approvalGiven, v: 2 } as RunEvent])
      // the line that says how it ended
      return storyOf(seen, wordsFor('en', seen)).slice(-1).flatMap((item) => (item.kind === 'line' ? item.facts : [])).filter(({ label }) => label === 'Answered in').map(({ values }) => values.map(({ value }) => value))
    }
    expect(where(said('person-2', null))).toEqual([])
    expect(where(said('person-2', 'slack'))).toEqual([['Slack']])
    expect(where(said('person-2', 'slack'), said('person-3', 'teams'), said('person-1', 'slack'), said('person-4', null))).toEqual([['Slack and Microsoft Teams']])
    // what was said about another approval says nothing here
    expect(where(said('person-2', 'teams', 'approval-2'), said('person-2', null))).toEqual([])
  })

  test('at every moment of it the story has a sentence for what goes on now, and what was told stays', () => {
    const all = views(REFUND)
    const now = all.map((_, index) => tell(all.slice(0, index + 1)).at(-1)!)
    expect(now).toEqual([
      '  Mia Member started “Refund a customer”.',
      '… “Read the letter” is under way.', '… “Read the letter” is under way.', '… “Read the letter” is under way.', '+ “Read the letter” is done.',
      '… “Look at the invoice” is under way.', '… “Invoice” was to be read.', '… “Look at the invoice” is under way.', '  “Invoice” was read.',
      '… “Is the refund allowed?” is under way.', '… “Is the refund allowed?” is under way.', expect.stringContaining('decided by its row'),
      expect.stringContaining('decided by its row'),
      '… “Book the refund” is under way.', '… “Refund to the customer” was asked for.', expect.stringMatching(/^… .*needed an approval/), '+ Olivia Owner approved “Refund to the customer”.', '… “Book the refund” is under way.', '+ “Refund to the customer” was done. Receipt: R-1.',
      '… “The refund is booked” is under way.', '+ “The refund is booked” is done.', '+ “The refund is booked” is done.',
      '+ The run is done.',
    ])
  })

  test('the second depth has every step, with its time, its models and what they cost', () => {
    const events = views(REFUND)
    const steps = stepLines(events, wordsFor('en', events))
    expect(steps.map(({ title, depth, state }) => `${'  '.repeat(depth)}${title}: ${state}`)).toEqual([
      'Read the letter: done', 'Look at the invoice: done', 'Is the refund allowed?: done', 'Allowed or not: done', '  Book the refund: done', '  The refund is booked: done',
    ])
    expect(steps[0]).toEqual({ key: 'read-letter', title: 'Read the letter', kind: 'agent', depth: 0, place: '', again: 0, state: 'done', startedAt: minutes(1), endedAt: minutes(4), retries: 0, modelCalls: 2, costUsd: '0.0082', number: 5 })
  })
})

describe('steps that hold others', () => {
  const orders = (count: number, bad: readonly number[] = [], open: readonly number[] = []): RunEvent[] => [
    begin('orders', 'each'),
    ...Array.from({ length: count }, (_, index) => index + 1).flatMap((place): RunEvent[] => {
      const key = `check/${place}`
      if (open.includes(place)) return [begin(key, 'read'), asked(key, key, 'read:get-invoice')]
      return [begin(key, 'read'), asked(key, key, 'read:get-invoice'), bad.includes(place) ? failed(key) : done(key), end(key, bad.includes(place) ? 'failed' : 'done')]
    }),
    ...(open.length > 0 ? [] : [end('orders')]),
  ]

  test('500 items are one line that can be opened, with a number for each way in which they ended', () => {
    const events = views([started, ...orders(500, [7, 300]), finished])
    const [, group, last] = storyOf(events, wordsFor('en', events))
    expect(group).toMatchObject({ kind: 'group', text: '“Go through the orders”: 498 items done, 2 items failed.', tone: 'bad', at: minutes(1) })
    const items = group!.kind === 'group' ? group!.items : []
    expect(items).toHaveLength(500)
    expect(lines([items[0]!, items[6]!])).toEqual([
      '+ Item 1', '    “Invoice” was read.',
      '! Item 7', '  ! “Invoice” could not be read. No answer came in time.', '  ! “Check the order” failed. No answer came in time.',
    ])
    expect(last).toMatchObject({ text: 'The run is done.' })
    expect(storyOf(events, wordsFor('de', events))[1]!.text).toBe('„Go through the orders“: 498 Elemente fertig, 2 Elemente fehlgeschlagen.')
  })

  test('items that go on side by side: each line stands in its own item', () => {
    const [open, two] = [begin('orders', 'each'), [1, 2].map((place) => `check/${place}`)]
    const events = views([started, open, ...two.map((key) => begin(key, 'read')), ...two.map((key) => asked(key, key, 'read:get-invoice')), done('check/2'), end('check/2'), done('check/1')])
    expect(tell(events).slice(1)).toEqual([
      '… “Go through the orders”: 1 item done, 1 item under way.',
      '  … Item 1', '      “Invoice” was read.', '    … “Check the order” is under way.',
      '  + Item 2', '      “Invoice” was read.',
    ])
  })

  test('an empty list, and items in which every step was skipped', () => {
    expect(tell(views([started, begin('orders', 'each')])).at(-1)).toBe('… “Go through the orders” is under way.')
    expect(tell(views([started, begin('orders', 'each'), end('orders')])).at(-1)).toBe('  “Go through the orders”: there was nothing to do.')
    expect(tell(views([started, begin('orders', 'each'), end('check/1', 'skipped'), end('check/2', 'skipped'), end('orders')])).slice(1)).toEqual(['  “Go through the orders”: 2 items done.', '  + Item 1', '  + Item 2'])
  })

  test('rounds in an item', () => {
    const rounds = [1, 2].flatMap((round) => [begin(`wait/2/${round}`, 'wait'), end(`wait/2/${round}`)])
    const events = views([started, begin('orders', 'each'), begin('check/1', 'read'), end('check/1'), begin('ask/2', 'repeat'), ...rounds, end('ask/2'), end('orders')])
    expect(tell(events).slice(1)).toEqual([
      '  “Go through the orders”: 2 items done.',
      '  + Item 1',
      '  + Item 2',
      '      “Ask until it is paid”: 2 rounds.',
      '      + Round 1', '        + “Wait a day” is done.',
      '      + Round 2', '        + “Wait a day” is done.',
    ])
    // the names of the release are not needed to put them there
    expect(tell(events, NO_NAMES).slice(1)).toEqual([
      '  “orders”: 2 items done.',
      '  + Item 1',
      '  + Item 2',
      '      “ask”: 2 rounds.',
      '      + Round 1', '        + “wait” is done.',
      '      + Round 2', '        + “wait” is done.',
    ])
    expect(stepLines(events, wordsFor('en', events)).map(({ title, depth, place }) => `${'  '.repeat(depth)}${title} ${place}`.trimEnd())).toEqual(['Go through the orders', '  Check the order 1', '  Ask until it is paid 2', '    Wait a day 2.1', '    Wait a day 2.2'])
  })

  test('branches side by side', () => {
    const events = views([started, begin('both', 'parallel'), begin('sales', 'ask'), begin('law', 'ask'), question('sales'), question('law'), answer('law'), end('law')])
    const was = '“sales” was asked a question and had until 6 Dec 2026, 10:00 to answer.'
    expect(tell(events).slice(1)).toEqual(['… “Ask both departments”: several things side by side.', '    “Sales”', `    … ${was}`, '    “Law”', `      ${was}`, '    + Eddie Editor answered the question.'])
  })

  test('a team of agents is a tree: each helper with what it did below the agent that called it', () => {
    const [credit, law] = ['assess/credit/1', 'assess/law/2']
    const asks = (step: string, helper: string, handsOver: string[] = []): RunEvent => ({ type: 'helper.asked', v: 1, step, helper, input: { customer: 'c-1' }, handsOver })
    const by = { kind: 'agent', id: 'assessor' } as const
    const events = views([
      started, begin('assess', 'agent'), model('assess'),
      [by, asks(credit, 'credit')], begin(credit, 'helper'), [by, asks(law, 'law', ['invoice'])], begin(law, 'helper'), model(credit, '0.5'), asked('q1', credit, 'read:get-invoice', 'credit'), done('q1'), end(credit), end(law, 'failed'),
      end('assess'),
    ])
    expect(tell(events).slice(1)).toEqual([
      '  “Assess the customer”: helpers of this agent.',
      '  + The helper “Credit check”', '      “assessor” asked “Credit check” for help.', '      “Invoice” was read.', '    + “Credit check” is done.',
      '  ! The helper “Ask the lawyers”', '      “assessor” asked “law” for help.', '    ! “Ask the lawyers” failed. No answer came in time.',
      '+ “Assess the customer” is done.',
    ])
    expect(stepLines(events, wordsFor('en', events)).map(({ title, depth, costUsd }) => `${depth} ${title} ${costUsd}`)).toEqual(['0 Assess the customer 0.0041', '1 Credit check 0.50', '1 Ask the lawyers 0.00'])
  })
})

test('a step that plans its own work: its plans, its workers together below it, what people did, and what each of them has cost', () => {
  const names = { ...NAMES, steps: { ...NAMES.steps, offer: { title: 'Work out the offer', kind: 'plan', parent: null }, workers: { title: 'Another step', kind: 'read', parent: null } } }
  const planner = { kind: 'agent', id: 'writer' } as const
  const made = (version: number, enough = false): [typeof planner, RunEvent] => [planner, {
    type: 'plan.made', v: 1, step: 'offer', version, why: 'It is quicker.', enough, missing: [], jobs: enough ? [] : [{ id: 'prices', title: 'Prices', what: 'Read them.', parts: ['P-1', 'P-2'], needs: [], tools: [] }],
  }]
  const asks = (number: number): [typeof planner, RunEvent] => [planner, { type: 'job.asked', v: 1, step: `offer/workers/${number}`, plan: 'offer', version: 1, job: 'prices', part: `P-${number}`, tools: [] }]
  const all = views([
    started, begin('offer', 'plan'), model('offer/plan-1', '0.10'), made(1), asks(2), asks(1), asks(3), model('offer/workers/1', '0.01'), model('offer/workers/1/attempt-2', '0.02'), end('offer/workers/1'),
    { type: 'job.stopped', v: 1, step: 'offer/workers/2', person: 'person-2' }, end('offer/workers/2', 'canceled'), end('offer/workers/3', 'failed'),
    { type: 'plan.told', v: 1, step: 'offer', person: 'person-2', words: 'No blue ones.' }, made(2, true), { type: 'plan.ended', v: 1, step: 'offer', version: 2, stopped: 'enough', complete: false, missing: ['P-3'] },
    model('offer/together-1', '0.20'), end('offer'),
  ])
  const told = (language: 'en' | 'de', events: typeof all): string[] => lines(storyOf(events, wordsFor(language, events, names))).slice(1)
  expect(told('en', all)).toEqual([
    '  “Work out the offer”: the plan for the work is made.',
    '! “Work out the offer”: 1 worker is through, 1 failed, 1 was stopped.',
    '  + Worker 1', '      Worker 1 begins.', '    + Worker 1 is done.',
    '    Worker 2', '      Worker 2 begins.', '      Olivia Owner stopped Worker 2. The others go on.', '      Worker 2 was broken off.',
    '  ! Worker 3', '      Worker 3 begins.', '    ! Worker 3 failed. No answer came in time.',
    '  Olivia Owner said something to the planner of “Work out the offer”.',
    '  “Work out the offer”: the planner has looked at the results, and nothing more has to be done.',
    '  “Work out the offer”: the work is over, and the results are put together.',
    '+ “Work out the offer” is done.',
  ])
  expect(told('en', all.slice(0, 10))).toEqual([
    '  “Work out the offer”: the plan for the work is made.', '… “Work out the offer”: 1 worker is through, 2 at work.', '  + Worker 1', '      Worker 1 begins.', '    + Worker 1 is done.',
    '  … Worker 2', '      Worker 2 begins.', '    … Worker 2 is under way.', '  … Worker 3', '      Worker 3 begins.', '    … Worker 3 is under way.', '… “Work out the offer” is under way.',
  ])
  expect(told('de', all)[1]).toBe('! „Work out the offer“: 1 Teilagent ist fertig, 1 ist gescheitert, 1 wurde angehalten.')
  // the job by its title, and the part beside the sentence
  const [, , group] = storyOf(all, wordsFor('en', all, names))
  const first = group?.kind === 'group' && group.items[0]?.kind === 'group' ? group.items[0].items[0] : null
  expect(first?.kind === 'line' ? first.facts.map(({ label, values }) => `${label}: ${values[0]!.value}`) : null).toEqual(['Job: Prices', 'Its part: P-1'])
  expect(stepLines(all, wordsFor('en', all, names)).map(({ title, place, depth, modelCalls, costUsd }) => `${depth} ${title}${place} ${modelCalls} ${costUsd}`)).toEqual([
    '0 Work out the offer 2 0.30', '1 Worker 1 2 0.03', '1 Worker 2 0 0.00', '1 Worker 3 0 0.00',
  ])
})

test('a helper that is called like the workers of a plan is a helper', () => {
  const by = { kind: 'agent', id: 'assessor' } as const
  const events = views([started, begin('assess', 'agent'), [by, { type: 'helper.asked', v: 1, step: 'assess/workers/1', helper: 'workers', input: {}, handsOver: [] }], end('assess/workers/1'), end('assess')])
  expect(tell(events)[2]).toBe('  + The helper “workers”')
})

test('an agent that begins once more does it in the same step, with its helpers, its actions and what it costs', () => {
  const by = { kind: 'agent', id: 'assessor' } as const
  const [first, second] = ['assess/credit/1', 'assess/attempt-2/credit/1']
  const helps = (step: string, cost: string): Array<RunEvent | [typeof by, RunEvent]> => [[by, { type: 'helper.asked', v: 1, step, helper: 'credit', input: {}, handsOver: [] }], begin(step, 'helper'), model(step, cost), end(step)]
  const events = views([
    started, begin('assess', 'agent'), model('assess', '0.10'), ...helps(first, '0.20'),
    model('assess/attempt-2', '0.01'), asked('q1', 'assess/attempt-2', 'read:get-invoice', 'assessor'), done('q1'), ...helps(second, '0.02'), end('assess'),
  ])
  expect(stepLines(events, wordsFor('en', events)).map(({ title, depth, modelCalls, costUsd }) => `${depth} ${title} ${modelCalls} ${costUsd}`)).toEqual(['0 Assess the customer 2 0.11', '1 Credit check 1 0.20', '1 Credit check 1 0.02'])
  expect(tell(events).slice(1)).toEqual([
    '  “Assess the customer”: helpers of this agent.',
    ...Array(2).fill(['  + The helper “Credit check”', '      “assessor” asked “Credit check” for help.', '    + “Credit check” is done.']).flat(),
    '  “Invoice” was read.', '+ “Assess the customer” is done.',
  ])
})

test('in a loop, what an agent does in its second attempt stands in the same item', () => {
  const events = views([started, begin('orders', 'each'), begin('check/2', 'agent'), asked('q1', 'check/2/attempt-2', 'read:get-invoice', 'assessor'), done('q1'), end('check/2'), end('orders')])
  expect(tell(events).slice(1)).toEqual(['  “Go through the orders”: 1 item done.', '  + Item 2', '      “Invoice” was read.', '    + “Check the order” is done.'])
})

test('the key of a step says where it stands', () => {
  const places = ['book', 'book/2/3', 'book/2/back-1', 'assess/credit/1', 'assess/attempt-2', 'assess/2/attempt-3/credit/11', 'assess/back-1/attempt-2/credit/1', 'assess/attempt-2/1', 'attempt-2'].map(placeOf)
  expect(places.map(({ id, places, callerKey, again }) => [id, places.join('.'), callerKey, again])).toEqual([
    ['book', '', null, 0], ['book', '2.3', null, 0], ['book', '2', null, 1], ['credit', '1', 'assess', 0], ['assess', '', null, 0], ['credit', '11', 'assess/2', 0], ['credit', '1', 'assess/back-1', 0],
    // a helper and a step can have such a name too
    ['attempt-2', '1', 'assess', 0], ['attempt-2', '', null, 0],
  ])
})

describe('a run that goes back, because the data had changed', () => {
  const back = (step: string): RunEvent => ({ type: 'step.finished', v: 1, step, result: 'canceled', output: null, problem: { code: 'data_changed', message: 'INV-1 status.', details: { readAgain: ['invoice'] } }, observationIds: [] })
  const refused = (requestKey: string): RunEvent => ({ type: 'action.refused', v: 1, requestKey, problem: { code: 'data_changed', message: 'INV-1 status.' } })
  const reads = (key: string): RunEvent[] => [begin(key, 'read'), asked(key, key, 'read:get-invoice'), done(key, 'O-1'), end(key)]
  const BOOKS: RunEvent[] = [begin('book', 'action'), asked('book', 'book'), refused('book'), back('book'), back('allowed')]
  const ONCE: RunEvent[] = [started, ...reads('invoice'), begin('allowed', 'choose'), ...BOOKS]

  test('is told as one: what was found, that it goes back, and each step that is done again', () => {
    const events = views([...ONCE, ...reads('invoice/back-1'), begin('allowed/back-1', 'choose'), begin('book/back-1', 'action'), asked('book/back-1', 'book/back-1'), done('book/back-1'), end('book/back-1'), begin('booked', 'end'), end('booked'), end('allowed/back-1'), finished])
    expect(tell(events).slice(1)).toEqual([
      '  “Invoice” was read.',
      '  Allowed or not: The refund is allowed.',
      expect.stringMatching(/^. “Refund to the customer” was refused, and nothing happened\. /),
      '  The run goes back, reads again what “Book the refund” rests on, and decides anew.',
      '  “Invoice” was read.',
      '  Allowed or not: The refund is allowed.',
      '+ “Refund to the customer” was done. Receipt: R-1.',
      '+ “The refund is booked” is done.',
      '+ The run is done.',
    ])
    expect(stepLines(events, wordsFor('en', events)).map(({ title, depth, again, state }) => `${depth} ${title} ${again} ${state}`)).toEqual([
      '0 Look at the invoice 0 done', '0 Allowed or not 0 back', '1 Book the refund 0 back',
      '0 Look at the invoice 1 done', '0 Allowed or not 1 done', '1 Book the refund 1 done', '1 The refund is booked 0 done',
    ])
  })

  test('says which time it is while a step is under way, and when it failed', () => {
    expect(tell(views([...ONCE, begin('invoice/back-1', 'read')])).at(-1)).toBe('… “Look at the invoice” (time 2) is under way.')
    expect(tell(views([...ONCE, begin('invoice/back-2', 'read'), end('invoice/back-2', 'failed')])).at(-1)).toBe('! “Look at the invoice” (time 3) failed. No answer came in time.')
  })

  test('an item that went back is as good as its last time, and stands once in its loop', () => {
    const items = [begin('orders', 'each'), ...reads('check/1'), begin('book/1', 'action'), asked('book/1', 'book/1'), refused('book/1'), back('book/1')]
    const names = { ...NAMES, steps: { ...NAMES.steps, book: { title: 'Book the refund', kind: 'action', parent: 'orders' } } }
    expect(tell(views([started, ...items]), names)[1]).toBe('… “Go through the orders”: 1 item under way.')
    const again = [...items, ...reads('check/1/back-1'), begin('book/1/back-1', 'action'), asked('book/1/back-1', 'book/1/back-1'), done('book/1/back-1'), end('book/1/back-1')]
    for (const known of [names, NO_NAMES]) {
      const events = views([started, ...again, end('orders'), finished])
      const [, group] = storyOf(events, wordsFor('en', events, known))
      expect(group).toMatchObject({ text: expect.stringMatching(/: 1 item done\.$/), tone: 'plain' })
      expect(stepLines(events, wordsFor('en', events, known)).map(({ depth, place, again: time }) => `${depth} ${place} ${time}`)).toEqual(['0  0', '1 1 0', '1 1 0', '1 1 1', '1 1 1'])
    }
  })

  test('a whole loop that is done again is a second group with its own items', () => {
    const loop = (key: string, item: string) => [begin(key, 'each'), begin(item, 'read'), end(item), end(key)]
    const events = views([started, ...loop('orders', 'check/1'), ...BOOKS.slice(0, 4), ...loop('orders/back-1', 'check/1/back-1'), finished])
    expect(tell(events).filter(line => /^\S? {1,2}“Go|Item/.test(line))).toEqual(['  “Go through the orders”: 1 item done.', '  + Item 1', '  “Go through the orders” (time 2): 1 item done.', '  + Item 1'])
    expect(stepLines(events, wordsFor('en', events)).map(({ key, depth }) => `${depth} ${key}`)).toEqual(['0 orders', '1 check/1', '0 book', '0 orders/back-1', '1 check/1/back-1'])
  })
})

describe('a run that does not just go on', () => {
  const half = [started, begin('book', 'action'), asked('book', 'book')]

  test('paused by a person, and let go on', () => {
    const stop: RunEvent = { type: 'run.stopped', v: 1, stopId: 's', form: 'pause', person: 'person-2', reason: 'Prices are wrong.' }
    const events = views([started, begin('read-letter', 'agent'), stop, { type: 'run.continued', v: 1, stopId: 's', person: 'person-2', reason: 'Right again.' }])
    expect(tell(events.slice(0, 3)).at(-1)).toBe('… Olivia Owner paused the run.')
    expect(tell(events).slice(-2)).toEqual(['  Olivia Owner let the run go on.', '… “Read the letter” is under way.'])
  })

  test('ended by a stop: nothing is under way any more', () => {
    const events = views([...half, { type: 'run.stopped', v: 1, stopId: 's', form: 'end', person: 'person-2', reason: 'Wrong customer.' }, { ...finished, result: 'canceled' } as RunEvent])
    expect(tell(events)).toEqual(['  Mia Member started “Refund a customer”.', '  “Refund to the customer” was asked for.', '! Olivia Owner ended the run.', '! The run was canceled.'])
    expect(stepLines(events, wordsFor('en', events))[0]!.state).toBe('canceled')
  })

  test('failed, and a person let it go on: the first end is no end', () => {
    const failure = { ...finished, result: 'failed', problem: { code: 'step_failed', message: 'A step failed.' } } as RunEvent
    const events = views([started, begin('read-letter', 'agent'), end('read-letter', 'failed'), failure, { type: 'step.retried', v: 1, step: 'read-letter', person: 'person-2', reason: 'The model works again.' }])
    expect(tell(events).slice(1)).toEqual(['! “Read the letter” failed. No answer came in time.', '! The run failed. (step_failed)', '  Olivia Owner let “Read the letter” try again.', '… “Read the letter” is under way.'])
    const after = [...events, ...views([end('read-letter'), finished]).map((view, index) => ({ ...view, number: 6 + index }))]
    expect(tell(after).slice(-2)).toEqual(['+ “Read the letter” is done.', '+ The run is done.'])
    expect(stepLines(after, wordsFor('en', after))[0]).toMatchObject({ state: 'done', retries: 1 })
  })

  test('failed inside of others, and a person let it go on: they are under way too, also when the package is gone', () => {
    const again = (events: readonly RunEvent[], names: RunNames) => stepLines(views(events), wordsFor('en', views(events), names)).map(({ key, depth, state }) => `${depth} ${key} ${state}`)
    const failure = { ...finished, result: 'failed', problem: { code: 'step_failed', message: 'A step failed.' } } as RunEvent
    const before: RunEvent[] = [started, begin('orders', 'each'), begin('check/1', 'read'), end('check/1', 'failed'), end('orders', 'failed'), failure]
    const retried: RunEvent[] = [...before, { type: 'step.retried', v: 1, step: 'check/1@end', person: 'person-2', reason: 'Once more.' }, begin('orders', 'each'), begin('check/1', 'read')]
    for (const names of [NAMES, NO_NAMES]) {
      expect(again(before, names)).toEqual(['0 orders failed', '1 check/1 failed'])
      expect(again(retried, names)).toEqual(['0 orders open', '1 check/1 open'])
      // the second item is found in its loop, which goes on
      expect(again([...retried, end('check/1'), begin('check/2', 'read'), end('check/2'), end('orders'), finished], names)).toEqual(['0 orders done', '1 check/1 done', '1 check/2 done'])
    }
  })

  test('failed once more after that: a person is asked again, and the page tells the two questions apart', () => {
    const failure = { ...finished, result: 'failed', problem: { code: 'step_failed', message: 'A step failed.' } } as RunEvent
    const tells = (key: string): RunEvent[] => [begin(key, 'ask'), question(key), answer(key), end(key)]
    const retried: RunEvent = { type: 'step.retried', v: 1, step: 'read-letter', person: 'person-2', reason: 'Once more.' }
    const events = views([started, begin('read-letter', 'agent'), ...tells('confirm'), end('read-letter', 'failed'), failure, retried, begin('read-letter', 'agent'), ...tells('confirm/back-1').slice(0, 2)])
    expect(stepLines(events, wordsFor('en', events, NO_NAMES)).map(({ title, again, state, retries }) => `${title} ${again} ${state} ${retries}`)).toEqual(['read-letter 0 open 1', 'confirm 0 done 0', 'confirm 1 open 0'])
    expect(tell(events, NO_NAMES).slice(1)).toEqual([
      '  “sales” was asked a question and had until 6 Dec 2026, 10:00 to answer.', '+ person-3 answered the question.', '! “read-letter” failed. No answer came in time.', '! The run failed. (step_failed)',
      '  person-2 let “read-letter” try again.', '… “sales” was asked a question and had until 6 Dec 2026, 10:00 to answer.', '… “read-letter” is under way.',
    ])
  })

  test('the record names the part of the step that the engine let run again, and the page names the step', () => {
    for (const [step, says] of [['read-letter@end', '“Read the letter”'], ['read-letter/attempt-2@end', '“Read the letter”'], ['@output', '“The run itself”']] as const) {
      const events = views([started, begin('read-letter', 'agent'), end('read-letter', 'failed'), { type: 'step.retried', v: 1, step, person: 'person-2', reason: 'Once more.' }])
      expect(tell(events)).toContain(`  Olivia Owner let ${says} try again.`)
      expect(stepLines(events, wordsFor('en', events))[0]).toMatchObject(step === '@output' ? { state: 'failed', retries: 0 } : { retries: 1 })
    }
  })
})

describe('what is not there any more', () => {
  test('the release was deleted: the same story with the ids', () => {
    const story = tell(views(REFUND), NO_NAMES)
    expect(story[1]).toBe('+ “read-letter” is done.')
    expect(story).toContain('  The rule “refund-allowed” decided by its row “over-250”.')
    expect(story).toHaveLength(tell(views(REFUND)).length - 1) // the title of the branch is not known
  })

  test('the values are hidden or deleted: every line says which', () => {
    for (const state of ['hidden', 'deleted'] as const) {
      const events = views(REFUND, state)
      expect(storyOf(events, wordsFor('en', events)).every((item) => item.kind === 'group' || item.values === state || item.text.startsWith('Allowed or not'))).toBe(true)
    }
  })

  test('the values are too large for a page: the line says how large, and what it tells without them stays', () => {
    const events = views([begin('invoice', 'read'), done('invoice', 'O-1'), end('invoice')]).map((view) => (view.number === 2 ? { ...view, values: 'too_large' as const, bytes: 8_000_123 } : view))
    const told = storyOf(events, wordsFor('en', events)).flatMap((item) => (item.kind === 'group' ? item.items : [item])) as StoryLine[]
    expect(told.filter(({ values }) => values === 'too_large')).toMatchObject([{ number: 2, bytes: 8_000_123, text: 'An action was done. Receipt: O-1.' }])
    expect(told.filter((line) => 'bytes' in line)).toHaveLength(1)
  })

  test('only a part of the events is there: nothing breaks', () => {
    const all = views(REFUND)
    for (let from = 0; from < all.length; from++) expect(tell(all.slice(from)).length).toBeGreaterThan(0)
  })
})

describe('times', () => {
  const at = (moments: string[], timeZone: string): string[] => {
    const events = views([started, begin('read-letter', 'agent'), end('read-letter')]).slice(0, moments.length).map((view, index) => ({ ...view, at: moments[index]! }))
    const { times } = wordsFor('en', events, NAMES, timeZone)
    return events.map((view) => times.time(view.at))
  }

  test('are in the zone of the person', () => {
    expect(at([minutes(0), minutes(1)], 'Europe/Berlin')).toEqual(['10:00', '10:01'])
    expect(at([minutes(0), minutes(1)], 'Asia/Kolkata')).toEqual(['14:30', '14:31'])
  })

  test('the hour that comes twice when summer time ends is not the same twice', () => {
    expect(at(['2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z'], 'Europe/Berlin')).toEqual(['02:30 (GMT+2)', '02:30 (GMT+1)'])
    expect(at(['2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z'], 'Asia/Kolkata')).toEqual(['06:00', '07:00'])
  })

  test('a run over a whole summer says it too, and so does a deadline after the change', () => {
    expect(at(['2026-01-10T08:00:00Z', '2026-12-10T08:00:00Z'], 'Europe/Berlin')).toEqual(['09:00 (GMT+1)', '09:00 (GMT+1)'])
    const events = views([started]).map((view) => ({ ...view, at: '2026-10-24T08:00:00Z' }))
    const { times } = wordsFor('en', events)
    expect([times.time('2026-10-24T08:00:00Z'), times.moment('2026-10-25T08:00:00Z'), times.day('2026-10-24T23:30:00Z')]).toEqual(['10:00', '25 Oct 2026, 09:00 (GMT+1)', 'Sunday, 25 October 2026'])
  })
})

test('money is added without losing a part, and a tiny amount is not nothing', () => {
  expect(['0', '1', '0.1', '12.345678', '0.0000001', '3.5000'].map((amount) => decimalOf(unitsOf(amount)))).toEqual(['0.00', '1.00', '0.10', '12.345678', '0.0000001', '3.50'])
  const events = views([started, begin('read-letter', 'agent'), ...Array.from({ length: 10 }, () => model('read-letter', '0.1')), model('read-letter', null)])
  expect(decimalOf(indexRun(events, NAMES).steps.get('read-letter')!.costUnits)).toBe('1.00')
})

test('a run of 2,000 steps and one of 10,000 items are told in a moment', () => {
  const steps = Array.from({ length: 2000 }, (_, index) => `step-${index}`).flatMap((key) => [begin(key, 'agent'), model(key), asked(key, key, 'read:get-invoice'), done(key), end(key)])
  const items = Array.from({ length: 10_000 }, (_, index) => `check/${index + 1}`).flatMap((key) => [begin(key, 'read'), asked(key, key, 'read:get-invoice'), done(key), end(key)])
  for (const [events, count] of [[views([started, ...steps, finished]), 4002], [views([started, begin('orders', 'each'), ...items, end('orders'), finished]), 3]] as const) {
    const words = wordsFor('en', events)
    const from = performance.now()
    const story = storyOf(events, words)
    const ms = performance.now() - from
    expect(story).toHaveLength(count)
    if (process.env.SHOW_MS) console.log(events.length, 'events', Math.round(ms), 'ms')
    expect(ms).toBeLessThan(1500)
  }
})

describe('a run in which a newer version of the Runtime wrote', () => {
  const newer = (type: string, v = 9): RunEventView['event'] => ({ type: 'newer', v: 0, wrote: { type, v }, fields: { step: 'book' } })
  const withNewer = (events: ReadonlyArray<RunEvent | RunEventView['event']>) => views(events as RunEvent[])

  test('is told with a line for each such event in its place, in both languages', () => {
    const events = withNewer([started, begin('invoice', 'read'), newer('action.done'), end('invoice'), newer('weather.asked', 1), finished])
    expect(tell(events)).toEqual([
      '  Mia Member started “Refund a customer”.',
      '  A newer version of the Runtime wrote this event (action.done). This version does not know what it says.',
      '  A newer version of the Runtime wrote this event (weather.asked). This version does not know what it says.',
      '+ The run is done.',
    ])
    expect(lines(storyOf(events, wordsFor('de', events)))[1]).toBe('  Dieses Ereignis hat eine neuere Version der Runtime geschrieben (action.done). Diese Version weiß nicht, was darin steht.')
  })

  test('says of nothing that it is still waited for: the answer may be in what this version cannot read', () => {
    const open = [started, begin('book', 'action'), asked('book', 'book'), approvalAsked]
    const waits = tell(views(open))
    expect(waits.filter((line) => line.startsWith('…')).length).toBeGreaterThan(0)
    const told = tell(withNewer([...open, newer('approval.decided')]))
    expect(told.filter((line) => line.startsWith('…'))).toEqual([])
    expect(told.at(-1)).toContain('A newer version of the Runtime wrote this event (approval.decided).')
  })

  test('has its steps as far as this version knows them', () => {
    const events = withNewer([started, begin('invoice', 'read'), newer('step.finished'), begin('decide', 'rule'), end('decide'), finished])
    expect(stepLines(events, wordsFor('en', events)).map(({ title }) => title)).toEqual(['Look at the invoice', 'Is the refund allowed?'])
  })
})

test('whoever asks for an approval has a name that people know, and none out of the code', () => {
  const because = (language: 'en' | 'de', askedBy: string): string | undefined => {
    const events = views([started, begin('book', 'action'), asked('book', 'book'), { ...approvalAsked, askedBy } as RunEvent])
    return /(?:because|weil) (.*?)\.? (?:asks for one|das verlangt)/.exec(lines(storyOf(events, wordsFor(language, events))).join('\n'))?.[1]
  }
  const all = { 'action:book': ['the action itself', 'die Aktion selbst'], 'rule:refund-allowed': ['“When a refund is allowed”', '„When a refund is allowed“'], 'calculation-check': ['the check of what a program worked out', 'die Prüfung dessen, was ein Programm ausgerechnet hat,'], 'company-check': ['a check of the company', 'eine Prüfung des Unternehmens'], 'content-check': ['the check of the content', 'die Prüfung des Inhalts'], 'answered-check': ['the check whether somebody has answered the customer already', 'die Prüfung, ob schon jemand dem Kunden geantwortet hat,'], 'one-of-several-check': ['the check of records that are one of several', 'die Prüfung auf Datensätze, von denen mehrere passen,'], 'documents-check': ['the check of the documents', 'die Prüfung der Dokumente'], 'reads-alike-check': ['the look for numbers that read alike', 'die Suche nach Nummern, die sich gleich lesen,'], 'system-check': ['the connection to this system', 'die Verbindung zu diesem System'], 'taken-back-check': ['the check of what was taken back', 'die Prüfung dessen, was zurückgenommen wurde,'] }
  for (const [askedBy, words] of Object.entries(all)) expect([because('en', askedBy), because('de', askedBy)]).toEqual([words[0], words[1]])
})

test('what a person is asked for on a computer has words of its own, with a large letter at the beginning', () => {
  const press = {
    type: 'computer.acted', v: 1, step: 'book', number: 3, act: 'press', on: null, with: null, why: null, end: 'asks', says: null, asks: 'costs', approvalId: 'approval-1', page: null, before: null, picture: null, refused: [], file: null, ms: 20,
  } as unknown as RunEvent
  const events = views([started, begin('book', 'agent'), { ...approvalAsked, askedBy: 'computer:book' } as RunEvent, press, approvalGiven])
  const all = (language: 'en' | 'de'): string => lines(storyOf(events, wordsFor(language, events))).join('\n')
  expect(all('en')).toContain('Something on the computer needed an approval, because the rule for computers asks for one.')
  expect(all('en')).toContain('approved something on the computer.')
  expect(all('de')).toContain('Etwas am Computer brauchte eine Freigabe, weil die Regel für Computer das verlangt.')
  expect(all('de')).toContain('Freigabe für etwas am Computer erteilt von')
})

test('a package that an agent wants on its workbench has words of its own, and only what a person has to know of the work stands in the story', () => {
  const did = (more: object): RunEvent => ({
    type: 'workbench.did', v: 1, step: 'book', number: 3, act: 'ask_for_package', on: null, with: null, folder: null, end: 'asks', code: null, says: null, output: null, outputBytes: 0, receipt: null, reached: [], refused: [], loaded: 0, files: [],
    approvalId: 'approval-1', entries: 0, bytes: 0, ms: 20, ...more,
  }) as unknown as RunEvent
  const quiet = [did({ number: 1, act: 'run', end: 'done', approvalId: null }), did({ number: 2, act: 'run', end: 'failed', code: 1, approvalId: null })]
  const loud = [did({ number: 4, act: 'run', end: 'refused', approvalId: null }), did({ number: 5, act: 'hand_out', end: 'done', approvalId: null })]
  const events = views([started, begin('book', 'agent'), ...quiet, { ...approvalAsked, askedBy: 'workbench:book' } as RunEvent, did({}), approvalGiven, ...loud])
  const all = (language: 'en' | 'de'): string => lines(storyOf(events, wordsFor(language, events))).join('\n')
  expect(all('en')).toContain('A package for the workbench needed an approval, because the rule for packages asks for one.')
  expect(all('en')).toContain('approved a package for the workbench.')
  expect(all('de')).toContain('Ein Paket für die Werkbank brauchte eine Freigabe, weil die Regel für Pakete das verlangt.')
  expect(all('en')).toContain('it was not allowed: run a command.')
  expect(all('en')).toContain('hand out files.')
  expect(all('en')).not.toContain('did this on the workbench: run a command.')
  expect(all('en')).not.toContain('it did not work')
})

test('a draft that did not fit is a link only as long as it is there: the next draft of its step and the written file take its place', () => {
  const unfit = (file: string, name = 'Turnover.json', step = 'book'): RunEvent => ({ type: 'file.not_written', v: 1, step, file, name, misfits: 2 })
  const written = (file: string, name = 'Turnover.json', step = 'book'): RunEvent => ({
    type: 'file.written', v: 1, step, file, name, mediaType: 'application/json', size: 200, digest: 'd'.repeat(64), lookedBy: null, version: 1, isNew: true, template: null, madeFrom: null,
  })
  const linksOf = (events: RunEvent[]): string[] => {
    const all = (items: readonly StoryItem[]): string[] => items.flatMap((item) => (item.kind === 'group' ? all(item.items) : 'file' in item && item.file ? [item.file] : []))
    const seen = views([started, begin('book', 'agent'), begin('page', 'agent'), ...events])
    return all(storyOf(seen, wordsFor('en', seen)))
  }
  expect(linksOf([unfit('file-1')])).toEqual(['file-1'])
  expect(linksOf([unfit('file-1'), unfit('file-1')])).toEqual(['file-1', 'file-1'])
  expect(linksOf([unfit('file-1'), unfit('file-2')])).toEqual(['file-2'])
  expect(linksOf([unfit('file-1'), written('file-3')])).toEqual(['file-3'])
  // it was right before, and is not any more
  expect(linksOf([written('file-3'), unfit('file-1')])).toEqual(['file-3', 'file-1'])
  // another name and another step are another file
  expect(linksOf([unfit('file-1'), written('file-3', 'Feed.json')])).toEqual(['file-1', 'file-3'])
  expect(linksOf([unfit('file-1'), written('file-3', 'Turnover.json', 'page')]).sort()).toEqual(['file-1', 'file-3'])
})
