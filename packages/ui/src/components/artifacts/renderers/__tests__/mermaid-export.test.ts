import { describe, expect, it } from 'bun:test'
import { MERMAID_EXPORT_COLORS, mermaidExportSvg } from '../mermaid-export'
import { ARTIFACT_COLOR_TOKENS } from '@nexgile/shared/artifacts/design-tokens'

describe('mermaidExportSvg (ART-18)', () => {
  it('draws the diagram with its colours written out, for a picture', () => {
    const svg = mermaidExportSvg('---\ntitle: Login\n---\nflowchart LR\n  A[Sign in] --> B[Home]\n', 'dark')
    expect(svg).toStartWith('<svg')
    expect(svg).toContain('Sign in')
    expect(svg).toContain(MERMAID_EXPORT_COLORS.dark.bg)
    expect(svg).toContain(`--bg:${ARTIFACT_COLOR_TOKENS.dark.paper}`)
    expect(svg).not.toContain('@import')
    expect(svg).not.toContain('https:')
  })

  it('throws the parser error for a diagram that does not draw', () => {
    expect(() => mermaidExportSvg('loginflow\n  a --> b')).toThrow('Invalid mermaid header')
  })
})
