import { describe, expect, it } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { isEmptyTableHead } from '../Markdown'

/** Renders a table the way Markdown.tsx's thead does: an all-empty header row is left out. */
function render(markdown: string): string {
  return renderToStaticMarkup(
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ thead: ({ children, node }) => (isEmptyTableHead(node) ? null : <thead>{children}</thead>) }}>
      {markdown}
    </ReactMarkdown>,
  )
}

describe('isEmptyTableHead', () => {
  it('a key/value table written with an empty header row (`| | |`) draws no header', () => {
    const html = render('| | |\n| --- | --- |\n| **Status** | Draft |\n| **Severity** | SEV-1 |\n')
    expect(html).not.toContain('<thead')
    expect(html).toContain('<strong>Status</strong>')
    expect(html).toContain('SEV-1')
  })
  it('a header with any text keeps its row, even when some cells are empty', () => {
    expect(render('| Field | Value |\n| --- | --- |\n| a | b |\n')).toContain('<thead>')
    expect(render('| | Value |\n| --- | --- |\n| a | b |\n')).toContain('<thead>')
    expect(render('| `x` | |\n| --- | --- |\n| a | b |\n')).toContain('<thead>')
  })
  it('no node is not empty (nothing is hidden by mistake)', () => {
    expect(isEmptyTableHead(undefined)).toBe(false)
  })
})
