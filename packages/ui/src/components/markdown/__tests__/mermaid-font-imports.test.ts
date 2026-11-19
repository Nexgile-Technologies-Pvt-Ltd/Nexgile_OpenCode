import { describe, expect, it } from 'bun:test'
import { renderMermaidSVG } from 'beautiful-mermaid'
import { withoutMermaidFontImports } from '../mermaid-source'

describe('withoutMermaidFontImports', () => {
  it('takes the web-font imports out of a rendered diagram and keeps the rest', () => {
    const svg = renderMermaidSVG('flowchart LR\n  A --> B', { bg: 'white', fg: 'black' })
    expect(svg).toContain('@import')
    const clean = withoutMermaidFontImports(svg)
    expect(clean).not.toContain('@import')
    expect(clean).not.toContain('fonts.googleapis.com')
    expect(clean).toContain('<svg')
    expect(clean).toContain('>A<')
  })

  it('handles quoted and unquoted urls', () => {
    expect(withoutMermaidFontImports(`<style>@import url('https://x/a.css');@import url("https://x/b.css");@import url(https://x/c.css); text{}</style>`)).toBe('<style> text{}</style>')
  })
})
