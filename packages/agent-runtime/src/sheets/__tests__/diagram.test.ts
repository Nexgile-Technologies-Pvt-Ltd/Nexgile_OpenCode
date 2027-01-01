/** Diagrams from their text (TLK-1): what is drawn, what is told when it cannot be, and that a text that takes forever is ended. */
import { describe, expect, test } from 'bun:test'
import { diagramIn, sizeOfDiagram } from '@nexgile/agent-spec/sheets'
import { Parser } from 'htmlparser2'
import { fileURLToPath } from 'node:url'
import { createDiagrams, drawDiagram } from '../diagram.ts'
import { draw } from '../draw.ts'

const drawn = (text: string): string => {
  const result = draw(text)
  if ('problem' in result) throw new Error(result.problem)
  return result.drawn
}
const problem = (text: string): string => (draw(text) as { problem: string }).problem
const wordsIn = (svg: string): string[] => {
  const words: string[] = []
  let text = ''
  new Parser({ onopentag: (name) => { if (name === 'text') text = '' }, ontext: (part) => { text += part }, onclosetag: (name) => { if (name === 'text') words.push(text.trim()) } }, { xmlMode: true, decodeEntities: true }).end(svg)
  return words
}

describe('a diagram', () => {
  test('has every step and every line of its text', () => {
    const svg = drawn('graph TD\n  A[Order comes in] --> B{Is it paid?}\n  B -->|yes| C[Send it]\n  B -->|no| D[Ask the customer]')
    expect(wordsIn(svg)).toEqual(expect.arrayContaining(['Order comes in', 'Is it paid?', 'yes', 'Send it', 'no', 'Ask the customer']))
    expect(svg.match(/marker-end/g)).toHaveLength(3)
    expect(sizeOfDiagram(svg)!.width).toBeGreaterThan(100)
  })
  test.each([
    ['who talks with whom', 'sequenceDiagram\n  participant Anna\n  Anna->>Shop: Where is it?\n  Note over Shop: looks\n  Shop-->>Anna: On its way', ['Anna', 'Shop', 'Where is it?', 'looks', 'On its way']],
    ['states', 'stateDiagram-v2\n  [*] --> Open\n  Open --> Done: paid', ['Open', 'Done', 'paid']],
    ['classes', 'classDiagram\n  class Order {\n    +int number\n  }\n  Order <|-- Rush', ['Order', 'Rush', '+ number: int']],
    ['tables', 'erDiagram\n  CUSTOMER ||--o{ ORDER : has', ['CUSTOMER', 'ORDER', 'has']],
    ['a comment and a head before it', '---\ntitle: X\n---\n%% note\ngraph LR; A-->B; B-->C', ['A', 'B', 'C']],
  ])('of %s', (_what, text, words) => {
    expect(wordsIn(drawn(text))).toEqual(expect.arrayContaining(words))
  })
  test('needs nothing from outside and has the colours of the theme', () => {
    const svg = drawn('graph TD\n  A["<img src=x onerror=steal()>"] --> B["Büro & Co 🎉"]\n  style A fill:url(https://a.test/x),stroke:#f96\n  click A "https://a.test/y"')
    expect(svg).not.toMatch(/a\.test|<img|https?:(?!\/\/www\.w3\.org\/2000\/svg)|@import/)
    expect(wordsIn(svg)).toContain('Büro & Co 🎉')
    for (const theme of ['light', 'dark'] as const) {
      const picture = diagramIn(svg, theme, { ground: true })
      expect(picture).not.toContain('var(')
      expect(picture).toContain(`height="100%" fill="${theme === 'light' ? '#ffffff' : '#17181a'}"`)
    }
    expect(diagramIn(svg, 'light')).not.toBe(diagramIn(svg, 'dark'))
  })
  test('with a mistake says which line it is', () => {
    expect(problem('graph TD\n  A[Open --> B')).toBe('This line cannot be read: A[Open --> B')
    expect(problem('Hello there')).toStartWith('Its first line says no kind of diagram: "Hello there".')
    expect(problem('')).toStartWith('Its first line says no kind of diagram')
    expect(problem('gantt\n  title X\n  section A\n  B :a1, 2027-01-01, 3d')).toContain('This kind of diagram is not known here: "gantt"')
  })
})

describe('in a process of its own', () => {
  test('the same picture comes back', async () => {
    const text = 'graph LR\n  A --> B'
    expect(await drawDiagram(text)).toEqual(draw(text))
    expect(await drawDiagram('x'.repeat(50_001))).toEqual({ problem: 'The text of a diagram has at most 50000 letters, and this one has 50001.' })
  })
  test('one that takes too long is ended, and one that is not wanted any more too', async () => {
    const slow = createDiagrams({ child: fileURLToPath(new URL('./never-ends.ts', import.meta.url)), mostMs: 300 })
    expect(await slow('graph LR\n  A --> B')).toEqual({ problem: 'It is too large to be drawn. Make several smaller ones of it.' })
    const stop = new AbortController()
    const drawing = createDiagrams({ child: fileURLToPath(new URL('./never-ends.ts', import.meta.url)) })('graph LR\n  A --> B', stop.signal)
    setTimeout(() => stop.abort(new Error('not wanted')), 100)
    await expect(drawing).rejects.toThrow('not wanted')
  })
})
