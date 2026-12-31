/** What five real scanners write (fixtures/README.md), read as a file that somebody sends (SCN-3): nothing is lost, and each finding says what it is and where. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { readSarif } from '../sarif.ts'

const read = (name: string) => {
  const bytes = readFileSync(join(import.meta.dir, 'fixtures', `${name}.sarif`))
  const [run, ...others] = readSarif(new Uint8Array(bytes))
  expect(others).toEqual([])
  const raw = JSON.parse(bytes.toString('utf8')).runs[0].results as Array<{ ruleId: string; locations: Array<{ physicalLocation: { region: { startLine: number } } }> }>
  return { run: run!, raw }
}

const TOOLS: Record<string, { tool: string; findings: number; one: object; severities: string[] }> = {
  bandit: { tool: 'Bandit', findings: 9, one: { rule: 'B324', severity: 'high', path: 'requests/auth.py', startLine: 205, cwe: [327], title: 'Use of weak SHA1 hash for security' }, severities: ['high', 'low'] },
  ruff: { tool: 'ruff', findings: 9, one: { rule: 'S101', path: '/tmp/sarif/src/urllib3-2.2.1/src/urllib3/util/ssltransport.py', startLine: 161 }, severities: ['high'] },
  flawfinder: { tool: 'Flawfinder', findings: 9, one: { rule: 'FF1017', severity: 'low', path: 'src/c/call_python.c', startLine: 287, cwe: [134] }, severities: ['high', 'low'] },
  gosec: { tool: 'gosec', findings: 34, one: { rule: 'G305', path: 'tar.go', cwe: [22], severity: 'medium', title: 'File traversal when extracting zip/tar archive' }, severities: ['high', 'low', 'medium'] },
  zizmor: { tool: 'zizmor', findings: 8, one: { rule: 'zizmor/unpinned-uses', path: '.github/workflows/security.yml', severity: 'high', confidence: 'likely' }, severities: ['high', 'medium'] },
}

describe('files of real scanners', () => {
  for (const [name, wanted] of Object.entries(TOOLS)) {
    test(name, () => {
      const { run, raw } = read(name)
      expect([run.source, run.findings.length, raw.length]).toEqual([wanted.tool, wanted.findings, wanted.findings])
      expect(run.findings.map(({ rule, startLine }) => [rule, startLine])).toEqual(raw.map(({ ruleId, locations }) => [ruleId, locations[0]!.physicalLocation.region.startLine]))
      expect(run.findings).toContainEqual(expect.objectContaining(wanted.one))
      expect([...new Set(run.findings.map(({ severity }): string => severity))].sort()).toEqual(wanted.severities)
      for (const { title, path } of run.findings) {
        expect(title.length).toBeGreaterThan(5)
        expect(title).not.toMatch(/^(?:[A-Z]+\d+|zizmor\/.*)$/)
        // a title is a whole sentence, and not cut after "e.g."
        expect(title).not.toMatch(/\((?:e\.g|i\.e)\.?$/)
        expect(path).not.toMatch(/^file:/)
      }
    })
  }
})
