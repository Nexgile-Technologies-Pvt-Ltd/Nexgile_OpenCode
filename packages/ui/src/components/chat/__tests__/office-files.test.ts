import { describe, expect, it } from 'bun:test'
import { formatFileSize, officeFileKind, turnOfficeFiles } from '../office-files'

describe('turnOfficeFiles', () => {
  it('counts a Write of an Office path', () => {
    expect(turnOfficeFiles([{ type: 'tool', toolName: 'Write', toolInput: { file_path: '/w/notes.docx' } }])).toEqual(['/w/notes.docx'])
  })

  it('reads the output path of a bundled tool command', () => {
    const files = turnOfficeFiles([
      { type: 'tool', toolName: 'Bash', toolInput: { command: 'xlsx-tool build /w/out.xlsx --spec spec.json' } },
      { type: 'tool', toolName: 'Bash', toolInput: { command: 'docx-tool create -o "/w/My report.docx"' } },
      { type: 'tool', toolName: 'Bash', toolInput: { command: 'pptx-tool --output=/w/deck.pptx' } },
    ])
    expect(files).toEqual(['/w/out.xlsx', '/w/My report.docx', '/w/deck.pptx'])
  })

  it('reads a path the step says it saved', () => {
    const files = turnOfficeFiles([
      { type: 'tool', toolName: 'Bash', toolInput: { command: 'python3 make.py' }, content: 'Document created: /w/t.docx.\nok' },
    ])
    expect(files).toEqual(['/w/t.docx'])
  })

  it('leaves out files only read, failed steps, relative paths and duplicates', () => {
    const files = turnOfficeFiles([
      { type: 'tool', toolName: 'Bash', toolInput: { command: 'markitdown /w/report.docx' }, content: '# Report' },
      { type: 'tool', toolName: 'Bash', toolInput: { command: 'xlsx-tool read /w/data.xlsx' } },
      { type: 'tool', toolName: 'Write', toolInput: { file_path: '/w/bad.xlsx' }, status: 'error' },
      { type: 'tool', toolName: 'Write', toolInput: { file_path: 'rel.docx' } },
      { type: 'tool', toolName: 'Write', toolInput: { file_path: '/w/a.pptx' } },
      { type: 'tool', toolName: 'Bash', toolInput: { command: 'pptx-tool build /w/a.pptx' } },
      { type: 'text', content: 'Saved to /w/z.docx' },
    ])
    expect(files).toEqual(['/w/a.pptx'])
  })

  it('accepts Windows paths', () => {
    expect(turnOfficeFiles([{ type: 'tool', toolName: 'write', toolInput: { path: 'C:\\Users\\a\\q.xlsx' } }])).toEqual(['C:\\Users\\a\\q.xlsx'])
  })
})

describe('officeFileKind and formatFileSize', () => {
  it('names the kind and the size', () => {
    expect(officeFileKind('/a/B.XLSX')).toBe('xlsx')
    expect(officeFileKind('/a/b.pdf')).toBeNull()
    expect(formatFileSize(512)).toBe('512 B')
    expect(formatFileSize(18 * 1024)).toBe('18 KB')
    expect(formatFileSize(2.4 * 1024 * 1024)).toBe('2.4 MB')
  })
})
