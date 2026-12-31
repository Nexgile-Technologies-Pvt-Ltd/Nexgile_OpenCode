/** Answers about the tests of a made-up project (EVL-4), each checked against the schema of its route, so that no test shows what the service never sends. */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import { StudioPastLooked, StudioTestCase, StudioTests, StudioTestSet } from '@nexgile/platform-client'
import { IDS } from '../../../shell/__tests__/fake-fetch'

const REFUND = join(import.meta.dirname, '../../../../../../packages/agent-spec/fixtures/v1/refund')
/** The refund example as the page reads it. */
export const REFUND_MODEL = readPackage(new Map(
  readdirSync(REFUND, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name)).map((path) => [relative(REFUND, path).split(sep).join('/'), new Uint8Array(readFileSync(path))]),
)).package.model

export const AT = '2027-03-01T08:00:00.000Z'
export const OLIVIA = { id: IDS.user, name: 'Olivia Owner' }
export const SET = IDS.created
export const CASE = '0123456789abcdef'

export const set = (more: Partial<StudioTestSet> = {}): StudioTestSet => StudioTestSet.parse({
  id: SET, title: 'Refunds of 2027', tests: { kind: 'rule', id: 'refund-allowed' }, isThere: true, owner: OLIVIA, createdAt: AT, updatedAt: AT, cases: { ready: 12, open: 1, leftOut: 0 }, locked: 0,
  results: { open: { passed: 11, failed: 1, couldNotRun: 0 }, locked: { passed: 0, failed: 0, couldNotRun: 0 } }, reading: null, runs: null, ...more,
})
export const tests = (more: Partial<StudioTests> = {}): StudioTests => StudioTests.parse({
  version: 3, mayDecide: true, package: { byHand: 4, made: 18, old: [], without: [], unreadable: 0 }, sets: [set()],
  untouched: { rules: [], actions: [], agents: [], workflows: [], all: { rules: 1, rows: 3, actions: 1, agents: 1, workflows: 1, steps: 9 } },
  owners: [OLIVIA], tested: [{ kind: 'rule', id: 'refund-allowed', title: 'When a refund is allowed' }, { kind: 'workflow', id: 'refund', title: 'Refund a customer' }], ...more,
})
export const settled = (more: Partial<StudioTestCase> = {}): StudioTestCase => StudioTestCase.parse({
  id: CASE, state: 'ready', because: null, locked: false, revision: 1, input: { amount: '1200.00', status: 'paid' }, start: null, day: '2027-02-15', said: [{ decision: { allowed: true }, day: '2027-02-15', times: 1 }],
  right: { allowed: true }, whoWasRight: null, decidedBy: null, decidedAt: null, note: '', addedAt: AT, now: { decision: { allowed: true, reason: 'The invoice is paid.' }, row: 'paid', result: 'passed', message: null }, run: null, ...more,
})
/** A file with a column for each kind of trouble: words to explain, a name of a person, a text. */
export const looked = (more: Partial<StudioPastLooked> = {}): StudioPastLooked => StudioPastLooked.parse({
  file: {
    kind: 'csv', characters: 'windows-1252', separator: ';', columns: ['Betrag', 'Status', 'Genehmigt', 'Kunde'], rows: 2, first: [['1.200,00', 'bezahlt', 'ja', 'Maja Lindqvist']],
    words: [['1.200,00', '10,00'], ['bezahlt', 'open'], ['ja', 'nein'], ['Maja Lindqvist']],
  },
  fields: {
    input: [{ id: 'amount', title: 'Amount', type: 'decimal', required: true, values: [] }, { id: 'status', title: 'Status', type: 'string', required: true, values: ['open', 'paid', 'refunded'] }],
    decision: [{ id: 'allowed', title: 'Allowed', type: 'boolean', required: true, values: [] }, { id: 'reason', title: 'Reason', type: 'string', required: true, values: [] }],
  },
  proposal: { input: { status: { column: 'Status' } }, decision: {}, personal: { Kunde: 'name' }, writing: { decimal: ',', days: 'dmy' } },
  sure: { decimal: true, days: false }, problems: [], read: null, ...more,
})
export const read = (more: Partial<NonNullable<StudioPastLooked['read']>> = {}): NonNullable<StudioPastLooked['read']> => looked({
  read: {
    seen: 'sha256:1', cases: 2, questions: 0, differ: 1, unusable: 1, firstUnusable: [{ place: 4, code: 'formula', column: 'Betrag', message: 'Betrag: This cell holds a formula.' }], notes: [], withNames: 1, names: ['Ann Lee'],
    sample: [{
      place: 2, input: { amount: '1200.00', status: 'paid' }, start: null, decision: { allowed: true, reason: 'Ann Lee said yes. [x](y)' }, day: '2027-02-15', replaced: { name: 2, email: 1 }, perhapsNames: ['Ann Lee'], isBlind: false,
      now: { decision: { allowed: false }, row: 'too-much', message: null },
    }],
    ...more,
  },
}).read!
