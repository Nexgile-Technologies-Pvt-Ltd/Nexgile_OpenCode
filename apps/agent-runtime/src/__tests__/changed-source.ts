/** An entry of the map whose source is not as it was, made in the store as the watch does. */
import { putFinding, setEntryState, type FindingRow } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'

const GONE: FindingRow['changes'] = [{ effect: 'broken', code: 'gone', place: 'public.bills.amount', text: 'The column "amount" of the table "public.bills" is gone.' }]
export const NOTE: FindingRow['changes'][number] = { effect: 'maybe', code: 'words', place: 'public.bills.note', text: 'The description of the column "note" of the table "public.bills" is another one. Now: "Free text".' }

/** What a person has read. */
export const SEEN = 'made-up-sum'
/** The body of a confirmation. */
export const CONFIRMED = { source: { kind: 'database', name: 'erp' }, seen: SEEN }

/** The address of the entry in the API. */
export async function changedSource({ runtime: { store, clock } }: Program, { area = 'finance', id = `bill-${crypto.randomUUID().slice(0, 8)}`, ...more }: Partial<Omit<FindingRow, 'entry' | 'toldAt'>> & { area?: string; id?: string } = {}): Promise<string> {
  const entry = `object/${id}`
  const at = clock.now()
  const finding = {
    package: 'refunds', entry, kind: 'database', source: 'erp', digest: 'x', title: 'Bill', owner: 'finance-lead', state: 'stopped', seen: SEEN, changes: GONE, usedBy: { workflows: [{ id: 'refund', title: 'Refund a customer' }], agents: [] }, foundAt: at, until: null, ...more,
  } satisfies Omit<FindingRow, 'toldAt'>
  await store.inArea(area, async (tx) => {
    await putFinding(tx, { ...finding, evidence: { facts: {}, missing: [], wrong: [] }, isNews: true })
    if (finding.state === 'stopped') await setEntryState(tx, { package: finding.package, entry, digest: 'x', state: 'outdated', reason: 'The column is gone.', by: 'watch:database', at })
  })
  return `/api/v1/areas/${area}/source-changes/${finding.package}/${entry}`
}
