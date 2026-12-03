/**
 * SPC-13 step 7: an archive holds what an export would commit, at the same paths and with the same bytes, and the same
 * documents give the same zip.
 */
import { describe, expect, test } from 'bun:test'
import { createWorkflowState } from '@nexgile/spec-model'
import { unzipSync } from 'fflate'
import { zipFiles } from '../archive.ts'
import { exportFiles } from '../export.ts'
import { gitBlobSha } from '../git-host.ts'
import type { LayoutSpec } from '../layout.ts'

const ROOTS = { specsRoot: '.nexgile/specs', steeringRoot: '.nexgile/steering' }

const spec: LayoutSpec = {
  id: 'spec-1',
  slug: 'login',
  title: 'Login',
  type: 'feature',
  workflow: { ...createWorkflowState('requirements-first', { now: '2026-12-01T10:00:00.000Z' }), sessionId: 'desktop' },
  documents: [
    { id: 'r', kind: 'requirements', name: null, markdown: '# Requirements\n\nÜnïcödé ✓\r\n', revision: 2 },
    { id: 'd', kind: 'design', name: null, markdown: '# Design\n', revision: 1 },
    { id: 't', kind: 'tasks', name: null, markdown: '- [x] 1. Done\n- [ ] 2. Next\n', revision: 5 },
  ],
}
const product = { id: 'p', kind: 'product' as const, name: 'product', markdown: '---\ninclusion: always\n---\n# Product\n', revision: 1 }

describe('archives', () => {
  test("the zip's entries are the export's files: same paths, same bytes (blob shas), workflow.json included", () => {
    const files = exportFiles(ROOTS, { specs: [spec], projectDocs: [product] })
    const unzipped = unzipSync(zipFiles(files))
    expect(Object.keys(unzipped).sort()).toEqual(files.map((f) => f.path))
    expect(Object.keys(unzipped)).toContain('.nexgile/specs/login/workflow.json')
    for (const f of files) expect(gitBlobSha(unzipped[f.path]!)).toBe(gitBlobSha(f.content))
  })

  test('the same documents give the same bytes', () => {
    const files = exportFiles(ROOTS, { specs: [spec], projectDocs: [] })
    const a = zipFiles(files)
    const b = zipFiles(exportFiles(ROOTS, { specs: [structuredClone(spec)], projectDocs: [] }))
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true)
  })

  test('an empty selection is an empty zip', () => {
    expect(Object.keys(unzipSync(zipFiles([])))).toEqual([])
  })
})
