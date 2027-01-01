/** DBR-2 test data: the made-up shop's table of limits, as the platform answers. DBR-5: its list of feature flags. DBR-6: its night batch. */
import { BatchJobs, BatchJobsCode, CheckedConfigTable, ConfigTable, ConfigTableCandidate, ConfigTableCandidates, ConfigTableDetail, ConfigTableImport, FeatureFlag, FeatureFlagReads, type BatchJobChain, type CheckedFlags, type CheckedJobs, type FeatureFlagState, type PlannedBatchJob } from '@nexgile/platform-client'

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
    rounded: [],
    flags: null,
    jobs: null,
    ...over,
  })

export const table = (over: Partial<ConfigTable> = {}): ConfigTable =>
  ConfigTable.parse({
    id: TABLE, kind: 'settings', live: [], name: 'T_LIMITS', system: 'ERP, production', version: 1, takenOn: '2027-03-03', importedAt: '2027-03-04T09:00:00.000Z', importedBy: OLIVIA,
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

// ── feature flags ───────────────────────────────────────────────────────────

const FLAG_COLUMNS = ['flag', 'environment', 'state', 'since', 'detail']
export const checkedFlags = (facts: Partial<CheckedFlags> = {}, over: Partial<CheckedConfigTable> = {}): CheckedConfigTable =>
  checked({
    rows: 6,
    columns: FLAG_COLUMNS.map((name) => ({ name, filled: name === 'detail' ? 1 : 6, found: null, leave: false, mayKeep: true, sample: [] })),
    key: ['flag', 'environment'],
    flags: { format: 'rows', flags: 3, environments: ['production', 'test'], live: ['production'], needsEnvironment: false, states: { on: 2, off: 2, share: 1, rule: 0, unknown: 1 }, unreadDays: 0, ...facts },
    ...over,
  })

export const flagTable = (over: Partial<ConfigTable> = {}): ConfigTable => table({ kind: 'flags', live: ['production'], name: 'Flags of the shop', system: null, columns: FLAG_COLUMNS, key: ['flag', 'environment'], leftOut: [], rows: 6, ...over })

export const flagState = (over: Partial<FeatureFlagState> = {}): FeatureFlagState => ({ environment: 'production', live: true, state: 'on', percent: null, since: '2027-03-01', seenSince: '2027-03-03', detail: '', ...over })

export const flag = (over: Partial<FeatureFlag> = {}): FeatureFlag =>
  FeatureFlag.parse({
    name: 'new-pricing', states: [flagState({ environment: 'test', live: false, since: null }), flagState()], livePath: 'on', sameSince: null, changed: null,
    rules: [
      { document: { id: '00000000-0000-4000-8000-00000000d001', title: 'Prices', name: 'prices' }, ref: 'REQ-PRC-001', text: 'The price has 10 % off.', live: true },
      { document: { id: '00000000-0000-4000-8000-00000000d001', title: 'Prices', name: 'prices' }, ref: null, text: 'The old price is the list price.', live: false },
    ],
    rulesTotal: 2,
    ...over,
  })

type Answered = Extract<FeatureFlagReads, { state: 'answered' }>
export const flagPlace = (line: number, over: Partial<Answered['flags'][number]['at'][number]> = {}) => ({ name: 'priceOf', file: 'src/prices.ts', line, url: `https://github.com/octo-org/shop/blob/c0ffee1/src/prices.ts#L${line}`, through: null, ...over })
export const flagRead = (over: Partial<Answered['flags'][number]> = {}): Answered['flags'][number] => ({ name: 'new-pricing', livePath: 'on', reads: 1, at: [flagPlace(4)], tests: 0, elsewhere: null, perhaps: 0, ...over })
export const flagReads = (over: Partial<Answered> = {}): Answered =>
  FeatureFlagReads.parse({ state: 'answered', commit: 'c0ffee1234567890c0ffee1234567890c0ffee12', flags: [flagRead()], unknown: [], unknownTotal: 0, unresolved: [], unresolvedTotal: 0, readers: ['isEnabled'], cut: false, ...over }) as Answered

// ── batch jobs ───────────────────────────────────────────────────────────────

export const checkedJobs = (facts: Partial<CheckedJobs> = {}, over: Partial<CheckedConfigTable> = {}): CheckedConfigTable =>
  checked({
    rows: 60,
    columns: ['job', 'after', 'usual_minutes', 'owner'].map((name) => ({ name, filled: 60, found: null, leave: false, mayKeep: true, sample: [] })),
    key: ['job'],
    jobs: { format: 'control_m_xml', jobs: 60, waits: 71, chains: 3, withDuration: 58, withLatestEnd: 4, circles: [], circlesTotal: 0, unknownWaits: 0, fills: false, kept: [], unknownJobs: 0, unknownNames: [], unread: [], unreadTotal: 0, passedOver: [], passedOverTotal: 0, ...facts },
    ...over,
  })

export const jobTable = (over: Partial<ConfigTable> = {}): ConfigTable => table({ kind: 'jobs', name: 'Night batch', system: null, columns: ['job', 'after', 'usual_minutes'], key: ['job'], leftOut: [], rows: 60, ...over })

export const job = (name: string, over: Partial<PlannedBatchJob> = {}): PlannedBatchJob => ({
  place: 1, name, starts: [], waitsForJobs: [], waitsForFiles: [], calendar: 'daily', minutes: 35, latestEnd: null, owner: '', runs: '', group: '', remarks: '', chain: 1, inCircle: false, ends: '22:35', lateBy: null, ...over,
})
export const jobChain = (over: Partial<BatchJobChain> = {}): BatchJobChain => ({ number: 1, jobs: 25, first: 'BILLOAD', last: 'BILDONE', begins: '22:00', longest: { jobs: ['BILLOAD', 'BILRATE', 'BILDONE'], jobsTotal: 3, minutes: 145, unknown: 0 }, ...over })
export const batchJobs = (over: Partial<BatchJobs> = {}): BatchJobs =>
  BatchJobs.parse({
    version: 1, items: [job('BILLOAD', { starts: ['22:00'] }), job('BILRATE', { place: 2, waitsForJobs: [{ name: 'BILLOAD', known: true }] })], total: 60, counts: { all: 60, look: 2 },
    chains: [jobChain()], chainsTotal: 1, circles: [], circlesTotal: 0, document: null, documentCode: null, measurable: 0, mayWrite: true, ...over,
  })

type AnsweredJobs = Extract<BatchJobsCode, { state: 'answered' }>
export const jobsCode = (over: Partial<AnsweredJobs> = {}): AnsweredJobs =>
  BatchJobsCode.parse({
    state: 'answered', commit: 'c0ffee1234567890c0ffee1234567890c0ffee12', found: 60, withFiles: 58, findings: [], findingsTotal: 0, notInCode: [], notInCodeTotal: 0, noProgram: [], noProgramTotal: 0,
    notInPlan: [], notInPlanTotal: 0, unknownFiles: [], unknownFilesTotal: 0, cut: false, ...over,
  }) as AnsweredJobs
