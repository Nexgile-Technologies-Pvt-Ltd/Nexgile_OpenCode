/**
 * scripts/security/findings.ts (OPS-05 step 2): what each scan job keeps of its tool's report is only the
 * job, the rule and the file, and a missing or broken report fails instead of reading as clean.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { clean, findingsTable, fromGitleaks, fromSemgrep, fromTrivy, normalise, readFindings, ReportError, summarise, writeFindings } from '../findings'

const dir = mkdtempSync(join(tmpdir(), 'findings-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

// A secret-shaped value built from parts, so no scanner sees a whole one in this file.
const SECRET = ['gh', 'p_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('')

describe('fromSemgrep', () => {
  it('keeps check_id and path; custom rules lose the folder prefix of their id', () => {
    const report = {
      results: [
        { check_id: 'security.semgrep.sql-built-from-strings', path: 'packages/db/src/x.ts', extra: { lines: `conn.unsafe('${SECRET}')`, message: 'm' } },
        { check_id: 'security.semgrep.sql-built-from-strings', path: 'packages/db/src/x.ts', extra: { lines: 'second hit' } },
      ],
      errors: [],
    }
    expect(fromSemgrep(report, 'custom-rules')).toEqual([{ job: 'custom-rules', rule: 'sql-built-from-strings', file: 'packages/db/src/x.ts' }])
    const sast = fromSemgrep({ results: [{ check_id: 'javascript.node-crypto.security.gcm-no-tag-length.gcm-no-tag-length', path: 'a.ts' }] }, 'sast')
    expect(sast[0]!.rule).toBe('javascript.node-crypto.security.gcm-no-tag-length.gcm-no-tag-length')
    expect(JSON.stringify(fromSemgrep(report, 'custom-rules'))).not.toContain(SECRET)
  })

  it('refuses something that is not a Semgrep report', () => {
    expect(() => fromSemgrep({ errors: [] }, 'sast')).toThrow(ReportError)
    expect(() => fromSemgrep([], 'sast')).toThrow('not a Semgrep JSON report')
  })
})

describe('fromGitleaks', () => {
  it('keeps RuleID and File and never the secret, the match, the line or the commit message', () => {
    const report = [
      { RuleID: 'github-pat', File: 'apps/x/config.ts', Secret: SECRET, Match: `token = "${SECRET}"`, Line: `const token = "${SECRET}"`, Message: `add ${SECRET}`, Commit: 'abc' },
    ]
    const findings = fromGitleaks(report)
    expect(findings).toEqual([{ job: 'secrets', rule: 'github-pat', file: 'apps/x/config.ts' }])
    expect(JSON.stringify(findings)).not.toContain(SECRET)
  })

  it('an empty report is no findings; a map is not a gitleaks report', () => {
    expect(fromGitleaks([])).toEqual([])
    expect(() => fromGitleaks({})).toThrow('not a gitleaks JSON report')
  })
})

describe('fromTrivy', () => {
  it('keeps failed misconfigurations with their id and target', () => {
    const report = {
      Results: [
        { Target: 'infra/tofu/modules/object-storage/main.tf', Misconfigurations: [
          { ID: 'AVD-AWS-0086', Status: 'FAIL', Severity: 'HIGH', Message: 'public bucket' },
          { ID: 'AVD-AWS-0090', Status: 'PASS', Severity: 'HIGH' },
        ] },
        { Target: 'infra/Dockerfile.api' },
      ],
    }
    expect(fromTrivy(report)).toEqual([{ job: 'iac', rule: 'AVD-AWS-0086', file: 'infra/tofu/modules/object-storage/main.tf' }])
    expect(fromTrivy({ Results: [] })).toEqual([])
    expect(fromTrivy({})).toEqual([])
    expect(() => fromTrivy([])).toThrow('not a Trivy JSON report')
  })
})

describe('output', () => {
  it('one line, at most 200 characters, no control characters', () => {
    expect(clean('a\nb\tc\u0007d')).toBe('a b c d')
    expect(clean('x'.repeat(500)).length).toBe(200)
    expect(clean(undefined)).toBe('')
  })

  it('normalise sorts and drops duplicates and fills empty fields', () => {
    expect(normalise([
      { job: 'sast', rule: 'b', file: 'z' },
      { job: 'sast', rule: 'a', file: 'z' },
      { job: 'sast', rule: 'a', file: 'z' },
      { job: 'iac', rule: '', file: '' },
    ])).toEqual([
      { job: 'iac', rule: '(no rule)', file: '(no file)' },
      { job: 'sast', rule: 'a', file: 'z' },
      { job: 'sast', rule: 'b', file: 'z' },
    ])
  })

  it('a table escapes pipes and backticks and says how many it left out', () => {
    const table = findingsTable([{ job: 'sast', rule: 'a|b', file: 'x`y' }, { job: 'sast', rule: 'c', file: 'd' }], 1)
    expect(table).toContain('`a\\|b`')
    expect(table).toContain("`x'y`")
    expect(table).toContain('and 1 more')
    expect(findingsTable([])).toBe('No findings.')
    expect(summarise('iac', [])).toContain('### iac: 0 findings')
  })

  it('writes and reads back a findings file, and refuses one with an unknown job', () => {
    const path = join(dir, 'f', 'sast.json')
    writeFindings(path, [{ job: 'sast', rule: 'r', file: 'f' }])
    expect(readFindings(path)).toEqual([{ job: 'sast', rule: 'r', file: 'f' }])
    const bad = join(dir, 'bad.json')
    writeFileSync(bad, JSON.stringify([{ job: 'deploy', rule: 'r', file: 'f' }]))
    expect(() => readFindings(bad)).toThrow('without a known job')
  })
})

describe('the command', () => {
  const script = resolve(import.meta.dir, '..', 'findings.ts')
  const run = (...args: string[]) => Bun.spawnSync(['bun', script, ...args], { env: { ...process.env, GITHUB_STEP_SUMMARY: join(dir, 'summary.md') } })

  it('writes the findings and the job summary', () => {
    const input = join(dir, 'semgrep.json')
    writeFileSync(input, JSON.stringify({ results: [{ check_id: 'security.semgrep.html-without-sanitiser', path: 'apps/web/src/a.tsx' }] }))
    const result = run('semgrep', 'custom-rules', input, join(dir, 'out', 'custom-rules.json'))
    expect(result.exitCode).toBe(0)
    expect(JSON.parse(readFileSync(join(dir, 'out', 'custom-rules.json'), 'utf-8'))).toEqual([{ job: 'custom-rules', rule: 'html-without-sanitiser', file: 'apps/web/src/a.tsx' }])
    expect(readFileSync(join(dir, 'summary.md'), 'utf-8')).toContain('### custom-rules: 1 finding')
  })

  it('exits 2 when the tool wrote no report or a broken one, so the job cannot pass', () => {
    const missing = run('gitleaks', 'secrets', join(dir, 'nothing.json'), join(dir, 'out', 'secrets.json'))
    expect(missing.exitCode).toBe(2)
    expect(missing.stderr.toString()).toContain('the tool did not write its report')
    const broken = join(dir, 'broken.json')
    writeFileSync(broken, '{"results": [')
    expect(run('semgrep', 'sast', broken, join(dir, 'out', 'sast.json')).exitCode).toBe(2)
  })

  it('exits 64 on a wrong format or job', () => {
    expect(run('zap', 'sast', 'a', 'b').exitCode).toBe(64)
    expect(run('semgrep', 'lint', 'a', 'b').exitCode).toBe(64)
  })
})
