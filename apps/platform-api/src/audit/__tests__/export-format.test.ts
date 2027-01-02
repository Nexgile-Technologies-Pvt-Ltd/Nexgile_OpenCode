/**
 * The lines of an audit export (PLT-10 step 9), from rows built here (no database): the JSON Lines file verifies with
 * `verifyAuditJsonl` and an edit of any line is found at that line; the header, events and footer carry what the
 * format says; each event can be checked against the database chain; the CSV guards formulas and quotes cells.
 * The same file through the running API is in test/audit-api.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import { AUDIT_GENESIS_HASH, verifyAuditJsonl } from '@nexgile/shared/audit/chain'
import { canonicalAuditLine, rowHash, type ChainRow } from '../canonical.ts'
import {
  CSV_COLUMNS,
  csvEventLine,
  csvHeaderLine,
  EXPORT_APP_NAME,
  exportEventRecord,
  exportFileName,
  exportFooterRecord,
  exportHeaderRecord,
  guardFormulaStrings,
  JsonlChain,
  type ExportRow,
} from '../export-format.ts'
import { mulberry32, randomDetails } from '../../../test/helpers/random-details.ts'

const ORG = '01934f5e-7a1b-7c3d-8e9f-0a1b2c3d4e5f'

/** `n` sealed rows of one chain, hashed the way the sealer hashes them. */
function sealedRows(n: number, seed = 7, overrides: (i: number) => Partial<ChainRow> = () => ({})): ExportRow[] {
  const rand = mulberry32(seed)
  const out: ExportRow[] = []
  let prev = AUDIT_GENESIS_HASH
  for (let i = 1; i <= n; i++) {
    const row: ChainRow = {
      id: `01934f5e-7a1b-7c3d-8e9f-${i.toString(16).padStart(12, '0')}`,
      org_id: ORG,
      ts: new Date(Date.UTC(2026, 10, 1) + i * 1000).toISOString(),
      actor_type: i % 7 === 0 ? 'system' : 'user',
      actor_id: i % 7 === 0 ? null : `01934f5e-0000-7000-8000-${(i % 5).toString().padStart(12, '0')}`,
      action: i % 3 === 0 ? 'member.role_changed' : 'org.updated',
      target_type: i % 4 === 0 ? null : 'organization',
      target_id: i % 4 === 0 ? null : ORG,
      outcome: i % 11 === 0 ? 'denied' : 'success',
      request_id: `req-${i}`,
      ip: i % 2 === 0 ? '203.0.113.9' : '2001:db8::1',
      user_agent: 'Mozilla/5.0',
      details: randomDetails(rand),
      ...overrides(i),
    }
    const hash = rowHash(row, i, prev)
    out.push({ ...row, seq_text: String(i), hash, display_name: i % 5 === 1 ? 'Ada Lovelace' : null, target_name: null })
    prev = hash
  }
  return out
}

const header = (events: number) =>
  exportHeaderRecord({
    timestamp: '2026-11-29T12:00:00.000Z',
    version: '1.2.3',
    scope: { kind: 'organization', orgId: ORG, orgSlug: 'acme' },
    requestedBy: { type: 'user', id: '01934f5e-0000-7000-8000-000000000001' },
    filters: { from: '2026-11-01T00:00:00.000Z', to: '2026-11-29T00:00:00.000Z' },
    sealedThrough: events > 0 ? { seq: events, at: '2026-11-29T11:59:59.000Z' } : null,
  })

function jsonlFile(rows: ExportRow[]): string {
  const chain = new JsonlChain()
  let text = chain.line(header(rows.length))
  for (const row of rows) text += chain.line(exportEventRecord(row))
  return text + chain.line(exportFooterRecord('2026-11-29T12:00:01.000Z', rows.length))
}

describe('JSON Lines export', () => {
  const rows = sealedRows(2500)
  const text = jsonlFile(rows)
  const lines = text.split('\n').slice(0, -1)

  test('2,500 events verify as { ok: true, records: 2502 } (header, events, footer)', () => {
    expect(verifyAuditJsonl(text)).toEqual({ ok: true, records: 2502 })
    expect(text.endsWith('\n')).toBe(true)
    expect(lines).toHaveLength(2502)
  })

  test('editing, removing, swapping or cutting off lines is reported at the line', () => {
    const edit = (n: number, f: (line: string) => string) => {
      const copy = [...lines]
      copy[n - 1] = f(copy[n - 1]!)
      return `${copy.join('\n')}\n`
    }
    const rand = mulberry32(99)
    const sample = [1, 2, 3, 1251, 2500, 2501, 2502, ...Array.from({ length: 20 }, () => 1 + Math.floor(rand() * 2502))]
    for (const n of sample) {
      // One character of a value: the first digit of the line's timestamp year.
      const changed = edit(n, (l) => l.replace('"timestamp":"2', '"timestamp":"3'))
      expect(verifyAuditJsonl(changed)).toMatchObject({ ok: false, brokenAtLine: n })
    }
    const detailsEdit = edit(1300, (l) => l.replace(/"details":\{"([^"]+)":/, '"details":{"$1x":'))
    expect(verifyAuditJsonl(detailsEdit)).toMatchObject({ ok: false, brokenAtLine: 1300, error: 'record was changed' })
    const removed = `${[...lines.slice(0, 99), ...lines.slice(100)].join('\n')}\n`
    expect(verifyAuditJsonl(removed)).toMatchObject({ ok: false, brokenAtLine: 100 })
    const swapped = [...lines]
    ;[swapped[9], swapped[10]] = [swapped[10]!, swapped[9]!]
    expect(verifyAuditJsonl(`${swapped.join('\n')}\n`)).toMatchObject({ ok: false, brokenAtLine: 10 })
    expect(verifyAuditJsonl(`${lines.slice(0, 2000).join('\n')}\n`)).toMatchObject({ ok: false, error: 'export is incomplete (no end record)' })
  })

  test('the header: audit_export, formatVersion 1, the platform app, the organisation, who asked, the filters, sealedThrough; no host', () => {
    const h = JSON.parse(lines[0]!)
    expect(h).toEqual({
      seq: 1,
      prevHash: AUDIT_GENESIS_HASH,
      type: 'audit_export',
      timestamp: '2026-11-29T12:00:00.000Z',
      formatVersion: 1,
      app: { name: EXPORT_APP_NAME, version: '1.2.3' },
      scope: { kind: 'organization', orgId: ORG, orgSlug: 'acme' },
      requestedBy: { type: 'user', id: '01934f5e-0000-7000-8000-000000000001' },
      filters: { from: '2026-11-01T00:00:00.000Z', to: '2026-11-29T00:00:00.000Z' },
      sealedThrough: { seq: 2500, at: '2026-11-29T11:59:59.000Z' },
      hash: expect.stringMatching(/^[0-9a-f]{64}$/),
    })
    expect('host' in h).toBe(false)
    const end = JSON.parse(lines[2501]!)
    expect(end).toMatchObject({ seq: 2502, type: 'audit_export_end', counts: { platformEvents: 2500 } })
  })

  test('each event: the chain fields in a fixed order, ids only (no names), sorted details, and the database chainSeq and chainHash', () => {
    const e = JSON.parse(lines[1]!)
    expect(Object.keys(e)).toEqual(['seq', 'prevHash', 'type', 'timestamp', 'id', 'orgId', 'actor', 'action', 'target', 'outcome', 'requestId', 'ip', 'userAgent', 'details', 'chainSeq', 'chainHash', 'hash'])
    expect(e).toMatchObject({ type: 'platform_event', id: rows[0]!.id, orgId: ORG, actor: { type: 'user', id: rows[0]!.actor_id }, chainSeq: 1, chainHash: rows[0]!.hash })
    expect(text).not.toContain('Ada Lovelace')
    const sortedEverywhere = (v: unknown): boolean =>
      Array.isArray(v) ? v.every(sortedEverywhere) : v && typeof v === 'object' ? Object.keys(v).join() === Object.keys(v).sort().join() && Object.values(v).every(sortedEverywhere) : true
    for (const line of lines.slice(1, -1)) expect(sortedEverywhere(JSON.parse(line).details)).toBe(true)
    // A row without a target, a system actor without an id.
    expect(JSON.parse(lines[4]!).target).toBeNull()
    expect(JSON.parse(lines[7]!).actor).toEqual({ type: 'system', id: null })
  })

  test('an unfiltered export can be checked against the database chain, record by record', () => {
    let prev = AUDIT_GENESIS_HASH
    for (const line of lines.slice(1, -1)) {
      const r = JSON.parse(line)
      const row: ChainRow = {
        id: r.id,
        org_id: r.orgId,
        ts: r.timestamp,
        actor_type: r.actor.type,
        actor_id: r.actor.id,
        action: r.action,
        target_type: r.target?.type ?? null,
        target_id: r.target?.id ?? null,
        outcome: r.outcome,
        request_id: r.requestId,
        ip: r.ip,
        user_agent: r.userAgent,
        details: r.details,
      }
      expect(rowHash(row, r.chainSeq, prev)).toBe(r.chainHash)
      prev = r.chainHash
    }
    // And a changed field no longer matches its chainHash.
    const r = JSON.parse(lines[1]!)
    const line = canonicalAuditLine({ ...rows[0]!, action: 'org.deleted' }, 1, AUDIT_GENESIS_HASH)
    expect(line).toContain('"action":"org.deleted"')
    expect(rowHash({ ...rows[0]!, action: 'org.deleted' }, 1, AUDIT_GENESIS_HASH)).not.toBe(r.chainHash)
  })

  test('an export with no events is the header and the footer, and verifies (records: 2)', () => {
    const empty = jsonlFile([])
    expect(verifyAuditJsonl(empty)).toEqual({ ok: true, records: 2 })
    expect(JSON.parse(empty.split('\n')[0]!).sealedThrough).toBeNull()
    expect(JSON.parse(empty.split('\n')[1]!).counts).toEqual({ platformEvents: 0 })
  })

  test('JsonlChain counts its lines and exposes the head hash', () => {
    const chain = new JsonlChain()
    expect([chain.lines, chain.head]).toEqual([0, AUDIT_GENESIS_HASH])
    const line = chain.line({ type: 'audit_export' })
    expect(chain.lines).toBe(1)
    expect(JSON.parse(line).hash).toBe(chain.head)
  })

  test('hostile text stays data: a details value with a quote, newline, <script> or U+2028 is one escaped JSON line', () => {
    const hostile = sealedRows(1, 3, () => ({ details: { note: '"},{"type":"audit_export_end"}\n<script>alert(1)</script> ' } }))
    const file = jsonlFile(hostile)
    expect(file.split('\n')).toHaveLength(4)
    expect(verifyAuditJsonl(file)).toEqual({ ok: true, records: 3 })
    expect(JSON.parse(file.split('\n')[1]!).details.note).toBe('"},{"type":"audit_export_end"}\n<script>alert(1)</script> ')
  })
})

describe('CSV export', () => {
  test('the column line is exactly the columns of the format', () => {
    expect(csvHeaderLine()).toBe('seq,timestamp,actor_type,actor_id,actor_name,action,target_type,target_id,outcome,ip,user_agent,request_id,details,chain_seq,chain_hash,target_name\n')
    expect(CSV_COLUMNS).toHaveLength(16)
  })

  test('a details value starting with = appears as \'= in the cell (and + - @ tab CR the same, at any depth and in keys)', () => {
    const [row] = sealedRows(1, 1, () => ({ details: { formula: '=HYPERLINK("http://evil.example","x")', nested: { list: ['+1', '-2', '@SUM(A1)', '\tx', '\ry', 'plain'] }, '=key': 1 } }))
    const line = csvEventLine(1, row!)
    expect(line).toContain(`'=HYPERLINK`)
    expect(line).toContain(`'+1`)
    expect(line).toContain(`'-2`)
    expect(line).toContain(`'@SUM(A1)`)
    expect(line).toContain(`'\\tx`)
    expect(line).toContain(`'\\ry`)
    expect(line).toContain(`'=key`)
    expect(line).not.toMatch(/[^']=HYPERLINK/)
  })

  test('cells that start like a formula get a leading quote; quotes, commas and line breaks are quoted', () => {
    const [row] = sealedRows(1, 1, () => ({ user_agent: '=cmd|"/c calc"!A1', actor_id: '-1+1', request_id: 'a,b', target_id: 'line\nbreak', details: { a: 'x' } }))
    const cells = parseCsvLine(csvEventLine(1, row!))
    const at = (c: (typeof CSV_COLUMNS)[number]) => cells[CSV_COLUMNS.indexOf(c)]
    expect(at('user_agent')).toBe(`'=cmd|"/c calc"!A1`)
    expect(at('actor_id')).toBe(`'-1+1`)
    expect(at('request_id')).toBe('a,b')
    expect(at('target_id')).toBe('line\nbreak')
    expect(at('details')).toBe('{"a":"x"}')
    expect(at('seq')).toBe('1')
    expect(at('chain_seq')).toBe('1')
    expect(at('chain_hash')).toBe(row!.hash)
    expect(at('actor_name')).toBe('Ada Lovelace')
    // what the target was called, as somebody wrote it
    expect(at('target_name')).toBe('')
    expect(parseCsvLine(csvEventLine(1, { ...row!, target_name: '=Refund, letters' })).at(-1)).toBe(`'=Refund, letters`)
  })

  test('for the spreadsheet of a person: the mark by which Excel knows UTF-8, its separator, CRLF, and no text that becomes a day', () => {
    const [row] = sealedRows(1, 1, () => ({ target_id: '5.1', request_id: 'a;b', ip: '10.0.0.1', user_agent: '=1+1', details: { text: '1,5' } }))
    // its times by the clock of that person, and the head says whose clock it is
    expect(csvHeaderLine('comma', 'Asia/Kolkata')).toStartWith('\uFEFFseq,timestamp (Asia/Kolkata),actor_type,')
    expect(csvEventLine(1, { ...row!, ts: '2027-01-01T20:00:00.123456Z' }, 'comma', 'Asia/Kolkata')).toStartWith('1,2027-01-02 01:30:00,')
    const line = (separator: 'comma' | 'semicolon' | 'semicolon_point') => csvEventLine(1, { ...row!, display_name: 'Zoë; Müller' }, separator)
    expect([csvHeaderLine('semicolon').slice(0, 15), csvHeaderLine('comma').slice(0, 15), csvHeaderLine('comma').slice(-2)]).toEqual(['\uFEFFseq;timestamp;', '\uFEFFseq,timestamp,', '\r\n'])
    expect(line('semicolon')).toContain(`;"Zoë; Müller";org.updated;organization;'5.1;success;10.0.0.1;'=1+1;"a;b";"{""text"":""1,5""}";1;`)
    expect(line('semicolon_point')).toContain(';organization;5.1;success;')
    expect(line('comma')).toContain(`,Zoë; Müller,org.updated,organization,5.1,success,10.0.0.1,'=1+1,a;b,"{""text"":""1,5""}",1,`)
    expect(line('comma')).toEndWith(`${row!.hash},\r\n`)
  })

  test('empty values give empty cells; every line has 16 cells and ends with a newline', () => {
    const rows = sealedRows(30)
    for (const [i, row] of rows.entries()) {
      const line = csvEventLine(i + 1, row)
      expect(line.endsWith('\n')).toBe(true)
      expect(parseCsvLine(line)).toHaveLength(16)
    }
    const cells = parseCsvLine(csvEventLine(4, rows[3]!))
    expect(cells[CSV_COLUMNS.indexOf('target_type')]).toBe('')
    expect(cells[CSV_COLUMNS.indexOf('actor_name')]).toBe('')
  })

  test('guardFormulaStrings: strings and keys at every depth, other values kept, arrays in order, depth capped', () => {
    expect(guardFormulaStrings({ a: '=1', b: [1, true, null, '@x'], '+k': { c: 'ok' } })).toEqual({ a: "'=1", b: [1, true, null, "'@x"], "'+k": { c: 'ok' } })
    let deep: unknown = '=deep'
    for (let i = 0; i < 40; i++) deep = { d: deep }
    expect(() => guardFormulaStrings(deep)).not.toThrow()
  })
})

describe('file name', () => {
  test('audit-<slug>-<from date>-<to date>.<ext>; an unexpected slug becomes "org"', () => {
    expect(exportFileName('acme', '2026-11-01T00:00:00.000Z', '2026-11-29T13:00:00.000Z', 'jsonl')).toBe('audit-acme-2026-11-01-2026-11-29.jsonl')
    expect(exportFileName('acme-eu', '2026-01-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z', 'csv')).toBe('audit-acme-eu-2026-01-01-2026-02-01.csv')
    expect(exportFileName('"; evil', '2026-01-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z', 'csv')).toBe('audit-org-2026-01-01-2026-02-01.csv')
  })
})

/** A minimal RFC 4180 reader for one record (quoted cells with doubled quotes and line breaks). */
function parseCsvLine(text: string): string[] {
  const cells: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === ',') {
      cells.push(cell)
      cell = ''
    } else if (c === '\n') break
    else cell += c
  }
  cells.push(cell)
  return cells
}
