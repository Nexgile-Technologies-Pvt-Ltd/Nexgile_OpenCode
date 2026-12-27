/**
 * EDT-6's one-file download (`combineDocuments`): the title, the contents and their anchors, the headings shifted
 * down, front matter left out, and every block the shift does not touch written as it was.
 */
import { describe, expect, it } from 'bun:test'
import { HeadingAnchors, combineDocuments, type CombinedDocument } from '../combine.ts'
import { parseSpecMarkdown } from '../codec.ts'
import { N } from '../nodes.ts'

const design = (title: string, markdown: string): CombinedDocument => ({ title, kind: 'system_design', markdown })
const base = { title: 'Checkout: Design', subtitle: 'Downloaded on 2026-12-19: 2 documents.', contentsHeading: 'Contents' }

/** Every heading of a file with its level, as the codec reads them. */
function headings(markdown: string): string[] {
  const out: string[] = []
  const visit = (node: { type?: string; attrs?: Record<string, unknown>; content?: unknown[]; text?: string }) => {
    if (node.type === N.heading) out.push(`${'#'.repeat(Number(node.attrs?.level))} ${(node.content as { text?: string }[] | undefined)?.map((c) => c.text ?? '').join('') ?? ''}`)
    for (const child of (node.content ?? []) as (typeof node)[]) visit(child)
  }
  visit(parseSpecMarkdown(markdown, 'design').doc as never)
  return out
}

describe('HeadingAnchors', () => {
  it('is github-slugger’s rule: lower case, punctuation out, spaces as dashes, a count after a repeat', () => {
    const a = new HeadingAnchors()
    expect(a.next('Rate limits')).toBe('rate-limits')
    expect(a.next('Rate limits')).toBe('rate-limits-1')
    expect(a.next('Rate limits')).toBe('rate-limits-2')
    expect(a.next('rate-limits-1')).toBe('rate-limits-1-1')
    expect(a.next('API: v2 (draft)!')).toBe('api-v2-draft')
    expect(a.next('Émigré café_menu')).toBe('émigré-café_menu')
    expect(a.next('  spaced  out ')).toBe('spaced--out')
  })
})

describe('combineDocuments', () => {
  it('a title, the date line, the contents linking each document’s heading, then the documents with their headings one level down', () => {
    const file = combineDocuments({
      ...base,
      items: [design('Payments overview', '# Payments overview\n\nWhy it exists.\n\n## Limits\n\nAt most 100.\n'), design('Ledger', '# Ledger service\n\n### Tables\n\nOne.\n')],
    })
    expect(file.markdown).toBe(
      [
        '# Checkout: Design',
        '',
        '_Downloaded on 2026-12-19: 2 documents._',
        '',
        '## Contents',
        '',
        '- [Payments overview](#payments-overview)',
        '- [Ledger](#ledger-service)',
        '',
        '## Payments overview',
        '',
        'Why it exists.',
        '',
        '### Limits',
        '',
        'At most 100.',
        '',
        '## Ledger service',
        '',
        '#### Tables',
        '',
        'One.',
        '',
      ].join('\n'),
    )
    expect(file.documents).toBe(2)
  })

  it('every contents link points at a heading of the file, and every anchor is unique', () => {
    const file = combineDocuments({
      ...base,
      items: [design('Contents', '# Contents\n\nSame name as the contents.\n'), design('A', '# Overview\n\n## Overview\n'), design('B', '# Overview\n')],
    })
    const anchors = new HeadingAnchors()
    const all = headings(file.markdown).map((h) => anchors.next(h.replace(/^#+ /, '')))
    expect(new Set(all).size).toBe(all.length)
    for (const entry of file.contents) expect(all).toContain(entry.anchor)
    expect(file.contents.map((c) => c.anchor)).toEqual(['contents-1', 'overview', 'overview-2'])
  })

  it('a document without a `#` title gets its name as one; an empty document is its heading alone', () => {
    const file = combineDocuments({ ...base, items: [design('Notes', 'Text first.\n\n## A part\n'), design('Empty', '')] })
    expect(headings(file.markdown)).toEqual(['# Checkout: Design', '## Contents', '## Notes', '### A part', '## Empty'])
  })

  it('leaves front matter out and keeps the other blocks byte for byte, CRLF as LF', () => {
    const markdown = '---\ninclusion: always\n---\n\n# Product\r\n\r\nSome  *starred*  text\r\nover two lines.\r\n\r\n```ts\r\nconst a = 1\r\n```\r\n'
    const file = combineDocuments({ ...base, items: [{ title: 'Product', kind: 'product', markdown }] })
    expect(file.markdown).not.toContain('inclusion')
    expect(file.markdown).not.toContain('\r')
    expect(file.markdown).toContain('## Product\n\nSome  *starred*  text\nover two lines.\n\n```ts\nconst a = 1\n```\n')
  })

  it('a setext heading moved down is written `###`, and a heading never goes past `######`', () => {
    const file = combineDocuments({ ...base, items: [design('Doc', 'Title\n=====\n\nPart\n----\n\n###### Deepest\n')] })
    expect(file.markdown).toContain('## Title\n\n### Part\n\n###### Deepest\n')
  })

  it('specs: each spec under its own `##` heading, its documents two levels down, the contents nested', () => {
    const file = combineDocuments({
      ...base,
      title: 'Checkout: Specs',
      items: [
        {
          title: 'Dark mode toggle',
          documents: [
            { title: 'Requirements', kind: 'requirements', markdown: '# Requirements Document\n\n## Introduction\n\nIt toggles.\n' },
            { title: 'Tasks', kind: 'tasks', markdown: '- [ ] 1. Build it\n' },
          ],
        },
        { title: 'Search', documents: [{ title: 'Requirements', kind: 'requirements', markdown: '# Requirements Document\n' }] },
      ],
    })
    expect(headings(file.markdown)).toEqual([
      '# Checkout: Specs',
      '## Contents',
      '## Dark mode toggle',
      '### Requirements Document',
      '#### Introduction',
      '### Tasks',
      '## Search',
      '### Requirements Document',
    ])
    expect(file.contents).toEqual([
      { depth: 0, title: 'Dark mode toggle', anchor: 'dark-mode-toggle' },
      { depth: 1, title: 'Requirements', anchor: 'requirements-document' },
      { depth: 1, title: 'Tasks', anchor: 'tasks' },
      { depth: 0, title: 'Search', anchor: 'search' },
      { depth: 1, title: 'Requirements', anchor: 'requirements-document-1' },
    ])
    expect(file.markdown).toContain('- [Dark mode toggle](#dark-mode-toggle)\n  - [Requirements](#requirements-document)\n  - [Tasks](#tasks)\n- [Search](#search)\n  - [Requirements](#requirements-document-1)\n')
    expect(file.markdown).toContain('### Tasks\n\n- [ ] 1. Build it\n')
    expect(file.documents).toBe(3)
  })

  it('DOC-7: a heading for each folder with its line, what is in it one level deeper, the numbers of the index before the titles', () => {
    const file = combineDocuments({
      ...base,
      items: [
        {
          folder: '1 Product',
          text: 'What it is *for*.',
          items: [
            { ...design('Overview', '# Overview\n\n## Goals\n'), number: '1.1' },
            { folder: '1.2 Selling', text: null, items: [{ title: '1.2.1 Checkout', documents: [design('Requirements', '# Requirements Document\n\n## Introduction\n\n### Detail\n\n#### More\n')] }] },
          ],
        },
        design('Notes', 'No title of its own.\n'),
      ],
    })
    expect(headings(file.markdown)).toEqual([
      '# Checkout: Design',
      '## Contents',
      '## 1 Product',
      '### 1.1 Overview',
      '#### Goals',
      '### 1.2 Selling',
      '#### 1.2.1 Checkout',
      '##### Requirements Document',
      '###### Introduction',
      // Markdown has six levels
      '###### Detail',
      '###### More',
      '## Notes',
    ])
    expect(file.contents).toEqual([
      { depth: 0, title: '1 Product', anchor: '1-product' },
      { depth: 1, title: '1.1 Overview', anchor: '11-overview' },
      { depth: 1, title: '1.2 Selling', anchor: '12-selling' },
      { depth: 2, title: '1.2.1 Checkout', anchor: '121-checkout' },
      { depth: 3, title: 'Requirements', anchor: 'requirements-document' },
      { depth: 0, title: 'Notes', anchor: 'notes' },
    ])
    // the line of a folder is words, not Markdown
    expect(file.markdown).toContain('## 1 Product\n\nWhat it is \\*for\\*.\n')
    expect(file.documents).toBe(3)
  })

  it('names that read as Markdown are escaped in headings and in the contents', () => {
    const file = combineDocuments({ ...base, title: '# Not *a* [title]', items: [design('Issue #', ''), design('**bold** [x](y)', 'text')] })
    const read = headings(file.markdown)
    expect(read[0]).toBe('# # Not *a* [title]')
    expect(read).toContain('## Issue #')
    expect(read).toContain('## **bold** [x](y)')
    const contents = parseSpecMarkdown(file.markdown, 'design').doc.content!.find((b) => b.type === N.bulletList)!
    const linkTexts = contents.content!.map((item) => item.content![0]!.content!.map((t) => t.text).join(''))
    expect(linkTexts).toEqual(['Issue #', '**bold** [x](y)'])
  })

  it('no documents: the title and its line, without a contents heading', () => {
    const file = combineDocuments({ ...base, subtitle: 'Downloaded on 2026-12-19: 0 documents.', items: [] })
    expect(file.markdown).toBe('# Checkout: Design\n\n_Downloaded on 2026-12-19: 0 documents._\n')
    expect(file.documents).toBe(0)
    expect(file.contents).toEqual([])
  })

  it('a document whose text has no last line end is parted from the next by an empty line, so that raw HTML does not take its heading', () => {
    const file = combineDocuments({ ...base, items: [design('A', '# A\n\n<details>\nmore\n</details>'), design('B', '# B\n\n1. one'), design('C', '# C\n\ntext')] })
    expect(file.markdown).toContain('</details>\n\n## B\n\n1. one\n\n## C\n\ntext\n')
    expect(headings(file.markdown)).toEqual(expect.arrayContaining(['## A', '## B', '## C']))
  })

  it('reads back as one document of the codec (the file is valid spec Markdown)', () => {
    const file = combineDocuments({ ...base, items: [design('A', '# A\n\n| a | b |\n| - | - |\n\n<div>raw</div>\n\n> quote\n')] })
    expect(() => parseSpecMarkdown(file.markdown, 'design')).not.toThrow()
    expect(file.markdown).toContain('| a | b |\n| - | - |\n\n<div>raw</div>\n\n> quote\n')
  })
})
