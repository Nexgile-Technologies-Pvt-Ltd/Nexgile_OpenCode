/** Which pages the viewer draws again when the theme is switched (ART-12). */
import { describe, expect, it } from 'bun:test'
import { drawsInOneTheme, themedFrameKey } from '../frame-theme.ts'

const MERMAID = '<script src="kit:mermaid.js"></script><pre class="mermaid">flowchart LR; A-->B</pre>'
const CHART = '<script src="kit:chart.js"></script><canvas id="c"></canvas>'
const script = (body: string) => `<script>${body}</script>`

describe('drawsInOneTheme', () => {
  it.each([
    ["the kit's Mermaid, its theme chosen at load", MERMAID + script("mermaid.initialize({ theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'default' })")],
    ['a chart with colours read from the tokens', CHART + script("const ink = getComputedStyle(document.documentElement).getPropertyValue('--ink'); new Chart(c, { options: { color: ink } })")],
    ["a listener for another element's change", CHART + script("const dark = matchMedia('(prefers-color-scheme: dark)').matches; pick.addEventListener('change', draw)")],
    ['a query kept under a name that nobody listens to', CHART + script("const dark = window.matchMedia('(prefers-color-scheme: dark)'); draw(dark.matches); adark.addEventListener('change', draw)")],
  ])('%s: drawn again', (_what, page) => {
    expect(drawsInOneTheme(page)).toBe(true)
  })

  it.each([
    ['no drawing library', '<h1>Flow</h1>' + script("document.title = 'x'")],
    ['an icon library, which draws in the colour of the text', '<script src="kit:icons.js"></script>'],
    ['the name of the file in a sentence with another scheme', '<p>We load chart.js from https://example.test/chart.js</p>'],
    ['a listener on the query itself', CHART + script("matchMedia('(prefers-color-scheme: dark)').addEventListener('change', draw)")],
    ['a listener on a named query', MERMAID + script("const dark = window.matchMedia('(prefers-color-scheme: dark)');\ndraw();\ndark.addEventListener(\"change\", draw)")],
    ['a name with a dollar sign', CHART + script("let $q = matchMedia('(prefers-color-scheme: dark)'); $q.onchange = draw")],
    ['the older way to listen', CHART + script("var q = window.matchMedia && 0; q = self.matchMedia('(prefers-color-scheme: dark)'); q.addListener(draw)")],
  ])('%s: keeps its frame', (_what, page) => {
    expect(drawsInOneTheme(page)).toBe(false)
  })

  it('answers at once for a page of a megabyte', () => {
    const long = CHART + script("const a = matchMedia('(prefers-color-scheme: dark)');" + 'const b = matchMedia((((( '.repeat(20_000) + 'a.addEventListener( '.repeat(5_000) + 'x'.repeat(600_000))
    const from = performance.now()
    expect(drawsInOneTheme(long)).toBe(true)
    expect(performance.now() - from).toBeLessThan(2_000)
  })
})

describe('themedFrameKey', () => {
  it('names the theme only for a page that draws in one', () => {
    expect(themedFrameKey('lease-1', MERMAID, 'dark')).toBe('dark:lease-1')
    expect(themedFrameKey('lease-1', MERMAID, 'light')).toBe('light:lease-1')
    expect(themedFrameKey('lease-1', '<p>text</p>', 'dark')).toBe('lease-1')
  })
})
