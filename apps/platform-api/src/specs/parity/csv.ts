/**
 * A parity plan as CSV (RPL-1, `GET …/parity/:planId/export.csv`): one row for each feature of the old side, followed by
 * its rules, and then what is on the new side only. UTF-8 with a byte order mark, a header row and CRLF line ends, as the
 * other exports (`testing/run-csv.ts`): Excel then shows umlauts as they are. Each cell goes through `csvCell`
 * (`@nexgile/shared/audit/csv`), so none can start a formula. The words of the old project's rules are left out for
 * someone who may not read its documents (the rows come from `itemsJson`, which leaves them out).
 */
import type { ParityItem, ParityState } from '@nexgile/platform-client'
import { csvCell } from '@nexgile/shared/audit/csv'
import { englishWords, type Words } from '../work-items/export-csv.ts'

export const PARITY_EXPORT_COLUMNS = ['level', 'feature', 'rule', 'oldText', 'newFeature', 'newRule', 'newText', 'state', 'lookAgain', 'reason', 'decidedBy', 'decidedOn', 'agreedBy', 'agreedOn', 'proved', 'testCase', 'late', 'gone'] as const
export type ParityExportColumn = (typeof PARITY_EXPORT_COLUMNS)[number]

const COLUMN_KEYS: Readonly<Record<ParityExportColumn, string>> = {
  level: 'specs.parity.export.columns.level',
  feature: 'specs.parity.export.columns.feature',
  rule: 'specs.parity.export.columns.rule',
  oldText: 'specs.parity.export.columns.oldText',
  newFeature: 'specs.parity.export.columns.newFeature',
  newRule: 'specs.parity.export.columns.newRule',
  newText: 'specs.parity.export.columns.newText',
  state: 'specs.parity.export.columns.state',
  lookAgain: 'specs.parity.export.columns.lookAgain',
  reason: 'specs.parity.export.columns.reason',
  decidedBy: 'specs.parity.export.columns.decidedBy',
  decidedOn: 'specs.parity.export.columns.decidedOn',
  agreedBy: 'specs.parity.export.columns.agreedBy',
  agreedOn: 'specs.parity.export.columns.agreedOn',
  proved: 'specs.parity.export.columns.proved',
  testCase: 'specs.parity.export.columns.testCase',
  late: 'specs.parity.export.columns.late',
  gone: 'specs.parity.export.columns.gone',
}
export const PARITY_STATE_KEYS: Readonly<Record<ParityState, string>> = {
  open: 'specs.parity.state.open',
  kept: 'specs.parity.state.kept',
  changed: 'specs.parity.state.changed',
  dropped: 'specs.parity.state.dropped',
  added: 'specs.parity.state.added',
}

const day = (iso: string | null | undefined): string | null => iso?.slice(0, 10) ?? null

/** One cell's value (null for an empty cell). `feature` is the title of the feature a rule belongs to. */
export function parityExportValue(c: ParityExportColumn, i: ParityItem, words: Words = englishWords): string | null {
  const several = (values: ReadonlyArray<string | null>) => values.filter((v): v is string => Boolean(v)).join('\n') || null
  const person = (p: { name: string | null } | null | undefined, there: boolean) => (there ? (p?.name ?? words('specs.workItems.formerMember')) : null)
  const yes = (v: boolean) => (v ? words('specs.parity.export.yes') : null)
  switch (c) {
    case 'level':
      return words(i.level === 'feature' ? 'specs.parity.export.feature' : 'specs.parity.export.rule')
    case 'feature':
      return i.old?.name ?? null
    case 'rule':
      return i.old?.ref ?? null
    case 'oldText':
      return i.old?.text ?? null
    case 'newFeature':
      return several([...new Set(i.new.map((n) => n.name))])
    case 'newRule':
      return several(i.new.map((n) => n.ref))
    case 'newText':
      return several(i.new.map((n) => n.text))
    case 'state':
      return words(PARITY_STATE_KEYS[i.state])
    case 'lookAgain':
      // a decision that no longer holds, or a drop that waits: which one it was
      return i.lookAgain && i.decision ? words(PARITY_STATE_KEYS[i.decision.state]) : i.waiting ? words('specs.parity.waiting') : null
    case 'reason':
      return i.decision?.reason ?? null
    case 'decidedBy':
      return person(i.decision?.by, i.decision !== null)
    case 'decidedOn':
      return day(i.decision?.at)
    case 'agreedBy':
      return person(i.decision?.agreedBy, Boolean(i.decision?.agreedAt))
    case 'agreedOn':
      return day(i.decision?.agreedAt)
    case 'proved':
      return yes(i.proved)
    case 'testCase':
      return i.proof.testCase?.key ?? null
    case 'late':
      return i.late ? day(i.since) : null
    case 'gone':
      return day(i.old?.gone?.at)
  }
}

const BOM = '\uFEFF'
const EOL = '\r\n'

/** The whole file: the byte order mark, the header row and one row for each item, each line ending in CRLF. */
export function parityCsv(items: readonly ParityItem[], words: Words = englishWords): string {
  const lines = [PARITY_EXPORT_COLUMNS.map((c) => csvCell(words(COLUMN_KEYS[c]))).join(',')]
  for (const i of items) lines.push(PARITY_EXPORT_COLUMNS.map((c) => csvCell(parityExportValue(c, i, words))).join(','))
  return `${BOM}${lines.join(EOL)}${EOL}`
}
