/**
 * ART-36 (#269): what each artifact type exports to, and how its files are named.
 */

import { describe, expect, it } from 'bun:test'
import { ARTIFACT_TYPES } from '@nexgile/core/types'
import {
  ARTIFACT_EXPORTS,
  artifactCopyKind,
  artifactExportExtension,
  artifactExportFileName,
  artifactExportFormats,
  artifactExportMime,
  artifactExportPart,
  artifactExportPolicyFormat,
  isArtifactExportFormat,
  isServerBuiltExport,
  isTextExportExtension,
} from '../export-formats.ts'

describe('ARTIFACT_EXPORTS', () => {
  it('names the formats of the issue for every type', () => {
    expect(Object.keys(ARTIFACT_EXPORTS).sort()).toEqual([...ARTIFACT_TYPES].sort())
    expect(ARTIFACT_EXPORTS).toEqual({
      doc: ['md', 'pdf', 'docx', 'html'],
      code: ['file'],
      html: ['html', 'pdf'],
      svg: ['svg', 'png'],
      mermaid: ['svg', 'png', 'mmd'],
      slides: ['pptx', 'pdf', 'png'],
      design: ['png', 'svg', 'pdf', 'pptx'],
      sheet: ['xlsx', 'csv'],
      data: ['png', 'svg', 'csv'],
      whiteboard: ['png', 'svg', 'pdf'],
      app: ['html', 'pdf', 'file'],
    })
  })

  it('checks a format against the type', () => {
    expect(isArtifactExportFormat('doc', 'docx')).toBe(true)
    expect(isArtifactExportFormat('code', 'pdf')).toBe(false)
    expect(isArtifactExportFormat('nope', 'md')).toBe(false)
    expect(artifactExportFormats('nope')).toEqual([])
  })
})

describe('file names and kinds', () => {
  it("a code artifact's own file takes its language's extension, also for the policy", () => {
    expect(artifactExportExtension('file', 'python')).toBe('py')
    expect(artifactExportExtension('file', 'typescript')).toBe('ts')
    expect(artifactExportPolicyFormat('file', 'python')).toBe('py')
    expect(artifactExportPolicyFormat('pdf')).toBe('pdf')
  })

  it('names files from the artifact, with the part after it', () => {
    expect(artifactExportFileName('Q3 review', 'pdf')).toBe('Q3 review.pdf')
    expect(artifactExportFileName('Q3 review', 'png', 'slide 2')).toBe('Q3 review - slide 2.png')
    expect(artifactExportFileName('a/b:c*?', 'md')).toBe('a b c.md')
    expect(artifactExportFileName('...', 'md')).toBe('artifact.md')
    expect(artifactExportFileName('x'.repeat(200), 'md')).toBe(`${'x'.repeat(80)}.md`)
  })

  it('knows which exports write a file per part', () => {
    expect(artifactExportPart('slides', 'png')).toBe('slide')
    expect(artifactExportPart('slides', 'pdf')).toBeNull()
    expect(artifactExportPart('design', 'svg')).toBe('frame')
    expect(artifactExportPart('sheet', 'csv')).toBe('sheet')
    expect(artifactExportPart('data', 'png')).toBe('chart')
    expect(artifactExportPart('data', 'csv')).toBe('table')
  })

  it('builds text, DOCX and XLSX on the server; drawn formats need the app', () => {
    for (const format of ['md', 'html', 'file', 'mmd', 'docx', 'xlsx', 'csv'] as const) expect(isServerBuiltExport('doc', format)).toBe(true)
    expect(isServerBuiltExport('svg', 'svg')).toBe(true)
    expect(isServerBuiltExport('mermaid', 'svg')).toBe(false)
    for (const format of ['pdf', 'png', 'pptx'] as const) expect(isServerBuiltExport('slides', format)).toBe(false)
  })

  it('gives MIME types and which files are text', () => {
    expect(artifactExportMime('docx')).toContain('wordprocessingml')
    expect(artifactExportMime('py')).toBe('text/plain')
    expect(isTextExportExtension('csv')).toBe(true)
    expect(isTextExportExtension('PNG')).toBe(false)
  })

  it('copies Markdown for a doc, the source for code, a PNG for visual types', () => {
    expect(artifactCopyKind('doc')).toBe('markdown')
    expect(artifactCopyKind('code')).toBe('source')
    expect(artifactCopyKind('sheet')).toBe('source')
    for (const type of ['svg', 'mermaid', 'slides', 'design', 'data', 'whiteboard']) expect(artifactCopyKind(type)).toBe('png')
  })
})
