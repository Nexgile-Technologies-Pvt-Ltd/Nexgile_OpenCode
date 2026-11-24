/**
 * A workstream's Files row shows what each file is: an image its picture, a Markdown or other text
 * file its title and first lines, anything else (or a preview not read) its extension. Before, every
 * file showed only its extension ("JPG").
 */
import { describe, expect, it } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { FileGalleryCard } from '../FileGalleryCard'
import {
  fileExtension,
  fileExtensionLabel,
  filePreviewKind,
  TEXT_PREVIEW_MAX_BYTES,
} from '../file-preview'

describe('what a file card previews', () => {
  it('an image is a picture, a text file its lines, anything else its extension', () => {
    for (const name of ['2026-11-24T10-20-25-220Z-calculator-desktop.jpg', 'shot.PNG', 'a.jpeg', 'b.webp', 'c.gif', 'd.svg']) {
      expect(filePreviewKind(name)).toBe('image')
    }
    for (const name of ['README.md', 'notes.markdown', 'data.csv', 'out.json', 'app.tsx', 'run.log']) {
      expect(filePreviewKind(name, 1200)).toBe('text')
    }
    for (const name of ['report.pdf', 'deck.pptx', 'sheet.xlsx', 'archive.zip', 'Makefile', '.env']) {
      expect(filePreviewKind(name)).toBe('other')
    }
  })

  it('a large text file shows its extension rather than being read for its first lines', () => {
    expect(filePreviewKind('huge.log', TEXT_PREVIEW_MAX_BYTES)).toBe('text')
    expect(filePreviewKind('huge.log', TEXT_PREVIEW_MAX_BYTES + 1)).toBe('other')
  })

  it('reads the extension from the name only, never a folder or a leading dot', () => {
    expect(fileExtension('C:\\Users\\me\\out.v2\\notes.MD')).toBe('md')
    expect(fileExtension('/srv/out.v2/Makefile')).toBe('')
    expect(fileExtension('.gitignore')).toBe('')
    expect(fileExtensionLabel('photo.jpeg')).toBe('JPEG')
    expect(fileExtensionLabel('book.markdown')).toBe('MARKD')
  })
})

describe('FileGalleryCard', () => {
  const card = (preview: React.ComponentProps<typeof FileGalleryCard>['preview'], name = 'calculator-desktop.jpg', extension = 'JPG') =>
    renderToStaticMarkup(<FileGalleryCard name={name} preview={preview} extension={extension} when="2 h ago" />)

  it('an image fills the well with its picture', () => {
    const html = card({ kind: 'image', src: 'data:image/png;base64,AAAA' })
    expect(html).toContain('data-preview-kind="image"')
    expect(html).toContain('<img src="data:image/png;base64,AAAA"')
    expect(html).not.toContain('data-preview="extension"')
    expect(html).toContain('calculator-desktop.jpg')
    expect(html).toContain('2 h ago')
    expect(html).toContain('aria-label="calculator-desktop.jpg, 2 h ago"')
  })

  it('an image not read yet, or that could not be read, shows its extension', () => {
    const html = card({ kind: 'image' })
    expect(html).toContain('data-preview-kind="extension"')
    expect(html).not.toContain('<img')
    expect(html).toContain('>JPG<')
  })

  it('a Markdown file shows its title and first lines on a paper sheet', () => {
    const html = card({ kind: 'text', text: '# Calculator test report\n\nAll 33 buttons work.\n\n- sqrt(16)+5! is 124\n' }, 'report.md', 'MD')
    expect(html).toContain('data-preview-kind="text"')
    expect(html).toContain('data-testid="file-card-title">Calculator test report<')
    expect(html).toContain('All 33 buttons work.')
    expect(html).toContain('sqrt(16)+5! is 124')
    expect(html).toContain('>MD<')
  })

  it('a text file with no heading is titled by its name', () => {
    const html = card({ kind: 'text', text: 'a,b\n1,2\n' }, 'data.csv', 'CSV')
    expect(html).toContain('data-testid="file-card-title">data.csv<')
  })

  it('anything else shows its extension', () => {
    const html = card({ kind: 'other' }, 'report.pdf', 'PDF')
    expect(html).toContain('data-preview-kind="extension"')
    expect(html).toContain('>PDF<')
  })
})
