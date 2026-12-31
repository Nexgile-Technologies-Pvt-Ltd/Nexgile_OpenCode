/** Answers about a set out of real runs (EVA-6), each checked against the schema of its route. */
import { StudioRunChoices, StudioSetOfRuns, type StudioTestCase, type StudioTestSet } from '@nexgile/platform-client'
import { AT, OLIVIA, set, settled } from '../../__tests__/made-up'

export const CHOICES = StudioRunChoices.parse({
  workflow: 'refund', title: 'Refund a customer',
  input: [{ id: 'invoiceId', title: 'Invoice', type: 'string', required: true, values: [] }, { id: 'letter', title: 'Letter', type: 'string', required: true, values: [] }],
  results: ['booked', 'refused'],
  actions: [
    { id: 'book-refund', title: 'Book the refund', fields: [{ id: 'invoiceId', title: 'Invoice', type: 'string', required: true, values: [] }, { id: 'amount', title: 'Amount', type: 'decimal', required: true, values: [], currency: 'EUR' }] },
    { id: 'send-letter', title: 'Send a letter', fields: [{ id: 'text', title: 'Text', type: 'string', required: true, values: [] }] },
  ],
})
export const EDDIE = { id: '01890000-0000-7000-8000-0000000000ed', name: 'Eddie Editor' }
type RunOfCase = NonNullable<StudioTestCase['run']>
export const aRun = ({ run, ...more }: Partial<Omit<StudioTestCase, 'run'>> & { run?: Partial<RunOfCase> } = {}): StudioTestCase => settled({
  state: 'open', because: 'to_look_at', input: { invoiceId: 'INV-7001', letter: 'One of the four chairs arrived broken. Ella Winter' }, day: null, right: null, now: null,
  said: [{ decision: { result: 'booked', actions: [{ action: 'book-refund', times: 1, with: { invoiceId: 'INV-7001', amount: '480.00' } }] }, day: null, times: 1 }],
  run: { title: 'A refund of 480 euros', workflow: 'refund', says: 'open', release: '1.2.0', note: null, made: ['Ella Winter', 'INV-7001'], isCut: false, waits: false, path: null, problem: null, ...run },
  ...more,
})
export const ofRuns = (more: Partial<StudioSetOfRuns> = {}, over: Partial<StudioTestSet> = {}): StudioTestSet => set({
  title: 'After the new form', tests: { kind: 'runs', id: 'refund' }, cases: { ready: 8, open: 38, leftOut: 0 }, results: null,
  runs: StudioSetOfRuns.parse({
    from: { runtime: 'Finance', tests: 46, moved: -41, replaced: [{ kind: 'name', values: 31, places: 46, made: ['Ella Winter', 'Jonas Sommer'] }, { kind: 'date', values: 60, places: 92, made: [] }, { kind: 'id', values: 46, places: 46, made: ['INV-7001', 'INV-7002'] }] },
    counts: { toLookAt: 38, decided: 8, rows: 0, files: 0, leftOut: 0 }, asked: null, answered: null, ...more,
  }),
  ...over,
})
export const ASKED = { for: 'rows' as const, by: EDDIE, at: AT }
export { OLIVIA }
