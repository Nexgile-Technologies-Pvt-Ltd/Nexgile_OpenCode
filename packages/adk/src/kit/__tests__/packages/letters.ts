/**
 * packages/agent-spec/fixtures/v1/letters in TypeScript: two workflows that remember something from one run to the next one. Its steps
 * `remember` have every way to work with a value that is kept.
 */
import { agentPackage, boolean, integer, isMissing, kept, list, optional, role, testCase, text, workflow } from '@nexgile/adk'

const customer = text({ title: 'Customer', minLength: 1, maxLength: 40 })

const lastLetter = kept('last-letter', { description: 'The number of the last letter that a run has done.', holds: 'integer', keep: '400d' })
const seen = kept('seen', { description: 'A letter that was scanned twice has two numbers and one fingerprint.', entries: text({ maxLength: 200 }), keep: '90d' })
const lettersOfCustomer = kept('letters-of-customer', {
  description: 'How many letters came from this customer. After a quiet year it begins again.',
  holds: 'integer', begin: 0, key: ({ input }) => input.customer, keep: '365d',
})
const customers = kept('customers', { description: 'Everybody who has written so far.', holds: list(text({ maxLength: 40 }), { maxItems: 1000 }), begin: [], keep: '400d' })

export const oneLetter = workflow(
  'one-letter',
  {
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.number, keep: '30d' },
    triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: {
      number: integer({ title: 'Number of the letter' }),
      customer,
      // after two customers have become one
      formerly: optional(text({ title: 'The number that the customer had before', minLength: 1, maxLength: 40 })),
    },
    kept: [lettersOfCustomer, customers],
    deadline: '1h',
  },
  (w) => {
    const before = w.remember('before', lettersOfCustomer, { title: 'Take over what is kept under the old number', when: isMissing(w.input.formerly).not(), key: w.input.formerly, forget: true })
    w.remember('take-over', lettersOfCustomer, { title: 'Count the letters of the old number too', when: isMissing(before.output.before).not(), add: before.output.before })
    const count = w.remember('count', lettersOfCustomer, { title: 'One more letter of this customer', add: 1 })
    const known = w.remember('known', customers, { title: 'Has this customer written before?', put: w.input.customer })
    w.choose('answer', {
      title: 'What to say',
      branches: {
        first: { title: 'The first letter', when: known.output.wasThere.not(), steps: (b) => b.end('first-letter', { id: 'welcome', title: 'Welcome', message: `${w.input.customer} writes for the first time.` }) },
      },
      otherwise: (b) => b.end('known-customer', { id: 'again', title: 'Somebody we know', message: `This is letter ${count.output.value} of ${w.input.customer}.` }),
    })
    return { letters: count.output.value }
  },
)

export const lettersOfADay = workflow(
  'letters-of-a-day',
  {
    description: 'The post room sends all letters that lie there. Those of earlier runs are among them.',
    timeZone: 'Europe/Berlin',
    case: { key: '${run.id}', keep: '30d' },
    triggers: [{ id: 'by-hand', kind: 'manual' }, { id: 'from-the-post-room', kind: 'api' }],
    input: {
      letters: list({ number: integer({ title: 'Number' }), customer, print: text({ title: 'Fingerprint of the paper', minLength: 1, maxLength: 200 }) }, { title: 'The letters that lie there', maxItems: 200 }),
      onceMore: optional(list(text({ minLength: 1, maxLength: 200 }), { title: 'Fingerprints of letters that have to be done once more', maxItems: 20 })),
      fromTheBeginning: optional(boolean({ title: 'Begin with the first letter again' })),
    },
    kept: [lastLetter, seen],
    deadline: '1h',
  },
  (w) => {
    const again = w.remember('begin-again', lastLetter, { title: 'Forget where the last run stopped', when: isMissing(w.input.fromTheBeginning).not().and(w.input.fromTheBeginning), forget: true })
    const askedFor = w.each('ask-for-again', w.input.onceMore, { title: 'Letters that have to be done once more', when: isMissing(w.input.onceMore).not(), atOnce: 5, max: 20 }, (b, print) => {
      b.remember('not-seen', seen, { title: 'Forget that it was there', forget: print })
    })
    const now = w.remember('now', lastLetter, { title: 'Where did the last run stop?', after: [again, askedFor], look: true })
    const sorted = w.data('sorted', (data) => {
      const marked = data.each('marked', w.input.letters, (letter) => ({ is_new: isMissing(now.output.value).or(letter.number.above(now.output.value)) }))
      const letters = data.result('new', marked.where('is_new', '==', true).sortedBy('number'))
      return { new: letters, count: letters.length() }
    }, { title: 'Take the letters after the last one' })
    const eachLetter = w.each('each-letter', sorted.output.new, { title: 'Each new letter', atOnce: 5, max: 200 }, (b, letter) => {
      const before = b.remember('seen-before', seen, { title: 'Was this one here before?', put: letter.print })
      b.workflow('work', oneLetter, { number: letter.number, customer: letter.customer }, { title: 'Do the letter', when: before.output.wasThere.not() })
      return { wasThere: before.output.wasThere }
    })
    const furthest = w.data('furthest', () => ({ last: sorted.output.new.pick('number').largest() }), { title: 'How far this run came', when: sorted.output.new.length().above(0) })
    const found = w.data('found', () => ({ twice: eachLetter.output.where('wasThere', '==', true).length() }), { title: 'Count those that were here before' })
    w.remember('keep-last', lastLetter, {
      title: 'Keep how far this run came',
      description: 'When another run came further in between, this step fails, and nothing is written over.',
      when: isMissing(furthest.output.last).not(),
      set: furthest.output.last,
      onlyIf: now.output.value,
      onFailure: { steps: (b) => b.end('overtaken', { title: 'Another run was faster', message: 'Another run came further, so nothing is written over.' }), then: 'stop' },
    })
    w.end('done')
    return { taken: sorted.output.count, twice: found.output.twice }
  },
)

const letter = (number: number, from: string, print: string) => ({ number, customer: from, print })

export const theFirstRun = testCase('the-first-run', {
  title: 'The first run takes all letters',
  workflow: lettersOfADay,
  input: { letters: [letter(1, 'C-1', 'paper-a')] },
  expect: {
    result: 'done',
    kept: [
      { name: lastLetter, is: 1 },
      { name: seen, has: ['paper-a'] },
      { name: lettersOfCustomer, workflow: oneLetter, key: 'C-1', is: 1 },
      { name: customers, workflow: oneLetter, is: ['C-1'] },
    ],
  },
})

export const afterTheLastOne = testCase('after-the-last-one', {
  title: 'Letters of earlier runs are left alone',
  workflow: lettersOfADay,
  kept: [
    { name: lastLetter, is: 107 },
    { name: seen, has: ['paper-a'] },
    { name: lettersOfCustomer, workflow: oneLetter, key: 'C-1', is: 4 },
    { name: customers, workflow: oneLetter, is: ['C-1'] },
  ],
  input: { letters: [letter(107, 'C-1', 'paper-0'), letter(109, 'C-1', 'paper-a'), letter(108, 'C-1', 'paper-b'), letter(110, 'C-2', 'paper-c')] },
  expect: {
    result: 'done',
    output: [({ output }) => output.taken.is(3), ({ output }) => output.twice.is(1)],
    kept: [
      { name: lastLetter, is: 110 },
      { name: seen, has: ['paper-a', 'paper-b', 'paper-c'], hasNot: ['paper-0'] },
      { name: lettersOfCustomer, workflow: oneLetter, key: 'C-1', is: 5 },
      { name: lettersOfCustomer, workflow: oneLetter, key: 'C-2', is: 1 },
      { name: customers, workflow: oneLetter, is: ['C-1', 'C-2'] },
    ],
  },
})

export const fromTheBeginning = testCase('from-the-beginning', {
  title: 'Somebody lets it begin again',
  workflow: lettersOfADay,
  kept: [{ name: lastLetter, is: 107 }, { name: seen, has: ['paper-a', 'paper-b'] }],
  input: { letters: [letter(3, 'C-1', 'paper-a'), letter(4, 'C-1', 'paper-b')], onceMore: ['paper-a'], fromTheBeginning: true },
  expect: {
    result: 'done',
    output: [({ output }) => output.taken.is(2), ({ output }) => output.twice.is(1)],
    kept: [
      { name: lastLetter, is: 4 },
      { name: seen, has: ['paper-a', 'paper-b'] },
      { name: lettersOfCustomer, workflow: oneLetter, key: 'C-1', is: 1 },
      { name: customers, workflow: oneLetter, is: ['C-1'] },
    ],
  },
})

export const twoNumbersBecomeOne = testCase('two-numbers-become-one', {
  title: 'The letters of the old number are counted too',
  workflow: oneLetter,
  kept: [{ name: lettersOfCustomer, key: 'C-7', is: 6 }, { name: customers, is: ['C-7', 'C-1'] }],
  input: { number: 12, customer: 'C-1', formerly: 'C-7' },
  expect: {
    result: 'known-customer',
    output: [({ output }) => output.letters.is(7)],
    kept: [{ name: lettersOfCustomer, key: 'C-7', is: null }, { name: lettersOfCustomer, key: 'C-1', is: 7 }],
  },
})

export default agentPackage({
  name: 'letters',
  version: '1.0.0',
  title: 'Letters of a day',
  description: 'Takes the letters that came after the last run, does none of them twice, and knows who writes for the first time.',
  owner: role('post-room-lead'),
  contents: [lettersOfADay, oneLetter, theFirstRun, afterTheLastOne, fromTheBeginning, twoNumbersBecomeOne],
})
