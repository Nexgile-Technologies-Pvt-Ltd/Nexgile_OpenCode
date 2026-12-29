/** Whether a stop goes by a name that is there, and what is offered in place of a wrong one. */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { describe, expect, test } from 'bun:test'
import { coveredBy, goesByName, type NamesNow } from '../index.ts'

const pkg = {
  agents: { 'letter-reader': { title: 'Reads the letter' } },
  workflows: { refund: { title: 'Refund a customer' }, 'chat:letter-reader': { title: 'Reads the letter' } },
  reads: { 'get-invoice': { title: 'Get an invoice' } },
  actions: { 'book-refund': { title: 'Book a refund' } },
  connections: { connections: { ledgerly: { kind: 'http' } } },
} as unknown as AgentPackage
const now: NamesNow = { packages: [pkg], connections: ['finance-books', 'models-eu'], models: [{ role: 'main', model: 'maker/large-5' }, { role: 'main', model: 'small-5' }, { role: 'judge', model: 'small-5' }], isWhole: true }
const like = (covers: Parameters<typeof coveredBy>[0]['covers'], id: string, names: NamesNow | null = now) => coveredBy({ covers, id }, names)

test.each([
  ['agent', 'letter-reader'], ['workflow', 'refund'], ['workflow', 'chat:letter-reader'], ['tool', 'get-invoice'], ['tool', 'book-refund'],
  ['connection', 'ledgerly'], ['connection', 'finance-books'], ['connection', 'models-eu'], ['model', 'maker/large-5'], ['model', 'small-5'],
] as const)('the %s "%s" is there, so there is nothing to say', (covers, id) => {
  expect(like(covers, id)).toEqual({ covered: true, message: null, didYouMean: null })
})

describe('a name that nothing has', () => {
  test.each([
    ['agent', 'refund/letter-reader', 'agent', 'letter-reader'], // as people write it who know the package
    ['agent', 'leter-reader', 'agent', 'letter-reader'],
    ['agent', 'Letter-Reader', 'agent', 'letter-reader'],
    ['agent', 'reads the letter', 'agent', 'letter-reader'], // as the pages call it
    ['agent', 'refund/leter-reader', 'agent', 'letter-reader'],
    ['workflow', 'refunds', 'workflow', 'refund'],
    ['workflow', 'letter-reader', 'agent', 'letter-reader'], // a right name of another kind
    ['tool', 'refund', 'workflow', 'refund'],
    ['tool', 'book-refnd', 'tool', 'book-refund'],
    ['connection', 'ledgerley', 'connection', 'ledgerly'],
    ['connection', 'finance_books', 'connection', 'finance-books'],
    ['model', 'large-5', 'model', 'maker/large-5'], // without its maker
    ['model', 'other/small-5', 'model', 'small-5'],
    ['model', 'main', 'model', 'maker/large-5'], // the role in place of the model
  ] as const)('the %s "%s": did you mean the %s "%s"?', (covers, id, kind, name) => {
    expect(like(covers, id)).toEqual({
      covered: false, didYouMean: { covers: kind, id: name },
      message: `No ${covers} of this area is called "${id}" now, so this stop holds nothing yet. It holds as soon as there is one. Did you mean the ${kind} "${name}"?`,
    })
  })

  test('that is like none: nothing is guessed', () => {
    expect(like('agent', 'payroll')).toEqual({ covered: false, message: 'No agent of this area is called "payroll" now, so this stop holds nothing yet. It holds as soon as there is one.', didYouMean: null })
    expect(like('agent', '').didYouMean).toBeNull()
    expect(like('agent', 'constructor').covered).toBe(false)
  })
})

test('nobody could look, or not at everything: it never says that a stop holds nothing', () => {
  expect(like('agent', 'letter-reader', null)).toEqual({ covered: null, message: 'Nobody can say now whether an agent of this area is called "letter-reader". If there is one, the stop holds it.', didYouMean: null })
  const part = { ...now, isWhole: false }
  expect(like('agent', 'letter-reader', part).covered).toBe(true)
  expect(like('agent', 'leter-reader', part)).toEqual({ covered: null, message: 'Nobody can say now whether an agent of this area is called "leter-reader". If there is one, the stop holds it. Did you mean the agent "letter-reader"?', didYouMean: { covers: 'agent', id: 'letter-reader' } })
})

test('a run, a release and the area go by no name', () => {
  for (const covers of ['run', 'release', 'area'] as const) {
    expect(goesByName(covers)).toBe(false)
    expect(coveredBy({ covers, id: covers === 'area' ? null : 'x' }, null).covered).toBe(true)
  }
})
