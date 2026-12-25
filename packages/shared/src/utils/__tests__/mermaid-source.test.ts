import { describe, expect, test } from 'bun:test'
import { renderMermaidSVG } from 'beautiful-mermaid'
import { normalizeMermaidSource } from '../mermaid-source'

describe('normalizeMermaidSource: semicolons of a flowchart (#1123)', () => {
  test('one statement a line', () => {
    expect(normalizeMermaidSource('graph TD; A[Phone]-->B[Mast]; B-->C;')).toBe('graph TD\n A[Phone] --> B[Mast]\n B --> C')
    expect(normalizeMermaidSource('graph TD;\nA-->B;\nB-->C;')).toBe('graph TD\nA --> B\nB --> C')
  })

  test('a semicolon in a label, on an arrow or in a comment stays', () => {
    const code = 'flowchart LR\nA["wait; go"] -->|x; y| B(a; b)\n%% one; two\nB --> C{x #59; y}'
    expect(normalizeMermaidSource(code)).toBe(code)
  })

  test('other diagrams are left alone', () => {
    const code = 'sequenceDiagram\nA->>B: one; two'
    expect(normalizeMermaidSource(code)).toBe(code)
  })

  test('the renderer draws every node of it', () => {
    const svg = renderMermaidSVG(normalizeMermaidSource('graph LR; A[Phone]-->B[Mast]; B-->C[Core]'))
    for (const label of ['Phone', 'Mast', 'Core']) expect(svg).toContain(label)
  })
})
