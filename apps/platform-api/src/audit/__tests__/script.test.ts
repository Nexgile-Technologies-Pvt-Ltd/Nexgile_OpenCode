/** scripts/audit.ts without a database: usage errors, the catalogue command and the verify lines (PLT-10 step 7). */
import { describe, expect, test } from 'bun:test'
import { AUDIT_SCRIPT_USAGE, runAuditScript, verifyLine } from '../../../scripts/audit.ts'
import { PLATFORM_CHAIN_ID } from '../canonical.ts'
import { catalogueMarkdown } from '../catalogue.ts'

function io() {
  const out: string[] = []
  const err: string[] = []
  return { out, err, io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) } }
}

describe('scripts/audit.ts', () => {
  test('a usage error exits 2 and prints the usage', async () => {
    for (const argv of [[], ['nope'], ['verify'], ['verify', '--org'], ['verify', '--org', 'not-a-uuid'], ['verify', '--all', '--platform'], ['catalogue', '--html']]) {
      const { err, io: x } = io()
      expect([argv.join(' '), await runAuditScript(argv, x)]).toEqual([argv.join(' '), 2])
      expect(err).toEqual([AUDIT_SCRIPT_USAGE])
    }
  })

  test('verify without DATABASE_URL exits 1 and says why', async () => {
    const { err, io: x } = io()
    expect(await runAuditScript(['verify', '--all'], x, {})).toBe(1)
    expect(err[0]).toContain('DATABASE_URL')
  })

  test('catalogue --markdown prints the table of docs/cloud/audit-log.md', async () => {
    const { out, io: x } = io()
    expect(await runAuditScript(['catalogue', '--markdown'], x)).toBe(0)
    expect(out).toEqual([catalogueMarkdown()])
  })

  test('verify lines: ok with the range, BROKEN with the seq and the reason', () => {
    expect(verifyLine({ chainId: 'c1', ok: true, rows: 3, fromSeq: 1, lastSeq: 3 })).toBe('ok chain c1: 3 rows checked, seq 1..3')
    expect(verifyLine({ chainId: PLATFORM_CHAIN_ID, ok: true, rows: 0, fromSeq: 1, lastSeq: 0 })).toContain('platform chain')
    expect(verifyLine({ chainId: 'c1', ok: false, rows: 6, fromSeq: 1, lastSeq: 6, brokenAtSeq: 7, reason: 'the row was changed' })).toBe('BROKEN chain c1 at seq 7: the row was changed')
  })
})
