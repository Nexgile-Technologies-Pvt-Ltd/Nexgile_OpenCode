/**
 * The audit chain helpers shared by the desktop export and the cloud export (PLT-10): `chain.ts` and `csv.ts`, and
 * the re-exports that keep `@nexgile/shared/audit` unchanged.
 */
import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as barrel from '../index.ts'
import { AUDIT_GENESIS_HASH, chainedLine, chainHash, verifyAuditJsonl } from '../chain.ts'
import { csvCell, spreadsheetText } from '../csv.ts'
import type { AuditPlatformEventRecord, AuditPlatformExportFooter, AuditPlatformExportHeader } from '../types.ts'

const T = '2026-11-29T12:00:00.000Z'

/** A cloud-shaped file: header (no `host`), `n` platform events, footer. */
function cloudFile(n: number): string {
  const header: AuditPlatformExportHeader = {
    type: 'audit_export',
    timestamp: T,
    formatVersion: 1,
    app: { name: 'nexgile-platform-api', version: 'test' },
    scope: { kind: 'organization', orgId: '00000000-0000-7000-8000-00000000000a', orgSlug: 'acme' },
    requestedBy: { type: 'user', id: 'u1' },
    filters: { from: T, to: T },
    sealedThrough: { seq: n, at: T },
  }
  const records: Record<string, unknown>[] = [header as unknown as Record<string, unknown>]
  for (let i = 1; i <= n; i++) {
    const event: AuditPlatformEventRecord = {
      type: 'platform_event',
      timestamp: T,
      id: `e${i}`,
      orgId: '00000000-0000-7000-8000-00000000000a',
      actor: { type: 'user', id: 'u1' },
      action: 'org.updated',
      target: { type: 'organization', id: 'o1' },
      outcome: 'success',
      requestId: `r${i}`,
      ip: '203.0.113.9',
      userAgent: 'curl/8',
      details: { fields: ['name'], note: 'مرحبا 👋🏽' },
      chainSeq: i,
      chainHash: 'f'.repeat(64),
    }
    records.push(event as unknown as Record<string, unknown>)
  }
  const footer: AuditPlatformExportFooter = { type: 'audit_export_end', timestamp: T, counts: { platformEvents: n } }
  records.push(footer as unknown as Record<string, unknown>)
  let prev = AUDIT_GENESIS_HASH
  const lines = records.map((r, i) => {
    const { line, hash } = chainedLine(i + 1, prev, r)
    prev = hash
    return line
  })
  return `${lines.join('\n')}\n`
}

describe('chainHash and the genesis hash', () => {
  it('genesis is 64 zeros', () => {
    expect(AUDIT_GENESIS_HASH).toBe('0'.repeat(64))
  })

  it('is sha256 of the previous hash followed by the line', () => {
    const line = '{"seq":1,"prevHash":"x","type":"audit_export"}'
    expect(chainHash(AUDIT_GENESIS_HASH, line)).toBe(createHash('sha256').update(AUDIT_GENESIS_HASH + line).digest('hex'))
  })
})

describe('chainedLine', () => {
  it('writes { seq, prevHash, …record } with hash appended inside the object', () => {
    const { line, hash } = chainedLine(1, AUDIT_GENESIS_HASH, { type: 'audit_export', a: 1 })
    const parsed = JSON.parse(line)
    expect(Object.keys(parsed)).toEqual(['seq', 'prevHash', 'type', 'a', 'hash'])
    expect(parsed.hash).toBe(hash)
    const { hash: _h, ...rest } = parsed
    expect(chainHash(AUDIT_GENESIS_HASH, JSON.stringify(rest))).toBe(hash)
  })
})

describe('verifyAuditJsonl on a cloud export', () => {
  it('accepts a header without host, 2,500 events and the footer', () => {
    expect(verifyAuditJsonl(cloudFile(2500))).toEqual({ ok: true, records: 2502 })
  })

  it('reports the line of an edited details value', () => {
    const lines = cloudFile(10).split('\n')
    lines[4] = lines[4]!.replace('"fields":["name"]', '"fields":["slug"]')
    expect(verifyAuditJsonl(lines.join('\n'))).toMatchObject({ ok: false, brokenAtLine: 5, error: 'record was changed' })
  })

  it('reports a removed line, two swapped lines and a cut-off file', () => {
    const lines = cloudFile(10).split('\n').filter(Boolean)
    expect(verifyAuditJsonl([...lines.slice(0, 3), ...lines.slice(4)].join('\n'))).toMatchObject({ ok: false, brokenAtLine: 4 })
    const swapped = [...lines]
    ;[swapped[5], swapped[6]] = [swapped[6]!, swapped[5]!]
    expect(verifyAuditJsonl(swapped.join('\n'))).toMatchObject({ ok: false, brokenAtLine: 6 })
    expect(verifyAuditJsonl(lines.slice(0, 7).join('\n'))).toMatchObject({ ok: false, error: 'export is incomplete (no end record)' })
  })

  it('accepts a file whose line ends became CRLF (the chain covers each record, not the bytes between lines)', () => {
    const crlf = cloudFile(3).replace(/\n/g, '\r\n')
    expect(verifyAuditJsonl(crlf)).toEqual({ ok: true, records: 5 })
    // …but a changed value in a CRLF file is still caught.
    expect(verifyAuditJsonl(crlf.replace('"r2"', '"r9"'))).toMatchObject({ ok: false, brokenAtLine: 3 })
  })

  it('an empty file and a header-only file are not valid exports', () => {
    expect(verifyAuditJsonl('')).toMatchObject({ ok: false, error: 'empty file' })
    expect(verifyAuditJsonl(cloudFile(0).split('\n')[0]!)).toMatchObject({ ok: false })
    expect(verifyAuditJsonl(cloudFile(0))).toEqual({ ok: true, records: 2 })
  })
})

describe('spreadsheetText', () => {
  test('a text that would run as a formula stays a text; a number stays a number', () => {
    for (const text of ['=HYPERLINK("http://x.test")', '+cmd|calc', '-1+1|cmd', '@SUM(A1)', ' =1+1', '＝1+1', '\t=1']) expect(spreadsheetText(text)).toBe(`'${text}`)
    for (const text of ['', 'plain', '-5', '+3', '-12.50', '-1,234.5', '-3 %', '+2.5e-3', '-.5', '12', 'a=b']) expect(spreadsheetText(text)).toBe(text)
  })
})

describe('csvCell', () => {
  it('neutralises formulas and quotes cells with quotes, commas and line breaks', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`)
    for (const start of ['=', '+', '-', '@', '\t', '\r']) expect(csvCell(`${start}1`).startsWith(start === '\r' ? `"'` : `'`)).toBe(true)
    // full-width forms, spaces before the sign, and a line break first (RPL-1)
    for (const text of ['＝1', '＋1', '－1', '＠1', ' =1', '\u00a0+1', '\n=1', '\n1']) expect(csvCell(text)).toBe(text.includes('\n') ? `"'${text}"` : `'${text}`)
    for (const text of [' plain', 'a=b', '1-2', 'ä+1', '日本＝語']) expect(csvCell(text)).toBe(text)
    expect(csvCell('a,b')).toBe('"a,b"')
    expect(csvCell('line\nbreak')).toBe('"line\nbreak"')
    expect(csvCell(null)).toBe('')
    expect(csvCell(undefined)).toBe('')
    expect(csvCell({ from: '=1' })).toBe('"{""from"":""=1""}"')
    expect(csvCell(42)).toBe('42')
  })
})

describe('module boundaries', () => {
  it('@nexgile/shared/audit still exports the chain helpers and verifyAuditFile, as the same functions', () => {
    expect(barrel.AUDIT_GENESIS_HASH).toBe(AUDIT_GENESIS_HASH)
    expect(barrel.chainHash).toBe(chainHash)
    expect(barrel.verifyAuditJsonl).toBe(verifyAuditJsonl)
    expect(typeof barrel.verifyAuditFile).toBe('function')
  })

  it('chain.ts imports only node:crypto (and types); csv.ts imports nothing', () => {
    const imports = (file: string) => [...readFileSync(join(import.meta.dir, '..', file), 'utf8').matchAll(/^import\s.*?from\s+'([^']+)'/gm)].map((m) => m[1])
    expect(imports('chain.ts')).toEqual(['node:crypto', './types.ts'])
    expect(readFileSync(join(import.meta.dir, '..', 'chain.ts'), 'utf8')).toMatch(/^import type \{[^}]+\} from '\.\/types\.ts'$/m)
    expect(imports('csv.ts')).toEqual([])
  })

  it('package.json exports ./audit/chain and ./audit/csv', () => {
    const pkg = JSON.parse(readFileSync(join(import.meta.dir, '..', '..', '..', 'package.json'), 'utf8'))
    expect(pkg.exports['./audit/chain']).toBe('./src/audit/chain.ts')
    expect(pkg.exports['./audit/csv']).toBe('./src/audit/csv.ts')
  })
})
