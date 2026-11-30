/**
 * Mermaid diagrams drawn into the page (WEB-10 step 7, mermaid-inline-svg.ts), in headless Chromium:
 * hostile labels and style lines across diagram types leave nothing that runs, before or after
 * cleaning, and cleaning keeps every element and attribute of ordinary diagrams.
 *
 * The record: `beautiful-mermaid` escapes every label today, so its raw SVG is already clean. Its
 * version is not pinned (`"*"` in packages/ui/package.json), so the SVG is cleaned anyway; if the
 * raw-output test starts failing after an upgrade, the cleaned-output test is what keeps the page
 * safe, and the record here should be updated.
 *
 * Needs Chromium (`npx playwright install chromium`), else skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { chromiumProblem, inspectMarkup, isClean, NO_CHROMIUM, openSandbox, type BrowserSandbox, type MarkupFindings } from '../../../lib/__tests__/support/browser-sandbox'
import { renderInlineMermaidSvg } from '../mermaid-inline-svg'

const ENTRY = resolve(import.meta.dir, '../../../lib/__tests__/fixtures/inline-svg-entry.ts')
const DENIED = ['script', 'foreignobject', 'iframe', 'img', 'embed', 'object', 'div', 'span', 'a', 'body', 'html', 'math', 'form', 'input', 'button']

/** Each sets `window.__xss` if anything of it runs. */
const HOSTILE: string[] = [
  'graph TD\n  A["<img src=x onerror=window.__xss=1>"] --> B',
  'graph TD\n  A[<svg onload=window.__xss=1>] --> B',
  'graph TD\n  A["<foreignObject><div onclick=window.__xss=1>x</div></foreignObject>"] --> B',
  'graph TD\n  A["</text><script>window.__xss=1</script>"] --> B',
  'graph TD\n  A["</title><img src=x onerror=window.__xss=1>"] --> B',
  'graph TD\n  A["x\\" onload=\\"window.__xss=1"] --> B',
  'graph TD\n  A["x&quot; onload=&quot;window.__xss=1"] --> B',
  "graph TD\n  A['x\" onmouseover=\"window.__xss=1'] --> B",
  'graph TD\n  A["<a href=javascript:window.__xss=1>x</a>"] --> B',
  'graph TD\n  A-- "<img src=x onerror=window.__xss=1>" -->B',
  'graph TD\n  A --> B\n  classDef x fill:red" onload="window.__xss=1\n  class A x',
  'graph TD\n  A --> B\n  classDef x fill:red;}body{display:none\n  class A x',
  'graph TD\n  A --> B\n  style A fill:#f9f" onload="window.__xss=1',
  'graph TD\n  A --> B\n  linkStyle 0 stroke:red" onload="window.__xss=1',
  'graph TD\n  A --> B\n  click A "javascript:window.__xss=1"',
  'graph TD\n  A --> B\n  click A href "javascript:window.__xss=1"',
  'sequenceDiagram\n  Alice->>Bob: <img src=x onerror=window.__xss=1>',
  'sequenceDiagram\n  participant A as "x\\" onload=\\"window.__xss=1"\n  A->>A: hi',
  'classDiagram\n  class `x" onload="window.__xss=1`',
  'classDiagram\n  class A {\n    +<img src=x onerror=window.__xss=1> name\n  }',
  'stateDiagram-v2\n  [*] --> S\n  S : <svg onload=window.__xss=1>',
  'erDiagram\n  A ||--o{ B : "x\\" onload=\\"window.__xss=1"',
  'xychart-beta\n  title "<script>window.__xss=1</script>"\n  x-axis ["<img src=x onerror=window.__xss=1>", b]\n  bar [1, 2]',
]

const ORDINARY: string[] = [
  'graph TD\n  A[Start] --> B{Is it?}\n  B -->|Yes| C[OK]\n  B -->|No| D[End]\n  classDef hot fill:#f96\n  class C hot',
  'sequenceDiagram\n  Alice->>Bob: Hello\n  Bob-->>Alice: Hi',
  'classDiagram\n  class Animal {\n    +String name\n    +eat()\n  }\n  Animal <|-- Dog',
  'stateDiagram-v2\n  [*] --> Still\n  Still --> Moving\n  Moving --> [*]',
  'erDiagram\n  CUSTOMER ||--o{ ORDER : places',
  'xychart-beta\n  x-axis [a, b, c]\n  y-axis "v" 0 --> 10\n  bar [1, 5, 3]',
]

const launchProblem = await chromiumProblem()
if (launchProblem) console.warn(`[mermaid-inline-svg.test] skipped: ${NO_CHROMIUM} (${launchProblem})`)

type Renderer = 'renderInlineMermaidSvg' | 'renderRawInlineMermaidSvg'

describe.skipIf(launchProblem !== null)('Mermaid SVG in a browser', () => {
  let sandbox: BrowserSandbox
  beforeAll(async () => {
    sandbox = await openSandbox(ENTRY)
  }, 60_000)
  afterAll(async () => {
    await sandbox?.close()
  }, 20_000)

  const render = (fn: Renderer, code: string) =>
    sandbox.page.evaluate(({ fn, code }) => (window as unknown as { __svg: Record<string, (code: string) => string> }).__svg[fn]!(code), { fn, code })
  const problemsOf = async (fn: Renderer) => {
    const problems: Array<{ code: string; findings: MarkupFindings }> = []
    for (const code of HOSTILE) {
      const findings = await inspectMarkup(sandbox.page, await render(fn, code), { denied: DENIED })
      if (!isClean(findings)) problems.push({ code, findings })
    }
    return problems
  }

  test(`${HOSTILE.length} hostile sources: the cleaned SVG leaves nothing that runs`, async () => {
    expect(HOSTILE.length).toBeGreaterThanOrEqual(20)
    expect(await problemsOf('renderInlineMermaidSvg')).toEqual([])
    expect(sandbox.errors).toEqual([])
  }, 60_000)

  test('record: the raw SVG of this beautiful-mermaid version is already clean', async () => {
    expect(await problemsOf('renderRawInlineMermaidSvg')).toEqual([])
  }, 60_000)

  test('cleaning keeps every element, attribute and text of ordinary diagrams', async () => {
    for (const code of ORDINARY) {
      const [raw, clean] = await Promise.all([render('renderRawInlineMermaidSvg', code), render('renderInlineMermaidSvg', code)])
      const shape = (html: string) => sandbox.page.evaluate(markup => {
        const box = document.createElement('div')
        box.innerHTML = markup
        return Array.from(box.querySelectorAll('*')).map(element => ({
          name: element.localName,
          attributes: Array.from(element.attributes).map(attribute => `${attribute.name}=${attribute.value}`).sort(),
          text: element.children.length === 0 ? element.textContent : null,
        }))
      }, html)
      const [rawShape, cleanShape] = await Promise.all([shape(raw), shape(clean)])
      expect(rawShape.length, code).toBeGreaterThan(10)
      expect(cleanShape, code).toEqual(rawShape)
    }
  }, 60_000)

  test('a diagram that does not parse still throws, so the block shows its source', async () => {
    const outcome = await sandbox.page.evaluate(() => {
      try {
        ;(window as unknown as { __svg: Record<string, (code: string) => string> }).__svg.renderInlineMermaidSvg!('flowchart XY\n  A --> B')
        return 'rendered'
      } catch {
        return 'threw'
      }
    })
    expect(outcome).toBe('threw')
  })
})

describe('without a DOM', () => {
  test('the diagram is rendered but nothing is returned for the page (the block falls back to its source)', () => {
    expect(typeof document).toBe('undefined')
    expect(renderInlineMermaidSvg('graph TD\n  A --> B')).toBe('')
  })
})
