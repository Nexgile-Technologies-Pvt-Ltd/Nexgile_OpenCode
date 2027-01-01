/** The decision record of the refund example (CNS-5): what the person about whom was decided gets to read, for each way a run can end. */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage, Step, Workflow } from '@nexgile/agent-spec/schema'
import type { RunEvent } from '../../contracts/index.ts'
import { inWords, said } from '../decision.ts'
import { DecisionReader, type DecisionRecord, decisionPage } from '../index.ts'

const FOLDER = resolve(import.meta.dir, '../../../examples/refund')
const files = new Map(readdirSync(FOLDER, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(FOLDER, path)).isFile()).map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(FOLDER, path)))]))
const read = readPackage(files)
const pkg = read.package.model as AgentPackage
const refund = pkg.workflows.refund!

const LETTER = { letterId: 'L-17', customerId: 'C-104', letter: 'The lamp was broken. I want my money back.' }
const started: RunEvent = { type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'person', id: 'mia' }, input: LETTER }
const done = (step: string, output: RunEvent & { type: 'step.finished' } extends { output: infer Output } ? Output : never): RunEvent => ({ type: 'step.finished', v: 1, step, result: 'done', output, problem: null, observationIds: [] })
const readBy = (output: object): RunEvent[] => [
  { type: 'model.called', v: 1, step: 'read-letter', role: 'main', model: { connection: 'main', model: 'model-a', version: null }, usage: null, costUsd: '0.01', failure: null },
  done('read-letter', { invoiceId: 'INV-7', amount: '120.00', reason: 'broken', ...output }),
]
const ruled = (allowed: boolean, row: string, reason: string, more: object = {}): RunEvent[] => [
  { type: 'rule.decided', v: 1, step: 'decide', rule: 'refund-allowed', by: 'table', row, person: null, input: { customerId: 'C-104', paidBy: 'C-104', amount: '120.00', total: '240.00', refunded: '0.00', currency: 'EUR', status: 'paid', ...more }, output: { allowed, reason } },
  done('decide', { allowed, reason }),
  done('allowed', { branch: allowed ? 'yes-book' : 'otherwise' }),
]
const booking: RunEvent = { type: 'action.asked', v: 1, requestKey: 'book', step: 'book', tool: { kind: 'action', id: 'book-refund' }, agentId: null, forPerson: null, input: {}, undoes: null }
const asked: RunEvent = { type: 'approval.asked', v: 1, approvalId: 'a', requestKey: 'book', title: 'Pay back 120.00 EUR for the invoice INV-7.', digest: 'd', role: 'finance-lead', deadline: '2026-12-22T10:00:00.000Z', askedBy: 'action:book-refund' }
const answered = (result: 'given' | 'refused' | 'over', reason: string | null): RunEvent => ({
  type: 'approval.decided', v: 1, approvalId: 'a', requestKey: 'book', result, people: result === 'over' ? [] : ['lea'], reason, askedBy: 'x',
  decisions: result === 'over' ? [] : [{ person: 'lea', answer: result === 'given' ? 'yes' : 'no', reason, wanted: null, at: '2026-12-20T10:00:00.000Z' }], saw: 'x',
})
const end = (step: string, result: string, message: string | null): RunEvent => done(step, { result, message })

function recordOf(events: readonly RunEvent[], of: AgentPackage = pkg): DecisionRecord {
  const reader = new DecisionReader(of, of.workflows.refund ?? refund)
  events.forEach((event, index) => reader.add({ number: index + 1, at: `2026-12-20T10:${String(index % 60).padStart(2, '0')}:00.000Z`, digest: `digest ${index + 1}`, event }))
  return reader.result({ areaId: 'finance', runId: 'run-1', caseKey: 'L-17', isTest: false, package: { name: 'refunds', version: '1.0.0', digest: 'sha256:x' }, startedAt: new Date('2026-12-20T10:00:00Z'), endedAt: new Date('2026-12-20T11:00:00Z') })
}
/** What a person reads: the page without its signs. */
const wordsOf = (record: DecisionRecord, options: Partial<Parameters<typeof decisionPage>[1]> = {}) =>
  decisionPage(record, { language: 'en', names: { lea: 'Lea Example' }, reviewers: ['Hugo Example'], ...options })
    .replace(/<style>.*?<\/style>/s, '')
    .replace(/<\/(?:p|li|h1|h2|td|th|dt|dd|title)>/g, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
const REFUSED = [started, ...readBy({}), done('found', { branch: 'otherwise' }), ...ruled(false, 'not-paid', 'The invoice is not paid.', { status: 'open' }), end('refused', 'refused', 'You do not get the money back. The invoice is not paid.')]

test('of a table in which several rows count together, the notes of all of them are the reason', () => {
  const rule = pkg.rules['refund-allowed']!
  const noted: AgentPackage = { ...pkg, rules: { ...pkg.rules, 'refund-allowed': { ...rule, table: { ...rule.table!, rows: rule.table!.rows.map((row, at) => ({ ...row, note: `Note ${at + 1}.` })) } } } }
  const [first, second] = rule.table!.rows.map(({ id }) => id) as [string, string]
  const noteOf = (more: object) => {
    const events = [started, ...readBy({}), { ...ruled(false, first, 'No.')[0]!, ...more } as RunEvent, end('refused', 'refused', 'No.')]
    return recordOf(events, noted).reasons.flatMap((reason) => (reason.kind === 'rule' ? [reason.note] : []))
  }
  expect(noteOf({})).toEqual(['Note 1.'])
  expect(noteOf({ v: 2, row: null, rows: [second, first], gives: null })).toEqual(['Note 1. Note 2.'])
  expect(noteOf({ v: 2, row: second, rows: [second, first], gives: null })).toEqual(['Note 2.'])
  expect(noteOf({ v: 2, row: null, rows: [], gives: null })).toEqual([null])
})

test('the example is one that decides about a person', () => {
  expect(read.ok).toBe(true)
  expect(refund.decides_about?.review.by).toBe('role:finance-head')
})

describe('a rule whose table has variants (STP-2)', () => {
  const rule = pkg.rules['refund-allowed']!
  const [first] = rule.table!.rows.map(({ id }) => id) as [string]
  const austria = { id: 'austria', title: 'Austria <b>', values: ['AT'], cells: { [first]: { note: 'Austria looks twice.' } }, rows: [{ id: 'own', when: {}, then: { allowed: false }, note: 'A row of Austria.' }], state: 'approved' as const }
  const noted: AgentPackage = { ...pkg, rules: { ...pkg.rules, 'refund-allowed': { ...rule, table: { ...rule.table!, rows: rule.table!.rows.map((row, at) => ({ ...row, note: `Note ${at + 1}.` })), variants: { by: 'currency', when_none: 'basis', of: [austria] } } } } }
  const recordWith = (more: object, of = noted) => recordOf([started, ...readBy({}), { ...ruled(false, first, 'No.')[0]!, v: 3, rows: null, gives: null, ...more } as RunEvent, end('refused', 'refused', 'No.')], of)
  const reasonOf = (more: object, of?: AgentPackage) => recordWith(more, of).reasons.flatMap((reason) => (reason.kind === 'rule' ? [[reason.variant, reason.note]] : []))

  test('the variant is named, and the note is the one of its own row', () => {
    expect(reasonOf({ variant: 'austria' })).toEqual([['Austria <b>', 'Austria looks twice.']])
    expect(reasonOf({ variant: 'austria', row: 'own' })).toEqual([['Austria <b>', 'A row of Austria.']])
    expect(reasonOf({ variant: null })).toEqual([[undefined, 'Note 1.']])
    // a later release can be without it: the record keeps its id
    expect(reasonOf({ variant: 'south-tyrol' })).toEqual([['South tyrol', 'Note 1.']])
  })

  test('the page says it in both languages, and a title cannot change the page', () => {
    expect(wordsOf(recordWith({ variant: 'austria' }))).toContain('It has its own values for “Austria <b>”, and they hold for your case.')
    expect(wordsOf(recordWith({ variant: 'austria' }), { language: 'de' })).toContain('Für „Austria <b>“ hat sie eigene Werte, und die gelten für Ihren Fall.')
    expect(decisionPage(recordWith({ variant: 'austria' }), { language: 'en', names: {}, reviewers: [] })).not.toContain('Austria <b>')
    expect(wordsOf(recordWith({ variant: null }))).not.toContain('It has its own values')
  })
})

describe('a person who was refused by a rule', () => {
  const record = recordOf(REFUSED)
  test('gets what was decided, the rule, who can look at it again and how to ask for that', () => {
    expect(record).toMatchObject({
      decision: { result: 'refused', words: 'You do not get the money back. The invoice is not paid.' }, decidedBy: 'rule', aPersonTookPart: false, moreReasons: 0, moreData: 0, people: [],
      review: { role: 'role:finance-head', how: refund.decides_about!.review.how }, record: { events: 8, lastDigest: 'digest 8' },
    })
    expect(record.reasons).toMatchObject([{ kind: 'rule', title: 'When a refund is allowed', role: null, said: [{ name: 'Allowed', value: 'no' }, { name: 'Reason', value: 'The invoice is not paid.' }] }])
  })

  test('gets the data with where each came from, and what an AI wrote down is said to be that', () => {
    expect(record.data.map(({ name, value, from }) => [name, value, ...from.map(({ kind, title }) => title ?? kind)])).toEqual([
      ['Letter id', 'L-17', 'start'], ['Customer id', 'C-104', 'start'], ['Letter', LETTER.letter, 'start'], ['Who paid the invoice', 'C-104', 'Look at the invoice'], ['Amount', '120.00 EUR', 'Read the letter'],
      ['Total', '240.00 EUR', 'Look at the invoice'], ['Refunded', '0.00 EUR', 'Look at the invoice'], ['Currency', 'EUR', 'Look at the invoice'], ['Status', 'open', 'Look at the invoice'],
    ])
    expect(record.data[4]!.from).toEqual([{ kind: 'agent', title: 'Read the letter' }])
    // whoever hears the table hears with each value what it is
    const heads = [...decisionPage(record, { language: 'en', names: {}, reviewers: [] }).matchAll(/<tr><th scope="row">(.*?)<\/th>/g)].map(([, name]) => name!.replace(/<[^>]+>/g, ''))
    expect(heads).toEqual(record.data.map(({ name }) => name))
    expect(record.ai).toEqual([{ title: 'Read the letter', wrote: ['Invoice id', 'Amount', 'Reason'], models: ['model-a'], times: 1 }])
  })

  test('reads it in whole sentences, in English and in German', () => {
    const [forPerson = '', forUs = ''] = wordsOf(record).split('For the people who work here')
    for (const sentence of [
      'You do not get the money back. The invoice is not paid.', 'There is a rule for this: When a refund is allowed.', 'A fixed rule decided.', 'No person looked at your case.', 'The AI did not decide. But the decision rests on what it wrote down.',
      'You can ask that a person looks at the decision again. This person can change it (finance head).', 'Write to the finance department of the shop within 30 days.', 'Name this number, so that your case is found: run-1', '20 December 2026 at 11:07',
    ]) expect(forPerson).toContain(sentence)
    // what only the people who work here need stands on the other sheet
    for (const word of ['Hugo Example', 'model-a', 'sha256:x', 'the customer who wrote the letter', 'digest 8']) expect([word, forPerson.includes(word), forUs.includes(word)]).toEqual([word, false, true])
    const german = wordsOf(record, { language: 'de' })
    for (const sentence of ['Wie über Ihren Fall entschieden wurde', 'Kein Mensch hat sich Ihren Fall angesehen.', 'You do not get the money back.', '20. Dezember 2026 um 11:07']) expect(german).toContain(sentence)
  })
})

describe('other ways to an end', () => {
  test('a person says no: their role and their reason, and not their name', () => {
    const record = recordOf([started, ...readBy({}), ...ruled(true, 'paid', 'The invoice is paid.'), booking, asked, answered('refused', 'The lamp was used for a year.'), { type: 'action.refused', v: 1, requestKey: 'book', problem: { code: 'approval_refused', message: 'secret words of the gateway' } }, end('not-booked', 'not-booked', 'You did not get the money back yet.')])
    expect(record).toMatchObject({ decidedBy: 'person', aPersonTookPart: true, people: ['lea'] })
    // that the booking did not happen follows from the no
    expect(record.reasons.map(({ kind }) => kind)).toEqual(['rule', 'approval'])
    const [forPerson = '', forUs = ''] = wordsOf(record).split('For the people who work here')
    expect(forPerson).toContain('A person (finance lead) was asked and said no: “Pay back 120.00 EUR for the invoice INV-7”.\nTheir reason: The lamp was used for a year.')
    expect(forPerson).toContain('A person decided.')
    expect([forPerson.includes('Lea'), forUs.includes('Lea Example'), wordsOf(record).includes('secret words')]).toEqual([false, true, false])
  })

  test('a person says yes, and nobody answers', () => {
    const until = [started, ...readBy({}), ...ruled(true, 'paid', 'The invoice is paid.'), booking, asked]
    const yes = recordOf([...until, answered('given', null), end('booked', 'booked', 'You get 120.00 euros back.')])
    expect([yes.decidedBy, yes.reasons.map(({ kind }) => kind)]).toEqual(['person', ['rule', 'approval']])
    expect(wordsOf(yes)).toContain('was asked and said yes')
    expect(wordsOf(yes)).not.toContain('Their reason')
    const over = recordOf([...until, answered('over', null)])
    expect(over).toMatchObject({ decision: null, aPersonTookPart: false })
    expect(wordsOf(over)).toContain('nobody answered in time')
    // the package has no end for this, and the page says no all the same
    for (const answer of [answered('over', null), answered('refused', 'No.')]) expect(wordsOf(recordOf([...until, answer]))).toContain('What was decided\nNo. A person was asked and did not say yes. The work on your case ended there.')
  })

  test('the action fails or nobody knows: that is said without the words of the system, and the rule stays the one that decided', () => {
    const until = [started, ...readBy({}), ...ruled(true, 'paid', 'The invoice is paid.'), booking]
    for (const [event, sentence] of [
      [{ type: 'action.failed', v: 1, requestKey: 'book', attemptId: 'x', problem: { code: 'http_500', message: 'secret words' }, saw: null }, 'This was tried and did not happen: Book a refund.'],
      [{ type: 'action.unknown', v: 1, requestKey: 'book', attemptId: 'x', problem: { code: 'timeout', message: 'secret words' } }, 'It is not certain whether this happened: Book a refund.'],
    ] as Array<[RunEvent, string]>) {
      const record = recordOf([...until, event, { type: 'question.answered', v: 1, questionId: 'q', result: 'answered', answer: { note: 'internal note' }, person: 'lea' }, end('not-booked', 'not-booked', 'A person goes on with your case.')])
      expect([record.decidedBy, record.aPersonTookPart]).toEqual(['rule', true])
      const words = wordsOf(record)
      expect(words).toContain(sentence)
      expect(words).toContain('A person looked at your case as well.')
      expect(words).not.toMatch(/secret words|internal note/)
    }
  })

  test('without a rule, what an AI had written down decides, and the page says so', () => {
    const record = recordOf([started, ...readBy({ invoiceId: 'none', amount: '0.00' }), done('found', { branch: 'none' }), end('not-found', 'no-invoice', 'You do not get money back now.')])
    expect(record.reasons).toMatchObject([{ kind: 'way', title: 'Is there an invoice?', way: 'No invoice fits', fromAi: true }])
    const words = wordsOf(record)
    for (const sentence of ['Is there an invoice? No invoice fits.', 'This follows from what an artificial intelligence (AI) had written down.', 'No person and no rule decided this.', 'The result follows from what the AI wrote down.']) expect(words).toContain(sentence)
    expect(words).not.toContain('The AI did not decide')
  })

  test('a step that only writes it in another form does not take the AI out of it', () => {
    // the same workflow, and between the letter and the rest stands a step "data"
    const text = JSON.stringify(refund).replaceAll('${steps.read-letter.output.invoiceId}', '${steps.shape.output.id}').replaceAll('${steps.read-letter.output.amount}', '${steps.shape.output.lines.amount}')
    const workflow = JSON.parse(text) as Workflow
    const shape: Step = {
      id: 'shape', title: 'Put it in order', kind: 'data',
      results: { id: '${steps.shape.output.found}', found: '${steps.read-letter.output.invoiceId}', lines: { each: '${input.lines}', fields: { amount: '${steps.read-letter.output.amount}', place: '${index}' } }, other: '1' },
    }
    workflow.steps.splice(1, 0, shape)
    const of = { ...pkg, workflows: { ...pkg.workflows, refund: workflow } }
    const none = recordOf([started, ...readBy({ invoiceId: 'none', amount: '0.00' }), done('found', { branch: 'none' }), end('not-found', 'no-invoice', 'You do not get money back now.')], of)
    expect(none.reasons).toMatchObject([{ kind: 'way', fromAi: true }])
    expect(wordsOf(none)).toContain('The result follows from what the AI wrote down.')
    const { data } = recordOf(REFUSED, of)
    expect(data.find(({ name }) => name === 'Amount')!.from).toEqual([{ kind: 'data', title: 'Put it in order' }, { kind: 'start', title: null }, { kind: 'agent', title: 'Read the letter' }])
    expect(wordsOf(recordOf(REFUSED, of))).toContain('calculated (Put it in order)')
    expect(wordsOf(recordOf(REFUSED, of), { language: 'de' })).toContain('berechnet (Put it in order)')
    expect(wordsOf(recordOf(REFUSED, of))).toContain('the decision rests on what it wrote down')
  })

  describe('the run goes back, because the data had changed before the booking', () => {
    const back = (step: string, readAgain = ['invoice']): RunEvent => ({ type: 'step.finished', v: 1, step, result: 'canceled', output: null, problem: { code: 'data_changed', message: 'INV-7 status', details: { readAgain } }, observationIds: [] })
    const refused: RunEvent = { type: 'action.refused', v: 1, requestKey: 'book', problem: { code: 'data_changed', message: 'INV-7 status' } }
    const again = (events: readonly RunEvent[]): RunEvent[] => events.map(event => ('step' in event && event.step !== null ? { ...event, step: `${event.step}/back-1` } : 'requestKey' in event ? { ...event, requestKey: `${event.requestKey}/back-1` } : event) as RunEvent)
    const begins = (...steps: string[]): RunEvent[] => steps.map(step => ({ type: 'step.started', v: 1, step, kind: 'x' }))
    const YES = ruled(true, 'paid', 'The invoice is paid.')
    const until = [started, ...readBy({}), done('found', { branch: 'otherwise' }), ...YES, booking, refused, back('book'), back('allowed')]
    const without = ({ record: _, reasons, decision, ...rest }: DecisionRecord) => ({ ...rest, reasons: reasons.map(({ at: __, ...reason }) => reason), decision: decision && { ...decision, at: '' } })

    test('what was decided with the old data is no reason, and the old data does not stand there', () => {
      const [rule, ...others] = ruled(false, 'not-paid', 'The invoice is not paid.', { status: 'open' })
      const record = recordOf([...until, ...begins('invoice/back-1', 'decide/back-1'), ...again([rule!, ...others]), REFUSED.at(-1)!])
      expect(without(record)).toEqual(without(recordOf(REFUSED)))
      expect(record.data.filter(({ name }) => name === 'Status').map(({ value }) => value)).toEqual(['open'])
      expect(record).toMatchObject({ decidedBy: 'rule', moreReasons: 0, moreData: 0 })
    })

    test('a yes for the old data is no reason either, but a person has looked at the case', () => {
      const asks = [booking, asked, answered('given', null)]
      const record = recordOf([started, ...readBy({}), ...YES, ...asks, refused, back('book'), back('allowed'), ...begins('invoice/back-1', 'decide/back-1'), ...again(YES), ...begins('book/back-1'), ...again([booking, asked, answered('refused', 'Too old.')]), end('not-booked', 'not-booked', null)])
      expect(record.reasons).toMatchObject([{ kind: 'rule' }, { kind: 'approval', result: 'refused', words: 'Too old.' }])
      expect(record).toMatchObject({ aPersonTookPart: true, people: ['lea'], decidedBy: 'person' })
    })

    test('the way that was taken before, and a step that is not needed any more, are gone with all that stands in them', () => {
      const asks = [booking, asked, answered('refused', 'No.')]
      const inside = [started, ...YES, ...asks, back('ask-finance', ['invoice'])]
      const reasons = (more: RunEvent[]) => recordOf([...inside, ...more]).reasons.map(({ kind }) => kind)
      expect(reasons([])).toEqual(['rule', 'approval'])
      expect(reasons([done('allowed/back-1', { branch: 'yes-book' })])).toEqual(['rule', 'approval'])
      expect(reasons([done('allowed/back-1', { branch: 'otherwise' })])).toEqual(['rule'])
      expect(reasons([{ ...done('allowed/back-1', null), result: 'skipped' } as RunEvent])).toEqual(['rule'])
      expect(reasons([done('allowed', { branch: 'otherwise' })])).toEqual(['rule', 'approval'])
    })

    test('an end beside the action does not count, but that of another item does', () => {
      const ended = (step: string, from: string) => recordOf([started, end(step, 'booked', 'Yes.'), back(from)]).decision?.words ?? null
      expect([ended('booked', 'book'), ended('booked/1', 'book/1'), ended('booked/1', 'book'), ended('booked/1/2', 'book/1')]).toEqual([null, null, null, null])
      expect([ended('booked/1', 'book/2'), ended('booked/1', 'book/11'), ended('booked/11', 'book/1'), ended('booked', 'book/1')]).toEqual(['Yes.', 'Yes.', 'Yes.', 'Yes.'])
    })

    test('it goes back in one item only', () => {
      const items = (place: number): RunEvent[] => [{ ...YES[0]!, step: `decide/${place}` } as RunEvent]
      const record = recordOf([started, ...items(1), ...items(2), ...items(12), back('book/1'), ...begins('decide/1/back-1')])
      expect(record.reasons).toHaveLength(2)
      expect(record.data.length).toBe(recordOf([started, ...items(1)]).data.length)
    })
  })

  describe('a person let the failed step go again', () => {
    const YES = ruled(true, 'paid', 'The invoice is paid.')
    const until = [started, ...readBy({}), done('found', { branch: 'otherwise' }), ...YES, booking]
    const retried = (step: string): RunEvent => ({ type: 'step.retried', v: 1, step, person: 'otto', reason: 'Once more.' })
    const fails = (step: string): RunEvent => ({ type: 'step.finished', v: 1, step, result: 'failed', output: null, problem: { code: 'x', message: 'x' }, observationIds: [] })
    const over: RunEvent = { type: 'run.finished', v: 1, result: 'failed', output: null, problem: { code: 'x', message: 'x' }, costUsd: '0' }
    const failed: RunEvent = { type: 'action.failed', v: 1, requestKey: 'book', attemptId: 'x', problem: { code: 'http_500', message: 'secret words' }, saw: null }
    const reasons = (events: readonly RunEvent[], of?: AgentPackage) => recordOf(events, of).reasons.map((reason) => ('result' in reason ? `${reason.kind} ${reason.result}` : reason.kind))
    const booked = [done('book', { id: 'R-1' }), end('booked', 'booked', 'You get 120.00 euros back.')]

    test('what had failed and happened then is no reason; as long as it does not happen, it is one', () => {
      expect(reasons([...until, failed, fails('book'), over])).toEqual(['rule', 'action failed'])
      expect(reasons([...until, failed, fails('book'), over, retried('book'), fails('book'), over])).toEqual(['rule', 'action failed'])
      const record = recordOf([...until, failed, fails('book'), over, retried('book'), ...booked])
      expect(record.reasons.map(({ kind }) => kind)).toEqual(['rule'])
      expect(record).toMatchObject({ decidedBy: 'rule', moreReasons: 0, decision: { result: 'booked' } })
      expect(wordsOf(record)).not.toContain('This was tried and did not happen')
    })

    test('the last word of a person counts, and a yes stays when only the booking had failed', () => {
      const refused: RunEvent = { type: 'action.refused', v: 1, requestKey: 'book', problem: { code: 'approval_refused', message: 'x' } }
      const anew = { ...asked, approvalId: 'b' } as RunEvent
      const no = [...until, asked, answered('refused', 'Too early.'), refused, fails('book'), over, retried('book@approval-1'), anew]
      const yes = recordOf([...no, { ...answered('given', null), approvalId: 'b' } as RunEvent, ...booked])
      expect(yes.reasons).toMatchObject([{ kind: 'rule' }, { kind: 'approval', result: 'given' }])
      expect(yes).toMatchObject({ decidedBy: 'person', people: ['lea'] })
      expect(reasons([...no, { ...answered('refused', 'No.'), approvalId: 'b' } as RunEvent])).toEqual(['rule', 'approval refused'])
      expect(reasons([...until, asked, answered('given', null), anew, { ...answered('refused', 'It is another amount now.'), approvalId: 'b' } as RunEvent])).toEqual(['rule', 'approval refused'])
      expect(reasons([...until, asked, answered('given', null), failed, fails('book'), over, retried('book'), ...booked])).toEqual(['rule', 'approval given'])
    })

    test('what was decided because of the failure decides nothing any more, in the same item only', () => {
      const own = structuredClone(pkg)
      const { steps } = own.workflows.refund!
      const rule = steps.find(({ id }) => id === 'decide')!
      const after = (id: string) => ({ steps: [{ ...rule, id }], then: 'stop' as const })
      const read = steps.find(({ id }) => id === 'invoice')!
      own.workflows.refund!.steps = [{ id: 'all', title: 'All', kind: 'each', items: '${input.list}', at_once: 1, max: 9, steps: [{ ...read, id: 'one', on_failure: after('of-one') }], on_failure: after('of-all') }, { ...rule, id: 'last' }] as never
      own.workflows.refund!.on_failure = { steps: [{ ...rule, id: 'of-run' }, { id: 'stopped', title: 'Stopped', kind: 'end', result: 'stopped', state: 'failed' }] } as never
      const rules = (...ids: string[]): RunEvent[] => ids.map((step) => ({ ...YES[0]!, step }) as RunEvent)
      const before = [started, ...rules('of-one/1', 'of-one/2', 'of-all', 'of-run'), end('stopped', 'stopped', 'Not now.'), over]
      expect(recordOf(before, own)).toMatchObject({ reasons: [{}, {}, {}, {}], decision: { result: 'stopped' } })
      const record = recordOf([...before, retried('one/2'), ...rules('last')], own)
      // the first item had gone on after its failure, and that counts
      expect(record).toMatchObject({ reasons: [{ kind: 'rule' }, { kind: 'rule' }], decision: null, moreReasons: 0 })
      expect(record.data).toEqual(recordOf([started, ...rules('of-one/1', 'last')], own).data)
      // what stood before a failed step of the `on_failure` itself stays
      expect(recordOf([...before, retried('of-one/2')], own).reasons).toHaveLength(2)
    })

    test('an agent begins anew, so what it was refused before is no reason', () => {
      const own = [{ ...booking, requestKey: 'read-letter/book-refund/1', step: 'read-letter' }, { type: 'action.refused', v: 1, requestKey: 'read-letter/book-refund/1', problem: { code: 'x', message: 'x' } }] as RunEvent[]
      expect(reasons([started, ...own, fails('read-letter'), over])).toEqual(['action refused'])
      expect(reasons([started, ...own, fails('read-letter'), over, retried('read-letter/attempt-2@end'), ...readBy({})])).toEqual([])
    })
  })

  test('the run ends before anything is decided', () => {
    const record = recordOf([started])
    expect(record).toMatchObject({ decision: null, reasons: [], ai: [], decidedBy: 'steps' })
    for (const sentence of ['Nothing was decided. The work on your case ended before that.', 'No reason was written down.', 'No AI took part.', 'Ended on\n20 December 2026 at 12:00']) expect(wordsOf(record)).toContain(sentence)
  })

  test('a rule that a person decides', () => {
    const own = structuredClone(pkg)
    const rule = own.rules['refund-allowed']!
    delete (rule as { table?: unknown }).table
    rule.decided_by = 'role:finance-head'
    const [decided, ...rest] = ruled(false, '', 'Too late.')
    const record = recordOf([started, { ...decided, by: 'person', row: null, person: 'hugo' } as RunEvent, ...rest, end('refused', 'refused', null)], own)
    expect(record).toMatchObject({ decidedBy: 'person', aPersonTookPart: true, people: ['hugo'], reasons: [{ kind: 'rule', role: 'role:finance-head' }] })
    expect(wordsOf(record)).toContain('A person decided this (finance head).')
    // the end had a sentence that could not be filled in
    expect(wordsOf(record)).toContain('The result is “refused”.')
  })

  test('a workflow with 1,000 decisions: the last 20 reasons and 100 values stay, and the page says how many are missing', () => {
    const many = Array.from({ length: 1000 }, (_, index) => ({ ...ruled(false, 'not-paid', `Reason ${index}`, { status: `s${index}` })[0]!, step: `decide/${index + 1}` }) as RunEvent)
    const record = recordOf([started, ...many, end('refused', 'refused', 'No.')])
    expect([record.reasons.length, record.moreReasons, record.data.length, record.moreData]).toEqual([20, 980, 100, 1000 + 5 + 3 - 100])
    expect(record.reasons.at(-1)).toMatchObject({ said: [{}, { value: 'Reason 999' }] })
    expect(wordsOf(record)).toContain('There are 980 more before these.')
    expect(wordsOf(record)).toContain('And 908 more.')
    expect(decisionPage(record, { language: 'en', names: {}, reviewers: [] }).length).toBeLessThan(200_000)
  })
})

describe('what comes from outside', () => {
  test('cannot change the page: signs of HTML, and those that turn a text around', () => {
    const bad = '</style><script>alert(1)</script>"\'&\u202e\u0000\ud800'
    const record = recordOf([{ ...started, input: { ...LETTER, letterId: bad } } as RunEvent, ...REFUSED.slice(1, -1), end('refused', 'refused', bad)])
    const html = decisionPage({ ...record, caseKey: bad, runId: bad }, { language: 'en', names: {}, reviewers: [bad] })
    expect(html.match(/<script/g)).toBeNull()
    expect(html.match(/<style>/g)).toHaveLength(1)
    expect(html).not.toMatch(/[\u202e\u0000]/)
    expect(html.isWellFormed()).toBe(true)
    expect(wordsOf(record)).toContain(`</style><script>alert(1)</script>"'&`)
  })

  test('Arabic, Chinese, an emoji, and a letter of 20,000 signs', () => {
    const letter = `${'😀'.repeat(1500)}${'x'.repeat(18_000)}`
    const record = recordOf([{ ...started, input: { letterId: 'رسالة 17', customerId: '客户', letter } } as RunEvent])
    expect(record.data.map(({ value }) => value.length)).toEqual([8, 2, 2001])
    expect(record.data[2]!.value.isWellFormed()).toBe(true)
    expect(wordsOf(record)).toContain('رسالة 17')
    expect(decisionPage(record, { language: 'en', names: {}, reviewers: [] })).toContain('<bdi>رسالة 17</bdi>')
  })
})

test('values as a person reads them', () => {
  const amount = { type: 'string', format: 'decimal' } as const
  expect([said('5.00', { ...amount, currency: 'EUR' }), said('5.00', { ...amount, currency_field: 'unit' }, { unit: 'USD' }), said('5.00', { ...amount, currency_field: 'unit' }), said(3), said(true), said(null), said(''), said([]), said({})]).toEqual(['5.00 EUR', '5.00 USD', '5.00', '3', 'yes', '–', '–', '–', '–'])
  expect(said([{ invoiceId: 'A', open: false }, { invoiceId: 'B', open: true }])).toBe('Invoice id: A, Open: no; Invoice id: B, Open: yes')
  expect(['invoiceId', 'invoice_id', 'due-date', 'URL', 'x'].map(inWords)).toEqual(['Invoice id', 'Invoice id', 'Due date', 'Url', 'X'])
})
