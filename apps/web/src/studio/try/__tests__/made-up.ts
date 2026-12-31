/** What the service and the Runtime say about made-up tries (STU-10), each checked against its schema, so that no test shows what never comes. */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import { TryResult, TrySaid, TryStep, type TryAsk } from '@nexgile/agent-spec/studio-link'
import { StudioRuntime, StudioTestRuntime, StudioTry, StudioTryLook } from '@nexgile/platform-client'
import { IDS } from '../../../shell/__tests__/fake-fetch'
import type { SaidToTry, SeenTry } from '../seen'

const example = (name: string) => {
  const folder = join(import.meta.dirname, '../../../../../../packages/agent-spec/fixtures/v1', name)
  return readPackage(new Map(readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name)).map((path) => [relative(folder, path).split(sep).join('/'), new Uint8Array(readFileSync(path))])))
}
export const REFUND = example('refund')
export const MODEL = REFUND.package.model
/** Asks somebody outside the company, by a question and by an approval. */
export const OFFER = example('offer').package.model
/** Every kind of step, and a workflow that starts itself. */
export const EVERYTHING = example('everything').package.model

export const AT = '2027-03-01T08:00:00.000Z'
export const LATER = '2027-03-01T08:00:09.500Z'
export const OLIVIA = { id: IDS.user, name: 'Olivia Owner' }
export const TRY = IDS.created
export const OTHER = '00000000-0000-4000-8000-0000000000d4'
export const RUNTIME = '00000000-0000-4000-8000-0000000000e5'
export const START = { kind: 'workflow', id: 'refund' } as const
export const INPUT = { invoiceId: 'INV-7', letter: 'The lamp arrived broken.' }

export const area = (more: object = {}) => ({ texts: false, id: 'try-out', isTest: true, open: 0, active: [], models: [{ role: 'main', model: 'careful-1' }, { role: 'small', model: 'quick-2' }], files: false, chat: false, code: 'not_here', pins: false, ...more })
export const ours = (more: object = {}): StudioTestRuntime => StudioTestRuntime.parse({ id: OTHER, name: 'Test Runtime', state: 'connected', takes: ['try'], areas: [{ id: 'try-out', isTest: true, models: [{ role: 'main', model: 'careful-1' }], files: false, chat: false, code: 'not_here', pins: false }], ...more })
export const runtime = (more: object = {}): StudioRuntime => StudioRuntime.parse({
  id: RUNTIME, name: 'Berlin', state: 'connected', createdAt: AT, createdBy: OLIVIA, codeExpiresAt: null, pairedAt: AT, takenBackAt: null, lastSeenAt: AT, version: '1.2.0', clockBehindMs: null, takes: ['releases', 'try'], health: null, areas: [area()], ...more,
})
export const tried = (more: object = {}): StudioTry => StudioTry.parse({
  id: TRY, group: TRY, version: 3, start: START, model: null, runtime: { id: RUNTIME, name: 'Berlin', console: null }, area: 'try-out', from: null, startedBy: OLIVIA, startedAt: AT, takenAt: AT, endedAt: null, state: 'running', costUsd: '0.0042', pins: 0, ...more,
})
export const DONE = { state: 'done', endedAt: LATER } as const
export const step = ({ key, ...more }: Partial<TryStep> & { key: string }): TryStep => TryStep.parse({
  key, id: key, kind: 'read', state: 'done', startedAt: AT, endedAt: LATER, input: null, output: null, problem: null, costUsd: '0', rules: [], models: [], tools: [], asks: [], leftOut: 0, waits: null, ...more,
})
export const result = (more: object = {}): TryResult => TryResult.parse({ state: 'done', output: { value: { refundId: 'R-1' } }, problem: null, costUsd: '0.0042', startedAt: AT, endedAt: LATER, ...more })
export const said = (number: number, what: TrySaid, more: Partial<SaidToTry> = {}): SaidToTry => ({ number, what: TrySaid.parse(what), by: OLIVIA, at: AT, heardAt: AT, problem: null, ...more })
export const look = (more: object = {}): StudioTryLook => StudioTryLook.parse({ try: tried(), together: [TRY], steps: [], at: 0, more: false, isCut: false, said: [], result: null, failure: null, newestVersion: 3, ...more })
export const seen = (more: Partial<SeenTry> = {}): SeenTry => {
  const { steps: _, said: __, result: ___, at, more: ____, ...rest } = look()
  return { ...rest, steps: [], said: [], result: null, isWhole: true, seenAt: Date.parse(AT) + 4_000, ...more }
}

const ASK = { id: 'ask-1', role: 'finance-lead', title: 'Book a refund', until: '2027-03-03T08:00:00.000Z', state: 'open' } as const
export const approval = (more: object = {}, ask: Partial<TryAsk> = {}): TryAsk => ({
  ...ASK, about: { kind: 'approval', action: 'book-refund', input: { value: { invoiceId: 'INV-7', amount: '1200.00' } }, amount: { value: '1200.00', currency: 'EUR' }, effect: 'final', askedBy: 'action:book-refund', because: 'decimal(${input.amount}) > 500', given: 0, needed: 1, ...more }, ...ask,
}) as TryAsk
export const question = (form: object, details: object = {}, ask: Partial<TryAsk> = {}): TryAsk => ({
  ...ASK, title: 'Ask finance what to do', about: { kind: 'question', text: 'The refund for invoice INV-7 was not booked. What happens now?', form, details }, ...ask,
}) as TryAsk
