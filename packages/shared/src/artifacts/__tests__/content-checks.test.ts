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
})
