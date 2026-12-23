/** DBR-2 test data: the made-up shop's table of limits, as the platform answers. */
import { CheckedConfigTable, ConfigTable, ConfigTableCandidate, ConfigTableCandidates, ConfigTableDetail, ConfigTableImport } from '@nexgile/platform-client'

export const TABLE = '00000000-0000-4000-8000-00000000c001'
const OLIVIA = { id: '00000000-0000-4000-8000-0000000000b1', name: 'Olivia Owner' }
export const at = (tableId: string) => `/o/acme-dev/specs/SHO/config-tables/${tableId}`

export const checked = (over: Partial<CheckedConfigTable> = {}): CheckedConfigTable =>
  CheckedConfigTable.parse({
    sheets: [],
    sheet: null,
    rows: 3,
    columns: [
      { name: 'CUSTOMER_TYPE', filled: 3, found: null, leave: false, mayKeep: true, sample: ['NEW', 'NEW', 'KNOWN'] },
      { name: 'COUNTRY', filled: 3, found: null, leave: false, mayKeep: true, sample: ['DE', 'FR', 'DE'] },
      { name: 'LIMIT_VALUE', filled: 2, found: null, leave: false, mayKeep: true, sample: ['5000', '', '20000'] },
      { name: 'EMAIL', filled: 3, found: { kind: 'email', rows: 3 }, leave: true, mayKeep: true, sample: [] },
      { name: 'API_KEY', filled: 1, found: { kind: 'secret', rows: 1 }, leave: true, mayKeep: false, sample: [] },
    ],
    key: ['CUSTOMER_TYPE', 'COUNTRY'],
    hidden: 0,
    ...over,
  })

export const table = (over: Partial<ConfigTable> = {}): ConfigTable =>
  ConfigTable.parse({
    id: TABLE, name: 'T_LIMITS', system: 'ERP, production', version: 1, takenOn: '2027-03-03', importedAt: '2027-03-04T09:00:00.000Z', importedBy: OLIVIA,
    columns: ['CUSTOMER_TYPE', 'COUNTRY', 'LIMIT_VALUE'], key: ['CUSTOMER_TYPE', 'COUNTRY'], leftOut: ['EMAIL'], rows: 3, sources: 0, toCheck: 0, ...over,
  })

export const oneImport = (over: Partial<ConfigTableImport> = {}): ConfigTableImport =>
  ConfigTableImport.parse({ version: 1, takenOn: '2027-03-03', importedAt: '2027-03-04T09:00:00.000Z', importedBy: OLIVIA, rows: 3, added: null, changed: null, gone: null, changes: [], keepReason: null, ...over })

/** The second import: another limit, a new row, one that is gone. */
export const SECOND = oneImport({
  version: 2, takenOn: '2027-04-04', added: 1, changed: 1, gone: 1,
  changes: [
    { what: 'changed', key: ['NEW', 'DE'], cells: [{ column: 'LIMIT_VALUE', was: '5000', now: '7500' }] },
    { what: 'added', key: ['NEW', 'IT'], cells: [] },
    { what: 'gone', key: ['KNOWN', 'DE'], cells: [] },
  ],
})

export const detail = (over: Partial<ConfigTableDetail> = {}): ConfigTableDetail =>
  ConfigTableDetail.parse({
    table: table(),
    rows: [{ cells: ['NEW', 'DE', '5000'], sources: 0 }, { cells: ['NEW', 'FR', ''], sources: 0 }, { cells: ['KNOWN', 'DE', '20000'], sources: 0 }],
    total: 3, imports: [oneImport()], allowed: ['import', 'remove'], ...over,
  })

export const candidate = (over: Partial<ConfigTableCandidate> = {}): ConfigTableCandidate =>
  ConfigTableCandidate.parse({
    name: 'shop.T_LIMITS', why: ['never_written', 'name'], made: { file: 'db/tables.sql', line: 12, url: 'https://github.com/octo-org/shop/blob/c0ffee1/db/tables.sql#L12' },
    columns: ['CUSTOMER_TYPE', 'COUNTRY', 'LIMIT_VALUE'], readers: 2, readBy: [{ name: 'CHECK_ORDER', file: 'db/orders.pkb', line: 40, url: null }],
    select: 'SELECT CUSTOMER_TYPE, COUNTRY, LIMIT_VALUE\nFROM shop.T_LIMITS;', without: ['CHANGED_BY'], tableId: null, ...over,
  })

export const candidates = (over: Partial<Extract<ConfigTableCandidates, { state: 'answered' }>> = {}): ConfigTableCandidates =>
  ConfigTableCandidates.parse({ state: 'answered', commit: 'c0ffee1234567890c0ffee1234567890c0ffee12', tables: 30, items: [candidate()], more: 0, ...over })
