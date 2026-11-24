import { describe, expect, it } from 'bun:test'
import { checkMermaid } from '../content-checks'

describe('checkMermaid', () => {
  it('draws the types the app supports', async () => {
    for (const source of ['flowchart LR\n  A --> B', 'sequenceDiagram\n  A->>B: hi', 'stateDiagram-v2\n  [*] --> A', 'classDiagram\n  class A', 'erDiagram\n  A ||--o{ B : has', 'xychart-beta\n  x-axis [a, b]\n  bar [1, 2]']) {
      expect(await checkMermaid(source)).toEqual({ ok: true })
    }
  })

  it('refuses a type the app does not draw, naming the ones it does', async () => {
    for (const source of ['gantt\n  dateFormat YYYY-MM-DD\n  section A\n  Task :a1, 2026-01-05, 2026-01-30', 'timeline\n  2026 : launch', 'pie title X\n  "A" : 40']) {
      const result = await checkMermaid(source)
      expect(result.ok).toBe(false)
      expect(result.ok ? '' : result.message).toContain('The app does not draw this Mermaid diagram type')
      expect(result.ok ? '' : result.message).toContain('flowchart (graph), sequenceDiagram, stateDiagram-v2, classDiagram, erDiagram and xychart-beta')
    }
  })

  it('refuses a flowchart line that ends in an arrow, which the renderer would draw as the node alone', async () => {
    for (const [source, line] of [['flowchart LR\n  A -->', 'A -->'], ['graph TD\n  A --> B\n  B -- maybe -->', 'B -- maybe -->'], ['flowchart LR\n  A -->|yes|;', 'A -->|yes|'], ['flowchart LR\n  A -.->', 'A -.->']] as const) {
      const result = await checkMermaid(source)
      expect(result.ok).toBe(false)
      expect(result.ok ? '' : result.message).toContain(`("${line}") ends in an arrow with no node after it`)
    }
  })

  it('keeps edges with a target, labels and text that only look like arrows', async () => {
    for (const source of ['flowchart LR\n  A -->|yes| B', 'flowchart LR\n  A -- text --> B', 'flowchart LR\n  A & B --> C', 'flowchart LR\n  A["ends -->"] --> B', 'flowchart LR\n  A --> B %% later -->', 'flowchart LR\n  subgraph X\n  A --> B\n  end', 'sequenceDiagram\n  A->>B: hi -->']) {
      expect(await checkMermaid(source)).toEqual({ ok: true })
    }
  })

  // ART-62 (#304): the app drew `credit --> end([Case closed])`, but Mermaid refuses `end`, so the
  // live run's SVG and PNG exports failed
  it('refuses a flowchart node named end, which Mermaid keeps for closing a subgraph', async () => {
    for (const [source, line] of [
      ['flowchart TD\n  credit[Store credit] --> end([Case closed])', 'credit[Store credit] --> end([Case closed])'],
      ['graph LR\n  A --> end', 'A --> end'],
      ['flowchart LR\n  end --> A', 'end --> A'],
      ['flowchart LR\n  A -->|done| end;', 'A -->|done| end;'],
    ] as const) {
      const result = await checkMermaid(source)
      expect(result.ok).toBe(false)
      expect(result.ok ? '' : result.message).toContain(`("${line}") names a node \`end\``)
    }
  })

  it('keeps End, end inside a label, and the end of a subgraph', async () => {
    for (const source of ['flowchart LR\n  A --> End([Case closed])', 'flowchart LR\n  A[The end] --> B["end"]', 'flowchart LR\n  A -->|the end| B', 'flowchart LR\n  subgraph S\n  A --> B\n  end\n  B --> ending', 'stateDiagram-v2\n  [*] --> end_state']) {
      expect(await checkMermaid(source)).toEqual({ ok: true })
    }
  })
})
