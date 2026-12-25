/** DBR-8 test data: the made-up payroll system's unused code, as the platform answers. */
import { CheckedUsageList, UnusedCode, UnusedCodeItem, UsageList } from '@nexgile/platform-client'

export const REPOSITORY = '00000000-0000-4000-8000-00000000d001'
const OLIVIA = { id: '00000000-0000-4000-8000-0000000000b1', name: 'Olivia Owner' }
const url = (file: string, line: number) => `https://github.com/octo-org/payroll/blob/c0ffee1/${file}#L${line}`

export const item = (over: Partial<UnusedCodeItem> = {}): UnusedCodeItem =>
  UnusedCodeItem.parse({
    name: 'OLDTAX', what: 'program', in: null, file: 'cobol/old/OLDTAX.cbl', line: 2, url: url('cobol/old/OLDTAX.cbl', 2), lines: 1200, why: 'nothing_uses', by: null, runs: null,
    class: 'probably_unused', seen: null, notSeen: { from: '2025-01-01', to: '2026-06-30', short: false }, leftOut: true, kept: null, ...over,
  })

export const list = (over: Partial<UsageList> = {}): UsageList =>
  UsageList.parse({
    id: '00000000-0000-4000-8000-00000000d0a1', name: 'Scheduler, production', kind: 'programs', format: 'table', from: '2025-01-01', to: '2026-06-30', short: false, entries: 40, seen: 31, matched: 12, services: null,
    importedAt: '2026-07-01T09:00:00.000Z', importedBy: OLIVIA, ...over,
  })

export const code = (over: Partial<UnusedCode> = {}): UnusedCode =>
  UnusedCode.parse({
    repository: { id: REPOSITORY, fullName: 'octo-org/payroll' },
    look: { commit: 'c0ffee1234567890c0ffee1234567890c0ffee12', at: '2026-07-01T10:00:00.000Z', by: OLIVIA, files: 80, cut: false, named: [], namedTotal: 0 },
    lists: [list()], counts: { probably_unused: 1, candidate: 0, not_seen: 0, used: 0, kept: 0 }, leftOut: { files: 1, lines: 1200 }, short: false, items: [item()], total: 1, allowed: ['look', 'import', 'keep'], ...over,
  })

export const checked = (over: Partial<CheckedUsageList> = {}): CheckedUsageList =>
  CheckedUsageList.parse({
    format: 'table', sheets: [], sheet: null, kind: 'programs', entries: 40, seen: 31, dropped: 0,
    sample: [{ name: 'PAYROLL', file: null, calls: 5200 }, { name: 'YEAREND', file: null, calls: 1 }], from: null, to: null, ...over,
  })
