/** A made-up run: events with numbers and times, and the names of its release. */
import type { Actor, RunEvent } from '@nexgile/agent-runtime/contracts'
import { type Language, textsOf } from '../../i18n/index.ts'
import type { StoryItem } from '../story.ts'
import { timesIn } from '../times.ts'
import { NO_NAMES, type RunEventView, type RunNames } from '../types.ts'
import { Words } from '../words.ts'

const START = Date.parse('2026-12-04T09:00:00Z')

export const minutes = (count: number): string => new Date(START + count * 60_000).toISOString()

/** The events in their order, one minute after the other. */
export function views(events: ReadonlyArray<RunEvent | [Actor, RunEvent]>, values: RunEventView['values'] = 'shown'): RunEventView[] {
  return events.map((each, index) => {
    const [actor, event] = Array.isArray(each) ? each : [{ kind: 'workflow', id: 'refund' } as Actor, each]
    return { number: index + 1, at: minutes(index), actor, event, values }
  })
}

export const NAMES: RunNames = {
  ...NO_NAMES,
  release: 'refund 1.4.0',
  workflows: { refund: 'Refund a customer' },
  steps: {
    'read-letter': { title: 'Read the letter', kind: 'agent', parent: null },
    invoice: { title: 'Look at the invoice', kind: 'read', parent: null },
    decide: { title: 'Is the refund allowed?', kind: 'rule', parent: null },
    allowed: { title: 'Allowed or not', kind: 'choose', parent: null },
    book: { title: 'Book the refund', kind: 'action', parent: 'allowed', branch: 'The refund is allowed' },
    booked: { title: 'The refund is booked', kind: 'end', parent: 'allowed', branch: 'The refund is allowed' },
    orders: { title: 'Go through the orders', kind: 'each', parent: null },
    check: { title: 'Check the order', kind: 'read', parent: 'orders' },
    ask: { title: 'Ask until it is paid', kind: 'repeat', parent: 'orders' },
    wait: { title: 'Wait a day', kind: 'wait', parent: 'ask' },
    both: { title: 'Ask both departments', kind: 'parallel', parent: null },
    sales: { title: 'Ask sales', kind: 'ask', parent: 'both', branch: 'Sales' },
    law: { title: 'Ask the lawyers', kind: 'ask', parent: 'both', branch: 'Law' },
    assess: { title: 'Assess the customer', kind: 'agent', parent: null },
  },
  tools: { 'read:get-invoice': 'Invoice', 'action:book-refund': 'Refund to the customer', 'action:cancel-refund': 'Cancel a refund' },
  rules: { 'refund-allowed': { title: 'When a refund is allowed', notes: { 'over-250': 'Finance has to approve more than 250.' } } },
  agents: { 'letter-reader': 'Letter reader', credit: 'Credit check' },
  people: { 'person-1': 'Mia Member', 'person-2': 'Olivia Owner', 'person-3': 'Eddie Editor' },
  keys: { 'key-1': 'Mailbox' },
}

export function wordsFor(language: Language, events: readonly RunEventView[], names = NAMES, timeZone = 'Europe/Berlin'): Words {
  return new Words(textsOf(language), names, timesIn(language, timeZone, events[0]!.at, events.at(-1)!.at))
}

/** The story as text, with a sign for the tone, so that a test shows what a person reads. */
export function lines(items: readonly StoryItem[], depth = 0): string[] {
  const signs = { plain: ' ', good: '+', waiting: '…', bad: '!' }
  return items.flatMap((item) => [`${'  '.repeat(depth)}${signs[item.tone]} ${item.text}`, ...(item.kind === 'group' ? lines(item.items, depth + 1) : [])])
}

export const started: RunEvent = { type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'person', id: 'person-1' }, input: { invoiceId: 'INV-1', customer: 'Ada Example' } }
export const finished: RunEvent = { type: 'run.finished', v: 1, result: 'done', output: { refundId: 'R-1', to: 'Ada Example' }, problem: null, costUsd: '0.0123' }
export const begin = (step: string, kind: string): RunEvent => ({ type: 'step.started', v: 1, step, kind })
export const end = (step: string, result: 'done' | 'failed' | 'skipped' | 'canceled' = 'done', output: null | string = null): RunEvent => ({
  type: 'step.finished',
  v: 1,
  step,
  result,
  output,
  problem: result === 'failed' ? { code: 'no_answer', message: 'The system did not answer.' } : null,
  observationIds: [],
})
