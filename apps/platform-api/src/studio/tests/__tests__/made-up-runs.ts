/** Real runs as a made-up Runtime sends them to Studio (EVA-6), for the tests of the service and for those in the browser. Every person in them is made up. */
import type { StudioLinkCaseSet } from '@nexgile/agent-spec/studio-link'

export const DIGEST = 'c'.repeat(64)
/** The test that a Runtime makes of one run of the refund example. */
export const runTest = (n: number, over: { result?: string; amount?: string; letter?: string; workflow?: string; actions?: string } = {}): string => {
  const { result = 'booked', amount = `${100 + n}.00`, letter = `The lamp of order ${n} arrived broken. Ella Winter`, workflow = 'refund' } = over
  const actions = over.actions ?? (result === 'booked' ? `  actions:\n    - { action: book-refund, times: 1, with: { invoiceId: INV-${n}, amount: "${amount}" } }\n` : '')
  return `# Made from a real case. Its personal data was replaced by made-up data before it left the Runtime.
id: refund-${n}
title: A refund of ${amount} euros
workflow: ${workflow}
at: "2026-12-01T09:00:00Z"
start:
  ledgerly:
    invoices:
      - { invoiceId: INV-${n}, customerId: C-1, amount: "${amount}", status: paid }
input:
  invoiceId: INV-${n}
  letter: ${JSON.stringify(letter)}
expect:
  result: ${result}
${actions}`
}
export const idOf = (n: number): string => `c${n.toString(16).padStart(15, '0')}`
export type Row = StudioLinkCaseSet['rows'][number]
export const row = (n: number, says = 'confirmed', over: Parameters<typeof runTest>[1] & Partial<Row> = {}): Row => ({
  id: idOf(n), version: '1.0.0', digest: DIGEST, says, note: null, made: ['Ella Winter', `INV-${n}`], test: runTest(n, over), ...(over.note !== undefined && { note: over.note }), ...(over.test !== undefined && { test: over.test }), ...(over.digest && { digest: over.digest }),
})
/** Eight of them: four that people confirmed, one that was wrong and one that was taken back, and two of which nobody has said anything. */
export const EIGHT = [row(1), row(2), row(3, 'corrected'), row(4), row(5, 'wrong', { note: 'Paid twice. Ella Winter called.' }), row(6, 'taken_back'), row(7, 'open', { result: 'refused' }), row(8, 'something-new')]
export const part = (rows: Row[], over: Partial<StudioLinkCaseSet> = {}): StudioLinkCaseSet => ({
  id: crypto.randomUUID(), name: 'Refunds of last month', package: 'refund', moved: -412, tests: rows.length, rows, isLast: true,
  replaced: [{ kind: 'name', values: 3, places: 12, made: ['Ella Winter', 'Jonas Sommer'] }, { kind: 'email', values: 1, places: 2, made: ['ella.winter@example.test'] }], ...over,
})
