/**
 * SYNC-1.1: which paths a code link covers (specs/design-docs/linking.ts), and how `list_linked_documents` groups the
 * links it found by document (mcp/tools/list-linked-documents.ts). Pure; the queries are tested on PostgreSQL in
 * test/mcp-push-changes.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { groupCovering, groupRules, ofReleaseFirst } from '../../../mcp/tools/list-linked-documents.ts'
import type { TouchedEvidence } from '../../rule-evidence/touched.ts'
import { linkCovers, normaliseRepoPath, targetsCovering, type CoveringLink } from '../linking.ts'

describe('normaliseRepoPath', () => {
  test('drops a leading / or ./, empty and . segments; keeps case, spaces, other scripts and emoji', () => {
    expect(normaliseRepoPath('src/api/limits.ts')).toBe('src/api/limits.ts')
    expect(normaliseRepoPath('/src/api/limits.ts')).toBe('src/api/limits.ts')
    expect(normaliseRepoPath('./src//api/./limits.ts/')).toBe('src/api/limits.ts')
    expect(normaliseRepoPath('Docs/My File.md')).toBe('Docs/My File.md')
    expect(normaliseRepoPath('docs/ドキュメント/😀.md')).toBe('docs/ドキュメント/😀.md')
  })

  test('null for an empty path, a path of slashes and dots, and one that climbs', () => {
    expect(normaliseRepoPath('')).toBeNull()
    expect(normaliseRepoPath('/')).toBeNull()
    expect(normaliseRepoPath('./.')).toBeNull()
    expect(normaliseRepoPath('../etc/passwd')).toBeNull()
    expect(normaliseRepoPath('src/../../x')).toBeNull()
  })
})

describe('linkCovers and targetsCovering', () => {
  test('a file link covers the file; a folder link the files below it at any depth; never a name that only starts the same', () => {
    expect(linkCovers('src/api/limits.ts', 'src/api/limits.ts')).toBe('file')
    expect(linkCovers('src/api', 'src/api/limits.ts')).toBe('folder')
    expect(linkCovers('src/api', 'src/api/v2/rate.ts')).toBe('folder')
    expect(linkCovers('src/api', 'src/apiary.ts')).toBeNull()
    expect(linkCovers('src/api', 'src/api')).toBe('file')
    expect(linkCovers('src/api/limits.ts', 'src/api')).toBeNull()
    expect(linkCovers('Src/api', 'src/api/x.ts')).toBeNull()
    // RPO-11: a link to a submodule's folder is one to its whole repository
    expect([linkCovers('', 'src/api/x.ts'), linkCovers('', 'README.md')]).toEqual(['folder', 'folder'])
  })

  test('the targets that may cover a path: the path, then each folder above it', () => {
    expect(targetsCovering('a/b/c.ts')).toEqual(['a/b/c.ts', 'a/b', 'a'])
    expect(targetsCovering('README.md')).toEqual(['README.md'])
    expect(targetsCovering('docs/ドキュメント/😀.md')).toEqual(['docs/ドキュメント/😀.md', 'docs/ドキュメント', 'docs'])
  })
})

const link = (documentId: string, target: string, over: Partial<CoveringLink> = {}): CoveringLink => ({
  documentId,
  kind: 'system_design',
  title: `Document ${documentId}`,
  specSlug: null,
  specTitle: null,
  target,
  lineFrom: null,
  lineTo: null,
  status: 'ok',
  releaseId: null,
  ...over,
})

describe('groupCovering', () => {
  test('groups by document in the links order: file and folder matches, line anchors, and the given paths no link covers', () => {
    const out = groupCovering(
      [
        link('d1', 'src/api/limits.ts', { lineFrom: 12, lineTo: 20 }),
        link('d1', 'src/api'),
        link('d2', 'src/api/limits.ts', { kind: 'requirements', specSlug: 'rate-limits', specTitle: 'Rate limits', status: 'missing' }),
        link('d3', 'docs/never.md'),
      ],
      ['src/api/limits.ts', './src/api/v2/rate.ts', '/README.md', 'src/apiary.ts'],
    )
    expect(out.truncated).toBe(false)
    expect(out.unlinkedPaths).toEqual(['README.md', 'src/apiary.ts'])
    expect(out.documents.map((d) => [d.link.documentId, d.links])).toEqual([
      [
        'd1',
        [
          { target: 'src/api/limits.ts', match: 'file', lines: { from: 12, to: 20 }, status: 'ok', paths: ['src/api/limits.ts'], pathCount: 1 },
          { target: 'src/api', match: 'folder', lines: null, status: 'ok', paths: ['src/api/limits.ts', 'src/api/v2/rate.ts'], pathCount: 2 },
        ],
      ],
      ['d2', [{ target: 'src/api/limits.ts', match: 'file', lines: null, status: 'missing', paths: ['src/api/limits.ts'], pathCount: 1 }]],
    ])
  })

  test('a path given twice (written two ways) is counted once; two links to the same place and lines are one entry', () => {
    const out = groupCovering([link('d1', 'a.ts'), link('d1', 'a.ts'), link('d1', 'a.ts', { lineFrom: 3, lineTo: null })], ['a.ts', '/a.ts', './a.ts'])
    expect(out.documents).toHaveLength(1)
    expect(out.documents[0]!.links.map((l) => [l.lines, l.paths])).toEqual([
      [null, ['a.ts']],
      [{ from: 3, to: null }, ['a.ts']],
    ])
    expect(out.unlinkedPaths).toEqual([])
  })

  test('limits: documents past the limit are cut (truncated) but their paths still count as linked; links per document; paths per link with the full count', () => {
    const limits = { documents: 2, links: 2, pathsPerLink: 3 }
    const paths = Array.from({ length: 5 }, (_, i) => `src/f${i}.ts`)
    const out = groupCovering(
      [link('d1', 'src'), link('d1', 'src/f0.ts'), link('d1', 'src/f1.ts'), link('d2', 'src/f2.ts'), link('d3', 'src/f4.ts'), link('d3', 'lib')],
      [...paths, 'lib/x.ts'],
      limits,
    )
    expect(out.truncated).toBe(true)
    expect(out.documents.map((d) => d.link.documentId)).toEqual(['d1', 'd2'])
    expect(out.documents[0]!.links.map((l) => [l.target, l.paths, l.pathCount])).toEqual([
      ['src', ['src/f0.ts', 'src/f1.ts', 'src/f2.ts'], 5],
      ['src/f0.ts', ['src/f0.ts'], 1],
    ])
    // d3 was cut, yet lib/x.ts is linked (by d3)
    expect(out.unlinkedPaths).toEqual([])
  })

  test('no links, or paths that are not paths: nothing listed, every real path unlinked', () => {
    expect(groupCovering([], ['a.ts', '../b.ts', ''])).toEqual({ documents: [], unlinkedPaths: ['a.ts'], truncated: false })
  })
})

describe('groupRules (RUL-1.2)', () => {
  const piece = (documentId: string, anchor: string, over: Partial<TouchedEvidence> = {}): TouchedEvidence => ({
    documentId, kind: 'feature', title: `Title of ${documentId}`, specSlug: null, specTitle: null, releaseId: null, anchor, anchorText: `Words of ${anchor}`, repository: 'acme/app', path: 'src/a.ts', lineFrom: 3, lineTo: 4, state: 'checked', commit: 'a'.repeat(40), nowPath: null, nowFrom: null, nowTo: null, ...over,
  })

  test('each rule once with its places in the code, by document; what stands in the place of changed lines beside them', () => {
    const out = groupRules([piece('d1', 'REQ-A-001'), piece('d1', 'REQ-A-001', { lineFrom: 9, lineTo: 9, state: 'changed', nowPath: 'src/b.ts', nowFrom: 1, nowTo: 2 }), piece('d1', 'REQ-A-002', { state: 'gone' }), piece('d2', 'REQ-A-001')])
    expect([...out.keys()]).toEqual(['d1', 'd2'])
    expect(out.get('d1')!.ruleCount).toBe(2)
    expect(out.get('d1')!.rules.map((r) => [r.id, r.text, r.code.map((c) => [c.from, c.to, c.state, c.now])])).toEqual([
      ['REQ-A-001', 'Words of REQ-A-001', [[3, 4, 'checked', null], [9, 9, 'changed', { path: 'src/b.ts', from: 1, to: 2 }]]],
      ['REQ-A-002', 'Words of REQ-A-002', [[3, 4, 'gone', null]]],
    ])
  })

  test('limits: the rules of a document with the count of all, the places of a rule, the words of a rule by whole characters', () => {
    const many = Array.from({ length: SPECS_MCP_LIMITS.linkingRulesPerDocument + 5 }, (_, i) => piece('d1', `REQ-A-${i}`))
    const out = groupRules([...many, ...Array.from({ length: SPECS_MCP_LIMITS.linkingCodePerRule + 3 }, () => piece('d2', 'REQ-B-1', { anchorText: '😀'.repeat(SPECS_MCP_LIMITS.linkingRuleChars + 1) }))])
    expect([out.get('d1')!.rules.length, out.get('d1')!.ruleCount]).toEqual([SPECS_MCP_LIMITS.linkingRulesPerDocument, SPECS_MCP_LIMITS.linkingRulesPerDocument + 5])
    const [rule] = out.get('d2')!.rules
    expect(rule!.code.length).toBe(SPECS_MCP_LIMITS.linkingCodePerRule)
    expect(rule!.text).toBe(`${'😀'.repeat(SPECS_MCP_LIMITS.linkingRuleChars / 2 - 1)}…`)
  })
})

describe('ofReleaseFirst (RPO-14)', () => {
  const rule = (documentId: string, path: string, releaseId: string | null): TouchedEvidence => ({ documentId, releaseId, path, nowPath: null }) as TouchedEvidence

  test("a path that a document of the release links or has a rule on is that document's; the documents about today answer for the others", () => {
    const out = ofReleaseFirst(
      [link('today', 'src'), link('five', 'src/api', { releaseId: 'r5' })],
      [rule('today', 'src/api/a.ts', null), rule('today', 'src/b.ts', null), rule('five', 'lib/c.ts', 'r5')],
      ['./src/api/a.ts', 'src/b.ts', 'lib/c.ts', 'docs/none.md'],
    )
    expect(out.release.paths).toEqual(['src/api/a.ts', 'lib/c.ts'])
    expect([out.release.links, out.release.evidence].map((l) => l.map((x) => x.documentId))).toEqual([['five'], ['five']])
    expect(out.today.paths).toEqual(['src/b.ts', 'docs/none.md'])
    expect(out.today.links.map((l) => l.documentId)).toEqual(['today'])
    expect(out.today.evidence.map((e) => e.path)).toEqual(['src/b.ts'])
  })

  test('without a document of the release, everything is as for the default branch', () => {
    const out = ofReleaseFirst([link('today', 'src')], [rule('today', 'src/a.ts', null)], ['src/a.ts', 'src/a.ts'])
    expect(out.release).toEqual({ links: [], evidence: [], paths: [] })
    expect([out.today.paths, out.today.evidence.length]).toEqual([['src/a.ts'], 1])
  })
})
